import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolvePublicationTimes as merge } from './publication-order.mjs';

const early = '2026-12-19T04:49:17Z';
const late = '2026-12-20T09:05:42Z';
const entry = (slug, publishedAt) => ({ slug, publishedAt });
test('new release needs only its admission', () => {
  const legacy = { prior: early };
  assert.deepEqual(merge(legacy, [entry('new', late)]), { prior: early, new: late });
  assert.deepEqual(legacy, { prior: early });
});
test('existing matching duplicate preserves historic display order', () => {
  assert.deepEqual(merge({ prior: early }, [entry('prior', early)]), { prior: early });
});
test('legacy conflicts, invalid stamps, and repeated admission slugs fail closed', () => {
  assert.throws(() => merge({ prior: early }, [entry('prior', late)]), /Conflicting/);
  assert.throws(() => merge({}, [entry('new', '2026-02-30T09:05:42Z')]), /Invalid release timestamp/);
  assert.throws(() => merge({}, [entry('new', late), entry('new', late)]), /duplicate/);
});
