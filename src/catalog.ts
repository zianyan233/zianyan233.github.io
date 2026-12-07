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
  pdf?: string;
  indexed?: boolean;
  featured?: boolean;
  version?: string;
  ai?: string;
  verification?: string;
  license?: string;
  venue?: string;
  venueType?: 'journal' | 'conference';
  links: { label: string; url: string }[];
}

export const papers = records as Paper[];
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

export function formatDate(date: string) {
  if (!date || date.length === 4) return date;
  const options: Intl.DateTimeFormatOptions = { year: 'numeric', month: 'long', timeZone: 'UTC' };
  if (date.length === 10) options.day = 'numeric';
  return new Intl.DateTimeFormat('en-US', options).format(new Date(`${date.length === 7 ? date + '-01' : date}T00:00:00Z`));
}
