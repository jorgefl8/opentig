import { execFile } from 'node:child_process';
import { open, readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';

/**
 * What coding agents write about their own sessions, which says where one works
 * when its process can't: on Windows, whose processes don't tell their working
 * directory, and for Codex, which apps run as one shared server for every folder.
 * None of these files is a documented format. One that can't be read as expected
 * is left out, and its agent goes unmarked.
 */

export interface AgentHomes {
  home: string;
  env?: Record<string, string | undefined>;
}

export interface ClaudeSession { pid: number; cwd: string }

/** How long a Codex turn that writes nothing still counts as working; one that crashed never says it ended. */
export const CODEX_ACTIVE_MS = 10 * 60_000;
/** A session stays in the folder of the day it began, so older days are looked through too. */
const CODEX_SESSION_DAYS = 14;
/** The folder comes before the instructions in a session's first line, which can be long. */
const CODEX_HEAD_BYTES = 16 * 1024;
/** A turn's end is among a session's last lines. */
const CODEX_TAIL_BYTES = 64 * 1024;
const MAX_SESSION_BYTES = 256 * 1024;

/** Claude Code keeps `sessions/<pid>.json` for each running session; one that crashed leaves its file behind. */
export async function claudeSessions(homes: AgentHomes): Promise<ClaudeSession[]> {
  const found = await Promise.all((await agentHomes('.claude', homes.env?.CLAUDE_CONFIG_DIR, homes.home)).map(async (home) => {
    const folder = path.join(home, 'sessions');
    const files = (await names(folder)).filter((name) => /^\d+\.json$/.test(name));
    return Promise.all(files.map(async (name): Promise<ClaudeSession | null> => {
      try {
        const file = path.join(folder, name);
        if ((await stat(file)).size > MAX_SESSION_BYTES) return null;
        const { pid, cwd } = JSON.parse(await readFile(file, 'utf8')) as { pid?: unknown; cwd?: unknown };
        return pid === Number.parseInt(name, 10) && typeof cwd === 'string' && path.isAbsolute(cwd) ? { pid, cwd } : null;
      } catch { return null; }
    }));
  }));
  return found.flat().filter((session): session is ClaudeSession => session !== null);
}

/** The folders of Codex sessions in the middle of a turn, whichever program runs them. */
export async function activeCodexFolders(homes: AgentHomes, now: number, known: Map<string, string>): Promise<string[]> {
  const folders = new Set<string>();
  const days = Array.from({ length: CODEX_SESSION_DAYS }, (_, index) => {
    const day = new Date(now);
    day.setDate(day.getDate() - index);
    return path.join(String(day.getFullYear()), String(day.getMonth() + 1).padStart(2, '0'), String(day.getDate()).padStart(2, '0'));
  });
  const active = new Set<string>();
  await Promise.all((await agentHomes('.codex', homes.env?.CODEX_HOME, homes.home)).flatMap((home) => days.map(async (day) => {
    const folder = path.join(home, 'sessions', day);
    await Promise.all((await names(folder)).filter((name) => name.endsWith('.jsonl')).map(async (name) => {
      try {
        const file = path.join(folder, name);
        if (now - (await stat(file)).mtimeMs > CODEX_ACTIVE_MS) return;
        const cwd = known.get(file) ?? await codexSessionFolder(file);
        if (!cwd) return;
        active.add(file);
        known.set(file, cwd);
        if (!await codexTurnEnded(file)) folders.add(cwd);
      } catch { /* The file went away or can't be read. */ }
    }));
  })));
  for (const file of known.keys()) if (!active.has(file)) known.delete(file);
  return [...folders];
}

async function codexTurnEnded(file: string): Promise<boolean> {
  const handle = await open(file);
  try {
    const { size } = await handle.stat();
    const length = Math.min(size, CODEX_TAIL_BYTES);
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(length), 0, length, size - length);
    const last = buffer.toString('utf8', 0, bytesRead).split('\n')
      .map((line) => /"type"\s*:\s*"event_msg"\s*,\s*"payload"\s*:\s*\{\s*"type"\s*:\s*"(task_started|task_complete|turn_aborted)"/.exec(line)?.[1])
      .filter(Boolean).pop();
    return last === 'task_complete' || last === 'turn_aborted';
  } finally { await handle.close(); }
}

async function codexSessionFolder(file: string): Promise<string | null> {
  const handle = await open(file);
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(CODEX_HEAD_BYTES), 0, CODEX_HEAD_BYTES, 0);
    const head = buffer.toString('utf8', 0, bytesRead).split('\n', 1)[0]!;
    const cwd = /"type"\s*:\s*"session_meta"/.test(head) ? /"cwd"\s*:\s*("(?:[^"\\]|\\.)*")/.exec(head)?.[1] : undefined;
    const value = cwd ? JSON.parse(cwd) as string : null;
    return value && path.isAbsolute(value) ? value : null;
  } finally { await handle.close(); }
}

/** An agent's data folder, others beside it such as `.claude-work`, which people keep for more accounts, and the one its variable names. */
export async function agentHomes(folder: string, configured: string | undefined, home: string): Promise<string[]> {
  const beside = (await names(home)).filter((name) => name === folder || name.startsWith(`${folder}-`)).map((name) => path.join(home, name));
  return [...new Set([...beside, ...(configured && path.isAbsolute(configured) ? [path.resolve(configured)] : [])])];
}

const names = (folder: string): Promise<string[]> => readdir(folder).catch(() => []);

/** The program each process runs, by process id, from Windows' `tasklist /FO CSV /NH`. */
export function parseTaskList(output: string): Map<number, string> {
  const programs = new Map<number, string>();
  for (const line of output.split(/\r?\n/)) {
    const match = /^"([^"]*)","(\d+)"/.exec(line);
    if (match) programs.set(Number(match[2]), match[1]!.toLowerCase());
  }
  return programs;
}

export function windowsPrograms(): Promise<Map<number, string>> {
  return new Promise((resolve, reject) => {
    execFile('tasklist', ['/FO', 'CSV', '/NH'], { timeout: 5_000, maxBuffer: 8 * 1024 * 1024, windowsHide: true },
      (error, stdout) => { if (error) reject(error); else resolve(parseTaskList(stdout)); });
  });
}

/** Where agents that make worktrees of their own keep them, inside the repository or in their data folder. */
const WORKTREE_FOLDERS: Array<{ name: string; folder: RegExp }> = [
  { name: 'Claude Code', folder: /\/\.claude\/worktrees\/[^/]/i },
  { name: 'Codex', folder: /\/\.codex(?:-[^/]+)?\/worktrees\/[^/]/i },
  { name: 'Gemini CLI', folder: /\/\.gemini\/worktrees\/[^/]/i },
  { name: 'Cursor Agent', folder: /\/\.cursor\/worktrees\/[^/]/i },
  { name: 'OpenCode', folder: /\/opencode\/worktree\/[^/]/i },
];

/** The agent whose own worktrees folder holds this one. */
export function worktreeCreator(worktreePath: string): string | null {
  const value = worktreePath.replace(/\\/g, '/');
  return WORKTREE_FOLDERS.find(({ folder }) => folder.test(value))?.name ?? null;
}
