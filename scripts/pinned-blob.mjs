import { createHash } from 'node:crypto';

export function gitBlobSHA(data) {
  return createHash('sha1').update(`blob ${data.length}\0`).update(data).digest('hex');
}

// Raw CDN content can be temporarily incorrect or unavailable. Fall back to
// GitHub's immutable Git Data blob object, never to unverified branch bytes.
export async function readPinnedBlob({ label, expected, readRaw, readBlob }) {
  const match = data => Buffer.isBuffer(data) && data.length === expected.size && gitBlobSHA(data) === expected.sha;
  try {
    const raw = await readRaw();
    if (!match(raw)) throw new Error('raw content does not match pinned Git object');
    return raw;
  } catch (error) {
    console.warn(`Pinned raw read failed for ${label}; checking immutable Git Data object`);
    const blob = await readBlob(expected.sha);
    if (blob?.sha !== expected.sha || blob?.encoding !== 'base64' || typeof blob?.content !== 'string') {
      throw new Error(`Unexpected Git Data blob: ${label}`, { cause: error });
    }
    const data = Buffer.from(blob.content, 'base64');
    if (!match(data)) throw new Error(`GitHub blob checksum changed: ${label}`, { cause: error });
    return data;
  }
}

export function verifyLfsPDF(pointer, data, label) {
  const lines = pointer.toString().split(/\r?\n/);
  const digest = lines.find(line => /^oid sha256:[a-f0-9]{64}$/.test(line))?.slice(11);
  const size = lines.find(line => /^size [0-9]+$/.test(line))?.slice(5);
  if (!digest || size === undefined || Number(size) !== data.length ||
      createHash('sha256').update(data).digest('hex') !== digest) {
    throw new Error(`Git LFS PDF object checksum changed: ${label}`);
  }
  return data;
}

export function admittedCatalog(reference, admissions, hold) {
  const rows = [...reference.entries, ...admissions];
  const names = new Set();
  for (const row of rows) {
    if (!row?.slug || typeof row.slug !== 'string' || names.has(row.slug)) throw new Error('Invalid or duplicate catalog admission');
    names.add(row.slug);
  }
  if (!names.size) throw new Error('Empty admitted catalog');
  const repos = new Set([...names].map(name => name.split('/')[0]));
  if ([...repos].some(name => hold.has(name))) throw new Error('An admitted repository is explicitly held');
  return { names, repos };
}
