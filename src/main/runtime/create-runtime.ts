import { AiAccounts } from '../ai/AiAccounts';
import { RepositoryAiInstructions } from '../ai/RepositoryAiInstructions';
import type { OpenTigPlatform, OpenTigRuntimeMode } from '../../shared/contracts';
import path from 'node:path';
import { aiSetupKey } from '../../shared/ai-status';
import { CliProcessRunner } from '../ai/CliProcessRunner';
import { CliResolver } from '../ai/CliResolver';
import { CommitMessageService } from '../ai/CommitMessageService';
import { PullRequestDraftService } from '../ai/PullRequestDraftService';
import { ClaudeProvider } from '../ai/providers/ClaudeProvider';
import { CodexProvider } from '../ai/providers/CodexProvider';
import { GrokProvider } from '../ai/providers/GrokProvider';
import { OpenCodeProvider } from '../ai/providers/OpenCodeProvider';
import { FileImports } from '../files/FileImports';
import { FileOperationHistory } from '../files/FileOperationHistory';
import { FileService } from '../files/FileService';
import { RepositoryWatchPool } from '../files/RepositoryWatchPool';
import { ClientRepositories } from './ClientRepositories';
import { RepositoryGitAccess } from '../git/RepositoryGitAccess';
import { GitProcess } from '../git/GitProcess';
import { GitRepositoryOperations } from '../git/GitRepositoryOperations';
import { RepositoryService } from '../git/RepositoryService';
import { SearchService } from '../git/SearchService';
import { GitHubAccountsService } from '../github/GitHubAccountsService';
import { GitHubStatusStore } from '../persistence/GitHubStatusStore';
import { GitHubSignIn } from '../github/GitHubSignIn';
import { GitHubService } from '../github/GitHubService';
import { GitHubReadCache } from '../github/GitHubReadCache';
import { RepositorySnapshotStore } from '../persistence/RepositorySnapshotStore';
import { AiLogStore } from '../persistence/AiLogStore';
import { AiStatusStore } from '../persistence/AiStatusStore';
import { ProblemsLogStore, problemsLogPathFromSettings, recordProblemSafely } from '../persistence/ProblemsLogStore';
import { SettingsStore } from '../persistence/SettingsStore';
import { SystemTrash, type TrashAdapter } from '../platform/SystemTrash';
import { OpenTigRuntime, type OpenTigRuntimeEventSink } from './OpenTigRuntime';

export interface CreateOpenTigRuntimeOptions {
  defaultDoubleControlShortcutEnabled?: boolean;
  settingsPath: string;
  aiLogPath: string;
  runtimeMode: OpenTigRuntimeMode;
  platform: OpenTigPlatform;
  trash?: TrashAdapter;
  onEvent: OpenTigRuntimeEventSink;
  /** The server's log, for problems no client asked about, such as a repository watch that failed. */
  logger?: (level: 'info' | 'warn' | 'error', message: string) => void;
}

export async function createOpenTigRuntime(
  options: CreateOpenTigRuntimeOptions,
): Promise<OpenTigRuntime> {
  const problems = new ProblemsLogStore(problemsLogPathFromSettings(options.settingsPath));
  await problems.load();
  const settings = new SettingsStore(options.settingsPath, (kind) => {
    recordProblemSafely(problems, {
      source: 'persistence',
      operation: 'settings-load',
      code: kind === 'backup' ? 'JSON_PARSE' : 'SETTINGS_RESET',
      message: kind === 'backup'
        ? 'Settings were restored from the last known-good backup.'
        : 'Settings could not be parsed and were reset to defaults.',
    });
  }, options.defaultDoubleControlShortcutEnabled ?? true);
  await settings.load();
  const git = new GitProcess();
  const repositories = new RepositoryService(git, settings);
  const files = new FileService(git, repositories);
  const trash = options.trash ?? new SystemTrash();
  const fileHistory = new FileOperationHistory(files, trash);
  const imports = new FileImports(files, repositories, fileHistory, trash);
  const search = new SearchService(git, repositories, files, fileHistory);
  const operations = new GitRepositoryOperations(git, repositories, files);
  const cliResolver = new CliResolver(undefined, () => settings.preferences);
  const cliRunner = new CliProcessRunner();
  const providers = [
    new CodexProvider(cliResolver, cliRunner),
    new ClaudeProvider(cliResolver, cliRunner),
    new OpenCodeProvider(cliResolver, cliRunner),
    new GrokProvider(cliResolver, cliRunner),
  ];
  const aiLog = new AiLogStore(options.aiLogPath);
  await aiLog.load();
  const aiInstructions = new RepositoryAiInstructions(repositories, settings);
  const ai = new CommitMessageService(operations, providers, aiLog, () => cliResolver.invalidate(), {
    store: new AiStatusStore(path.join(path.dirname(options.settingsPath), 'ai-statuses.json')),
    key: () => aiSetupKey(settings.preferences),
  }, aiInstructions);
  const aiAccounts = new AiAccounts(cliResolver, cliRunner, () => settings.preferences, () => ai.invalidateStatuses());
  const prDrafts = new PullRequestDraftService(operations, providers, aiLog, aiInstructions);
  let runtime: OpenTigRuntime | null = null;
  const githubAccounts = new GitHubAccountsService(cliResolver, cliRunner, git, settings,
    new GitHubStatusStore(path.join(path.dirname(options.settingsPath), 'github-status.json')),
    (repository, defaultOnly, detected) => runtime?.publishGitHubAccountsChange(repository?.commonDir, defaultOnly, detected));
  // Known before the first read, which an address that names an account depends on.
  await githubAccounts.ready();
  const gitAccess = new RepositoryGitAccess(git, repositories, githubAccounts, cliRunner);
  gitAccess.install();
  operations.access = gitAccess;
  // Beside the settings, so each profile keeps its own; see docs/security-and-privacy.md.
  const github = new GitHubService(cliResolver, cliRunner, git, repositories, githubAccounts,
    new GitHubReadCache(path.join(path.dirname(options.settingsPath), 'github-cache.json')));
  github.gitAccess = gitAccess;
  const events = {
    aiInstructionsChanged: (commonDir: string) => runtime?.publishAiInstructionsChange(commonDir),
    repositoryChanged: (repositoryId: string, scope: Parameters<OpenTigRuntime['publishRepositoryChange']>[1]) => {
      runtime?.publishRepositoryChange(repositoryId, scope);
    },
  };
  const watcher = new RepositoryWatchPool(
    events.repositoryChanged,
    () => git.hasActiveProcess(),
    {
      platform: process.platform,
      ...(options.logger ? { logger: options.logger } : {}),
      onState: (repositoryId, state, watchId, paused) => runtime?.publishRepositoryWatch(repositoryId, state, watchId, paused),
      // Folders Git ignores entirely, which Linux does not watch. Large outputs are cut off: watching more is safe.
      listIgnoredDirectories: async (repository) => {
        const output = await git.run(repository.path, ['ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--directory', '--no-empty-directory'], {
          operation: 'watch-ignored', readOnly: true, maxOutputBytes: 8 * 1024 * 1024,
        });
        return output.stdout.toString('utf8').split('\0').filter((entry) => entry.endsWith('/'));
      },
    },
  );
  const clients = new ClientRepositories(watcher, (event, connectionIds) => runtime?.publishTo(event, connectionIds));
  runtime = new OpenTigRuntime({
    runtimeMode: options.runtimeMode,
    platform: options.platform,
    settings,
    git,
    repositories,
    files,
    trash,
    fileHistory,
    imports,
    search,
    operations,
    watcher,
    clients,
    ai,
    aiAccounts,
    githubSignIn: new GitHubSignIn(githubAccounts, cliRunner),
    aiInstructions,
    cliRunner,
    aiLog,
    problems,
    github,
    // Beside the settings, so each profile keeps its own; see docs/security-and-privacy.md.
    snapshots: new RepositorySnapshotStore(path.join(path.dirname(options.settingsPath), 'repository-snapshots'), (id) => repositories.isKnown(id)),
    prDrafts,
    events,
  }, options.onEvent);
  return runtime;
}

export function normalizeRuntimePlatform(platform: NodeJS.Platform): OpenTigPlatform {
  return platform === 'win32' || platform === 'darwin' || platform === 'linux' ? platform : 'other';
}
