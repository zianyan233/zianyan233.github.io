import sources from './origins.json';
import legacyReleaseTimes from './publication-times.json';
import admissions from '../scripts/catalog-admissions.json';
import { resolvePublicationTimes } from '../scripts/publication-order.mjs';
import records from '../.generated/papers.json';

type Status = 'published' | 'preprint' | 'partial' | 'note';

export interface Paper {
  slug: string;
  title: string;
  authors: string[];
  date: string;
  status: Status;
  abstract: string;
  abstractLabel: string;
  repo: string;
  doi: string;
  zenodoDoi: string;
  previousVersionDoi?: string;
  pdf?: string;
  indexed?: boolean;
  repoCreatedAt?: string;
  version?: string;
  ai?: string;
  verification?: string;
  license?: string;
  origins?: { label: string; url: string }[];
  relatedWork?: { label: string; url: string }[];
  venue?: string;
  venueType?: 'journal' | 'conference';
  links: { label: string; url: string }[];
}

// ISO dates keep their original precision. A month-only date follows its dated entries.
// Verified release timestamps control display order, without changing citation dates.
// For older entries with no verified release, use their date and repository tie-breaker.
const publishedAt: Record<string, string | undefined> = resolvePublicationTimes(legacyReleaseTimes, admissions);
function displayOrder(paper: Paper) {
  return publishedAt[paper.slug] || (paper.repoCreatedAt?.startsWith(paper.date + 'T') ? paper.repoCreatedAt : paper.date);
}
const curated: Record<string, Paper['origins']> = sources;
export const papers = (records as Paper[]).map(paper => ({
  ...paper, origins: curated[paper.slug] ?? paper.origins
})).sort((a, b) =>
  displayOrder(b).localeCompare(displayOrder(a)) ||
  b.date.localeCompare(a.date) ||
  (b.repoCreatedAt ?? '').localeCompare(a.repoCreatedAt ?? '') ||
  a.title.localeCompare(b.title, 'en')
);
export const author = 'Yuanhongde Wang';
export const github = 'https://github.com/zianyan233';
export const orcid = 'https://orcid.org/0009-0002-0915-1481';
export const paperURL = (paper: Paper) => `/papers/${paper.slug}/`;
export const labels: Record<Status, string> = {
  published: 'Published paper',
  preprint: 'Preprint',
  partial: 'Partial result',
  note: 'Research note',
};
export const groups: { status: Status; id: string; title: string }[] = [
  { status: 'published', id: 'published', title: 'Published papers' },
  { status: 'preprint', id: 'preprints', title: 'Preprints' },
  { status: 'partial', id: 'partial-results', title: 'Partial results' },
  { status: 'note', id: 'research-notes', title: 'Research notes' },
];

export function formatDate(date: string, month: 'short' | 'long' = 'long') {
  if (!date || date.length === 4) return date;
  const options: Intl.DateTimeFormatOptions = { year: 'numeric', month, timeZone: 'UTC' };
  if (date.length === 10) options.day = 'numeric';
  return new Intl.DateTimeFormat('en-US', options).format(new Date(`${date.length === 7 ? date + '-01' : date}T00:00:00Z`));
}
