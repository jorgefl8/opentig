import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { GitProcess } from '../git/GitProcess';
import { RepositoryService } from '../git/RepositoryService';
import { SettingsStore } from '../persistence/SettingsStore';
import { FileImports } from './FileImports';
import { FileOperationHistory } from './FileOperationHistory';
import { FileService } from './FileService';

const directories: string[] = [];
afterEach(async () => Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true, maxRetries: 3 }))));

let seed: Promise<string> | undefined;
afterAll(async () => { if (seed) await rm(await seed, { recursive: true, force: true, maxRetries: 3 }); });
function seedRepository(): Promise<string> {
  seed ??= (async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'opentig-import-seed-'));
    await promisify(execFile)('git', ['init', '-q', '-b', 'main', path.join(root, 'work')], { windowsHide: true });
    return root;
  })();
  return seed;
}

async function setup(maxBytes?: number) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'opentig-import-'));
  directories.push(root);
  await cp(await seedRepository(), root, { recursive: true });
  const work = path.join(root, 'work');
  const outside = path.join(root, 'outside');
  const trashed = path.join(root, 'trash');
  await Promise.all([outside, trashed, path.join(work, 'assets')].map((folder) => mkdir(folder)));
  const settings = new SettingsStore(path.join(root, 'settings.json'));
  await settings.load();
  const git = new GitProcess();
  const repositories = new RepositoryService(git, settings);
  const files = new FileService(git, repositories);
  const { id } = await repositories.openPath(work);
  let counter = 0;
  const trash = { available: true, trashItem: async (target: string) => { counter += 1; await rename(target, path.join(trashed, `${counter}-${path.basename(target)}`)); } };
  const history = new FileOperationHistory(files, trash);
  const imports = new FileImports(files, repositories, history, trash, maxBytes);
  const read = (file: string) => readFile(path.join(work, file), 'utf8');
  /** Nothing is left behind in the Git directory. */
  const incoming = () => existsSync(path.join(work, '.git', 'opentig-incoming'));
  return { work, outside, trashed, id, history, imports, read, incoming };
}

async function* bytes(...parts: string[]) { for (const part of parts) yield Buffer.from(part); }

describe('files from this computer', () => {
  it('copies files and folders, and undoes and redoes them', async () => {
    const { work, outside, id, history, imports, read, incoming } = await setup();
    await writeFile(path.join(outside, 'logo.svg'), 'logo');
    await mkdir(path.join(outside, 'icons', 'empty'), { recursive: true });
    await writeFile(path.join(outside, 'icons', 'add.svg'), 'add');

    const paths = [path.join(outside, 'logo.svg'), path.join(outside, 'icons')];
    expect(await imports.import('a', id, 'assets', { paths }, null)).toEqual({ status: 'imported', created: ['assets/logo.svg', 'assets/icons'], replaced: [], skipped: 0, onlyInTrash: false });
    expect(await read('assets/icons/add.svg')).toBe('add');
    expect(existsSync(path.join(work, 'assets/icons/empty'))).toBe(true);
    expect(existsSync(paths[0]!)).toBe(true);
    expect(incoming()).toBe(false);

    expect(await history.undo(id)).toMatchObject({ status: 'applied' });
    expect(await readdir(path.join(work, 'assets'))).toEqual([]);
    expect(await history.redo(id)).toMatchObject({ status: 'applied' });
    expect(await read('assets/logo.svg')).toBe('logo');
  });

  it('adds nothing until the names already taken have an answer', async () => {
    const { work, outside, id, imports, read } = await setup();
    await writeFile(path.join(work, 'notes.md'), 'mine');
    await writeFile(path.join(outside, 'notes.md'), 'new');
    await writeFile(path.join(outside, 'other.md'), 'other');
    const source = { paths: [path.join(outside, 'other.md'), path.join(outside, 'notes.md')] };

    expect(await imports.conflicts(id, '', ['other.md', 'notes.md'])).toEqual([{ name: 'notes.md', directory: false }]);
    expect(await imports.import('a', id, '', source, null)).toEqual({ status: 'conflict', conflicts: [{ name: 'notes.md', directory: false }] });
    // An answer about another name doesn't cover this one, which appeared after asking.
    expect(await imports.import('a', id, '', source, { choice: 'replace', names: ['other.md'] })).toMatchObject({ status: 'conflict' });
    expect(existsSync(path.join(work, 'other.md'))).toBe(false);

    expect(await imports.import('a', id, '', source, { choice: 'skip', names: ['notes.md'] })).toMatchObject({ created: ['other.md'], skipped: 1 });
    expect(await imports.import('a', id, '', { paths: [source.paths[1]!] }, { choice: 'keep-both', names: ['notes.md'] })).toMatchObject({ created: ['notes copy.md'] });
    expect(await read('notes.md')).toBe('mine');
    expect(await read('notes copy.md')).toBe('new');
  });

  it('replaces a file through the Trash, and undoing brings it back', async () => {
    const { work, outside, trashed, id, history, imports, read } = await setup();
    await writeFile(path.join(work, 'notes.md'), 'mine');
    await writeFile(path.join(outside, 'notes.md'), 'new');

    expect(await imports.import('a', id, '', { paths: [path.join(outside, 'notes.md')] }, { choice: 'replace', names: ['notes.md'] })).toMatchObject({ replaced: ['notes.md'], onlyInTrash: false });
    expect(await read('notes.md')).toBe('new');
    expect(await readFile(path.join(trashed, '1-notes.md'), 'utf8')).toBe('mine');

    expect(await history.undo(id)).toMatchObject({ status: 'applied', removedPaths: [], restoredPaths: ['notes.md'] });
    expect(await read('notes.md')).toBe('mine');
    await history.redo(id);
    expect(await read('notes.md')).toBe('new');
  });

  it('says when a replaced folder can only come back from the Trash', async () => {
    const { work, outside, trashed, id, imports } = await setup();
    await writeFile(path.join(work, 'assets', 'old.svg'), 'old');
    await mkdir(path.join(outside, 'assets'));

    expect(await imports.import('a', id, '', { paths: [path.join(outside, 'assets')] }, { choice: 'replace', names: ['assets'] })).toMatchObject({ onlyInTrash: true });
    expect(await readdir(path.join(work, 'assets'))).toEqual([]);
    expect(await readFile(path.join(trashed, '1-assets', 'old.svg'), 'utf8')).toBe('old');
  });

  it('refuses a folder into itself and a .git folder before copying anything', async () => {
    const { work, outside, id, imports } = await setup();
    await writeFile(path.join(outside, 'notes.md'), 'new');
    await expect(imports.import('a', id, '', { paths: [path.join(outside, 'notes.md'), path.join(work, '.git')] }, null)).rejects.toThrow('.git');
    await expect(imports.import('a', id, 'assets', { paths: [path.join(outside, 'notes.md'), work] }, null)).rejects.toThrow('into itself');
    expect(await readdir(work)).toEqual(['.git', 'assets']);
  });

  it.skipIf(process.platform === 'win32')('leaves the folder as it was when a copy fails halfway', async () => {
    const { work, outside, trashed, id, imports, read, incoming } = await setup();
    await writeFile(path.join(work, 'notes.md'), 'mine');
    await writeFile(path.join(outside, 'notes.md'), 'new');
    // A pipe can't be copied.
    await promisify(execFile)('mkfifo', [path.join(outside, 'pipe')]);

    await expect(imports.import('a', id, '', { paths: [path.join(outside, 'notes.md'), path.join(outside, 'pipe')] }, { choice: 'replace', names: ['notes.md'] })).rejects.toThrow();
    expect(await read('notes.md')).toBe('mine');
    expect(await readdir(trashed)).toEqual([]);
    expect(incoming()).toBe(false);
  });
});

describe('uploads', () => {
  it('puts a folder sent in parts in place, and leaves nothing behind', async () => {
    const { work, id, history, imports, read, incoming } = await setup();
    const upload = await imports.begin('a', id);
    await imports.addFolder('a', upload, 'docs/empty');
    await imports.append('a', upload, 'docs/guide.md', 0, bytes('one ', 'two '));
    await imports.append('a', upload, 'docs/guide.md', 8, bytes('three'));

    expect(await imports.import('a', id, 'assets', { uploadId: upload }, null)).toMatchObject({ created: ['assets/docs'] });
    expect(await read('assets/docs/guide.md')).toBe('one two three');
    expect(existsSync(path.join(work, 'assets/docs/empty'))).toBe(true);
    expect(incoming()).toBe(false);

    // A folder is not kept to redo it, so Redo isn't offered.
    await history.undo(id);
    expect(existsSync(path.join(work, 'assets/docs'))).toBe(false);
    expect(history.state(id).canRedo).toBe(false);
  });

  it('keeps the upload while a name needs an answer', async () => {
    const { work, id, imports, read } = await setup();
    await writeFile(path.join(work, 'notes.md'), 'mine');
    const upload = await imports.begin('a', id);
    await imports.append('a', upload, 'notes.md', 0, bytes('new'));

    expect(await imports.import('a', id, '', { uploadId: upload }, null)).toMatchObject({ status: 'conflict' });
    expect(await imports.import('a', id, '', { uploadId: upload }, { choice: 'keep-both', names: ['notes.md'] })).toMatchObject({ created: ['notes copy.md'] });
    expect(await read('notes copy.md')).toBe('new');
  });

  it.each(['../out.txt', '/etc/out.txt', 'a/../../out.txt', '', 'a//b', '.git/hooks/pre-commit', 'sub/.GIT/config', 'a\\b', 'nul\0l'])('refuses the path %j', async (value) => {
    const { id, imports } = await setup();
    const upload = await imports.begin('a', id);
    await expect(imports.append('a', upload, value, 0, bytes('x'))).rejects.toThrow();
  });

  it('refuses files for the Git directory itself', async () => {
    const { outside, id, imports } = await setup();
    await writeFile(path.join(outside, 'pre-commit'), 'x');
    await expect(imports.import('a', id, '.git/hooks', { paths: [path.join(outside, 'pre-commit')] }, null)).rejects.toThrow('Git directory');
  });

  it('belongs to the session that began it, and to its repository', async () => {
    const { id, imports } = await setup();
    const upload = await imports.begin('a', id);
    await expect(imports.append('b', upload, 'x.txt', 0, bytes('x'))).rejects.toThrow('no longer in progress');
    await imports.cancel('b', upload);
    await imports.append('a', upload, 'x.txt', 0, bytes('x'));
    await expect(imports.import('b', id, '', { uploadId: upload }, null)).rejects.toThrow('no longer in progress');
  });

  it('stops at the size limit, and cancelling clears what arrived', async () => {
    const { id, imports, incoming } = await setup(10);
    const upload = await imports.begin('a', id);
    await imports.append('a', upload, 'a.txt', 0, bytes('12345678'));
    await expect(imports.append('a', upload, 'b.txt', 0, bytes('123'))).rejects.toThrow('too large');
    await expect(imports.append('a', upload, 'a.txt', 3, bytes('1'))).rejects.toThrow('out of step');

    await imports.cancel('a', upload);
    expect(incoming()).toBe(false);
    await expect(imports.append('a', upload, 'c.txt', 0, bytes('1'))).rejects.toThrow('no longer in progress');
  });
});
