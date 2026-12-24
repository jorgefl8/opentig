import { readFile } from 'node:fs/promises';
import { repositoryApiUrl, starsOf } from '../src/lib/github-stars.ts';

/**
 * Read the star count that production HTML carries before any script runs.
 *
 * `repositoryFile` is GitHub's repository JSON fetched by the deploy workflow;
 * without it the build asks GitHub anonymously. Unlike the installer, a missing
 * count never fails a build: the page only leaves the number out.
 */
export async function buildStars({ repositoryFile, fetcher = globalThis.fetch, warn = () => {} } = {}) {
  try {
    let repository;
    if (repositoryFile) {
      repository = JSON.parse(await readFile(repositoryFile, 'utf8'));
    } else {
      const response = await fetcher(repositoryApiUrl, {
        headers: { Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(10000),
      });
      if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
      repository = await response.json();
    }
    const stars = starsOf(repository);
    if (stars === null) throw new Error('the answer has no star count');
    return stars;
  } catch (error) {
    warn(`Leaving out the GitHub stars: ${error instanceof Error ? error.message : error}.`);
    return null;
  }
}
