const conferences = ['ICALP','IJCAI','NeurIPS','ICML','LICS','SODA','STOC','AAAI','COLT','FOCS','ICLR','ISAAC','ACM EC','ESA','SAGT','PODS','ITCS','STACS','AISTATS','UAI','CVPR','ICCV','ECCV','ACL','KDD','SIGMOD','VLDB','WWW','WINE','MFCS'];
const journals = ['Journal of the ACM','Acta Mathematica','Annals of Mathematics','Discrete & Computational Geometry','Inventiones mathematicae','Journal of the American Mathematical Society','SIAM Journal on Computing','Journal of Combinatorial Theory, Series B','Theoretical Computer Science','Revista de la Unión Matemática Argentina','Electronic Journal of Combinatorics','Science China Mathematics','Journal of Fractal Geometry'];
const aliases = [['JACM','Journal of the ACM'],['SICOMP','SIAM Journal on Computing'],['JAMS','Journal of the American Mathematical Society'],['Dagstuhl','Dagstuhl Seminars'],['Erdős Problem','Erdős Problems']];
const fold = (value) => value.trim().toLowerCase();
const known = [...journals, ...conferences, 'Dagstuhl Seminars', 'Erdős Problems', 'MathOverflow', 'OEIS', 'arXiv'];
const canonical = new Map([...known.map(name => [fold(name), name]), ...aliases.map(([alias, name]) => [fold(alias), name])]);
const detectable = [...known, ...aliases.map(([alias]) => alias)].map(name =>
  [new RegExp('(?:^|[^a-zA-Z])' + RegExp.escape(name) + '(?:$|[^a-zA-Z])', 'i'), canonical.get(fold(name))]
);

export function primarySource(paper, explicit) {
  const mapped = explicit[paper.slug]?.trim();
  if (mapped) return canonical.get(fold(mapped)) ?? mapped;
  for (const { label } of paper.origins ?? []) {
    const match = detectable.find(([pattern]) => pattern.test(label));
    if (match) return match[1];
  }
  return paper.origins?.[0]?.label || 'Unspecified';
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
