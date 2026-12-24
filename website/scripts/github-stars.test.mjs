import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { formatStars, showStars } from '../src/lib/github-stars.ts';
import { buildStars } from './github-stars.mjs';

test('shortens the count from a thousand on without rounding it up', () => {
  assert.deepEqual([0, 3, 999, 1000, 1299, 9999, 12345, 99999, 100999].map(formatStars),
    ['0', '3', '999', '1k', '1.2k', '9.9k', '12.3k', '99.9k', '100k']);
});

test('a build without a usable count goes on without one, and says why', async () => {
  const answer = body => async () => ({ ok: true, json: async () => body });
  for (const options of [
    { fetcher: async () => { throw new Error('offline'); } },
    { fetcher: async () => ({ ok: false, status: 403 }) },
    ...[null, {}, { stargazers_count: '3' }, { stargazers_count: -1 }].map(body => ({ fetcher: answer(body) })),
    { repositoryFile: join(tmpdir(), 'opentig-no-such-file.json') },
  ]) {
    const warnings = [];
    assert.equal(await buildStars({ ...options, warn: message => warnings.push(message) }), null);
    assert.equal(warnings.length, 1);
  }
  assert.equal(await buildStars({ fetcher: answer({ stargazers_count: 0 }) }), 0);
});

test('the deployment reads the file it was given, without the network', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'opentig-stars-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const repositoryFile = join(directory, 'repository.json');
  await writeFile(repositoryFile, JSON.stringify({ stargazers_count: 7 }));
  assert.equal(await buildStars({ repositoryFile, fetcher: async () => { throw new Error('no network'); } }), 7);
});

test('a refreshed count shows in every place, and a failed refresh keeps what was there', () => {
  const place = '<span data-github-stars hidden><span data-star-count></span></span>';
  const { document } = new JSDOM(place + place).window;
  const shown = () => [...document.querySelectorAll('[data-github-stars]')].map(element => [element.hidden, element.textContent]);
  showStars(document, null);
  assert.deepEqual(shown(), [[true, ''], [true, '']]);
  showStars(document, 1250);
  showStars(document, null);
  assert.deepEqual(shown(), [[false, '1.2k'], [false, '1.2k']]);
});
