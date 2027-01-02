// Keep DOI attribution at the manuscript-version level. An explicitly named
// previous archive is not evidence that the current manuscript has a DOI.
const toText = value => typeof value === 'string' ? value.trim() : '';
const normalizeDOI = value => toText(value).replace(/^https?:\/\/doi\.org\//i, '');
const safeDOI = value => /^10\.\d{4,9}\/[a-z0-9._;()/:+-]+$/i.test(value) ? value : '';

export function recordDOIs(manifest, preferred, cff, zenodo, readme) {
  const previous = safeDOI(normalizeDOI(manifest.previousVersionDoi));
  if (Object.hasOwn(manifest, 'previousVersionDoi') && !previous) {
    throw new Error('Invalid previousVersionDoi in manuscript metadata');
  }
  // The README may describe several revisions or a concept DOI. If explicit
  // previous-version metadata is present, require a structured current DOI.
  const fallback = previous ? '' : readme.match(/https:\/\/doi\.org\/(10\.5281\/zenodo\.\d+)/i)?.[1];
  const current = values => values.filter(value =>
    !previous || normalizeDOI(value).toLowerCase() !== previous.toLowerCase());
  const doi = safeDOI(normalizeDOI(current([
    manifest.doi, preferred.doi, manifest.zenodoDoi, cff.doi, zenodo.doi, fallback,
  ]).map(toText).find(Boolean)));
  const archive = current([manifest.zenodoDoi, preferred.doi, cff.doi, zenodo.doi, fallback])
    .find(value => /^10\.5281\/zenodo\.\d+$/i.test(normalizeDOI(value)));
  return {
    doi, zenodoDoi: normalizeDOI(archive),
    ...(previous ? { previousVersionDoi: previous } : {}),
  };
}

// Related literature is distinct from the question's provenance. Only accept
// explicit, safe HTTPS references and keep first occurrences in input order.
export function relatedReferences(manifest) {
  const seen = new Set();
  return (Array.isArray(manifest.relatedWork) ? manifest.relatedWork : []).flatMap(item => {
    const label = toText(item?.label);
    const url = toText(item?.url);
    if (!label || !/^https:\/\/[^/\s?#\\]+(?:[/?#][^\s\\]*)?$/.test(url) || !URL.canParse(url) || seen.has(url)) return [];
    const parsed = new URL(url);
    if (!parsed.hostname || parsed.username || parsed.password || /[\x00-\x1f\x7f]/.test(url)) return [];
    seen.add(url);
    return [{ label, url }];
  });
}
