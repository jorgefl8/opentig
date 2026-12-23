/** How far the repositories asked for have got. It covers those asked for since the pool was last idle. */
export interface BackgroundSyncProgress {
  running: ReadonlySet<string>;
  done: number;
  total: number;
}

export interface BackgroundSyncPool {
  /** Asks for each repository to be synced. One that is already waiting or running is left alone. */
  request(repositoryIds: Iterable<string>): void;
  /** Drops the repositories still waiting, and says which; those running finish. */
  stop(): string[];
}

/**
 * Syncs repositories a few at a time. Each sync holds a server request for as
 * long as its remote takes to answer, so one per saved repository at once
 * would leave no room for the repository the user is opening.
 * `onProgress` hears every change, and null once nothing is left.
 */
export function createBackgroundSyncPool(
  concurrency: number,
  sync: (repositoryId: string) => Promise<void>,
  onProgress?: (progress: BackgroundSyncProgress | null) => void,
): BackgroundSyncPool {
  const waiting: string[] = [];
  const running = new Set<string>();
  // By repository rather than a count: one asked for again is pending again, not one more.
  const done = new Set<string>();

  const next = () => {
    while (running.size < concurrency && waiting.length > 0) {
      const repositoryId = waiting.shift()!;
      running.add(repositoryId);
      void sync(repositoryId).catch(() => undefined).finally(() => {
        running.delete(repositoryId);
        done.add(repositoryId);
        next();
      });
    }
    report();
  };
  const report = () => {
    if (running.size === 0) done.clear();
    onProgress?.(running.size === 0 ? null : { running: new Set(running), done: done.size, total: done.size + running.size + waiting.length });
  };

  return {
    request(repositoryIds) {
      for (const repositoryId of repositoryIds) {
        if (running.has(repositoryId) || waiting.includes(repositoryId)) continue;
        done.delete(repositoryId);
        waiting.push(repositoryId);
      }
      next();
    },
    stop() {
      const dropped = waiting.splice(0);
      report();
      return dropped;
    },
  };
}
