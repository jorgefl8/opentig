import type {
  OpenTigApi,
  Preferences,
  GhCliStatus,
} from "../../src/shared/contracts";
import { branchName, DemoRepository, repository, sampleDate, sampleNameWithOwner, upstreamName } from "./model";
import { currentBranch, sampleBranches } from "./branches.ts";
import { demoPulls } from "./pulls";
import { demoReleases } from "./releases";
import { demoActions } from "./actions";
import { findSearchMatches } from "../../src/shared/search";
import { OPEN_TIG_PROTOCOL_VERSION } from "../../src/shared/server-protocol";
import { sampleCommitMessage, sampleHarness, samplePullRequestDraft } from "./sample-ai.ts";

// The shared app recognizes this error type; the demo has no authentication transport.
export class ServerAuthenticationError extends Error {}
export class ServerDisconnectedError extends Error { closeCode?: number; }
export const UNCONFIRMED_RESULT_MESSAGE = '';
export const isConnectionLoss = (_reason: unknown) => false;
export const isUnconfirmedResult = (_reason: unknown) => false;
// Nothing waits in line here: the sample answers every request at once.
export const inBackground = <T>(start: () => T): T => start();
// Nor is anything left to cancel.
export const withSignal = <T>(_signal: AbortSignal, start: () => T): T => start();
export const model = new DemoRepository();
const unavailable = (what: string) => async (): Promise<never> => {
  throw new Error(`${what} needs an installed OpenTig instance. This demo simulates editing, staging, committing, pushing and pulling, and sample pull requests.`);
};
const disabled = unavailable("This action");
/** Methods the demo leaves out explain, for their area, that they need an installed instance. */
function group<T extends object>(methods: Partial<T>, what = "This action"): T {
  const explain = unavailable(what);
  return new Proxy(methods as T, {
    get(target, key) {
      return Reflect.get(target, key) ?? explain;
    },
  });
}
const listeners = new Set<
  Parameters<OpenTigApi["events"]["onRepositoryChanged"]>[0]
>();
const changed = () => {
  for (const listener of listeners) listener(repository.id, "unknown");
};
const noop = async () => {};
/**
 * GitHub answers a first read and a Refresh after a moment, so the placeholder rows and the turning
 * Refresh icon show as they do with a real repository. Later reads answer at once, as the app's cache does.
 */
const githubPause = () => new Promise((resolve) => setTimeout(resolve, 700));
const firstReads = new Set<string>();
async function fromGitHub<T>(list: string, fresh: boolean | undefined, read: () => T): Promise<T> {
  if (fresh || !firstReads.has(list)) {
    firstReads.add(list);
    await githubPause();
  }
  return read();
}
const githubStatus: GhCliStatus = {
  installed: true,
  availability: "ready",
  authStatus: "authenticated",
  checkedAt: sampleDate,
  message: "Sample pull requests",
};
let preferences: Preferences = {
  theme: "dark",
  diffView: "unified",
  changesLayout: "tree",
  wrapLines: true,
  sidebarWidth: 280,
  sidebarCollapsed: false,
  showDotEnvFiles: false,
  lineBlame: false,
  uiZoom: 100,
  uiFont: "plus-jakarta-sans",
  monoFont: "jetbrains-mono",
  commitMessageHarness: "codex",
  commitMessageModels: {},
  aiExecutablePaths: {},
  aiAccountHomes: {},
  shortcutOverrides: {},
  doubleControlShortcutEnabled: false,
  remoteFetchIntervalSeconds: 0,
};
const branch = () => currentBranch(model);
const localBranches = () => sampleBranches(model).filter((item) => !item.remote);
const worktree = () => ({
  path: repository.path,
  oid: model.commits[0]!.info.oid,
  branch: `refs/heads/${branchName}`,
  bare: false,
  detached: false,
  locked: null,
  prunable: null,
  main: true,
});
export const opentig: OpenTigApi = {
  app: {
    bootstrap: async () => ({
      activeRepository: repository,
      recentRepositories: [{ ...repository, lastOpenedAt: sampleDate }],
      repositoryProjects: [],
      filesTreeStates: [
        {
          repositoryId: repository.id,
          expandedPaths: ["src", "test"],
          updatedAt: sampleDate,
        },
      ],
      openFilesStates: [],
      preferences,
      performanceAutomation: false,
      // The sample answers the commands of these features as an installed server would.
      server: { protocolVersion: OPEN_TIG_PROTOCOL_VERSION, appVersion: 'demo', actionJobLogs: true, fileHistory: true, pullRequestFiles: true, commitAuthorAvatars: true, fileVersions: true, fastForwardPull: true },
    }),
    capabilities: async () => ({
      runtimeMode: "headless",
      platform: "other",
      systemTrash: false,
      nativePicker: false,
      // Copy, cut, and paste work on the sample files through an in-memory clipboard.
      fileClipboard: true,
      revealInFileManager: false,
      githubCli: githubStatus,
      aiProviders: [],
    }),
    setPreferences: async (patch) => {
      if (patch.remoteFetchIntervalSeconds) return disabled();
      preferences = { ...preferences, ...patch, remoteFetchIntervalSeconds: 0 };
      return preferences;
    },
    setFilesTreeExpandedPaths: noop,
    setOpenFilesState: noop,
    setZoomFactor: (factor) => {
      document.documentElement.style.zoom = String(factor);
    },
    setTitleBarTheme: noop,
    gitStatus: async () => ({ state: "ready", platform: "other", version: "2.47.0" }),
    setGlobalGitIdentity: disabled,
    completeOnboarding: async () => 1,
  },
  clipboard: { readFilePaths: async () => model.clipboardPaths(), readImagePng: async () => null },
  projects: group<OpenTigApi["projects"]>({}, "Organizing repositories into projects"),
  repository: group<OpenTigApi["repository"]>({
    getStatus: async () => model.status(),
    getFiles: async () => model.files(),
    getDirectoryEntries: async (_id, path) => model.directoryEntries(path),
    readFile: async (_id, path) => ({
      path,
      content: model.read(path),
      binary: false,
      tooLarge: false,
      size: model.read(path).length,
      mtimeMs: model.revision,
    }),
    // Line blame is not simulated.
    lineBlame: async () => ({ status: "untracked" }),
    createEntry: async (_id, directory, name, kind) => {
      const result = model.track(kind === "file" ? "Create file" : "Create folder", () => model.createEntry(directory, name, kind));
      if (result.status === "created") changed();
      return result;
    },
    renameEntry: async (_id, path, name) => {
      const result = model.track("Rename item", () => model.rename(path, name));
      if (result.status === "renamed") changed();
      return result;
    },
    deleteEntries: async (_id, paths) => {
      const deleted = model.track(paths.length === 1 ? "Delete item" : `Delete ${paths.length} items`, () => model.remove(paths));
      changed();
      return { deleted, recovery: "undo" };
    },
    copyEntries: async (_id, paths) => model.copy(paths),
    cutEntries: async (_id, paths) => model.cut(paths),
    pasteEntries: async (_id, directory, sources, cutTransferId) => {
      const result = model.track("Paste", () => model.paste(directory, sources, cutTransferId));
      if (result.status === "pasted") changed();
      return result;
    },
    moveEntries: async (_id, paths, directory) => {
      const result = model.track(paths.length === 1 ? "Move item" : `Move ${paths.length} items`, () => model.move(paths, directory));
      changed();
      return result;
    },
    moveEntry: async (_id, path, directory) => {
      const { moved, conflicts } = model.track("Move item", () => model.move([path], directory));
      changed();
      if (moved[0]) return { status: "moved", ...moved[0] };
      return conflicts.length ? { status: "conflict", path } : { status: "noop", path };
    },
    replaceSearch: async (_id, request) => {
      if (request.options.regex) throw new Error("Regular-expression search is not included in this demo. Try a text search.");
      const result = model.replace(request);
      if (result.status === "replaced") changed();
      return result;
    },
    getAbsolutePath: async (_id, path) => `${repository.path}/${path}`,
    writeFile: async (_id, path, content, expected) => {
      const result = model.write(path, content, expected);
      if (result.status === "saved") changed();
      return result;
    },
    // The real app finds assets/logo.svg the same way, so the sample repository shows its own icon.
    getFavicon: async () => {
      const logo = model.read("assets/logo.svg");
      return logo ? { mimeType: "image/svg+xml", dataUrl: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(logo)}` } : null;
    },
    fileHistoryState: async () => model.fileHistoryState(),
    snapshot: async () => null,
    undoFileOperation: async () => {
      const result = model.undoFileOperation("undo");
      changed();
      return result;
    },
    redoFileOperation: async () => {
      const result = model.undoFileOperation("redo");
      changed();
      return result;
    },
    openRecent: async () => repository,
    browseDirectories: async () => ({
      path: "/demo",
      parentPath: null,
      repository: null,
      locations: [{ name: "Sample repository", path: "/demo", kind: "home" }],
      directories: [
        {
          name: "launchpad",
          path: repository.path,
          repository: { branch: branchName },
        },
      ],
    }),
    search: async (_id, options) => {
      if (options.regex)
        throw new Error(
          "Regular-expression search is not included in this demo. Try a text search.",
        );
      const files = Object.entries(model.working)
        .map(([path, content]) => ({
          path,
          ignored: false,
          matches: findSearchMatches(content, options, 50).map((m) => ({
            line: m.line,
            column: m.column,
            length: m.end - m.start,
            text: content.split("\n")[m.line - 1]!.slice(0, 500),
          })),
        }))
        .filter((f) => f.matches.length);
      return {
        files,
        totalMatches: files.reduce((n, f) => n + f.matches.length, 0),
        ignoredMatches: 0,
        truncated: false,
      };
    },
  }, "Opening, cloning, and revealing files outside the sample"),
  diff: {
    get: async (request) => model.diff(request.path, request.kind),
    getCommit: async (_id, oid) => model.commitDiff(oid),
    getCommitFile: async (_id, oid, path) => model.commitDiff(oid, path),
    // The sample keeps its diffs as patches only, so each is highlighted from its patch.
    getFileVersions: async () => ({ status: "unavailable" }),
  },
  index: group<OpenTigApi["index"]>({
    stage: async (_id, paths) => {
      model.stage(paths);
      changed();
      return { ok: true };
    },
    unstage: async (_id, paths) => {
      model.unstage(paths);
      changed();
      return { ok: true };
    },
    stageAll: async () => {
      model.stage(model.status().changes.map((change) => change.path));
      changed();
      return { ok: true };
    },
    unstageAll: async () => {
      model.unstage(model.status().changes.map((change) => change.path));
      changed();
      return { ok: true };
    },
    discard: async (_id, paths) => {
      model.discard(paths);
      changed();
      return { ok: true };
    },
    // The sample compares contents, never sizes or times, so no file is listed without a difference to show:
    // its diffs never carry `emptyReason`, and there is nothing for a refresh to clear.
    refresh: async () => ({ ok: true }),
    prepareCommitGroup: async (input) => {
      model.prepareGroup(input.paths, input.expectedStagedPaths);
      changed();
      return { ok: true };
    },
  }, "Resolving conflicts"),
  commits: group<OpenTigApi["commits"]>({
    undoLatest: async (_id, expectedOid) => {
      const result = model.undoLatest(expectedOid);
      if (result.status === "success") changed();
      return result;
    },
    create: async (_id, message) => {
      const result = model.commit(message);
      changed();
      return result;
    },
    list: async () => ({
      commits: model.commits.map((c) => ({ ...c.info })),
      nextCursor: null,
      baseRef: "main",
    }),
    files: async (_id, oid) => model.commitFiles(oid),
    fileHistory: async (_id, path) => ({ path, entries: model.historyOfFile(path), nextCursor: null, limited: false }),
    recognize: async (_id, oid) => model.commits.some((commit) => commit.info.oid === oid),
    countAfter: async (_id, oid) => model.commitsAfter(oid),
    authorship: async () => ({
      author: { name: "OpenTig Demo", email: "demo@example.com" },
      committer: { name: "OpenTig Demo", email: "demo@example.com" },
      source: "local",
      editable: false,
      blockers: [],
      revision: "0".repeat(64),
    }),
  }, "Changing commit authorship"),
  refs: group<OpenTigApi["refs"]>({
    // Pushing is simulated, with no network access: the sample remote takes every local commit.
    pushContext: async (repositoryId) => ({
      id: `demo-push-${model.commits[0]!.info.oid}`,
      repositoryId,
      branch: branchName,
      oid: model.commits[0]!.info.oid,
      targetRef: `refs/heads/${branchName}`,
      remote: "origin",
      urls: ["https://github.com/opentig-demo/launchpad.git"],
      remotes: ["origin"],
      mode: "managed",
      login: "opentig-demo",
      hasUpstream: true,
    }),
    push: async () => {
      const result = model.push();
      changed();
      if (result.status === "behind") {
        // The pull request already has the teammate's commit, as it would on GitHub.
        demoPulls.branchPushed(model.remoteBranch());
        return {
          status: "diverged",
          ahead: result.ahead,
          behind: result.behind,
          upstream: upstreamName,
          incoming: result.incoming,
          // Git's own words are shown only for the push it refused, not for one OpenTig never sent.
          ...(result.refused ? { details: ` ! [rejected]        ${branchName} -> ${branchName} (fetch first)\nerror: failed to push some refs to 'https://github.com/opentig-demo/launchpad.git'` } : {}),
        };
      }
      demoPulls.branchPushed(model.remoteBranch());
      return result.commits ? { status: "success", commits: result.commits } : { status: "up-to-date" };
    },
    fetch: async () => ({ status: "success", ahead: model.ahead(), behind: model.behind() }),
    fetchBranches: async () => ({ status: "success", ahead: model.ahead(), behind: model.behind() }),
    // A pull puts the visitor's unpushed commits on top of the remote's, as the installed app does.
    // Pull all's fast-forward only goes ahead when nothing of the visitor's is in the way.
    pull: async (_id, options) => {
      if (options?.fastForwardOnly && model.behind() > 0) {
        if (model.ahead() > 0) return { status: "diverged", ahead: model.ahead(), behind: model.behind() };
        const inTheWay = model.changesInTheWayOfPull();
        if (inTheWay.length > 0) return { status: "blocked-local-changes", files: inTheWay };
      }
      const kept = model.status().changes.length > 0;
      const result = model.pull();
      if (!result) return { status: "up-to-date" };
      changed();
      if (options?.fastForwardOnly) return { status: "success", commits: result.commits, restoredLocalChanges: false, rebased: false, localCommits: 0, ...(kept ? { keptLocalChanges: true } : {}) };
      return { status: "success", commits: result.commits, restoredLocalChanges: result.restoredLocalChanges, rebased: result.localCommits > 0, localCommits: result.localCommits };
    },
    listBranches: async () => sampleBranches(model),
    listWorktrees: async () => [worktree()],
    localRefsSnapshot: async () => ({
      branches: localBranches(),
      worktrees: [{ ...worktree(), current: true }],
      remotes: [],
    }),
    branchDetails: async ({ fullName }) => {
      const details = localBranches().find((item) => item.fullName === fullName) ?? branch();
      return {
        ...details,
        // Deleting a branch needs an installed instance, so none is offered as safe to delete.
        deletion: details.current ? "current" : "unknown",
        comparisonKind: "none",
        comparisonBase: null,
        uniqueCommits: 0,
      };
    },
    worktreeDetails: async () => ({
      ...worktree(),
      current: true,
      available: true,
      stagedCount: model.status().stagedCount,
      unstagedCount: model.status().unstagedCount,
      untrackedCount: 0,
      conflictCount: 0,
      operation: null,
      readOnly: false,
      lastCommit: model.commits[0]!.info,
    }),
    switchBranch: async (_id, name) => {
      if (name !== branch().name && name !== branch().fullName) return unavailable("Switching branches")();
      return { status: "switched", movedChanges: false };
    },
    selectWorktree: async () => repository,
  }, "Managing branches, remotes, and worktrees"),
  ai: group<OpenTigApi["ai"]>({
    statuses: async () => [sampleHarness],
    repositoryInstructions: async () => ({ enabled: false, files: [] }),
    setRepositoryInstructions: async (_id, enabled) => ({ enabled, files: [] }),
    // A short pause, so the generating state is visible as it is with a real CLI.
    generateCommitMessage: async () => {
      await new Promise((resolve) => setTimeout(resolve, 900));
      return sampleCommitMessage(model.status().changes.filter((change) => change.staged).map((change) => change.path));
    },
    log: async () => [],
    clearLog: noop,
    cancelGeneration: noop,
  }),
  github: group<OpenTigApi["github"]>({
    status: async () => githubStatus,
    // Links into it open here; its GitHub pages explain they exist only in the demo.
    repositoryInfo: async () => ({ isGitHub: true, nameWithOwner: sampleNameWithOwner }),
    findPullRequestForBranch: async (_id, branch) => demoPulls.forBranch(branch),
    listPullRequests: async (_id, states, fresh) => fromGitHub(`pulls:${states.join()}`, fresh, () => demoPulls.list(states)),
    getPullRequest: async (_id, number) => demoPulls.get(number),
    getPullRequestLiveState: async (_id, number) => demoPulls.liveState(number),
    getPullRequestConversation: async (_id, number) => demoPulls.conversation(number),
    listPullRequestStacks: async (_id, numbers) => demoPulls.stacks(numbers),
    // The demo's lists come with their line counts.
    listPullRequestLineCounts: async () => [],
    getPullRequestStack: async (_id, number) => demoPulls.stack(number),
    runPullRequestAction: async (input) => demoPulls.act(input),
    generateDraft: async () => {
      await new Promise((resolve) => setTimeout(resolve, 900));
      return samplePullRequestDraft();
    },
    cancelDraft: noop,
    updatePullRequest: async (input) => demoPulls.update(input),
    commentOnPullRequest: async (input) => demoPulls.comment(input),
    reviewPullRequest: async (input) => demoPulls.review(input),
    editPullRequestEntry: async (input) => demoPulls.editEntry(input),
    deletePullRequestEntry: async (input) => demoPulls.deleteEntry(input),
    getPullRequestDiff: async (_id, number) => demoPulls.diff(number),
    getPullRequestCommitDiff: async (_id, oid) => demoPulls.commitDiff(oid),
    getPullRequestFiles: async (_id, number, scope) => demoPulls.files(number, scope.commitOid),
    getPullRequestFileDiff: async (_id, number, scope, file) => demoPulls.fileDiff(number, file.path, scope.commitOid),
    getPullRequestFileVersions: async () => ({ status: "unavailable" }),
    getPullRequestCommits: async (_id, number) => ({ commits: demoPulls.get(number).commits, complete: true }),
    // The sample's commits are not on GitHub, so their authors have no picture.
    getCommitAuthorAvatar: async () => null,
    listReleases: async (_id, fresh) => fromGitHub("releases", fresh, () => demoReleases.list()),
    getRelease: async (_id, tagName) => demoReleases.get(tagName),
    checkReleaseTag: async (_id, tagName) => demoReleases.checkTag(tagName),
    listWorkflows: async () => demoReleases.workflows(),
    listRunnableWorkflows: async () => demoActions.runnable(),
    getWorkflowTriggers: async (_id, path) => demoActions.triggers(path),
    listActionRuns: async (_id, workflowId) => fromGitHub(`runs:${workflowId}`, false, () => demoActions.list(workflowId)),
    getActionRun: async (_id, runId) => demoActions.get(runId),
    getActionJobLog: async (_id, jobId) => demoActions.log(jobId),
    repositoryAccount: async () => ({
      selection: { mode: "default" },
      nameWithOwner: sampleNameWithOwner,
      login: "opentig-demo",
      source: null,
      state: "ready",
      checkedAt: sampleDate,
      revision: 0,
    }),
    accountsStatus: async () => ({
      installationStatus: "available",
      accounts: [],
      activeLogin: null,
      environment: { present: false, login: null, state: "unknown" },
      checkedAt: null,
      message: githubStatus.message!,
    }),
  }, "Releases, workflow runs, new pull requests, and GitHub accounts"),
  diagnostics: { list: async () => [], clear: noop, record: noop },
  events: {
    onRepositoryChanged: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    onActiveRepositoryChanged: () => () => {},
    onAiInstructionsChanged: () => () => {},
    onGitHubAccountsChanged: () => () => {},
    onReconnected: () => () => {},
  },
};
export const serverClient = {
  transport: {
    getState: () => "connected" as const,
    subscribeState: () => () => {},
  },
  // The demo has no server: one repository, which every place shares.
  connection: {
    current: () => null,
    subscribe: () => () => {},
  },
};
