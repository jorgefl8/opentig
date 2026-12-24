import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SETTINGS_SCHEMA_VERSION, SettingsStore } from './SettingsStore';
import { normalizeRepositoryKey } from '../../shared/repository-projects';

const directories: string[] = [];

afterEach(async () => {
  vi.useRealTimers();
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true, maxRetries: 3 })));
});

describe('SettingsStore document recovery', () => {
  it('retains valid account choices, repairs invalid entries and carries choices on relocation and forget', async () => {
    const file = await settingsFile({ githubAccounts: {
      '/fixture/demo/.git': { mode: 'account', host: 'github.com', login: 'alice', token: 'discarded' },
      '/fixture/bad/.git': { mode: 'account', host: 'enterprise.example', login: 'bob' },
      relative: { mode: 'account', host: 'github.com', login: 'bob' },
    } });
    const store = new SettingsStore(file); await store.load();
    expect(store.githubAccount('/fixture/demo/.git')).toEqual({ mode: 'account', host: 'github.com', login: 'alice' });
    expect(store.githubAccount('/fixture/bad/.git')).toEqual({ mode: 'default' });
    const previous = { id: 'repo', name: 'demo', repositoryName: 'demo', path: '/fixture/demo', commonDir: '/fixture/demo/.git' };
    await store.touchRepository(previous);
    await store.relocateRepository('repo', { ...previous, id: 'moved', path: '/fixture/moved', commonDir: '/fixture/moved/.git' });
    expect(store.githubAccount('/fixture/demo/.git')).toEqual({ mode: 'default' });
    expect(store.githubAccount('/fixture/moved/.git')).toMatchObject({ login: 'alice' });
    await store.forgetRepository('/fixture/moved/.git');
    expect(store.githubAccount('/fixture/moved/.git')).toEqual({ mode: 'default' });
    expect(await readFile(file, 'utf8')).not.toContain('discarded');
  });
  it('defaults the Dev global shortcut off but preserves an explicit preference after restart', async () => {
    const file = await settingsFile({});
    const store = new SettingsStore(file, undefined, false);
    await store.load();
    expect(store.preferences.doubleControlShortcutEnabled).toBe(false);
    await store.setPreferences({ doubleControlShortcutEnabled: true });
    const restarted = new SettingsStore(file, undefined, false);
    await restarted.load();
    expect(restarted.preferences.doubleControlShortcutEnabled).toBe(true);
  });

  it('restores recents from the backup when settings.json does not parse', async () => {
    const file = await settingsFile({
      recentRepositories: [{ id: 'kept', name: 'kept', path: 'C:\\repos\\kept', lastOpenedAt: '2026-01-01T00:00:00.000Z' }],
    });
    const store = new SettingsStore(file);
    await store.load();
    await writeFile(file, '{truncated');
    const recovered = new SettingsStore(file);
    await recovered.load();
    expect(recovered.recentRepositories.map((item) => item.id)).toEqual(['kept']);
    expect(JSON.parse(await readFile(file, 'utf8')).version).toBe(SETTINGS_SCHEMA_VERSION);
  });

  it('falls back to defaults when both the document and backup are unreadable', async () => {
    const file = await settingsFile({ recentRepositories: [{ id: 'gone', name: 'gone', path: 'C:\\repos\\gone', lastOpenedAt: '2026-01-01T00:00:00.000Z' }] });
    await writeFile(file, '{truncated');
    await writeFile(`${file}.bak`, '{also-bad');
    const kinds: string[] = [];
    const store = new SettingsStore(file, (kind) => { kinds.push(kind); });
    await store.load();
    expect(store.recentRepositories).toEqual([]);
    expect(kinds).toEqual(['defaults']);
  });

  it('rewrites a versioned canonical document after repairing a valid home', async () => {
    const file = await settingsFile({ preferences: { theme: 'dark', diffView: 'split', sidebarWidth: 360, showDotEnvFiles: true, uiZoom: 100 } });
    const store = new SettingsStore(file);
    await store.load();
    const persisted = JSON.parse(await readFile(file, 'utf8'));
    expect(persisted.version).toBe(SETTINGS_SCHEMA_VERSION);
    expect(persisted.preferences.theme).toBe('dark');
    expect(JSON.parse(await readFile(`${file}.bak`, 'utf8')).version).toBe(SETTINGS_SCHEMA_VERSION);
  });
});

describe('SettingsStore AI preferences', () => {
  it('adds a Grok default to legacy settings and persists its independent model after restart', async () => {
    const file = await settingsFile({ preferences: { commitMessageHarness: 'opencode', commitMessageModels: { opencode: 'provider/model' } } });
    const store = new SettingsStore(file);
    await store.load();
    expect(store.preferences.commitMessageModels).toMatchObject({ opencode: 'provider/model', grok: 'default' });
    await store.setPreferences({ commitMessageHarness: 'grok', commitMessageModels: { ...store.preferences.commitMessageModels, grok: 'grok-test' } });
    const restarted = new SettingsStore(file);
    await restarted.load();
    expect(restarted.preferences).toMatchObject({ commitMessageHarness: 'grok', commitMessageModels: { opencode: 'provider/model', grok: 'grok-test' } });
  });

  it('migrates settings created before AI and shortcut preferences existed', async () => {
    const file = await settingsFile({ preferences: { theme: 'dark', diffView: 'split', sidebarWidth: 360, showDotEnvFiles: true, uiZoom: 100 } });
    const store = new SettingsStore(file);
    await store.load();
    expect(store.preferences.wrapLines).toBe(false);
    expect(store.preferences.uiFont).toBe('plus-jakarta-sans');
    expect(store.preferences.monoFont).toBe('jetbrains-mono');
    expect(store.preferences.commitMessageHarness).toBe('codex');
    expect(store.preferences.commitMessageModels).toMatchObject({ codex: 'default', claude: 'default', opencode: 'default' });
    expect(store.preferences.shortcutOverrides).toEqual({});
    expect(store.preferences.doubleControlShortcutEnabled).toBe(true);
    expect(store.preferences.remoteFetchIntervalSeconds).toBe(30);
  });

  it('persists font selections and repairs invalid values', async () => {
    const file = await settingsFile({});
    const store = new SettingsStore(file);
    await store.load();
    await store.setPreferences({ uiFont: 'plus-jakarta-sans', monoFont: 'jetbrains-mono' });
    expect(store.preferences).toMatchObject({ uiFont: 'plus-jakarta-sans', monoFont: 'jetbrains-mono' });
    await store.setPreferences({ uiFont: 'geist', monoFont: 'inconsolata' });
    const reloaded = new SettingsStore(file);
    await reloaded.load();
    expect(reloaded.preferences).toMatchObject({ uiFont: 'geist', monoFont: 'inconsolata' });
    await store.setPreferences({ uiFont: 'space-grotesk', monoFont: 'space-grotesk' });
    expect(store.preferences).toMatchObject({ uiFont: 'space-grotesk', monoFont: 'space-grotesk' });
    await store.setPreferences({ uiFont: 'satoshi' as never });
    expect(store.preferences.uiFont).toBe('plus-jakarta-sans');
    await store.setPreferences({ uiFont: 'inconsolata' as never, monoFont: 'times' as never });
    expect(store.preferences).toMatchObject({ uiFont: 'plus-jakarta-sans', monoFont: 'jetbrains-mono' });
  });

  it('persists valid selections and drops invalid model values', async () => {
    const file = await settingsFile({});
    const store = new SettingsStore(file);
    await store.load();
    await store.setPreferences({ commitMessageHarness: 'claude', commitMessageModels: { claude: 'opus', codex: 'bad\nmodel' } });
    expect(store.preferences).toMatchObject({ commitMessageHarness: 'claude', commitMessageModels: { claude: 'opus', codex: 'default' } });
    expect(await readFile(file, 'utf8')).toContain('"claude": "opus"');
  });

  it('widens the legacy default sidebar while preserving custom widths', async () => {
    const legacyFile = await settingsFile({ preferences: { theme: 'system', diffView: 'unified', sidebarWidth: 340, showDotEnvFiles: true, uiZoom: 100 } });
    const customFile = await settingsFile({ preferences: { theme: 'system', diffView: 'unified', sidebarWidth: 360, showDotEnvFiles: true, uiZoom: 100 } });
    const legacy = new SettingsStore(legacyFile);
    const custom = new SettingsStore(customFile);
    await Promise.all([legacy.load(), custom.load()]);
    expect(legacy.preferences.sidebarWidth).toBe(400);
    expect(custom.preferences.sidebarWidth).toBe(360);
  });

  it('keeps the sidebar layout chosen in the app across restarts', async () => {
    const file = await settingsFile({ version: SETTINGS_SCHEMA_VERSION, preferences: { theme: 'system', diffView: 'unified', sidebarWidth: 400, showDotEnvFiles: true, uiZoom: 100 } });
    const store = new SettingsStore(file);
    await store.load();
    expect(store.preferences.sidebarCollapsed).toBe(false);
    await store.setPreferences({ sidebarCollapsed: true, sidebarWidth: 340 });
    await store.setPreferences({ sidebarCollapsed: 'yes' as unknown as boolean });
    const restarted = new SettingsStore(file);
    await restarted.load();
    expect(restarted.preferences).toMatchObject({ sidebarCollapsed: false, sidebarWidth: 340 });
    await restarted.setPreferences({ sidebarCollapsed: true, sidebarWidth: 1200 });
    const again = new SettingsStore(file);
    await again.load();
    expect(again.preferences).toMatchObject({ sidebarCollapsed: true, sidebarWidth: 680 });
  });

  it('repairs corrupt fields without losing valid sibling preferences', async () => {
    const store = new SettingsStore(await settingsFile({
      preferences: { theme: 'dark', diffView: 'future', wrapLines: true, sidebarWidth: 'wide', showDotEnvFiles: false, uiZoom: 999, unknown: true },
    }));
    await store.load();
    expect(store.preferences).toMatchObject({ theme: 'dark', diffView: 'unified', wrapLines: true, sidebarWidth: 400, showDotEnvFiles: false, uiZoom: 130 });
  });

  it('persists a remote fetch interval and clamps out-of-range values', async () => {
    const file = await settingsFile({});
    const store = new SettingsStore(file);
    await store.load();
    expect(store.preferences.remoteFetchIntervalSeconds).toBe(30);
    await store.setPreferences({ remoteFetchIntervalSeconds: 45 });
    expect(store.preferences.remoteFetchIntervalSeconds).toBe(45);
    await store.setPreferences({ remoteFetchIntervalSeconds: 0 });
    expect(store.preferences.remoteFetchIntervalSeconds).toBe(0);
    await store.setPreferences({ remoteFetchIntervalSeconds: 900 });
    expect(store.preferences.remoteFetchIntervalSeconds).toBe(300);
  });

  it('persists valid shortcut overrides and drops invalid, reserved, or colliding ones', async () => {
    const file = await settingsFile({});
    const store = new SettingsStore(file);
    await store.load();
    await store.setPreferences({
      shortcutOverrides: { openRepository: 'Ctrl+K', refresh: 'Ctrl+1', quickOpen: 'not-a-combo' },
      doubleControlShortcutEnabled: false,
    });
    expect(store.preferences.shortcutOverrides).toEqual({ openRepository: 'Ctrl+K' });
    expect(store.preferences.doubleControlShortcutEnabled).toBe(false);
    expect(await readFile(file, 'utf8')).toContain('"openRepository": "Ctrl+K"');
  });
});

describe('SettingsStore repository projects', () => {
  it('migrates legacy settings without projects', async () => {
    const store = new SettingsStore(await settingsFile({ recentRepositories: [] }));
    await store.load();
    expect(store.repositoryProjects).toEqual([]);
  });

  it('creates, renames, assigns, and removes persisted projects', async () => {
    const file = await settingsFile({});
    const store = new SettingsStore(file);
    await store.load();
    let organization = await store.createRepositoryProject(' Client ');
    const projectId = organization.repositoryProjects[0]!.id;
    await store.touchRepository(repository('app'));
    organization = await store.assignRepositoryProject('C:\\Repos\\App\\.git\\', projectId);
    expect(organization.repositoryProjects[0]).toMatchObject({ name: 'Client', repositoryKeys: ['c:/repos/app/.git'] });
    organization = await store.renameRepositoryProject(projectId, 'Work');
    expect(organization.repositoryProjects[0]?.name).toBe('Work');
    organization = await store.removeRepositoryProject(projectId);
    expect(organization.repositoryProjects).toEqual([]);
    expect(JSON.parse(await readFile(file, 'utf8'))).toMatchObject({ repositoryProjects: [] });
  });

  it('keeps each repository in only one project and rejects duplicate names', async () => {
    const store = new SettingsStore(await settingsFile({}));
    await store.load();
    const first = (await store.createRepositoryProject('Client')).repositoryProjects[0]!.id;
    const second = (await store.createRepositoryProject('Internal')).repositoryProjects[1]!.id;
    await expect(store.createRepositoryProject(' client ')).rejects.toThrow();
    await store.touchRepository(repository('repo'));
    await store.assignRepositoryProject('c:/repos/repo/.git', first);
    const organization = await store.assignRepositoryProject('C:\\REPOS\\REPO\\.git', second);
    expect(organization.repositoryProjects[0]?.repositoryKeys).toEqual([]);
    expect(organization.repositoryProjects[1]?.repositoryKeys).toEqual(['c:/repos/repo/.git']);
  });

  it('retains every added repository beyond ten unassigned entries', async () => {
    const store = new SettingsStore(await settingsFile({}));
    await store.load();
    const projectId = (await store.createRepositoryProject('Saved')).repositoryProjects[0]!.id;
    await store.touchRepository(repository('saved'));
    await store.assignRepositoryProject('c:/repos/saved/.git', projectId);
    for (let index = 0; index < 12; index += 1) await store.touchRepository(repository(`repo-${index}`));
    expect(store.recentRepositories.some((item) => item.id === 'saved')).toBe(true);
    expect(store.recentRepositories.some((item) => item.id === 'repo-0')).toBe(true);
    expect(store.recentRepositories.some((item) => item.id === 'repo-11')).toBe(true);
  });

  it('migrates the existing picker order without trimming saved repositories and keeps it after reopening', async () => {
    const file = await settingsFile({});
    const entries = Array.from({ length: 14 }, (_, index) => ({
      id: `repo-${index}`, name: `repo-${index}`, repositoryName: `repo-${index}`,
      path: path.join(path.dirname(file), `repo-${index}`), commonDir: path.join(path.dirname(file), `repo-${index}`, '.git'), lastOpenedAt: '2026-01-01T00:00:00.000Z',
    }));
    const keys = entries.map((item) => normalizeRepositoryKey(item.commonDir));
    await writeFile(file, JSON.stringify({ version: 1, recentRepositories: entries, repositoryProjects: [{ id: 'project', name: 'Project', repositoryKeys: [keys[1], keys[0]] }] }));
    const store = new SettingsStore(file);
    await store.load();
    expect(store.repositoryProjects[0]?.repositoryKeys).toEqual([keys[0], keys[1]]);
    await store.touchRepository(entries[5]!);
    expect(store.recentRepositories.map((item) => item.id)).toEqual(entries.map((item) => item.id));
    const restarted = new SettingsStore(file);
    await restarted.load();
    expect(restarted.recentRepositories.map((item) => item.id)).toEqual(entries.map((item) => item.id));
    expect(restarted.repositoryProjects).toEqual(store.repositoryProjects);
  });

  it('persists project, assigned repository and unassigned repository order across opening and restart', async () => {
    const file = await settingsFile({});
    const store = new SettingsStore(file);
    await store.load();
    const entries = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id, name: id, repositoryName: id, path: path.join(path.dirname(file), id), commonDir: path.join(path.dirname(file), id, '.git') }));
    for (const entry of entries) await store.touchRepository(entry);
    const first = (await store.createRepositoryProject('First')).repositoryProjects[0]!.id;
    const second = (await store.createRepositoryProject('Second')).repositoryProjects[1]!.id;
    await store.assignRepositoryProject(entries[0]!.commonDir, first);
    await store.assignRepositoryProject(entries[1]!.commonDir, first);
    await store.assignRepositoryProject(entries[2]!.commonDir, second);
    await store.moveRepositoryProject(second, 0);
    await store.moveRepository(entries[1]!.commonDir, 0);
    await store.moveRepository(entries[4]!.commonDir, 0);
    await store.touchRepository(entries[0]!);
    await store.touchRepository({ ...entries[0]!, id: 'linked', path: path.join(path.dirname(file), 'linked') });
    const restarted = new SettingsStore(file);
    await restarted.load();
    expect(restarted.repositoryProjects.map((item) => item.id)).toEqual([second, first]);
    expect(restarted.repositoryProjects[1]?.repositoryKeys).toEqual([entries[1]!, entries[0]!].map((item) => normalizeRepositoryKey(item.commonDir)));
    expect(restarted.recentRepositories.filter((item) => item.id === 'd' || item.id === 'e').map((item) => item.id)).toEqual(['e', 'd']);
    expect(restarted.recentRepositories).toHaveLength(6);
    await restarted.removeRepositoryProject(second);
    expect(restarted.recentRepositories.some((item) => item.id === 'c')).toBe(true);
  });

  it('rejects invalid ordering requests without changing the saved organization', async () => {
    const file = await settingsFile({});
    const store = new SettingsStore(file);
    await store.load();
    await store.touchRepository(repository('repo'));
    const project = (await store.createRepositoryProject('Project')).repositoryProjects[0]!;
    const before = await readFile(file, 'utf8');
    await expect(store.moveRepositoryProject('unknown', 0)).rejects.toThrow();
    await expect(store.moveRepositoryProject(project.id, -1)).rejects.toThrow();
    await expect(store.moveRepositoryProject(project.id, 1)).rejects.toThrow();
    for (const index of [-1, 1, 0.5, NaN]) await expect(store.moveRepository('c:/repos/repo/.git', index)).rejects.toThrow();
    await expect(store.moveRepository('unknown', 0)).rejects.toThrow();
    expect(await readFile(file, 'utf8')).toBe(before);
  });

  it('keeps a relocated repository in its saved position', async () => {
    const store = new SettingsStore(await settingsFile({}));
    await store.load();
    for (const id of ['a', 'b', 'c']) await store.touchRepository(repository(id));
    await store.relocateRepository('b', { ...repository('moved'), path: 'D:\\repos\\moved' });
    expect(store.recentRepositories.map((item) => item.id)).toEqual(['a', 'moved', 'c']);
  });

  it('relocates repository references in one persisted update', async () => {
    const file = await settingsFile({});
    const store = new SettingsStore(file);
    await store.load();
    const previous = { id: '1111111111111111', name: 'app', repositoryName: 'app', path: 'C:\\old\\app', commonDir: 'C:\\old\\app\\.git' };
    const relocated = { id: '2222222222222222', name: 'app', repositoryName: 'app', path: 'D:\\new\\app', commonDir: 'D:\\new\\app\\.git' };
    await store.touchRepository(previous);
    const projectId = (await store.createRepositoryProject('Client')).repositoryProjects[0]!.id;
    await store.assignRepositoryProject(previous.commonDir, projectId);
    store.setFilesTreeExpandedPaths(previous.id, ['src', 'docs']);
    store.setOpenFilesState(previous.id, [{ path: 'src/app.ts', pinned: true }], 'src/app.ts', null);

    await store.relocateRepository(previous.id, relocated);

    expect(store.recentRepositories).toEqual([expect.objectContaining(relocated)]);
    expect(store.repositoryProjects[0]?.repositoryKeys).toEqual(['d:/new/app/.git']);
    expect(store.filesTreeStates).toEqual([expect.objectContaining({ repositoryId: relocated.id, expandedPaths: ['docs', 'src'] })]);
    expect(store.openFilesStates).toEqual([expect.objectContaining({ repositoryId: relocated.id, activePath: 'src/app.ts' })]);
    expect(store.activeRepositoryId).toBe(relocated.id);
    expect(JSON.parse(await readFile(file, 'utf8'))).toMatchObject({ activeRepositoryId: relocated.id });
  });
});

describe('SettingsStore worktree recents', () => {
  /** Main plus two linked worktrees that all share one common dir. */
  async function repositoryWithWorktrees(file: string) {
    const store = new SettingsStore(file);
    await store.load();
    await store.touchRepository(worktree('main', 'C:\\repos\\app'));
    await store.touchRepository(worktree('review', 'C:\\repos\\app-trees\\review'));
    await store.touchRepository(worktree('spike', 'C:\\repos\\app-trees\\spike'));
    await store.touchRepository({ id: 'other', name: 'other', repositoryName: 'other', path: 'C:\\repos\\other', commonDir: 'C:\\repos\\other\\.git' });
    return store;
  }

  it('removes only the matching worktree and keeps its siblings and unrelated recents', async () => {
    const file = await settingsFile({});
    const store = await repositoryWithWorktrees(file);
    const recents = await store.forgetWorktreePath('C:\\repos\\app-trees\\review');
    expect(recents.map((item) => item.id).sort()).toEqual(['main', 'other', 'spike']);
    expect(JSON.parse(await readFile(file, 'utf8')).recentRepositories.map((item: { id: string }) => item.id).sort()).toEqual(['main', 'other', 'spike']);
  });

  it('matches paths regardless of casing, separators, and trailing slashes', async () => {
    const store = await repositoryWithWorktrees(await settingsFile({}));
    const recents = await store.forgetWorktreePath('c:/REPOS/App-Trees/Spike/');
    expect(recents.some((item) => item.id === 'spike')).toBe(false);
    expect(recents.some((item) => item.id === 'review')).toBe(true);
  });

  it('leaves the repository project assignment intact', async () => {
    const store = await repositoryWithWorktrees(await settingsFile({}));
    const projectId = (await store.createRepositoryProject('Client')).repositoryProjects[0]!.id;
    await store.assignRepositoryProject('C:\\repos\\app\\.git', projectId);
    await store.forgetWorktreePath('C:\\repos\\app-trees\\review');
    expect(store.repositoryProjects[0]).toMatchObject({ name: 'Client', repositoryKeys: ['c:/repos/app/.git'] });
    expect(store.recentRepositories.some((item) => item.id === 'main')).toBe(true);
  });

  it('ignores unknown paths', async () => {
    const file = await settingsFile({});
    const store = await repositoryWithWorktrees(file);
    const before = store.recentRepositories;
    expect(await store.forgetWorktreePath('C:\\repos\\never-opened')).toEqual(before);
    expect(await store.forgetWorktreePath('   ')).toEqual(before);
    expect(JSON.parse(await readFile(file, 'utf8')).recentRepositories).toHaveLength(4);
  });

  it('forgets a removed worktree that was opened last, and leaves its main worktree as the one opened last', async () => {
    // A client reloaded on the main worktree without saving anything, so the worktree is still the one opened last.
    const file = await settingsFile({});
    const store = await repositoryWithWorktrees(file);
    await store.touchRepository(worktree('review', 'C:\\repos\\app-trees\\review'));
    expect(store.activeRepositoryId).toBe('review');

    const recents = await store.forgetWorktreePath('C:\\repos\\app-trees\\review', 'spike');

    expect(recents.map((item) => item.id).sort()).toEqual(['main', 'other', 'spike']);
    expect(store.activeRepositoryId).toBe('main');
    expect(JSON.parse(await readFile(file, 'utf8'))).toMatchObject({ activeRepositoryId: 'main' });
  });

  it('falls back to the worktree the removal was asked from when the main one is not saved', async () => {
    const store = new SettingsStore(await settingsFile({}));
    await store.load();
    await store.touchRepository(worktree('spike', 'C:\\repos\\app-trees\\spike'));
    await store.touchRepository(worktree('review', 'C:\\repos\\app-trees\\review'));

    await store.forgetWorktreePath('C:\\repos\\app-trees\\review', 'spike');

    expect(store.activeRepositoryId).toBe('spike');
  });
});

describe('SettingsStore Files tree state', () => {
  const repositoryId = '0123456789abcdef';

  it('migrates absent or corrupt tree state without resetting sibling settings', async () => {
    const absent = new SettingsStore(await settingsFile({ preferences: { theme: 'dark', diffView: 'split', wrapLines: true, sidebarWidth: 420, showDotEnvFiles: false, uiZoom: 110 } }));
    const corrupt = new SettingsStore(await settingsFile({ filesTreeStates: 'bad', preferences: { theme: 'dark', diffView: 'split', wrapLines: true, sidebarWidth: 420, showDotEnvFiles: false, uiZoom: 110 } }));
    await Promise.all([absent.load(), corrupt.load()]);
    expect(absent.filesTreeStates).toEqual([]);
    expect(corrupt.filesTreeStates).toEqual([]);
    expect(corrupt.preferences).toMatchObject({ theme: 'dark', diffView: 'split', wrapLines: true, sidebarWidth: 420 });
  });

  it('flushes pending state immediately and returns isolated clones', async () => {
    const file = await settingsFile({});
    const store = new SettingsStore(file);
    await store.load();
    store.setFilesTreeExpandedPaths(repositoryId, ['src']);
    await store.flush();
    const clone = store.filesTreeStates;
    clone[0]!.expandedPaths.push('mutated');
    expect(store.filesTreeStates[0]?.expandedPaths).toEqual(['src']);
    expect(JSON.parse(await readFile(file, 'utf8')).filesTreeStates[0].expandedPaths).toEqual(['src']);
  });

  it('absorbs pending tree state into an immediate preference save and removes empty records', async () => {
    const file = await settingsFile({});
    const store = new SettingsStore(file);
    await store.load();
    store.setFilesTreeExpandedPaths(repositoryId, ['src']);
    await store.setPreferences({ wrapLines: true });
    let persisted = JSON.parse(await readFile(file, 'utf8'));
    expect(persisted.filesTreeStates[0].expandedPaths).toEqual(['src']);
    store.setFilesTreeExpandedPaths(repositoryId, []);
    await store.flush();
    persisted = JSON.parse(await readFile(file, 'utf8'));
    expect(persisted.filesTreeStates).toEqual([]);
  });
});

describe('SettingsStore open files state', () => {
  const repositoryId = '0123456789abcdef';
  const tabs = [{ path: 'src/b.ts', pinned: true }, { path: 'src/a.ts', pinned: false }];

  it('migrates absent or corrupt open files state without resetting sibling settings', async () => {
    const absent = new SettingsStore(await settingsFile({}));
    const corrupt = new SettingsStore(await settingsFile({ openFilesStates: 'bad', preferences: { theme: 'dark', diffView: 'split', wrapLines: true, sidebarWidth: 420, showDotEnvFiles: false, uiZoom: 110 } }));
    await Promise.all([absent.load(), corrupt.load()]);
    expect(absent.openFilesStates).toEqual([]);
    expect(corrupt.openFilesStates).toEqual([]);
    expect(corrupt.preferences).toMatchObject({ theme: 'dark', diffView: 'split', wrapLines: true, sidebarWidth: 420 });
  });

  it('drops malformed stored records instead of restoring them', async () => {
    const store = new SettingsStore(await settingsFile({
      openFilesStates: [
        { repositoryId: 'nope', tabs, activePath: 'src/a.ts', previewPath: null, updatedAt: '2026-01-01T00:00:00.000Z' },
        { repositoryId, tabs: [{ path: '../escape.ts', pinned: false }], activePath: null, previewPath: null, updatedAt: '2026-01-01T00:00:00.000Z' },
      ],
    }));
    await store.load();
    expect(store.openFilesStates).toEqual([]);
  });

  it('preserves hand-chosen tab order through a save and reload', async () => {
    const file = await settingsFile({});
    const store = new SettingsStore(file);
    await store.load();
    store.setOpenFilesState(repositoryId, tabs, 'src/a.ts', 'src/a.ts');
    await store.flush();

    const reloaded = new SettingsStore(file);
    await reloaded.load();
    expect(reloaded.openFilesStates[0]?.tabs.map((tab) => tab.path)).toEqual(['src/b.ts', 'src/a.ts']);
    expect(reloaded.openFilesStates[0]?.activePath).toBe('src/a.ts');
    expect(reloaded.openFilesStates[0]?.previewPath).toBe('src/a.ts');
  });

  it('coalesces updates until the debounce and never stores draft text', async () => {
    vi.useFakeTimers();
    const file = await settingsFile({});
    const store = new SettingsStore(file);
    await store.load();
    store.setOpenFilesState(repositoryId, [{ path: 'src/a.ts', pinned: false }], 'src/a.ts', 'src/a.ts');
    store.setOpenFilesState(repositoryId, tabs, 'src/b.ts', null);
    await vi.advanceTimersByTimeAsync(749);
    expect(JSON.parse(await readFile(file, 'utf8')).openFilesStates ?? []).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    await store.flush();
    const persisted = JSON.parse(await readFile(file, 'utf8'));
    expect(persisted.openFilesStates[0].activePath).toBe('src/b.ts');
    expect(JSON.stringify(persisted)).not.toContain('content');
  });

  it('flushes both background channels together and returns isolated clones', async () => {
    const file = await settingsFile({});
    const store = new SettingsStore(file);
    await store.load();
    store.setFilesTreeExpandedPaths(repositoryId, ['src']);
    store.setOpenFilesState(repositoryId, tabs, 'src/a.ts', null);
    await store.flush();

    const persisted = JSON.parse(await readFile(file, 'utf8'));
    expect(persisted.filesTreeStates[0].expandedPaths).toEqual(['src']);
    expect(persisted.openFilesStates[0].tabs).toHaveLength(2);

    const clone = store.openFilesStates;
    clone[0]!.tabs.push({ path: 'mutated.ts', pinned: false });
    expect(store.openFilesStates[0]?.tabs).toHaveLength(2);
  });

  it('removes the state of a forgotten worktree', async () => {
    const file = await settingsFile({});
    const store = new SettingsStore(file);
    await store.load();
    await store.touchRepository(worktree('1111111111111111', 'C:\\repos\\app'));
    await store.touchRepository(worktree('2222222222222222', 'C:\\repos\\app-feature'));
    store.setOpenFilesState('1111111111111111', tabs, 'src/a.ts', null);
    await store.flush();
    expect(store.openFilesStates).toHaveLength(1);

    await store.forgetWorktreePath('C:\\repos\\app');
    expect(store.openFilesStates).toEqual([]);
    expect(JSON.parse(await readFile(file, 'utf8')).openFilesStates).toEqual([]);
  });
});

function repository(id: string) {
  return { id, name: id, repositoryName: id, path: `C:\\repos\\${id}`, commonDir: `C:\\repos\\${id}\\.git` };
}

/** Linked worktrees differ by path but share the repository's common dir. */
function worktree(id: string, worktreePath: string) {
  return { id, name: id, repositoryName: 'app', path: worktreePath, commonDir: 'C:\\repos\\app\\.git' };
}

async function settingsFile(value: object): Promise<string> {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'opentig-settings-'));
  directories.push(directory);
  const file = path.join(directory, 'settings.json');
  await writeFile(file, JSON.stringify(value));
  return file;
}

describe('CLI executable preferences', () => {
  it.each([false, true])('discards the retired environment preference (%s) when loading and saving', async (aiShellEnvironment) => {
    const file = await settingsFile({ preferences: { aiShellEnvironment } });
    const store = new SettingsStore(file);
    await store.load();
    expect(store.preferences).not.toHaveProperty('aiShellEnvironment');
    // An older browser may still send the removed preference.
    await store.setPreferences({ theme: 'dark', aiShellEnvironment } as Parameters<SettingsStore['setPreferences']>[0]);
    expect(store.preferences.theme).toBe('dark');
    expect(store.preferences).not.toHaveProperty('aiShellEnvironment');
    const persisted = JSON.parse(await readFile(file, 'utf8'));
    expect(persisted.preferences).not.toHaveProperty('aiShellEnvironment');
    const restarted = new SettingsStore(file);
    await restarted.load();
    expect(restarted.preferences).not.toHaveProperty('aiShellEnvironment');
  });

  it('migrates old settings, saves per-provider overrides and resets them across restarts', async () => {
    const file = await settingsFile({}); const store = new SettingsStore(file); await store.load();
    expect(store.preferences).toMatchObject({ aiExecutablePaths: {} });
    const executable = path.join(path.dirname(file), 'tools with spaces', 'opencode');
    await store.setPreferences({ aiExecutablePaths: { opencode: executable } });
    const next = new SettingsStore(file); await next.load();
    expect(next.preferences).toMatchObject({ aiExecutablePaths: { opencode: executable } });
    next.preferences.aiExecutablePaths.opencode = 'changed externally';
    expect(next.preferences.aiExecutablePaths.opencode).toBe(executable);
    await next.setPreferences({ aiExecutablePaths: { opencode: '' } });
    const reset = new SettingsStore(file); await reset.load(); expect(reset.preferences.aiExecutablePaths).toEqual({});
  });
  it.each(['relative/bin', 'opencode --flag', '/absolute\ncommand', 'x'.repeat(4097)])('rejects invalid paths on writes without altering saved preferences', async (value) => {
    const file = await settingsFile({}); const store = new SettingsStore(file); await store.load();
    await expect(store.setPreferences({ aiExecutablePaths: { opencode: value } })).rejects.toMatchObject({ detail: { code: 'INVALID_ARGUMENT' } });
    expect(store.preferences.aiExecutablePaths).toEqual({});
  });
});

it('repairs repository AI opt-ins and carries their scope through relocation and forget', async () => {
  const file = await settingsFile({ repositoryAiInstructions: { '/fixture/Sample/.git': true, '/fixture/other/.git': 'true', relative: true } });
  const store = new SettingsStore(file); await store.load();
  expect(store.repositoryAiInstructionsEnabled('/fixture/Sample/.git')).toBe(true);
  expect(store.repositoryAiInstructionsEnabled('/fixture/other/.git')).toBe(false);
  expect(store.repositoryAiInstructionsEnabled('relative')).toBe(false);
  if (process.platform !== 'win32') expect(store.repositoryAiInstructionsEnabled('/fixture/sample/.git')).toBe(false);
  const previous = { id: 'repo', name: 'Sample', repositoryName: 'Sample', path: '/fixture/Sample', commonDir: '/fixture/Sample/.git' };
  await store.touchRepository(previous);
  await store.relocateRepository('repo', { ...previous, id: 'moved', path: '/fixture/moved', commonDir: '/fixture/moved/.git' });
  expect(store.repositoryAiInstructionsEnabled(previous.commonDir)).toBe(false);
  expect(store.repositoryAiInstructionsEnabled('/fixture/moved/.git')).toBe(true);
  await store.forgetRepository('/fixture/moved/.git');
  expect(store.repositoryAiInstructionsEnabled('/fixture/moved/.git')).toBe(false);
});

it('migrates earlier account choices: unpinned and shared-default repositories follow the default, Git modes disappear', async () => {
  const file = await settingsFile({ githubSuggestedLogin: 'bob', githubAccounts: {
    '/fixture/auto/.git': { mode: 'auto' },
    '/fixture/shared/.git': { mode: 'account', host: 'github.com', login: 'alice', gitMode: 'managed', useGlobalDefault: true },
    '/fixture/pinned/.git': { mode: 'account', host: 'github.com', login: 'carol', gitMode: 'external' },
  } });
  const store = new SettingsStore(file); await store.load();
  expect(store.githubDefaultLogin).toBe('bob');
  expect(store.githubAccount('/fixture/auto/.git')).toEqual({ mode: 'default' });
  expect(store.githubAccount('/fixture/shared/.git')).toEqual({ mode: 'default' });
  expect(store.githubAccount('/fixture/pinned/.git')).toEqual({ mode: 'account', host: 'github.com', login: 'carol' });
});

it('keeps the account of each organization whatever its case, and repairs what it reads', async () => {
  const file = await settingsFile({ githubOrganizationAccounts: { acme: { owner: 'Acme', login: 'alice' }, bad: { owner: 'not/valid', login: 'alice' }, empty: null } });
  const store = new SettingsStore(file); await store.load();
  expect(store.githubOrganizationAccounts).toEqual([{ owner: 'Acme', login: 'alice' }]);
  await store.setGitHubOrganizationAccount('ACME', 'bob');
  await store.setGitHubOrganizationAccount('other', 'alice');
  await store.setGitHubOrganizationAccount('Other', null);
  await expect(store.setGitHubOrganizationAccount('a/b', 'bob')).rejects.toThrow('Invalid');
  const restarted = new SettingsStore(file); await restarted.load();
  expect(restarted.githubOrganizationAccounts).toEqual([{ owner: 'ACME', login: 'bob' }]);
});

it('keeps an existing default over the former suggestion', async () => {
  const store = new SettingsStore(await settingsFile({ githubDefaultLogin: 'alice', githubSuggestedLogin: 'bob' })); await store.load();
  expect(store.githubDefaultLogin).toBe('alice');
});

it('persists repository accounts and lists each repository once', async () => {
  const file = await settingsFile({ githubDefaultLogin: 'alice' });
  const store = new SettingsStore(file); await store.load();
  const root = path.dirname(file);
  const repository = (name: string) => ({ id: name, name, repositoryName: name, path: path.join(root, name), commonDir: path.join(root, name, '.git') });
  for (const name of ['follows', 'pinned', 'detected', 'git']) await store.touchRepository(repository(name));
  await store.touchRepository({ ...repository('follows'), id: 'worktree', path: path.join(root, 'worktree') });
  await store.setGitHubAccount(repository('pinned').commonDir, { mode: 'account', host: 'github.com', login: 'carol' });
  await store.setGitHubAccount(repository('detected').commonDir, { mode: 'account', host: 'github.com', login: 'dave', detected: true });
  await store.setGitHubAccount(repository('git').commonDir, { mode: 'git' });
  const restarted = new SettingsStore(file); await restarted.load();
  expect(restarted.githubAccount(repository('pinned').commonDir)).toEqual({ mode: 'account', host: 'github.com', login: 'carol' });
  // Worktrees count as one repository.
  expect(restarted.githubRepositories.map(({ id }) => id)).toEqual(['follows', 'pinned', 'detected', 'git']);
  await restarted.setGitHubAccount(repository('pinned').commonDir, { mode: 'default' });
  expect(restarted.githubAccount(repository('pinned').commonDir)).toEqual({ mode: 'default' });
});
