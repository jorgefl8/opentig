import { mkdir, mkdtemp, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { CODEX_ACTIVE_MS, parseTaskList, worktreeCreator } from './AgentSessions';
import { WorktreeAgentsDetector, type WorktreeAgentsOptions } from './WorktreeAgents';
import { startIdleProcess } from './test-support/fake-agent';

const folders: string[] = [];
afterEach(() => Promise.all(folders.splice(0).map((folder) => rm(folder, { recursive: true, force: true }))));

async function setup() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'opentig-sessions-'));
  folders.push(root);
  const home = path.join(root, 'home');
  const repository = path.join(root, 'repo');
  await mkdir(home);
  await mkdir(repository);
  // Processes can't be listed with their folder, as on Windows.
  const find = async (options: WorktreeAgentsOptions = {}) =>
    (await new WorktreeAgentsDetector({ platform: 'linux', scan: async () => null, homes: { home }, ...options }).find([{ path: repository, locked: null }]))
      .flatMap((entry) => entry.agents);
  return { root, home, repository, find };
}

async function claudeSession(claudeHome: string, pid: number, cwd: string) {
  await mkdir(path.join(claudeHome, 'sessions'), { recursive: true });
  await writeFile(path.join(claudeHome, 'sessions', `${pid}.json`), JSON.stringify({ pid, cwd, status: 'busy' }));
}

/** `events` are the types of the session's turn events, in order. */
async function codexSession(codexHome: string, cwd: string, events: string[], age = 0) {
  const now = new Date();
  const day = path.join(codexHome, 'sessions', String(now.getFullYear()), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0'));
  await mkdir(day, { recursive: true });
  const file = path.join(day, 'rollout-1.jsonl');
  const line = (type: string, payload: object) => JSON.stringify({ timestamp: now.toISOString(), type, payload });
  // The first line carries the instructions, longer than what is read of it.
  await writeFile(file, `${[line('session_meta', { id: '1', cwd, instructions: 'x'.repeat(40_000) }), ...events.map((type) => line('event_msg', { type }))].join('\n')}\n`);
  const written = new Date(now.getTime() - age);
  await utimes(file, written, written);
}

describe('Claude Code sessions', () => {
  it('marks the folder of a running session, also from a second data folder', async () => {
    const { home, repository, find } = await setup();
    const agent = await startIdleProcess();
    await claudeSession(path.join(home, '.claude-work'), agent.pid, repository);

    expect(await find()).toEqual(['Claude Code']);
    await agent.stop();
    expect(await find()).toEqual([]);
  });

  it('finds a session begun through a link to the folder', async () => {
    const { root, home, repository, find } = await setup();
    const agent = await startIdleProcess();
    const link = path.join(root, 'link');
    await symlink(repository, link, 'junction');
    await claudeSession(path.join(home, '.claude'), agent.pid, link);

    expect(await find()).toEqual(['Claude Code']);
  });

  it('ignores a session file whose process id now belongs to another program', async () => {
    const { home, repository, find } = await setup();
    const other = await startIdleProcess();
    await claudeSession(path.join(home, '.claude'), other.pid, repository);

    expect(await find({ scan: async () => [] })).toEqual([]);
    expect(await find({ platform: 'win32', programs: async () => new Map([[other.pid, 'notepad.exe']]) })).toEqual([]);
    expect(await find({ platform: 'win32', programs: async () => new Map([[other.pid, 'claude.exe']]) })).toEqual(['Claude Code']);
  });

  it('skips files it does not understand without losing the others', async () => {
    const { home, repository, find } = await setup();
    const agent = await startIdleProcess();
    await claudeSession(path.join(home, '.claude'), agent.pid, repository);
    await writeFile(path.join(home, '.claude', 'sessions', '1.json'), '{"pid":');
    await writeFile(path.join(home, '.claude', 'sessions', '2.json'), 'null');

    expect(await find()).toEqual(['Claude Code']);
  });
});

describe('Codex sessions', () => {
  it('marks the folder from the start of a turn until it ends', async () => {
    const { home, repository, find } = await setup();
    const codexHome = path.join(home, '.codex');
    await codexSession(codexHome, repository, ['task_started', 'task_complete', 'task_started', 'token_count']);
    expect(await find()).toEqual(['Codex']);

    await codexSession(codexHome, repository, ['task_started', 'token_count', 'task_complete']);
    expect(await find()).toEqual([]);
    await codexSession(codexHome, repository, ['task_started', 'turn_aborted']);
    expect(await find()).toEqual([]);
  });

  it('drops a turn that stopped writing without ending', async () => {
    const { home, repository, find } = await setup();
    await codexSession(path.join(home, '.codex'), repository, ['task_started'], CODEX_ACTIVE_MS + 60_000);

    expect(await find()).toEqual([]);
  });
});

describe('worktreeCreator', () => {
  it.each([
    ['/home/me/repo/.claude/worktrees/task', 'Claude Code'],
    ['C:\\Users\\me\\.codex\\worktrees\\a1b2\\repo', 'Codex'],
    ['/home/me/repo/.gemini/worktrees/task', 'Gemini CLI'],
    ['/home/me/.cursor/worktrees/repo/task', 'Cursor Agent'],
    ['/home/me/.local/share/opencode/worktree/a1b2/task', 'OpenCode'],
    ['/home/me/worktrees/claude', null],
    ['/home/me/.claude/worktrees', null],
  ])('%s → %s', (worktreePath, creator) => {
    expect(worktreeCreator(worktreePath)).toBe(creator);
  });
});

describe('parseTaskList', () => {
  it('reads programs with commas and dots in their memory column', () => {
    expect(parseTaskList('"claude.exe","4242","Console","1","412,340 K"\r\n"Code, Insiders.exe","7","Console","1","9.120 K"\r\n'))
      .toEqual(new Map([[4242, 'claude.exe'], [7, 'code, insiders.exe']]));
  });
});
