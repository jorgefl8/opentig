import { describe, expect, it } from 'vitest';
import type { FileChange } from '../../../shared/git-types';
import { buildChangeTree, collectChangePaths, firstChange, flattenChangeTree } from './change-tree';

function change(path: string, kind: FileChange['kind'] = 'modified'): FileChange {
  return {
    path, kind, staged: false, unstaged: true, conflict: false,
    indexStatus: '.', worktreeStatus: 'M', submodule: '',
  };
}

describe('buildChangeTree', () => {
  it('nests files under directories and sorts folders first', () => {
    const tree = buildChangeTree([
      change('src/app.ts'),
      change('src/lib/util.ts'),
      change('README.md'),
    ]);
    expect(tree.map((node) => node.name)).toEqual(['src', 'README.md']);
    expect(tree[0]?.children.map((node) => node.name)).toEqual(['lib', 'app.ts']);
    expect(tree[0]?.children[0]?.children.map((node) => node.name)).toEqual(['util.ts']);
  });
});

describe('folders that hold only another folder', () => {
  const names = (paths: string[]) => flattenChangeTree(buildChangeTree(paths.map((path) => change(path))), new Set())
    .map((row) => `${'  '.repeat(row.depth)}${row.kind === 'directory' ? row.node.name : row.change.path}`);

  it('are one row, up to the first that branches or holds a file', () => {
    expect(names(['src/features/tasks/list/row.ts', 'src/features/tasks/index.ts', 'docs/guide.md'])).toEqual([
      'docs', '  docs/guide.md',
      'src/features/tasks', '  list', '    src/features/tasks/list/row.ts', '  src/features/tasks/index.ts',
    ]);
  });

  it('collapse by the folder at the end, so its files go with it', () => {
    const tree = buildChangeTree([change('src/lib/util.ts')]);
    expect(tree[0]).toMatchObject({ name: 'src/lib', path: 'src/lib' });
    expect(flattenChangeTree(tree, new Set(['src/lib']))).toHaveLength(1);
  });
});

describe('firstChange', () => {
  it('is the top file of the list on screen, which a tree and a list order differently', () => {
    const changes = [change('README.md'), change('src/z.ts'), change('src/lib/a.ts')];
    expect(firstChange(changes, 'tree')?.path).toBe('src/lib/a.ts');
    expect(firstChange(changes, 'list')?.path).toBe('README.md');
    expect(firstChange([], 'tree')).toBeNull();
  });
});

describe('flattenChangeTree', () => {
  it('emits folders and files in walk order', () => {
    const tree = buildChangeTree([change('src/app.ts'), change('README.md')]);
    const rows = flattenChangeTree(tree, new Set());
    expect(rows.map((row) => row.kind === 'directory' ? row.node.path : row.change.path)).toEqual([
      'src', 'src/app.ts', 'README.md',
    ]);
  });

  it('skips children of collapsed folders', () => {
    const tree = buildChangeTree([change('src/app.ts'), change('src/lib/util.ts')]);
    const rows = flattenChangeTree(tree, new Set(['src']));
    expect(rows).toEqual([{ kind: 'directory', node: tree[0]!, depth: 0 }]);
  });
});

describe('collectChangePaths', () => {
  it('collects every file path under a folder', () => {
    const tree = buildChangeTree([change('src/app.ts'), change('src/lib/util.ts')]);
    expect(collectChangePaths(tree[0]!)).toEqual(['src/lib/util.ts', 'src/app.ts']);
  });
});
