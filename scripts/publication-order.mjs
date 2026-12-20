// New publications take their timestamp from their single admission record.
// Legacy deployments keep their historical dates. A duplicate must agree.
export function resolvePublicationTimes(legacy, admissions) {
  const times = new Map(Object.entries(legacy));
  const seen = new Set();
  for (const { slug, publishedAt } of admissions) {
    if (typeof slug !== 'string' || !slug || seen.has(slug)) {
      throw new Error(`Invalid or duplicate catalog admission: ${slug}`);
    }
    seen.add(slug);
    if (typeof publishedAt !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(publishedAt) ||
        Number.isNaN(Date.parse(publishedAt)) ||
        new Date(publishedAt).toISOString().replace('.000Z', 'Z') !== publishedAt) {
      throw new Error(`Invalid release timestamp in catalog admission: ${slug}`);
    }
    if (times.has(slug) && times.get(slug) !== publishedAt) {
      throw new Error(`Conflicting release timestamps for ${slug}`);
    }
    times.set(slug, publishedAt);
  }
  return Object.fromEntries(times);
}
