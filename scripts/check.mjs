import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFile, stat, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { decodeHTML } from 'entities';

const exec = promisify(execFile);
const root = 'dist';
const site = new URL(process.env.SITE_URL || 'https://wangyuanhongde.com');
const papers = JSON.parse(await readFile('.generated/papers.json', 'utf8'));
const entries = await readdir(root, { recursive: true });
const external = new Set();
const html = new Map();
const localLinks = new Set();

const pathFor = (url) => join(root, decodeURIComponent(url.pathname), url.pathname.endsWith('/') ? 'index.html' : '');
const attr = (tag, name) => decodeHTML(tag.match(new RegExp(`(?:^|\\s)${name}="([^"]*)"`, 'i'))?.[1] ?? '');
const meta = (doc, name) => doc.match(/<meta\b[^>]*>/g)
  ?.filter((tag) => attr(tag, 'name') === name).map((tag) => attr(tag, 'content')) ?? [];

for (const path of entries.filter((file) => file.endsWith('.html'))) {
  const doc = await readFile(join(root, path), 'utf8');
  assert((doc.match(/<h1[\s>]/g) || []).length === 1, `Expected one h1 in ${path}`);
  assert(!doc.includes('class="katex-error"'), `A formula did not render in ${path}`);
  html.set(join(root, path), doc);
}
for (const [path, doc] of html) {
  const source = new URL(path.slice(root.length).replace(/index\.html$/, ''), site);
  for (const match of doc.matchAll(/<(?:a|link|script|img)\b[^>]*>/g)) {
    const target = attr(match[0], 'href') || attr(match[0], 'src');
    if (!target) continue;
    const url = new URL(target, source);
    assert.equal(url.protocol, 'https:', `Insecure link in ${path}: ${target}`);
    if (url.origin !== site.origin) {
      url.hash = '';
      external.add(url.href);
      continue;
    }
    const destination = pathFor(url);
    if (url.hash && html.has(destination)) {
      const ids = [...html.get(destination).matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]);
      assert(ids.includes(decodeURIComponent(url.hash.slice(1))), `Broken anchor in ${path}: ${target}`);
    } else {
      assert((await stat(destination)).isFile(), `Broken local link in ${path}: ${target}`);
    }
    localLinks.add(url.href);
  }
}

const homepage = html.get(join(root, 'index.html'));
const links = [...homepage.matchAll(/<h3>\s*<a href="([^"]+)"/g)].map(match => match[1]);
const byPath = new Map(papers.map(paper => [`/papers/${paper.slug}/`, paper]));
assert.equal(links.length, papers.length, 'Homepage must list all research');
assert.deepEqual(new Set(links), new Set(byPath.keys()), 'Missing or duplicate homepage record');
for (let i = 1; i < links.length; i++) {
  const prev = byPath.get(links[i - 1]);
  const next = byPath.get(links[i]);
  assert(prev.date >= next.date, `Homepage date order: ${next.slug}`);
  if (prev.date === next.date) {
    assert((prev.repoCreatedAt ?? '') >= (next.repoCreatedAt ?? ''), `Same-day order: ${next.slug}`);
  }
}
console.log(`Verified ${links.length} homepage records, newest first.`);
const archive = html.get(join(root, 'research/index.html'));
const sitemap = await readFile(join(root, 'sitemap.xml'), 'utf8');
const origins = JSON.parse(await readFile('src/origins.json', 'utf8'));
let sourced = 0;
let pdfCount = 0;
let scholarCount = 0;
for (const paper of papers) {
  const address = `/papers/${paper.slug}/`;
  const doc = html.get(pathFor(new URL(address, site)));
  assert(doc, `Missing paper page: ${address}`);
  const refs = origins[paper.slug] ?? paper.origins ?? [];
  if (refs.length) sourced++;
  else console.warn('No explicit problem source:', paper.slug);
  for (const ref of refs) {
    assert(ref.label && new URL(ref.url).protocol === 'https:');
    for (const page of [homepage, archive, doc]) {
      assert(decodeHTML(page).includes(`href="${ref.url}">${ref.label}</a>`), `Missing source: ${paper.slug}`);
    }
  }
  if (paper.status !== 'published') {
    assert(!meta(doc, 'citation_conference_title').length && !meta(doc, 'citation_journal_title').length);
  }
  assert(archive.includes(`href="${address}"`), `Paper missing in archive: ${address}`);
  const canonical = new URL(address, site).href;
  assert(doc.includes(`rel="canonical" href="${canonical}"`), `Incorrect canonical: ${address}`);
  assert(sitemap.includes(`<loc>${canonical}</loc>`), `Paper missing in sitemap: ${address}`);
  if (paper.pdf) {
    const output = pathFor(new URL(paper.pdf, canonical));
    const file = await readFile(output);
    assert.equal(file.subarray(0, 5).toString(), '%PDF-', `Invalid served PDF: ${output}`);
    pdfCount++;
  }
  const citation = meta(doc, 'citation_title');
  if (!paper.indexed) {
    assert.equal(citation.length, 0, `Unexpected Scholar tags: ${address}`);
    continue;
  }
  assert.deepEqual(citation, [paper.title]);
  assert.deepEqual(meta(doc, 'citation_author'), paper.authors);
  const expectedDate = paper.date.length === 10 ? paper.date.replaceAll('-', '/') : paper.date.slice(0, 4);
  assert.deepEqual(meta(doc, 'citation_publication_date'), [expectedDate]);
  assert.deepEqual(meta(doc, 'citation_pdf_url'), [new URL(paper.pdf, canonical).href]);
  assert((await stat(pathFor(new URL(paper.pdf, canonical)))).size <= 5_000_000);
  assert(doc.includes('id="abstract-title"') && paper.abstractLabel === 'Abstract');
  scholarCount++;
}
console.log(`Verified problem sources for ${sourced} of ${papers.length} records.`);
console.log(`Verified ${papers.length} research pages, ${localLinks.size} local destinations, ${pdfCount} PDFs, and ${scholarCount} sets of Scholar metadata.`);

if (process.argv.includes('--external')) {
  let confirmed = 0;
  let uncertain = 0;
  let broken = 0;
  const urls = [...external].sort();
  async function probe(url) {
    try {
      const { stdout } = await exec('curl', ['-sS', '-L', '--max-redirs', '7', '--max-time', '18',
        '--proto', '=https', '--proto-redir', '=https', '-o', '/dev/null', '-w', '%{http_code}', url]);
      const status = Number(stdout);
      if (status >= 200 && status < 300) confirmed++;
      else if ([404, 410].includes(status)) {
        broken++;
        console.error(`Broken external link (HTTP ${status}): ${url}`);
      } else {
        uncertain++;
        console.warn(`External verification inconclusive (HTTP ${status}): ${url}`);
      }
    } catch {
      uncertain++;
      console.warn(`External verification timed out or was unreachable: ${url}`);
    }
  }
  for (let i = 0; i < urls.length; i += 10) await Promise.all(urls.slice(i, i + 10).map(probe));
  console.log(`External links: ${confirmed} reachable, ${uncertain} inconclusive, ${broken} broken.`);
  if (broken) process.exitCode = 1;
}

const counted = homepage.match(/<section data-total="(\d+)" class="tally"[^>]*>(.*?)<\/section>/s);
const reviewed = JSON.parse(await readFile('src/resolutions.json', 'utf8'));
const expected = new Set();
for (const paper of papers) {
  if (!['preprint', 'published'].includes(paper.status) || !(origins[paper.slug] ?? paper.origins)?.length) continue;
  for (const claim of reviewed[paper.slug] ?? paper.resolvedProblems ?? []) {
    expected.add(claim.id ?? claim.question);
  }
}
if (expected.size) {
  assert(counted && archive.includes(counted[0]), 'Source counts missing or inconsistent');
  const rows = [...counted[2].matchAll(/<details data-count="(\d+)"[^>]*>(.*?)<\/details>/gs)];
  for (const [, n, row] of rows) {
    const targets = [...row.matchAll(/<a href="([^"]+)"/g)];
    assert.equal(targets.length, Number(n));
    assert(targets.every(([, path]) => byPath.has(path)));
  }
  assert.equal(rows.reduce((n, row) => n + Number(row[1]), 0), expected.size);
  assert.equal(Number(counted[1]), expected.size);
  console.log(`Verified ${expected.size} reported solutions across ${rows.length} sources.`);
}
