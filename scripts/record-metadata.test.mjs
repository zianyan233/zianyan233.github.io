import { test } from 'node:test';
import assert from 'node:assert/strict';
import { recordDOIs, relatedReferences } from './record-metadata.mjs';
import { selectProblemOrigin, detailReferences, groupProblemSources } from './problem-sources.mjs';

const old = '10.5281/zenodo.25835347';
const fresh = '10.5281/zenodo.25899999';
const published = '10.1234/article.7';
const readme = `[Version 1.0.0 Zenodo archive](https://doi.org/${old})\nVersion 1.0.1\n`;
const metadata = { previousVersionDoi: old, version: '1.0.1' };
const none = { doi: '', zenodoDoi: '' };

test('historical README discovery and structured DOI precedence are unchanged', () => {
  assert.deepEqual(recordDOIs({}, {}, {}, {}, readme), { doi: old, zenodoDoi: old });
  assert.deepEqual(recordDOIs({doi: published}, {doi: fresh}, {doi: old}, {}, readme),
    { doi: published, zenodoDoi: fresh });
  assert.deepEqual(recordDOIs({zenodoDoi: '  https://doi.org/' + fresh}, {}, {doi: old}, {}, readme),
    { doi: fresh, zenodoDoi: fresh });
  assert.deepEqual(recordDOIs({doi:'invalid'}, {}, {}, {}, readme),
    { doi: '', zenodoDoi: old });
  assert.deepEqual(recordDOIs({}, {}, {}, {}, ''), none);
});

test('the exact previous-version README pattern does not imply current archive', () => {
  assert.deepEqual(recordDOIs(metadata, {}, {}, {}, readme), { ...none, previousVersionDoi: old });
  assert.deepEqual(recordDOIs(metadata, {}, {}, {}, readme + `[Another DOI](https://doi.org/${fresh})`),
    { ...none, previousVersionDoi: old });
});

test('the designated prior is excluded from every structured current-DOI field, including casing and URLs', () => {
  const uri = 'HTTPS://DOI.ORG/' + old.toUpperCase();
  const fields = [
    [{...metadata, doi: uri}, {}, {}, {}],
    [metadata, {doi: uri}, {}, {}],
    [{...metadata, zenodoDoi: uri}, {}, {}, {}],
    [metadata, {}, {doi: uri}, {}],
    [metadata, {}, {}, {doi: uri}],
    [{...metadata, doi: uri, zenodoDoi: uri}, {doi: uri}, {doi: uri}, {doi: uri}],
  ];
  for (const sources of fields) assert.deepEqual(recordDOIs(...sources, readme), { ...none, previousVersionDoi: old });
});

test('an explicit new current DOI coexists with a labeled prior, and stale earlier metadata cannot mask it', () => {
  assert.deepEqual(recordDOIs({ ...metadata, doi: old, zenodoDoi: fresh }, {doi: old}, {doi: old}, {}, readme),
    { doi: fresh, zenodoDoi: fresh, previousVersionDoi: old });
  assert.deepEqual(recordDOIs({ ...metadata, doi: published }, {}, {doi: fresh}, {doi: old}, readme),
    { doi: published, zenodoDoi: fresh, previousVersionDoi: old });
});

test('invalid explicitly declared previous-version DOI is rejected rather than guessed from README', () => {
  for (const previousVersionDoi of ['', null, false, 7, 'not-a-doi', 'https://example.org/archive']) {
    assert.throws(() => recordDOIs({previousVersionDoi}, {}, {}, {}, readme), /Invalid previousVersionDoi/);
  }
});

const question = { label:'Chakraborty et al., Definition 2.2 and Section 7', url:'https://arxiv.org/pdf/2104.14347#page=28' };
const related = { label:'Kawase et al., Theorems 1–3 (FOCS)', url:'https://arxiv.org/abs/2612.50046v1' };
const earlier = { label:'Existing secondary source', url:'https://example.org/related' };
const reviewed = { test: { label:'AI 2021 · §7', url:question.url } };
const explicit = { test:'Artificial Intelligence' };

test('only safe, unique related-work links are retained, in their input order', () => {
  assert.deepEqual(relatedReferences({relatedWork:[
    { label:'  ' + related.label + '  ', url:' ' + related.url + ' ' },
    { label:'duplicate label', url:related.url },
    { label:'bad', url:'javascript:alert(1)' },
    { label:'bad', url:'http://example.org/' },
    { label:'bad', url:'https://name:pass@example.org/' },
    { label:'bad', url:'https://example.org/path with space' },
    { label:'bad', url:'https:///example.org/' },
    { label:'bad', url:'https://example.org/\\path' },
    { label:'bad', url:'https://example.org/\u0000' },
    { label:'', url:'https://example.org/' }, null, earlier,
  ]}), [related, earlier]);
  assert.deepEqual(relatedReferences({}), []);
});

test('related literature does not affect primary link, journal category or tally', () => {
  const base = { slug:'test', origins:[earlier, question] };
  const paper = { ...base, relatedWork:[related, earlier, question, related] };
  const selected = selectProblemOrigin(paper, reviewed);
  assert.deepEqual(selected, selectProblemOrigin(base, reviewed));
  assert.deepEqual(detailReferences(paper, selected), [earlier, related]);
  assert.deepEqual(groupProblemSources([paper], explicit), groupProblemSources([base], explicit));
});

test('related-only metadata never fabricates a primary source', () => {
  const paper = { slug:'no-origin', relatedWork:[related] };
  assert.equal(selectProblemOrigin(paper, {}), undefined);
  assert.deepEqual(detailReferences(paper, undefined), [related]);
  assert.deepEqual(groupProblemSources([paper], {}), [
    { title:'Conferences', items:[] }, {title:'Journals', items:[]},
    {title:'Other sources', items:[['Unspecified', 1]]},
  ]);
});
