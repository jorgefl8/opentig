// Production builds replace this with the count read at build time (scripts/github-stars.mjs).
declare const __OPENTIG_BUILD_STARS__: number | null | undefined;

/** The count rendered into HTML; null when the build could not read it, and nothing is shown. */
export const builtStars: number | null = typeof __OPENTIG_BUILD_STARS__ === 'number' ? __OPENTIG_BUILD_STARS__ : null;

export const repositoryApiUrl = 'https://api.github.com/repos/jorgefl8/opentig';

/** The stars in GitHub's answer about the repository, or null when it holds no usable count. */
export function starsOf(repository: unknown): number | null {
  if (!repository || typeof repository !== 'object') return null;
  const count = (repository as Record<string, unknown>).stargazers_count;
  return typeof count === 'number' && Number.isSafeInteger(count) && count >= 0 ? count : null;
}

/** Short from a thousand on, such as 1.2k. Rounded down, so it never claims more stars than there are. */
export function formatStars(count: number): string {
  if (count < 1000) return String(count);
  return `${count < 100_000 ? Math.floor(count / 100) / 10 : Math.floor(count / 1000)}k`;
}

/** Shows the count everywhere the page has a place for it. Without one, the page keeps what it was built with. */
export function showStars(root: ParentNode, count: number | null): void {
  if (count === null) return;
  root.querySelectorAll<HTMLElement>('[data-github-stars]').forEach(place => {
    place.querySelector('[data-star-count]')!.textContent = formatStars(count);
    place.hidden = false;
  });
}

export function latestStars(): Promise<number | null> {
  return fetch(repositoryApiUrl, {
    credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(5000),
    headers: { Accept: 'application/vnd.github+json' },
  }).then(async response => response.ok ? starsOf(await response.json()) : null).catch(() => null);
}
