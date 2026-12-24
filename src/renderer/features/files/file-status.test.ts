import { expect, it } from 'vitest';
import type { ChangeKind, FileChange } from '@shared/git-types';
import { fileStatuses } from './file-status';

const change = (path: string, kind: ChangeKind): FileChange => ({
  path, kind, indexStatus: '.', worktreeStatus: 'M', staged: false, unstaged: true, conflict: kind === 'conflicted', submodule: 'N...',
});

it('marks every folder above a change with the most pressing one inside, whatever order they come in', () => {
  const changes = [change('src/new.ts', 'untracked'), change('src/server/auth.ts', 'modified'), change('src/server/deep/new.ts', 'added'), change('docs/plan.md', 'untracked')];
  const expected = { src: 'modified', 'src/server': 'modified', 'src/server/deep': 'new', docs: 'new' };
  expect(Object.fromEntries(fileStatuses(changes).folders)).toEqual(expected);
  expect(Object.fromEntries(fileStatuses([...changes].reverse()).folders)).toEqual(expected);
  expect(Object.fromEntries(fileStatuses([...changes, change('src/server/deep/both.ts', 'conflicted')]).folders))
    .toEqual({ src: 'conflict', 'src/server': 'conflict', 'src/server/deep': 'conflict', docs: 'new' });
});

it('marks the folder of a deleted file, and keeps the status of one created again in its place', () => {
  const statuses = fileStatuses([change('src/gone.ts', 'deleted'), change('src/again.ts', 'untracked'), change('src/again.ts', 'deleted')]);
  expect(statuses.folders.get('src')).toBe('modified');
  expect(Object.fromEntries(statuses.files)).toEqual({ 'src/again.ts': 'untracked' });
});

it('names a repository inside this one as its row does, without the slash Git ends it with', () => {
  expect(fileStatuses([change('vendor/library/', 'untracked')])).toEqual({
    files: new Map([['vendor/library', 'untracked']]), folders: new Map([['vendor', 'new']]),
  });
});
