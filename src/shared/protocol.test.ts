import { describe, expect, it } from 'vitest';
import { IPC, type OpenTigApi } from './contracts';
import { AI_SERVER_TIMEOUT_MS } from './ai-timeouts';
import type { OpenTigDesktopApi } from './desktop-api';
import {
  OPEN_TIG_SERVER_COMMANDS,
  clientCommandTimeoutMs,
  commandDefinition,
  type OpenTigServerCommandMap,
} from './protocol';
import type { OpenTigServerApi } from './server-api';

type Equal<Left, Right> =
  (<Value>() => Value extends Left ? 1 : 2) extends
  (<Value>() => Value extends Right ? 1 : 2) ? true : false;

type RendererDesktopSurface = {
  app: Pick<OpenTigDesktopApi['app'], 'setZoomFactor' | 'setTitleBarTheme'>;
  clipboard: OpenTigDesktopApi['clipboard'];
  repository: Pick<OpenTigApi['repository'], 'select' | 'selectRelocation' | 'revealEntry' | 'openFolder'>;
};
type SplitApi = OpenTigServerApi & RendererDesktopSurface;

// Compile-time proof checked by `tsc`; it has no runtime behavior to test.
const _TYPE_PROOF: readonly true[] = [
  true satisfies (OpenTigApi extends SplitApi ? true : false),
  true satisfies (SplitApi extends OpenTigApi ? true : false),
  true satisfies Equal<OpenTigServerCommandMap[typeof IPC.bootstrap]['args'], Parameters<OpenTigApi['app']['bootstrap']>>,
  true satisfies Equal<OpenTigServerCommandMap[typeof IPC.capabilities]['args'], []>,
  true satisfies Equal<OpenTigServerCommandMap[typeof IPC.repositoryOpenPath]['args'], [path: string]>,
  true satisfies Equal<OpenTigServerCommandMap[typeof IPC.repositoryRelocateRecent]['args'], [id: string, path: string]>,
  true satisfies Equal<
    OpenTigServerCommandMap[typeof IPC.repositoryPasteEntries]['args'],
    Parameters<OpenTigApi['repository']['pasteEntries']>
  >,
  true satisfies Equal<
    OpenTigServerCommandMap[typeof IPC.preferences]['args'],
    Parameters<OpenTigApi['app']['setPreferences']>
  >,
  true satisfies Equal<
    OpenTigServerCommandMap[typeof IPC.repositoryWriteFile]['result'],
    Awaited<ReturnType<OpenTigApi['repository']['writeFile']>>
  >,
];

describe('OpenTig server protocol ownership', () => {
  it('maps every remaining IPC command to the server transport', () => {
    const serverChannels = Object.values(OPEN_TIG_SERVER_COMMANDS).map((definition) => definition.command);

    expect(new Set(serverChannels).size).toBe(serverChannels.length);
    expect([...serverChannels].sort()).toEqual(Object.values(IPC).sort());
  });

  it('gives every server method stable execution metadata', () => {
    const definitions = Object.values(OPEN_TIG_SERVER_COMMANDS);

    expect(definitions.length).toBeGreaterThan(60);
    for (const definition of definitions) {
      expect(definition.operation.length).toBeGreaterThan(0);
      expect(Number.isSafeInteger(definition.maxRequestBytes)).toBe(true);
      expect(definition.maxRequestBytes).toBeGreaterThan(0);
      expect(Number.isSafeInteger(definition.timeoutMs)).toBe(true);
      expect(definition.timeoutMs).toBeGreaterThan(0);
    }
  });

  it('reserves long execution windows for AI generation commands', () => {
    expect(OPEN_TIG_SERVER_COMMANDS['ai.generateCommitMessage'].timeoutMs).toBe(AI_SERVER_TIMEOUT_MS);
    expect(OPEN_TIG_SERVER_COMMANDS['github.generateDraft'].timeoutMs).toBe(AI_SERVER_TIMEOUT_MS);
    expect(AI_SERVER_TIMEOUT_MS).toBeGreaterThan(OPEN_TIG_SERVER_COMMANDS['repository.getStatus'].timeoutMs);
  });

  it('gives slow Git and GitHub work a budget that outlasts its steps', () => {
    expect(OPEN_TIG_SERVER_COMMANDS['commits.create'].timeoutMs).toBeGreaterThan(120_000);
    expect(OPEN_TIG_SERVER_COMMANDS['refs.push'].timeoutMs).toBeGreaterThan(120_000);
    expect(OPEN_TIG_SERVER_COMMANDS['refs.fetch'].timeoutMs).toBeGreaterThan(120_000);
    expect(OPEN_TIG_SERVER_COMMANDS['refs.pull'].timeoutMs).toBeGreaterThan(660_000);
    expect(OPEN_TIG_SERVER_COMMANDS['refs.switchBranch'].timeoutMs).toBeGreaterThan(360_000);
    expect(OPEN_TIG_SERVER_COMMANDS['refs.removeWorktree'].timeoutMs).toBeGreaterThan(660_000);
    expect(OPEN_TIG_SERVER_COMMANDS['github.getPullRequestDiff'].timeoutMs).toBeGreaterThan(780_000);
  });

  it('makes every client wait outlast its server command', () => {
    for (const definition of Object.values(OPEN_TIG_SERVER_COMMANDS)) {
      expect(commandDefinition(definition.command)).toBe(definition);
      expect(clientCommandTimeoutMs(definition.command)).toBeGreaterThan(definition.timeoutMs);
    }
  });

  it('marks representative reads and writes correctly', () => {
    expect(OPEN_TIG_SERVER_COMMANDS['repository.getStatus'].mutation).toBe(false);
    expect(OPEN_TIG_SERVER_COMMANDS['app.capabilities'].mutation).toBe(false);
    expect(OPEN_TIG_SERVER_COMMANDS['repository.openPath'].mutation).toBe(true);
    expect(OPEN_TIG_SERVER_COMMANDS['repository.writeFile'].mutation).toBe(true);
    expect(OPEN_TIG_SERVER_COMMANDS['commits.list'].mutation).toBe(false);
    expect(OPEN_TIG_SERVER_COMMANDS['commits.create'].mutation).toBe(true);
    expect(OPEN_TIG_SERVER_COMMANDS['github.getPullRequest'].mutation).toBe(false);
    expect(OPEN_TIG_SERVER_COMMANDS['github.getPullRequestLiveState'].mutation).toBe(false);
    expect(OPEN_TIG_SERVER_COMMANDS['github.createPullRequest'].mutation).toBe(true);
  });

  it('reserves larger request budgets only for content-bearing mutations', () => {
    const normal = OPEN_TIG_SERVER_COMMANDS['repository.getStatus'].maxRequestBytes;
    const conflict = OPEN_TIG_SERVER_COMMANDS['index.updateConflict'].maxRequestBytes;
    const writeFile = OPEN_TIG_SERVER_COMMANDS['repository.writeFile'].maxRequestBytes;

    expect(conflict).toBeGreaterThan(normal);
    expect(writeFile).toBeGreaterThan(conflict);
  });
});
