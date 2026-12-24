import type { BootstrapData, ClientAttachment, ImageFileResult, RepositoryInfo } from '@shared/contracts';
import { IPC } from '@shared/contracts';
import { AI_CLIENT_TIMEOUT_MS } from '@shared/ai-timeouts';
import type { OpenTigRuntimeEvent } from '@shared/runtime-events';
import type { GitHubAccountDetection } from '@shared/github-accounts';
import type { OpenTigServerApi } from '@shared/server-api';
import { OPEN_TIG_PROTOCOL_VERSION } from '@shared/server-protocol';
import { OpenTigWebSocketTransport } from './websocket-transport';
import { keptReads as defaultKeptReads, keptReadTarget, type KeptReads } from './kept-reads';
import type { KeptRefreshOutcome } from '@shared/kept-reads';

interface ServerClientOptions {
  transport?: OpenTigWebSocketTransport;
  /** Where answers the server served from what it kept are recorded. */
  keptReads?: KeptReads;
  httpOrigin?: string;
  fetch?: typeof fetch;
}

/** Where a server with `repositoryPerClient` has this client, as its answers and moves last said. */
export interface ConnectionRepository {
  repositoryId: string | null;
  /** Known when an answer or a move named it; otherwise look it up among the saved repositories. */
  repository: RepositoryInfo | null;
}

export interface OpenTigServerClient {
  api: OpenTigServerApi;
  transport: OpenTigWebSocketTransport;
  connection: {
    /** Null until a server with `repositoryPerClient` has said, and again after the connection drops. */
    current(): ConnectionRepository | null;
    subscribe(listener: () => void): () => void;
  };
}

/** Typed API facade over the sole domain transport. */
export function createOpenTigServerClient(options: ServerClientOptions = {}): OpenTigServerClient {
  const transport = options.transport ?? new OpenTigWebSocketTransport();
  const httpOrigin = options.httpOrigin ?? globalThis.location?.origin ?? 'http://127.0.0.1';
  const fetchRequest = options.fetch ?? fetch;
  const repositoryChanged = new Set<Parameters<OpenTigServerApi['events']['onRepositoryChanged']>[0]>();
  const aiInstructionsChanged = new Set<(repositoryIds: string[]) => void>();
  const githubAccountsChanged = new Set<(repositoryIds?: string[], inventoryChanged?: boolean, detected?: GitHubAccountDetection) => void>();
  const activeRepositoryChanged = new Set<Parameters<OpenTigServerApi['events']['onActiveRepositoryChanged']>[0]>();
  const reconnected = new Set<(data?: BootstrapData) => void>();
  const invoke = <Command extends Parameters<OpenTigWebSocketTransport['request']>[0]>(
    command: Command,
    ...args: Parameters<OpenTigServerApiMethod<Command>>
  ): ReturnType<OpenTigServerApiMethod<Command>> => transport.request(command, args) as ReturnType<OpenTigServerApiMethod<Command>>;
  const kept = options.keptReads ?? defaultKeptReads;
  /** A GitHub read the server may answer from what it kept: the answer says so, and is recorded as not current until confirmed. */
  const keptInvoke = <Command extends Parameters<OpenTigWebSocketTransport['request']>[0]>(
    command: Command,
    ...args: Parameters<OpenTigServerApiMethod<Command>>
  ): ReturnType<OpenTigServerApiMethod<Command>> => {
    const target = keptReadTarget(command, args);
    if (!target) return invoke(command, ...args);
    let wasKept = false;
    // A refresh of what a confirmed read showed waits for the fresh answer (see `acceptsKept`).
    const options = kept.acceptsKept(target) ? { onKept: ({ readAt, refreshed }: { readAt: string; refreshed: Promise<KeptRefreshOutcome> }) => { wasKept = true; kept.kept(target, readAt, refreshed); } } : {};
    return transport.request(command, args, options)
      .then((value) => { if (!wasKept) kept.confirm(target); return value; }) as ReturnType<OpenTigServerApiMethod<Command>>;
  };

  /**
   * The repository this client has open, asked for again when the connection comes back, so a
   * server where each client has its own reopens it for this one. Like the server, it is the one
   * of the open started last among those that succeeded, whichever answer arrives last.
   */
  let ownRepositoryId: string | null = null;
  let openStarted = 0;
  let openTaken = 0;
  const take = (started: number, repositoryId: string) => {
    if (started < openTaken) return;
    openTaken = started;
    ownRepositoryId = repositoryId;
  };
  /** What the server's answers and moves on this connection said, the one with the highest number last. */
  let connection: (ConnectionRepository & { ticket: number }) | null = null;
  const connectionListeners = new Set<() => void>();
  const noteAttachment = (attachment: ClientAttachment, repository: RepositoryInfo | null) => {
    if (connection && attachment.ticket < connection.ticket) return;
    const known = repository?.id === attachment.repositoryId ? repository
      : connection?.repositoryId === attachment.repositoryId ? connection.repository : null;
    const changed = connection?.repositoryId !== attachment.repositoryId;
    connection = { repositoryId: attachment.repositoryId, repository: known, ticket: attachment.ticket };
    if (attachment.repositoryId) ownRepositoryId = attachment.repositoryId;
    if (changed) for (const listener of connectionListeners) listener();
  };
  const opening = (request: Promise<RepositoryInfo>): Promise<RepositoryInfo> => {
    const started = ++openStarted;
    return request.then((answer) => {
      // A server with `repositoryPerClient` says whether the open took and where it has this client.
      const { attachment, ...repository } = answer as RepositoryInfo & { attachment?: ClientAttachment };
      if (attachment) noteAttachment(attachment, attachment.attached ? repository : null);
      else take(started, repository.id);
      return repository;
    });
  };

  const bootstrap: OpenTigServerApi['app']['bootstrap'] = async (request) => {
    const started = ++openStarted;
    const data = await transport.request(IPC.bootstrap, request?.repositoryId ? [{ repositoryId: request.repositoryId }] : []);
    if (!data.server || data.server.protocolVersion !== OPEN_TIG_PROTOCOL_VERSION) {
      transport.markIncompatible();
      throw new Error('This OpenTig client is incompatible with the server.');
    }
    if (data.server.requestCancellation === true) transport.enableCancellation();
    if (data.server.keptReads === true) transport.enableKeptReads();
    if (data.attachment) noteAttachment(data.attachment, data.activeRepository);
    else if (data.activeRepository) take(started, data.activeRepository.id);
    return data;
  };

  const api: OpenTigServerApi = {
    app: {
      bootstrap,
      gitStatus: () => invoke(IPC.gitStatus),
      setGlobalGitIdentity: (input) => invoke(IPC.gitSetGlobalIdentity, input),
      capabilities: () => invoke(IPC.capabilities),
      setPreferences: (preferences) => invoke(IPC.preferences, preferences),
      setFilesTreeExpandedPaths: (repositoryId, expandedPaths) => invoke(IPC.filesTreeStateUpdate, repositoryId, expandedPaths),
      setOpenFilesState: (repositoryId, tabs, activePath, previewPath) => invoke(IPC.openFilesStateUpdate, repositoryId, tabs, activePath, previewPath),
    },
    projects: {
      create: (name) => invoke(IPC.projectCreate, name),
      rename: (projectId, name) => invoke(IPC.projectRename, projectId, name),
      remove: (projectId) => invoke(IPC.projectRemove, projectId),
      assign: (repositoryKey, projectId) => invoke(IPC.projectAssign, repositoryKey, projectId),
      moveProject: (projectId, toIndex) => invoke(IPC.projectMove, projectId, toIndex),
      moveRepository: (repositoryKey, toIndex) => invoke(IPC.projectMoveRepository, repositoryKey, toIndex),
    },
    repository: {
      clone: (input) => invoke(IPC.repositoryClone, input),
      cloneStatus: (id) => invoke(IPC.repositoryCloneStatus, id),
      cancelClone: (id) => invoke(IPC.repositoryCancelClone, id),
      preparePath: (path) => invoke(IPC.repositoryPreparePath, path),
      completeSetup: (id, revision) => opening(invoke(IPC.repositoryCompleteSetup, id, revision)),
      openPath: (path) => opening(invoke(IPC.repositoryOpenPath, path)),
      browseDirectories: (path) => path === undefined ? invoke(IPC.repositoryBrowseDirectories) : invoke(IPC.repositoryBrowseDirectories, path),
      openRecent: (id) => opening(invoke(IPC.repositoryOpenRecent, id)),
      forget: (repositoryKey) => invoke(IPC.repositoryForget, repositoryKey),
      relocateRecent: (id, path) => opening(invoke(IPC.repositoryRelocateRecent, id, path)),
      unavailableRecent: () => invoke(IPC.repositoryUnavailableRecent),
      findRelocations: (previousPath, path) => invoke(IPC.repositoryFindRelocations, previousPath, path),
      relocateRecents: (entries) => invoke(IPC.repositoryRelocateRecents, entries),
      getStatus: (id, includeStats) => invoke(IPC.repositoryStatus, id, includeStats),
      getFiles: (id) => invoke(IPC.repositoryFiles, id),
      getDirectoryEntries: (id, path) => invoke(IPC.repositoryDirectoryEntries, id, path),
      readFile: (id, path, allowLarge) => invoke(IPC.repositoryReadFile, id, path, allowLarge),
      lineBlame: (id, path, draft) => invoke(IPC.repositoryLineBlame, id, path, draft),
      readImage: (id, path) => readImage(fetchRequest, httpOrigin, id, path),
      getFavicon: (id) => invoke(IPC.repositoryGetFavicon, id),
      writeFile: (id, path, content, expectedContent) => invoke(IPC.repositoryWriteFile, id, path, content, expectedContent),
      getAbsolutePath: (id, path) => invoke(IPC.repositoryAbsolutePath, id, path),
      copyEntries: (id, paths) => invoke(IPC.repositoryCopyEntries, id, paths),
      cutEntries: (id, paths) => invoke(IPC.repositoryCutEntries, id, paths),
      importConflicts: (id, targetDirectory, names) => invoke(IPC.repositoryImportConflicts, id, targetDirectory, names),
      importEntries: (id, targetDirectory, source, answer) => invoke(IPC.repositoryImportEntries, id, targetDirectory, source, answer),
      pasteEntries: (id, targetDirectory, sourcePaths, cutTransferId, imagePng) => invoke(IPC.repositoryPasteEntries, id, targetDirectory, sourcePaths, cutTransferId, imagePng),
      moveEntry: (id, path, targetDirectory) => invoke(IPC.repositoryMoveEntry, id, path, targetDirectory),
      moveEntries: (id, paths, targetDirectory) => invoke(IPC.repositoryMoveEntries, id, paths, targetDirectory),
      deleteEntry: (id, path) => invoke(IPC.repositoryDeleteEntry, id, path),
      deleteEntries: (id, paths) => invoke(IPC.repositoryDeleteEntries, id, paths),
      renameEntry: (id, path, newName) => invoke(IPC.repositoryRenameEntry, id, path, newName),
      createEntry: (id, targetDirectory, name, kind) => invoke(IPC.repositoryCreateEntry, id, targetDirectory, name, kind),
      search: (id, searchOptions) => invoke(IPC.repositorySearch, id, searchOptions),
      replaceSearch: (id, request) => invoke(IPC.repositoryReplaceSearch, id, request),
      fileHistoryState: (id) => invoke(IPC.repositoryFileHistoryState, id),
      snapshot: (id) => invoke(IPC.repositorySnapshot, id),
      undoFileOperation: (id) => invoke(IPC.repositoryUndoFileOperation, id),
      redoFileOperation: (id) => invoke(IPC.repositoryRedoFileOperation, id),
    },
    diff: {
      get: (request) => invoke(IPC.diffGet, request),
      getCommit: (repositoryId, oid) => invoke(IPC.diffCommit, repositoryId, oid),
      getCommitFile: (repositoryId, oid, path, oldPath) => invoke(IPC.diffCommitFile, repositoryId, oid, path, oldPath),
      getFileVersions: (request, maxBytes) => invoke(IPC.diffFileVersions, request, maxBytes),
    },
    index: {
      stage: (repositoryId, paths) => invoke(IPC.indexStage, repositoryId, paths),
      unstage: (repositoryId, paths) => invoke(IPC.indexUnstage, repositoryId, paths),
      discard: (repositoryId, paths) => invoke(IPC.indexDiscard, repositoryId, paths),
      stageAll: (repositoryId) => invoke(IPC.indexStageAll, repositoryId),
      unstageAll: (repositoryId) => invoke(IPC.indexUnstageAll, repositoryId),
      refresh: (repositoryId, path) => invoke(IPC.indexRefresh, repositoryId, path),
      prepareCommitGroup: (input) => invoke(IPC.indexPrepareCommitGroup, input),
      updateConflict: (repositoryId, path, content) => invoke(IPC.indexUpdateConflict, repositoryId, path, content),
      resolveConflict: (repositoryId, path, content) => invoke(IPC.indexResolveConflict, repositoryId, path, content),
    },
    commits: {
      authorship: (repositoryId) => invoke(IPC.commitAuthorship, repositoryId),
      setAuthorship: (repositoryId, input) => invoke(IPC.commitSetAuthorship, repositoryId, input),
      create: (repositoryId, message) => invoke(IPC.commitCreate, repositoryId, message),
      undoLatest: (repositoryId, expectedOid) => invoke(IPC.commitUndoLatest, repositoryId, expectedOid),
      list: (repositoryId, cursor) => invoke(IPC.commitsList, repositoryId, cursor),
      files: (repositoryId, oid) => invoke(IPC.commitsFiles, repositoryId, oid),
      fileHistory: (repositoryId, path, cursor) => cursor === undefined ? invoke(IPC.commitsFileHistory, repositoryId, path) : invoke(IPC.commitsFileHistory, repositoryId, path, cursor),
      recognize: (repositoryId, oid, localOnly) => invoke(IPC.commitsRecognize, repositoryId, oid, ...(localOnly ? [true] : [])),
      countAfter: (repositoryId, oid) => invoke(IPC.commitsCountAfter, repositoryId, oid),
    },
    refs: {
      listBranches: (repositoryId) => invoke(IPC.branchesList, repositoryId),
      switchBranch: (repositoryId, branch, moveChanges, allowAgents = false) => invoke(IPC.branchSwitch, repositoryId, branch, moveChanges, allowAgents),
      listWorktrees: (repositoryId) => invoke(IPC.worktreesList, repositoryId),
      worktreeAgents: (repositoryId) => invoke(IPC.worktreeAgents, repositoryId),
      selectWorktree: (repositoryId, path) => opening(invoke(IPC.worktreeSelect, repositoryId, path)),
      pull: (repositoryId, options) => options?.fastForwardOnly ? invoke(IPC.refsPull, repositoryId, { fastForwardOnly: true }) : invoke(IPC.refsPull, repositoryId),
      pushContext: (repositoryId, remote) => invoke(IPC.refsPushContext, repositoryId, remote),
      push: (repositoryId, publish, expectedContext) => invoke(IPC.refsPush, repositoryId, publish, expectedContext),
      fetch: (repositoryId) => invoke(IPC.refsFetch, repositoryId),
      localRefsSnapshot: (repositoryId) => invoke(IPC.localRefsSnapshot, repositoryId),
      branchDetails: (request) => invoke(IPC.branchDetails, request),
      remoteBranchDetails: (request) => invoke(IPC.remoteBranchDetails, request),
      createTrackingBranch: (request) => invoke(IPC.trackingBranchCreate, request),
      deleteRemoteBranch: (request) => invoke(IPC.remoteBranchDelete, request),
      fetchBranches: (repositoryId) => invoke(IPC.branchesFetch, repositoryId),
      worktreeDetails: (request) => invoke(IPC.worktreeDetails, request),
      deleteBranch: (request) => invoke(IPC.branchDelete, request),
      removeWorktree: (request) => invoke(IPC.worktreeRemove, request),
      repairWorktree: (request) => invoke(IPC.worktreeRepair, request),
    },
    ai: {
      repositoryInstructions: (id) => invoke(IPC.aiRepositoryInstructions, id),
      setRepositoryInstructions: (id, enabled) => invoke(IPC.aiSetRepositoryInstructions, id, enabled),
      statuses: (forceRefresh) => invoke(IPC.aiStatuses, forceRefresh),
      accounts: (harness) => invoke(IPC.aiAccounts, harness),
      executables: (harness) => invoke(IPC.aiExecutables, harness),
      startSignIn: (harness, home) => invoke(IPC.aiSignInStart, harness, home),
      signInStatus: (id) => invoke(IPC.aiSignInStatus, id),
      submitSignInCode: (id, code) => invoke(IPC.aiSignInCode, id, code),
      cancelSignIn: (id) => invoke(IPC.aiSignInCancel, id),
      generateCommitMessage: (input) => transport.request(IPC.aiGenerateCommitMessage, [input], { timeoutMs: AI_CLIENT_TIMEOUT_MS }),
      cancelGeneration: (requestId) => invoke(IPC.aiCancelGeneration, requestId),
      log: () => invoke(IPC.aiLog),
      clearLog: () => invoke(IPC.aiClearLog),
    },
    github: {
      setDefaultAccount: (login) => invoke(IPC.githubSetDefaultAccount, login),
      setOrganizationAccount: (owner, login) => invoke(IPC.githubSetOrganizationAccount, owner, login),
      accountsStatus: (forceRefresh) => invoke(IPC.githubAccountsStatus, forceRefresh),
      startSignIn: () => invoke(IPC.githubSignInStart),
      signInStatus: (id) => invoke(IPC.githubSignInStatus, id),
      cancelSignIn: (id) => invoke(IPC.githubSignInCancel, id),
      repositoryAccount: (repositoryId, forceRefresh) => invoke(IPC.githubRepositoryAccount, repositoryId, forceRefresh),
      setRepositoryAccount: (repositoryId, selection, expectedRevision) => expectedRevision === undefined ? invoke(IPC.githubSetRepositoryAccount, repositoryId, selection) : invoke(IPC.githubSetRepositoryAccount, repositoryId, selection, expectedRevision),
      status: (forceRefresh) => invoke(IPC.githubStatus, forceRefresh),
      repositoryInfo: (repositoryId) => invoke(IPC.githubRepositoryInfo, repositoryId),
      findPullRequestForBranch: (repositoryId, branchName) => invoke(IPC.githubPrForBranch, repositoryId, branchName),
      listPullRequests: (repositoryId, states, fresh) => keptInvoke(IPC.githubPrList, repositoryId, states, fresh),
      getPullRequest: (repositoryId, number, fresh) => keptInvoke(IPC.githubPrView, repositoryId, number, fresh),
      getPullRequestLiveState: (repositoryId, number) => keptInvoke(IPC.githubPrLiveState, repositoryId, number),
      getPullRequestConversation: (repositoryId, number, fresh) => keptInvoke(IPC.githubPrConversation, repositoryId, number, fresh),
      runPullRequestAction: (input) => invoke(IPC.githubPrAction, input),
      updatePullRequest: (input) => invoke(IPC.githubPrUpdate, input),
      commentOnPullRequest: (input) => invoke(IPC.githubPrComment, input),
      reviewPullRequest: (input) => invoke(IPC.githubPrReview, input),
      editPullRequestEntry: (input) => invoke(IPC.githubPrEntryEdit, input),
      deletePullRequestEntry: (input) => invoke(IPC.githubPrEntryDelete, input),
      getPullRequestStack: (repositoryId, number) => invoke(IPC.githubPrStack, repositoryId, number),
      listPullRequestStacks: (repositoryId, numbers) => keptInvoke(IPC.githubPrListStacks, repositoryId, numbers),
      listPullRequestLineCounts: (repositoryId, states) => keptInvoke(IPC.githubPrListLineCounts, repositoryId, states),
      getPullRequestDiff: (repositoryId, number, range) => invoke(IPC.githubPrDiff, repositoryId, number, range),
      getPullRequestCommitDiff: (repositoryId, oid) => invoke(IPC.githubPrCommitDiff, repositoryId, oid),
      getCommitAuthorAvatar: (repositoryId, oid) => invoke(IPC.githubCommitAuthorAvatar, repositoryId, oid),
      getPullRequestFiles: (repositoryId, number, scope) => invoke(IPC.githubPrFiles, repositoryId, number, scope),
      getPullRequestFileDiff: (repositoryId, number, scope, file) => invoke(IPC.githubPrFileDiff, repositoryId, number, scope, file),
      getPullRequestFileVersions: (repositoryId, number, scope, file, maxBytes) => invoke(IPC.githubPrFileVersions, repositoryId, number, scope, file, maxBytes),
      getPullRequestCommits: (repositoryId, number) => invoke(IPC.githubPrCommits, repositoryId, number),
      createPullRequest: (input) => invoke(IPC.githubPrCreate, input),
      listReleases: (repositoryId, fresh) => keptInvoke(IPC.githubReleaseList, repositoryId, fresh),
      getRelease: (repositoryId, tagName) => invoke(IPC.githubReleaseView, repositoryId, tagName),
      checkReleaseTag: (repositoryId, tagName) => invoke(IPC.githubReleaseTag, repositoryId, tagName),
      createRelease: (input) => invoke(IPC.githubReleaseCreate, input),
      updateRelease: (input) => invoke(IPC.githubReleaseUpdate, input),
      deleteDraftRelease: (input) => invoke(IPC.githubReleaseDelete, input),
      publishRelease: (input) => invoke(IPC.githubReleasePublish, input),
      listWorkflows: (repositoryId) => invoke(IPC.githubWorkflowList, repositoryId),
      listRunnableWorkflows: (repositoryId) => invoke(IPC.githubWorkflowRunnable, repositoryId),
      getWorkflowTriggers: (repositoryId, path, ref) => invoke(IPC.githubWorkflowTriggers, repositoryId, path, ref),
      runWorkflow: (input) => invoke(IPC.githubWorkflowRun, input),
      listActionRuns: (repositoryId, workflowId, page = 1) => keptInvoke(IPC.githubActionRunList, repositoryId, workflowId, page),
      getActionRun: (repositoryId, runId) => keptInvoke(IPC.githubActionRunView, repositoryId, runId),
      getActionJobLog: (repositoryId, jobId) => invoke(IPC.githubActionJobLog, repositoryId, jobId),
      generateDraft: (input) => transport.request(IPC.githubPrDraft, [input], { timeoutMs: AI_CLIENT_TIMEOUT_MS }),
      cancelDraft: (requestId) => invoke(IPC.githubPrDraftCancel, requestId),
    },
    diagnostics: {
      list: () => invoke(IPC.diagnosticsList),
      clear: () => invoke(IPC.diagnosticsClear),
      record: (entry) => invoke(IPC.diagnosticsRecord, entry),
    },
    events: {
      onAiInstructionsChanged: (callback) => subscribe(aiInstructionsChanged, callback),
      onGitHubAccountsChanged: (callback) => subscribe(githubAccountsChanged, callback),
      onReconnected: (callback) => subscribe(reconnected, callback),
      onRepositoryChanged: (callback) => subscribe(repositoryChanged, callback),
      onActiveRepositoryChanged: (callback) => subscribe(activeRepositoryChanged, callback),
    },
  };

  transport.onEvent((event) => {
    // The server moved this client, as when its worktree was removed: later than any open started before.
    if (event.type === 'repository.active-changed') {
      if (event.ticket !== undefined) noteAttachment({ attached: true, repositoryId: event.repository.id, ticket: event.ticket }, event.repository);
      else take(++openStarted, event.repository.id);
    }
    publishRuntimeEvent(event, repositoryChanged, activeRepositoryChanged, githubAccountsChanged, aiInstructionsChanged);
  });
  transport.onReconnect(async () => {
    // A new connection, whose answers number from the start again.
    if (connection) {
      connection = null;
      for (const listener of connectionListeners) listener();
    }
    // Where each client has its own repository, this one lands on its own, not on another's last choice.
    const data = await api.app.bootstrap(ownRepositoryId ? { repositoryId: ownRepositoryId } : undefined);
    for (const listener of aiInstructionsChanged) listener([]);
    // Not an account change, which empties what was read with the old account: what GitHub said is read again while it stays on screen.
    for (const listener of reconnected) listener(data);
    if (!data.activeRepository) return;
    // On an older server, the repository every client shares. Where each client has its own, where the
    // server has it now is in `connection`, which the page compares with what it shows.
    if (!data.attachment) for (const listener of activeRepositoryChanged) listener(data.activeRepository);
    // Changes may have gone unreported while disconnected; the server says how its repository is watched now.
    const watch = data.activeRepositoryWatch;
    for (const listener of repositoryChanged) {
      if (watch) listener(data.activeRepository.id, 'unknown', watch.state, ...(watch.watchId ? [watch.watchId] : []));
      else listener(data.activeRepository.id, 'unknown');
    }
  });

  return {
    api,
    transport,
    connection: {
      current: () => connection ? { repositoryId: connection.repositoryId, repository: connection.repository } : null,
      subscribe: (listener) => subscribe(connectionListeners, listener),
    },
  };
}

type OpenTigServerApiMethod<Command extends Parameters<OpenTigWebSocketTransport['request']>[0]> =
  (...args: import('@shared/protocol').OpenTigServerCommandMap[Command]['args']) =>
    Promise<import('@shared/protocol').OpenTigServerCommandMap[Command]['result']>;

function subscribe<Listener>(listeners: Set<Listener>, listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function publishRuntimeEvent(
  event: OpenTigRuntimeEvent,
  repositoryChanged: ReadonlySet<Parameters<OpenTigServerApi['events']['onRepositoryChanged']>[0]>,
  activeRepositoryChanged: ReadonlySet<Parameters<OpenTigServerApi['events']['onActiveRepositoryChanged']>[0]>,
  githubAccountsChanged: ReadonlySet<(repositoryIds?: string[], inventoryChanged?: boolean, detected?: GitHubAccountDetection) => void>,
  aiInstructionsChanged: ReadonlySet<(repositoryIds: string[]) => void>,
): void {
  if (event.type === 'repository.changed' && event.relocatedTo) {
    const details = { relocatedTo: event.relocatedTo, ...(event.recentRepositories ? { recentRepositories: event.recentRepositories } : {}) };
    for (const listener of repositoryChanged) listener(event.repositoryId, event.scope, undefined, undefined, details);
  } else if (event.type === 'repository.changed') {
    for (const listener of repositoryChanged) {
      if (event.watch && event.refresh === false) listener(event.repositoryId, event.scope, event.watch, event.watchId, { refresh: false });
      else if (event.watch) listener(event.repositoryId, event.scope, event.watch, ...(event.watchId ? [event.watchId] : []));
      else listener(event.repositoryId, event.scope);
    }
  } else if (event.type === 'repository.active-changed') {
    const move = event.previousId && event.reason
      ? { previousId: event.previousId, reason: event.reason, ...(event.recentRepositories ? { recentRepositories: event.recentRepositories } : {}) }
      : null;
    for (const listener of activeRepositoryChanged) {
      if (move) listener(event.repository, move);
      else listener(event.repository);
    }
  } else if (event.type === 'ai.instructions-changed') {
    for (const listener of aiInstructionsChanged) listener(event.repositoryIds);
  } else if (event.type === 'github.read-refreshed') {
    // Settled by the transport for the request that asked; never an account change.
  } else {
    for (const listener of githubAccountsChanged) listener(event.repositoryIds, event.inventoryChanged, event.detected);
  }
}

async function readImage(
  fetchRequest: typeof fetch,
  origin: string,
  repositoryId: string,
  path: string,
): Promise<ImageFileResult> {
  const encodedPath = path.split('/').map(encodeURIComponent).join('/');
  const url = new URL(`/api/image/${encodeURIComponent(repositoryId)}/${encodedPath}`, origin);
  const response = await fetchRequest(url, { credentials: 'include' });
  if (response.status === 413 || response.status === 415) return response.json() as Promise<ImageFileResult>;
  if (!response.ok) throw new Error(response.status === 401 ? 'Authentication required.' : 'Could not load image preview.');
  const mimeType = response.headers.get('content-type');
  if (!mimeType?.startsWith('image/')) throw new Error('Server returned an invalid image preview.');
  const data = new Uint8Array(await response.arrayBuffer());
  return {
    status: 'ready',
    path,
    mimeType: mimeType as Extract<ImageFileResult, { status: 'ready' }>['mimeType'],
    data,
    size: Number(response.headers.get('content-length') ?? data.byteLength),
    mtimeMs: Number(response.headers.get('x-opentig-mtime-ms') ?? 0),
  };
}
