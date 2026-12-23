import { describe, expect, it } from 'vitest';
import { createBackgroundSyncPool, type BackgroundSyncProgress } from './background-sync-pool';

function harness(concurrency: number) {
  const started: string[] = [];
  const finish = new Map<string, { resolve(): void; reject(error: Error): void }>();
  let progress: BackgroundSyncProgress | null = null;
  const pool = createBackgroundSyncPool(concurrency, (repositoryId) => {
    started.push(repositoryId);
    return new Promise<void>((resolve, reject) => { finish.set(repositoryId, { resolve, reject }); });
  }, (next) => { progress = next; });
  const complete = async (repositoryId: string, error?: Error) => {
    if (error) finish.get(repositoryId)!.reject(error);
    else finish.get(repositoryId)!.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
  };
  const shown = () => progress && `${progress.done}/${progress.total} ${[...progress.running].join(',')}`;
  return { pool, started, complete, shown };
}

describe('background sync pool', () => {
  it('syncs a few repositories at a time and starts the next as each one ends', async () => {
    const { pool, started, complete } = harness(3);
    pool.request(['a', 'b', 'c', 'd', 'e']);
    expect(started).toEqual(['a', 'b', 'c']);
    await complete('b');
    expect(started).toEqual(['a', 'b', 'c', 'd']);
    await complete('a');
    await complete('c');
    expect(started).toEqual(['a', 'b', 'c', 'd', 'e']);
  });

  it('does not start a second sync of a repository that is waiting or running', async () => {
    const { pool, started, complete } = harness(1);
    pool.request(['a', 'b']);
    pool.request(['a', 'b', 'c']);
    await complete('a');
    await complete('b');
    await complete('c');
    expect(started).toEqual(['a', 'b', 'c']);
    pool.request(['a']);
    expect(started).toEqual(['a', 'b', 'c', 'a']);
  });

  it('stop drops the repositories still waiting and lets the running ones finish', async () => {
    const { pool, started, complete } = harness(2);
    pool.request(['a', 'b', 'c', 'd']);
    expect(pool.stop()).toEqual(['c', 'd']);
    await complete('a');
    await complete('b');
    expect(started).toEqual(['a', 'b']);
  });

  it('says which repositories are being synced and how many are done, failed ones included, until none is left', async () => {
    const { pool, complete, shown } = harness(2);
    pool.request(['a', 'b', 'c']);
    expect(shown()).toBe('0/3 a,b');
    await complete('a', new Error('unreachable'));
    expect(shown()).toBe('1/3 b,c');
    await complete('b');
    await complete('c');
    expect(shown()).toBeNull();
    pool.request(['a']);
    expect(shown()).toBe('0/1 a');
  });

  it('counts a repository asked for again while others run once, as pending', async () => {
    const { pool, complete, shown } = harness(1);
    pool.request(['a', 'b', 'c']);
    await complete('a');
    pool.request(['a', 'b', 'c']);
    expect(shown()).toBe('0/3 b');
    pool.stop();
    expect(shown()).toBe('0/1 b');
  });
});
