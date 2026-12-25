import { afterEach, describe, expect, it, vi } from 'vitest';
import { classifyRepositoryChange, RepositoryWatcher, MAX_QUIET_WAIT_MS } from './RepositoryWatcher';

describe('classifyRepositoryChange', () => {
  it('ignores nested node_modules', () => {
    expect(classifyRepositoryChange('packages/app/node_modules/x/y.js', false)).toBeNull();
  });

  it('ignores git objects in a linked common dir', () => {
    expect(classifyRepositoryChange('objects/ab/cdef', true)).toBeNull();
  });

  it('ignores reflog and fetch bookkeeping', () => {
    expect(classifyRepositoryChange('.git/logs/HEAD', false)).toBeNull();
    expect(classifyRepositoryChange('.git/FETCH_HEAD', false)).toBeNull();
    expect(classifyRepositoryChange('.git/COMMIT_EDITMSG', false)).toBeNull();
  });

  it('ignores fsmonitor daemon cookies and other git bookkeeping', () => {
    expect(classifyRepositoryChange('.git/fsmonitor--daemon/cookies/abc123', false)).toBeNull();
    expect(classifyRepositoryChange('fsmonitor--daemon/cookies/abc123', true)).toBeNull();
    expect(classifyRepositoryChange('.git/gc.pid', false)).toBeNull();
    expect(classifyRepositoryChange('.git/sharedindex.0f2a', false)).toBeNull();
    expect(classifyRepositoryChange('.git', false)).toBeNull();
  });

  it('keeps ref and branch updates', () => {
    expect(classifyRepositoryChange('.git/refs/heads/main', false)).not.toBeNull();
    expect(classifyRepositoryChange('.git/packed-refs', false)).not.toBeNull();
    expect(classifyRepositoryChange('refs/heads/main', true)).not.toBeNull();
    expect(classifyRepositoryChange('worktrees/feature/HEAD', true)).not.toBeNull();
    expect(classifyRepositoryChange('.git/MERGE_HEAD', false)).not.toBeNull();
  });
});

describe('classifyRepositoryChange', () => {
  it('classifies source, index, ref and worktree metadata separately', () => {
    expect(classifyRepositoryChange('src/renderer/app/App.tsx', false)).toBe('worktree');
    expect(classifyRepositoryChange('.git/index', false)).toBe('index');
    expect(classifyRepositoryChange('.git/HEAD', false)).toBe('refs');
    expect(classifyRepositoryChange('refs/heads/main', true)).toBe('refs');
    expect(classifyRepositoryChange('worktrees/feature/index', true)).toBe('worktrees');
  });

  it('reads everything when a linked worktree checks out another branch, since its history and the worktree list both show it', () => {
    expect(classifyRepositoryChange('worktrees/feature/HEAD', true)).toBe('unknown');
    expect(classifyRepositoryChange('.git/worktrees/feature/HEAD', false)).toBe('unknown');
    expect(classifyRepositoryChange('worktrees/feature/logs/HEAD', true)).toBe('worktrees');
  });

  it('widens unnamed and configuration changes to unknown', () => {
    expect(classifyRepositoryChange('', false)).toBe('unknown');
    expect(classifyRepositoryChange('.git/config', false)).toBe('unknown');
  });

  it('drops bookkeeping events', () => {
    expect(classifyRepositoryChange('.git/objects/ab/cdef', false)).toBeNull();
    expect(classifyRepositoryChange('node_modules/example/index.js', false)).toBeNull();
    expect(classifyRepositoryChange('.git/index.lock', false)).toBeNull();
    expect(classifyRepositoryChange('refs/heads/main.lock', true)).toBeNull();
  });

  it('reports a lock file of the worktree, such as a package manager’s, and the repository’s own excludes', () => {
    expect(classifyRepositoryChange('yarn.lock', false)).toBe('worktree');
    expect(classifyRepositoryChange('crates/app/Cargo.lock', false)).toBe('worktree');
    expect(classifyRepositoryChange('.git/info/exclude', false)).toBe('worktree');
    expect(classifyRepositoryChange('info/exclude', true)).toBe('worktree');
  });
});

describe('RepositoryWatcher batching', () => {
  afterEach(() => vi.useRealTimers());

  it('merges scopes during debounce and preserves the broader notification', () => {
    vi.useFakeTimers();
    const onChange = vi.fn();
    const watcher = new RepositoryWatcher(onChange);
    const internals = watcher as unknown as {
      active: { id: string } | null;
      schedule(scope: 'worktree' | 'refs'): void;
    };
    internals.active = { id: 'repository-1' };

    internals.schedule('worktree');
    internals.schedule('refs');
    vi.advanceTimersByTime(250);

    expect(onChange).toHaveBeenCalledOnce();
    expect(onChange).toHaveBeenCalledWith('repository-1', 'unknown');
  });

  it('reports within two seconds of the first change even while changes never stop', () => {
    vi.useFakeTimers();
    const onChange = vi.fn();
    const watcher = new RepositoryWatcher(onChange);
    const internals = watcher as unknown as { active: { id: string } | null; schedule(scope: 'worktree'): void };
    internals.active = { id: 'repository-1' };

    // A log or a build rewriting a file every 100 ms: the folder is never quiet for 250 ms.
    for (let elapsed = 0; elapsed < MAX_QUIET_WAIT_MS; elapsed += 100) {
      internals.schedule('worktree');
      vi.advanceTimersByTime(100);
    }
    // The edit made meanwhile in another file must not wait for the writing to end.
    expect(onChange).toHaveBeenCalledOnce();
    // And the wait starts over for what comes after.
    internals.schedule('worktree');
    vi.advanceTimersByTime(250);
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it('defers a batch while Git is active without losing its scope', () => {
    vi.useFakeTimers();
    let activeChecks = 0;
    const onChange = vi.fn();
    const watcher = new RepositoryWatcher(onChange, () => activeChecks++ === 0);
    const internals = watcher as unknown as {
      active: { id: string } | null;
      schedule(scope: 'index'): void;
    };
    internals.active = { id: 'repository-1' };

    internals.schedule('index');
    vi.advanceTimersByTime(250);
    expect(onChange).not.toHaveBeenCalled();
    vi.advanceTimersByTime(250);

    expect(onChange).toHaveBeenCalledWith('repository-1', 'index');
  });
});
