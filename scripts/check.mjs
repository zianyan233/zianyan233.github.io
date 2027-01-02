import { groupProblemSources, selectProblemOrigin, detailReferences } from './problem-sources.mjs';
import { resolvePublicationTimes } from './publication-order.mjs';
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
const publications = resolvePublicationTimes(
  JSON.parse(await readFile('src/publication-times.json', 'utf8')),
  JSON.parse(await readFile('scripts/catalog-admissions.json', 'utf8')),
);
for (const [slug, timestamp] of Object.entries(publications)) {
  assert(byPath.has(`/papers/${slug}/`), `Unknown publication timestamp slug: ${slug}`);
  assert(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(timestamp) &&
    new Date(timestamp).toISOString() === timestamp.replace(/Z$/, '.000Z'), `Invalid publication timestamp: ${slug}`);
}
const siteDay = paper => publications[paper.slug] ??
  (paper.repoCreatedAt?.startsWith(`${paper.date}T`) ? paper.repoCreatedAt : paper.date);
const expectedOrder = [...papers].sort((a, b) =>
  siteDay(b).localeCompare(siteDay(a)) ||
  b.date.localeCompare(a.date) ||
  (b.repoCreatedAt ?? '').localeCompare(a.repoCreatedAt ?? '') ||
  a.title.localeCompare(b.title, 'en')
).map(paper => `/papers/${paper.slug}/`);
assert.deepEqual(links, expectedOrder, 'Homepage must show the latest verified publications first');
console.log(`Verified ${links.length} homepage records, newest first.`);
const archive = html.get(join(root, 'research/index.html'));
const sitemap = await readFile(join(root, 'sitemap.xml'), 'utf8');
const origins = JSON.parse(await readFile('src/origins.json', 'utf8'));
const reviewed = JSON.parse(await readFile('src/primary-origin-links.json', 'utf8'));
const rowMap = (page) => new Map([...page.matchAll(/<li class="paper-row"[^>]*>(.*?)<\/li>/gs)]
  .map(([, row]) => [attr(row.match(/<h3>\s*<a\b[^>]*>/)?.[0] ?? '', 'href'), row]));
const listRows = [rowMap(homepage), rowMap(archive)];
const originBlock = (doc, kind) => doc.match(new RegExp(`<p class="origins origins--${kind}"[^>]*>(.*?)<\/p>`, 's'))?.[1];
const sourceLinks = (block = '') => [...block.matchAll(/<a\b([^>]*)>(.*?)<\/a>/gs)].map(([, tag, label]) => ({
  url: attr(tag, 'href'), label: decodeHTML(label).trim(), title: attr(tag, 'title'), accessible: attr(tag, 'aria-label'),
}));
const citations = links => links.map(({ url, label }) => ({ url, label }));
assert(listRows.every(rows => rows.size === papers.length), 'Missing or duplicate research list row');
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
  }
  const selected = selectProblemOrigin({ ...paper, origins: refs }, reviewed);
  if (reviewed[paper.slug]) {
    assert(refs.some(ref => ref.url === reviewed[paper.slug].url), `Stale reviewed source: ${paper.slug}`);
    assert(reviewed[paper.slug].label && reviewed[paper.slug].label.length <= 60, `Invalid compact source label: ${paper.slug}`);
  }
  for (const rows of listRows) {
    const row = rows.get(address);
    assert(row, `Missing list row: ${paper.slug}`);
    const block = originBlock(row, 'compact');
    const links = sourceLinks(block);
    assert.deepEqual(citations(links), selected ? [{ url: selected.primary.url, label: selected.shortLabel }] : [],
      `List must show exactly the primary problem source: ${paper.slug}`);
    assert(!originBlock(row, 'primary') && !originBlock(row, 'additional'), `Additional citations on list: ${paper.slug}`);
    if (selected) {
      assert.equal(links[0].title, selected.primary.label);
      assert.equal(links[0].accessible, `${selected.shortLabel}: ${selected.primary.label}`);
    }
  }
  assert.deepEqual(citations(sourceLinks(originBlock(doc, 'primary'))), selected ? [selected.primary] : [],
    `Missing or altered primary source on detail: ${paper.slug}`);
  assert.deepEqual(citations(sourceLinks(originBlock(doc, 'additional'))), detailReferences({ ...paper, origins: refs }, selected),
    `Missing or altered additional sources on detail: ${paper.slug}`);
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
  const prior = paper.previousVersionDoi;
  const priorBlock = doc.match(/<p class="previous-version-archive"[^>]*>(.*?)<\/p>/s)?.[1];
  if (prior) {
    assert(/^10\.\d{4,9}\/[a-z0-9._;()/:+-]+$/i.test(prior), `Invalid previous version DOI: ${address}`);
    assert(![paper.doi, paper.zenodoDoi].some(doi => doi?.toLowerCase() === prior.toLowerCase()),
      `Previous version DOI exposed as current: ${address}`);
    const priorURL = `https://doi.org/${prior}`;
    assert(priorBlock?.startsWith('Previous version archive '), `Missing prior archive label: ${address}`);
    assert.deepEqual(citations(sourceLinks(priorBlock)), [{ url: priorURL, label: prior }],
      `Missing or altered prior archive link: ${address}`);
    for (const rows of listRows) {
      assert(!sourceLinks(rows.get(address)).some(link => link.url === priorURL),
        `Previous version DOI on current paper row: ${address}`);
    }
  } else {
    assert.equal(priorBlock, undefined, `Unexpected prior archive: ${address}`);
  }
  assert.deepEqual(meta(doc, 'citation_doi'), paper.indexed && paper.doi ? [paper.doi] : [],
    `Incorrect current-version Scholar DOI: ${address}`);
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

const tally = homepage.match(/<section class="tally"[^>]*>(.*?)<\/section>/s)?.[0];
assert(tally && archive.includes(tally), 'Missing or mismatched source totals');
const explicit = JSON.parse(await readFile('src/primary-sources.json', 'utf8'));
const renderedGroups = [...tally.matchAll(/<h4\b[^>]*>([^<]+)<\/h4>\s*<dl\b[^>]*>(.*?)<\/dl>/gs)].map(([, title, body]) => ({
  title: decodeHTML(title),
  items: [...body.matchAll(/<dt\b[^>]*>([^<]+)<\/dt>\s*<dd\b[^>]*>(\d+)<\/dd>/g)]
    .map(([, label, count]) => [decodeHTML(label), Number(count)]),
}));
assert.deepEqual(renderedGroups, groupProblemSources(
  papers.map(paper => ({ ...paper, origins: origins[paper.slug] ?? paper.origins })), explicit
).filter(({ items }) => items.length), 'Source totals must use the expected categories and counts');

const fixture = [
  { slug: 'explicit-alias' },
  { slug: 'explicit-title' },
  { slug: 'explicit-conference' },
  { slug: 'fallback-alias', origins: [{ label: 'JAMS (2024), Question 8.6' }] },
  { slug: 'fallback-title', origins: [{ label: 'Inventiones mathematicae (2026), Question 8.2' }] },
  { slug: 'acta-a5-heisenberg-word-balls' },
];
assert.deepEqual(groupProblemSources(fixture, {
  'explicit-alias': 'jAmS',
  'explicit-title': 'Inventiones Mathematicae',
  'explicit-conference': 'mfcs',
  'acta-a5-heisenberg-word-balls': explicit['acta-a5-heisenberg-word-balls'],
}), [
  { title: 'Conferences', items: [['MFCS', 1]] },
  { title: 'Journals', items: [
    ['Inventiones mathematicae', 2], ['Journal of the American Mathematical Society', 2], ['Acta Mathematica', 1],
  ] },
  { title: 'Other sources', items: [] },
], 'Original-source aliases, case variants, and category regressions');
const compactFixture = [
  { slug: 'aamas' },
  { slug: 'ec', origins: [{ label: 'Hartman et al., EC 2025, Question 6.1' }] },
  { slug: 'rsa', origins: [{ label: 'Garrod and Morris, Random Structures and Algorithms 43 (2013), Conjecture 1.3' }] },
  { slug: 'jap', origins: [{ label: 'Bruss and Ferguson, Journal of Applied Probability 30 (1993)' }] },
  { slug: 'dam', origins: [{ label: 'Bayon et al., Discrete Applied Mathematics 320 (2022)' }] },
  { slug: 'jco', origins: [{ label: 'Bayon et al., Journal of Combinatorial Optimization 38 (2019)' }] },
  { slug: 'unknown', origins: [{ label: 'A long bibliography entry whose primary venue is not yet classified' }] },
];
assert.deepEqual(groupProblemSources(compactFixture, { aamas: 'AAMAS' }), [
  { title: 'Conferences', items: [['AAMAS', 1], ['ACM EC', 1]] },
  { title: 'Journals', items: [
    ['Discrete Applied Mathematics', 1], ['Journal of Applied Probability', 1],
    ['Journal of Combinatorial Optimization', 1], ['Random Structures & Algorithms', 1],
  ] },
  { title: 'Other sources', items: [['Other (unclassified)', 1]] },
], 'Conference and journal citations belong in compact venue categories');
assert.deepEqual(groupProblemSources([
  { slug: 'geb' }, { slug: 'jet' }, { slug: 'aer' }, { slug: 'restud' }, { slug: 'mss' }, { slug: 'te' },
], { geb: 'GEB', jet: 'Journal of Economic Theory', aer: 'AER', restud: 'ReStud', mss: 'MSS', te: 'Theoretical Economics' }), [
  { title: 'Conferences', items: [] },
  { title: 'Journals', items: [
    ['American Economic Review', 1], ['Games and Economic Behavior', 1],
    ['Journal of Economic Theory', 1], ['Mathematical Social Sciences', 1],
    ['Review of Economic Studies', 1], ['Theoretical Economics', 1],
  ] },
  { title: 'Other sources', items: [] },
], 'Economic journal taxonomy');
assert.deepEqual(groupProblemSources([
  { slug: 'ef1-pareto-monotonicity', origins: [{ label: 'Chakraborty et al., AI 301 (2021), Section 7' }] },
], explicit), [
  { title: 'Conferences', items: [] },
  { title: 'Journals', items: [['Artificial Intelligence', 1]] },
  { title: 'Other sources', items: [] },
], 'The EF1+PO original journal belongs under Journals');
assert.deepEqual(groupProblemSources([
  { slug: 'conference-title', origins: [{ label: 'AAAI Conference on Artificial Intelligence 2026' }] },
], {}), [
  { title: 'Conferences', items: [['AAAI', 1]] },
  { title: 'Journals', items: [] },
  { title: 'Other sources', items: [] },
], 'The generic journal title must not override a conference name');
const counts = renderedGroups.flatMap(({ items }) => items.map(([,count]) => count));
assert.equal(counts.reduce((a,b) => a+b,0), papers.length);
console.log(`Verified ${papers.length} works across ${counts.length} primary sources.`);
