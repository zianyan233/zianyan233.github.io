import { readPinnedBlob, verifyLfsPDF, admittedCatalog } from './pinned-blob.mjs';
import { execFile } from 'node:child_process';
import { mkdir, writeFile, readFile, rename, rm, mkdtemp } from 'node:fs/promises';
import { resolve, dirname, basename, join } from 'node:path';
import { promisify } from 'node:util';
import { decodeHTML } from 'entities';
import { parse } from 'yaml';

const exec = promisify(execFile);
const owner = 'zianyan233';
const api = 'https://api.github.com';
const academicStatuses = new Set(['preprint', 'published']);
const statuses = new Set([...academicStatuses, 'note', 'partial']);
const notes = JSON.parse(await readFile(new URL('./source-notes.json', import.meta.url)));
const catalogHold = new Set(JSON.parse(await readFile(new URL('./catalog-hold.json', import.meta.url))));
const reference = JSON.parse(await readFile(new URL('./deployed-catalog-reference.json', import.meta.url)));
const admissions = JSON.parse(await readFile(new URL('./catalog-admissions.json', import.meta.url)));
const allowedCatalog = admittedCatalog(reference, admissions, catalogHold);
const generated = resolve('.generated');
const encodedPath = (path) => path.split('/').map(encodeURIComponent).join('/');
const toText = (value) => typeof value === 'string' ? value.trim() : '';
const firstText = (...values) => values.map(toText).find(Boolean) ?? '';
const htmlText = (html) => decodeHTML(html.replace(/<\/?p\b[^>]*>|<br\b[^>]*>/gi, '\n\n').replace(/<[^>]+>/g, '')).trim();
const markdownText = (value) => value.replace(/!?\[([^\]]*)\]\([^\n]*?\)/g, '$1').replace(/(\*\*|__|`)/g, '').trim();

async function request(url, { missing = false } = {}) {
  const args = ['--silent', '--show-error', '--location', '--proto', '=https', '--proto-redir', '=https',
    '--max-redirs', '6', '--max-time', '35', '--retry', '2', '--retry-max-time', '55', '--write-out', '\n%{http_code}'];
  if (new URL(url).origin === api && process.env.GITHUB_TOKEN) {
    args.push('--config', '-');
  }
  const { stdout } = await new Promise((resolveRequest, reject) => {
    const child = execFile('curl', [...args, url], { encoding: 'buffer', maxBuffer: 26 * 1024 * 1024 },
      (error, stdout) => error ? reject(error) : resolveRequest({ stdout }));
    child.stdin.end(args.includes('--config') ? `header = "Authorization: Bearer ${process.env.GITHUB_TOKEN}"\n` : '');
  });
  const status = Number(stdout.subarray(-3).toString());
  if (missing && [404, 409].includes(status)) return null;
  if (status !== 200) throw new Error(`HTTP ${status}: ${url}`);
  return stdout.subarray(0, -4);
}

async function github(path, missing = false) {
  const body = await request(`${api}${path}`, { missing });
  return body ? JSON.parse(body) : null;
}

function publicationDate(...values) {
  const months = 'January February March April May June July August September October November December'.split(' ');
  for (const value of values) {
    const text = String(value ?? '').trim();
    if (/^\d{4}(?:-\d{2}(?:-\d{2})?)?$/.test(text) && !isNaN(Date.parse(text))) return text;
    const year = text.match(/\b(\d{4})\b/)?.[1];
    const month = months.findIndex((name) => new RegExp(`\\b${name}\\b`, 'i').test(text)) + 1;
    const day = text.match(/\b([1-9]|[12]\d|3[01])\b/)?.[1];
    if (year && month) return [year, String(month).padStart(2, '0'), ...(day ? [day.padStart(2, '0')] : [])].join('-');
  }
  return '';
}

function proseFromTeX(value) {
  return value.replace(/(?<!\\)%[^\n]*/g, '')
    .replace(/\\\(([^]*?)\\\)/g, (_, expression) => `$${expression}$`)
    .replace(/~/g, ' ').replace(/---/g, '—').replace(/--/g, '–')
    .replace(/\\(?:emph|textit|textbf)\{([^{}]+)\}/g, '$1')
    .split(/\n\s*\n/).map((paragraph) => paragraph.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n\n');
}

function authorsFrom(metadata) {
  if (!Array.isArray(metadata)) return [];
  return metadata.map((author) => firstText(author.name,
    [author['given-names'], author['family-names']].filter(Boolean).join(' '))).filter(Boolean);
}

function classify(citation, zenodo, manifest, hasManuscript, preprintTopic) {
  const preferred = citation['preferred-citation'] ?? {};
  const venue = firstText(manifest.venue, preferred.journal, preferred['collection-title']);
  const cffPublished = ['article', 'conference-paper', 'proceedings'].includes(preferred.type);
  if (manifest.status === 'published' && venue || cffPublished && venue) return 'published';
  if (statuses.has(manifest.status) && manifest.status !== 'published') return manifest.status;
  if (zenodo.publication_type === 'preprint' || preferred.type === 'unpublished' || preprintTopic || hasManuscript) {
    return 'preprint';
  }
  return 'note';
}

async function inspect(repo, staging) {
  const ref = await github(`/repos/${repo.full_name}/git/ref/heads/${encodedPath(repo.default_branch)}`, true);
  if (!ref) {
    if (repo.size > 0) throw new Error(`The default branch is unavailable: ${repo.full_name}`);
    return [];
  }
  const commit = ref.object.sha;
  const currentReview = (key) => {
    const entry = notes[key] ?? {};
    return entry.reviewedCommit === commit ? entry : {};
  };
  const contents = await github(`/repos/${repo.full_name}/git/trees/${commit}?recursive=1`);
  if (contents.truncated) throw new Error(`GitHub truncated the file inventory for ${repo.full_name}`);
  const files = new Map(contents.tree.filter((item) => item.type === 'blob' && item.mode !== '120000')
    .map((item) => [item.path, item]));
  const find = (...names) => names.find((name) => files.has(name));
  const raw = (path) => `https://raw.githubusercontent.com/${repo.full_name}/${commit}/${encodedPath(path)}`;
  const blob = (path) => `${repo.html_url}/blob/${commit}/${encodedPath(path)}`;
  async function pinned(path) {
    return readPinnedBlob({
      label: `${repo.name}/${path}`, expected: files.get(path),
      readRaw: () => request(raw(path)),
      readBlob: sha => github(`/repos/${repo.full_name}/git/blobs/${sha}`),
    });
  }
  async function read(path) {
    if (!path || !files.has(path)) return '';
    return (await pinned(path)).toString();
  }

  const cffPath = find('CITATION.cff', 'citation.cff');
  const zenodoPath = find('.zenodo.json');
  const manifestPath = find('paper.json', 'academic-paper.json');
  const preprintTopic = (repo.topics ?? []).some((topic) => ['preprint', 'research-paper', 'working-paper'].includes(topic));
  const conventionalPDF = find('paper/main.pdf', 'paper/paper.pdf', 'manuscript.pdf', 'paper.pdf', 'main.pdf');
  if (!cffPath && !zenodoPath && !manifestPath && !preprintTopic && !conventionalPDF) return [];
  const readmePath = find('README.md', 'readme.md', 'README');
  const [cffText, zenodoText, manifestText, readme] = await Promise.all([
    read(cffPath), read(zenodoPath), read(manifestPath), read(readmePath),
  ]);
  const cff = cffText ? parse(cffText, { maxAliasCount: 20 }) : {};
  const zenodo = zenodoText ? JSON.parse(zenodoText) : {};
  const manifest = manifestText ? JSON.parse(manifestText) : {};
  // Keep problem provenance independent of this manuscript's publication venue.
  const stated = Array.isArray(manifest.problemSources) ? manifest.problemSources : [];
  const origins = stated.flatMap(item => {
    const label = toText(item?.label);
    const url = toText(item?.url);
    return label && /^https:\/\/[^\s]+$/i.test(url) && URL.canParse(url) ? [{ label, url }] : [];
  });
  if (!origins.length) {
    for (const [, label, url] of readme.matchAll(/^\s*(?:\*\*)?Problem source:(?:\*\*)?\s*\[([^\]\n]+)\]\((https:\/\/[^\s)]+)\)\s*$/gim)) {
      if (URL.canParse(url)) origins.push({ label: label.trim(), url });
    }
  }
  const preferred = cff['preferred-citation'] ?? {};
  const doi = firstText(manifest.doi, preferred.doi, manifest.zenodoDoi, cff.doi,
    zenodo.doi, readme.match(/https:\/\/doi\.org\/(10\.5281\/zenodo\.\d+)/i)?.[1])
    .replace(/^https?:\/\/doi\.org\//i, '');
  const zenodoDoi = [manifest.zenodoDoi, preferred.doi, cff.doi, zenodo.doi,
    readme.match(/https:\/\/doi\.org\/(10\.5281\/zenodo\.\d+)/i)?.[1]].find((value) =>
      /^10\.5281\/zenodo\.\d+$/i.test(toText(value).replace(/^https?:\/\/doi\.org\//i, '')));
  const safeDOI = /^10\.\d{4,9}\/[a-z0-9._;()/:+-]+$/i.test(doi) ? doi : '';
  const archiveDOI = toText(zenodoDoi).replace(/^https?:\/\/doi\.org\//i, '');
  const authors = [manifest.authors, preferred.authors, cff.authors, zenodo.creators]
    .map(authorsFrom).find((names) => names.length) ?? [];
  if (!authors.length) {
    console.log(`Waiting for author metadata: ${repo.name}`);
    return [];
  }
  const baseDate = publicationDate(manifest.date, zenodo.publication_date, cff['date-released'],
    [preferred.year, preferred.month && String(preferred.month).padStart(2, '0')].filter(Boolean).join('-'));
  const links = [{ label: 'Repository', url: repo.html_url }];
  const base = { authors, doi: safeDOI, zenodoDoi: archiveDOI, links, repo: repo.name, repoCreatedAt: repo.created_at, date: baseDate };
  const reports = [...files.keys()].filter((path) => /^[a-z0-9][a-z0-9-]*\/report\.md$/i.test(path));
  const pdfFiles = [...files.keys()].filter((path) => /^(?:paper\/|manuscript\/)?[^/]+\.pdf$/i.test(path));
  const pdfPath = find(manifest.pdf, conventionalPDF, pdfFiles.length === 1 ? pdfFiles[0] : '');
  const texPath = find(manifest.tex, pdfPath?.replace(/\.pdf$/i, '.tex'), 'paper/main.tex', 'manuscript.tex', 'main.tex');
  const tex = await read(texPath);
  const authorAbstract = firstText(manifest.abstract, preferred.abstract, cff.abstract,
    proseFromTeX(tex.match(/\\begin\{abstract\}([^]*?)\\end\{abstract\}/)?.[1] ?? ''));
  const collection = reports.length > 0 && !pdfPath && !texPath && !manifest.status;
  if (collection) {
    return Promise.all(reports.map(async (path) => {
      const directory = dirname(path);
      const review = currentReview(`${repo.name}/${directory}`);
      const report = await read(path);
      const abstract = report.split(/\n##\s/)[0].replace(/^# .*\n/, '')
        .split('\n').filter((line) => !/^\*\*(?:Author|Source|Open Math Agents Submissions):\*\*/.test(line.trim())).join('\n');
      const artifacts = [...files.keys()].filter((file) => dirname(file) === directory &&
        /(?:\.lean$|(?:results|verification|checks?)\.(?:txt|log)$)/i.test(file));
      return {
        ...base, doi: '', status: notes[`${repo.name}/${directory}`]?.status ?? 'partial', slug: `${repo.name}/${directory}`,
        title: markdownText(report.match(/^# (.+)$/m)?.[1] ?? directory),
        abstract: markdownText(abstract), abstractLabel: 'Research summary',
        ai: 'The collection discloses AI assistance with formalization, exact computation, and drafting.',
        verification: review.verification || 'See the report for the bounds, computations, and verification scope of this result.',
        links: [{ label: 'Full research report', url: blob(path) }, ...links,
          ...artifacts.map((file) => ({ label: basename(file), url: blob(file) }))],
      };
    }));
  }
  const hasManuscript = Boolean(pdfPath || texPath);
  const status = classify(cff, zenodo, manifest, hasManuscript, preprintTopic);
  const title = firstText(manifest.title, preferred.title, zenodo.title, cff.title, readme.match(/^# (.+)$/m)?.[1]);
  if (!title || !hasManuscript && !manifest.status && !authorAbstract) return [];
  const review = currentReview(repo.name);
  const date = publicationDate(manifest.date, zenodo.publication_date, cff['date-released'], tex.match(/\\date\{([^}]+)\}/)?.[1], baseDate);
  const license = firstText(manifest.license, preferred.license, zenodo.license);
  const sharePDF = status !== 'published' || /^(?:cc-(?:by|zero|by-sa|by-nc|by-nc-sa)|mit|apache|public.domain)/i.test(license);
  const manuscriptDirectory = pdfPath ? dirname(pdfPath) : '';
  const records = [...files.keys()].filter((path) => /(?:^|\/)(?:(?:build[_-]status|verification|axiom(?:s|[_-]report)?|check[_-]results)\.(?:txt|log|md)|lean-toolchain)$/i.test(path));
  const leanFiles = [...files.keys()].filter((path) => /^lean\/[^/]+\.lean$/.test(path));
  const artifacts = [...records, ...leanFiles].slice(0, 14);
  let pdf = '';
  let searchable = false;
  if (pdfPath && sharePDF) {
    if (files.get(pdfPath).size > 20_000_000) {
      links.unshift({ label: 'Source PDF', url: raw(pdfPath) });
    } else {
      let data = await pinned(pdfPath);
      if (data.subarray(0, 40).toString().startsWith('version https://git-lfs.github.com/')) {
        const pointer = data;
        data = verifyLfsPDF(pointer, await request(`https://media.githubusercontent.com/media/${repo.full_name}/${commit}/${encodedPath(pdfPath)}`), `${repo.name}/${pdfPath}`);
      }
      if (data.subarray(0, 5).toString() !== '%PDF-') throw new Error(`Unreadable PDF: ${repo.name}/${pdfPath}`);
      const output = join(staging, repo.name, 'paper.pdf');
      await mkdir(dirname(output), { recursive: true });
      await writeFile(output, data);
      if (data.length <= 5_000_000) {
        try {
          const { stdout } = await exec('pdftotext', ['-f', '1', '-l', '2', output, '-'], { maxBuffer: 1024 * 1024 });
          searchable = (stdout.match(/\p{L}/gu)?.length ?? 0) >= 150;
        } catch (error) {
          if (error.code === 'ENOENT') throw error;
          console.warn(`PDF text extraction failed: ${repo.name}`);
        }
      }
      pdf = 'paper.pdf';
    }
  } else if (pdfPath) {
    links.unshift({ label: 'PDF in source repository', url: blob(pdfPath) });
  }
  const disclosureSentence = /\b(?:Generative AI|An AI assistant|AI tools|AI assistance)\b[^.]{8,420}\./i;
  const disclosure = firstText(manifest.aiDisclosure, review.ai,
    proseFromTeX(tex.match(disclosureSentence)?.[0] ?? ''),
    markdownText(readme.match(disclosureSentence)?.[0] ?? ''));
  const verification = firstText(manifest.verification, review.verification,
    markdownText(readme.match(/(?:^|\n)(?:The Lean development proves|Lean checks|The Lean file checks|The Lean file formalizes|The proof file checks|The Lean development formalizes)[^\n]+/i)?.[0] ?? ''),
    artifacts.length ? 'The repository provides the artifacts below. Consult the source for the exact statements and checks.' : '');
  const paperLicense = find(`${manuscriptDirectory}/LICENSE`, 'LICENSE-PAPER', 'LICENSE-MANUSCRIPT');
  return [{
    ...base, origins, title, status, date, pdf, searchable, slug: repo.name,
    abstract: authorAbstract || htmlText(firstText(zenodo.description, manifest.description)) || toText(repo.description),
    abstractLabel: authorAbstract ? 'Abstract' : 'Research summary',
    indexed: academicStatuses.has(status) && Boolean(date && authorAbstract && searchable),
    ai: disclosure, verification, license,
    version: firstText(manifest.version, cff.version, zenodo.version),
    venue: status === 'published' ? firstText(manifest.venue, preferred.journal, preferred['collection-title']) : '',
    venueType: preferred['collection-title'] && !preferred.journal ? 'conference' : 'journal',
    links: [...links, ...(cffPath ? [{ label: 'Citation metadata', url: blob(cffPath) }] : []),
      ...(readmePath ? [{ label: 'Research and disclosure record', url: blob(readmePath) }] : []),
      ...(paperLicense ? [{ label: 'Manuscript license', url: blob(paperLicense) }] : []),
      ...artifacts.map((path) => ({ label: basename(path), url: blob(path) }))],
  }];
}

await mkdir(generated, { recursive: true });
const staging = await mkdtemp(join(generated, 'sync-'));
try {
  const repositories = [];
  for (let page = 1;; page++) {
    const batch = await github(`/users/${owner}/repos?type=owner&per_page=100&page=${page}`);
    repositories.push(...batch.filter((repo) => !repo.private && !repo.fork && repo.name !== `${owner}.github.io` && !catalogHold.has(repo.name) && allowedCatalog.repos.has(repo.name)));
    if (batch.length < 100) break;
  }
  const papers = [];
  for (let i = 0; i < repositories.length; i += 5) {
    const results = await Promise.allSettled(repositories.slice(i, i + 5).map((repo) => inspect(repo, staging)));
    const errors = results.filter((result) => result.status === 'rejected');
    if (errors.length) throw new AggregateError(errors.map((error) => error.reason), 'Repository sync failed');
    papers.push(...results.flatMap((result) => result.value).filter((paper) => allowedCatalog.names.has(paper.slug)));
  }
  if (!papers.length) throw new Error('The catalog is empty');
  const observed = new Set(papers.map(paper => paper.slug));
  const missing = [...allowedCatalog.names].filter(name => !observed.has(name));
  if (missing.length) throw new Error(`Admitted catalog entries missing: ${missing.join(', ')}`);
  if (new Set(papers.map((paper) => paper.slug)).size !== papers.length) throw new Error('Duplicate paper paths');

  // A failed remote read leaves the previously generated catalog available.
  await rm(join(generated, 'pdfs'), { recursive: true, force: true });
  await rename(staging, join(generated, 'pdfs'));
  await writeFile(join(generated, 'papers.next.json'), JSON.stringify(papers, null, 2) + '\n');
  await rename(join(generated, 'papers.next.json'), join(generated, 'papers.json'));
  for (const status of statuses) console.log(`${status}: ${papers.filter((paper) => paper.status === status).length}`);
  console.log(`Searchable manuscript PDFs: ${papers.filter((paper) => paper.searchable).length}`);
} finally {
  await rm(staging, { recursive: true, force: true });
}
