const conferences = ['ICALP','IJCAI','NeurIPS','ICML','LICS','SODA','STOC','AAAI','COLT','FOCS','ICLR','ISAAC','ACM EC','ESA','SAGT','PODS','ITCS','STACS','AISTATS','UAI','CVPR','ICCV','ECCV','ACL','KDD','SIGMOD','VLDB','WWW','WINE','MFCS','AAMAS'];
const journals = ['ACM Transactions on Computational Logic','Journal of the ACM','Acta Mathematica','Annals of Mathematics','Discrete & Computational Geometry','Inventiones mathematicae','Journal of the American Mathematical Society','SIAM Journal on Computing','Journal of Combinatorial Theory, Series B','Theoretical Computer Science','Revista de la Unión Matemática Argentina','Electronic Journal of Combinatorics','Science China Mathematics','Journal of Fractal Geometry','Random Structures & Algorithms','Journal of Applied Probability','Discrete Applied Mathematics','Journal of Combinatorial Optimization','Games and Economic Behavior','Journal of Economic Theory','American Economic Review','Review of Economic Studies','Mathematical Social Sciences','Theoretical Economics','Artificial Intelligence'];
const aliases = [['ACM TOCL','ACM Transactions on Computational Logic'],['TOCL','ACM Transactions on Computational Logic'],['JACM','Journal of the ACM'],['SICOMP','SIAM Journal on Computing'],['JAMS','Journal of the American Mathematical Society'],['Dagstuhl','Dagstuhl Seminars'],['Erdős Problem','Erdős Problems'],['Random Structures and Algorithms','Random Structures & Algorithms'],['EC','ACM EC'],['GEB','Games and Economic Behavior'],['JET','Journal of Economic Theory'],['AER','American Economic Review'],['ReStud','Review of Economic Studies'],['MSS','Mathematical Social Sciences']];
const fold = (value) => value.trim().toLowerCase();
const known = [...journals, ...conferences, 'Dagstuhl Seminars', 'Erdős Problems', 'MathOverflow', 'OEIS', 'arXiv'];
const canonical = new Map([...known.map(name => [fold(name), name]), ...aliases.map(([alias, name]) => [fold(alias), name])]);
const otherSources = ['Dagstuhl Seminars', 'Erdős Problems', 'MathOverflow', 'OEIS', 'arXiv'];
// The journal title Artificial Intelligence also appears in many conference names.
// Its exact reviewed mapping is canonical; avoid treating generic prose as the venue.
const venueNames = [...journals.filter(name => name !== 'Artificial Intelligence'), ...conferences, ...aliases.filter(([alias, name]) =>
  alias !== 'EC' && !otherSources.includes(name)).map(([alias]) => alias)];
const detectable = [...venueNames, ...otherSources, ...aliases.filter(([, name]) =>
  otherSources.includes(name)).map(([alias]) => alias)].map(name =>
  [new RegExp('(?:^|[^a-zA-Z])' + RegExp.escape(name) + '(?:$|[^a-zA-Z])', 'i'), canonical.get(fold(name))]
);
const detect = (label) => {
  // Bare EC is ambiguous; a year-qualified EC source is the ACM conference.
  if (/(?:^|[^a-zA-Z])EC\s+20\d{2}(?:$|[^0-9])/i.test(label)) return 'ACM EC';
  return detectable.find(([pattern]) => pattern.test(label))?.[1];
};

export function primarySource(paper, explicit) {
  const mapped = explicit[paper.slug]?.trim();
  if (mapped) {
    const venue = canonical.get(fold(mapped)) ?? detect(mapped);
    if (venue) return venue;
  }
  for (const { label } of paper.origins ?? []) {
    const venue = detect(label);
    if (venue) return venue;
  }
  // The tally is a venue index, not a bibliography; full citations stay on paper pages.
  return paper.origins?.length || mapped ? 'Other (unclassified)' : 'Unspecified';
}

export function groupProblemSources(papers, explicit) {
  const counts = new Map();
  for (const paper of papers) {
    const venue = primarySource(paper, explicit);
    counts.set(venue, (counts.get(venue) ?? 0) + 1);
  }
  const rows = [...counts].sort(([a, x], [b, y]) => y - x || a.localeCompare(b, 'en'));
  return [
    { title: 'Conferences', items: rows.filter(([v]) => conferences.includes(v)) },
    { title: 'Journals', items: rows.filter(([v]) => journals.includes(v)) },
    { title: 'Other sources', items: rows.filter(([v]) => !journals.includes(v) && !conferences.includes(v)) },
  ];
}

// A source link is selected by exact reviewed URL, never by a loose match to a
// related work or merely a venue name. A stale mapping cannot invent a link.
// New records use their first stated source until individually curated.
export function selectProblemOrigin(paper, reviewed) {
  const refs = paper.origins ?? [];
  if (!refs.length) return undefined;
  const choice = reviewed[paper.slug];
  const index = choice ? refs.findIndex(ref => ref.url === choice.url) : -1;
  const i = index >= 0 ? index : 0;
  return {
    primary: refs[i],
    shortLabel: index >= 0 ? choice.label : refs[i].label,
    additional: refs.filter((_, j) => i !== j),
  };
}

// Related literature is detail-only. Preserve prior additional problem
// references, but do not repeat a related link already present in them.
export function detailReferences(paper, selection) {
  const seen = new Set((paper.origins ?? []).map(ref => ref.url));
  const related = (paper.relatedWork ?? []).filter(ref => {
    if (seen.has(ref.url)) return false;
    seen.add(ref.url);
    return true;
  });
  return [...(selection?.additional ?? []), ...related];
}
