import type { GitHubAccountDetection, GitHubAccountSelection, GitHubAccountsStatus, GitHubRepositoryAccount } from './github-accounts';
import type { CloneJob, CloneRepositoryInput, GitIdentityInput, GitToolStatus } from './onboarding';
import type { RemoteAccessProblem } from './repository-access';
import type { CommitAuthorship, SetCommitAuthorshipInput } from './commit-authorship';
import type { SerializedOperationError } from './errors';
import type { BranchDeletionResult, BranchDetails, BranchInfo, CommitFile, CommitPage, FileHistoryPage, FileTreeEntry, LocalRefsSnapshot, RemoteBranchDetails, RemoteBranchDeletionResult, TrackingBranchCreationResult, RepositoryStatus, WorktreeAgents, WorktreeDetails, WorktreeInfo, WorktreeRemovalBlocked } from './git-types';
import type { RasterImageMime } from './image-types';
import type { OpenTigServerIdentity } from './server-protocol';
import type { RepositoryWatchState } from './runtime-events';
import type { RepositoryChangeScope } from './repository-change';
import type { AiLogEntry } from './ai-log';
import type { ProblemLogEntry, ProblemLogRecordInput } from './problems-log';
import type { FilesTreeState } from './files-tree-state';
import type { OpenFileTab, OpenFilesState } from './open-files-state';
import type { SearchOptions, SearchReplaceRequest, SearchReplaceResult, SearchResult } from './search';
import type { ShortcutOverrides } from './shortcuts';
import type { LineBlameResult } from './line-blame';

export interface RepositoryAiInstructionsStatus {
  enabled: boolean;
  /** Supported regular instruction files at the current worktree root. */
  files: string[];
}

export interface RepositoryInfo {
  id: string;
  name: string;
  repositoryName: string;
  path: string;
  commonDir: string;
}

export interface RecentRepository {
  id: string;
  name: string;
  repositoryName: string;
  path: string;
  commonDir: string;
  lastOpenedAt: string;
}

export interface RepositoryFavicon {
  mimeType: string;
  dataUrl: string;
}

export type DiffKind = 'staged' | 'unstaged' | 'commit';

export interface DiffRequest {
  repositoryId: string;
  path: string;
  kind: Exclude<DiffKind, 'commit'>;
}

export interface DiffResult {
  patch: string;
  path: string;
  binary: boolean;
  truncated: boolean;
  lineCount: number;
  /** For a working-tree diff: the server watch that reports changes to its file, when one does. */
  watchId?: string;
  /**
   * Why a working-tree diff is empty although the file is listed as changed. `stat-only`: its content,
   * as Git would stage it, is the staged version; only the size or times Git keeps for it differ on
   * disk, as when only its line endings changed. `index.refresh` clears it. Only a server that has
   * `index.refresh` sends it.
   */
  emptyReason?: DiffEmptyReason;
}

export type DiffEmptyReason = 'stat-only';

/** The most one version of a file may weigh to be read whole for its diff. Past it, the diff is its patch alone. */
export const FILE_VERSION_MAX_BYTES = 1024 * 1024;

/** The diff whose two versions of one file are read whole: a change in the worktree or the index, or a commit's against its first parent. */
export type FileVersionsRequest =
  | { kind: Exclude<DiffKind, 'commit'>; repositoryId: string; path: string }
  | { kind: 'commit'; repositoryId: string; oid: string; path: string; oldPath?: string | undefined };

/** One version of a file, whole. `oid` names its blob when it comes from Git's objects, and is null for the working tree. */
export interface FileVersion {
  content: string;
  oid: string | null;
}

/**
 * The two versions of a file a diff compares, each null when the file is not on that side. Unavailable
 * when either is not a regular text file, or they weigh more than allowed.
 */
export type FileVersionsResult =
  | { status: 'ready'; old: FileVersion | null; new: FileVersion | null }
  | { status: 'unavailable' };

/** A file a pull request, or one of its commits, changes, as Git in the local clone lists it. */
export interface PullRequestFile extends CommitFile {
  /** Bytes of its larger version, which tells a large file before its diff is read; null when Git could not say. */
  size: number | null;
  /** Changes whenever either version of the file does, so a file viewed before a push can be told from the same one after it. */
  contents?: string;
}

/** Which changes of a pull request: all of them, or one of its commits against its first parent. */
export interface PullRequestFilesScope {
  baseOid: string;
  headOid: string;
  /** One commit of the pull request; absent for all of its changes. */
  commitOid?: string;
}

/**
 * A pull request's changed files. `git` lists them, each one's diff read on its own; `github`
 * means Git in the clone could not provide the commits, so this is GitHub's whole diff, within
 * its limits, as the pull request showed before files were read one by one.
 */
export type PullRequestFileList =
  | {
    source: 'git'; files: PullRequestFile[];
    /** Files left out past the most a list carries. */
    omitted: number;
    /** False when Git's listing was larger than a list is read in full: more files changed than it counts. */
    complete: boolean;
  }
  | { source: 'github'; diff: DiffResult };

/** Past either, a file's diff is read only when it is unfolded on its own, never by Expand all. */
export const PULL_REQUEST_LARGE_FILE_BYTES = 1024 * 1024;
export const PULL_REQUEST_LARGE_FILE_LINES = 10_000;

export function isLargePullRequestFile(file: Pick<PullRequestFile, 'size' | 'additions' | 'deletions'>): boolean {
  return (file.size ?? 0) > PULL_REQUEST_LARGE_FILE_BYTES || file.additions + file.deletions > PULL_REQUEST_LARGE_FILE_LINES;
}

export interface FileResult {
  path: string;
  content: string;
  binary: boolean;
  tooLarge: boolean;
  size: number;
  mtimeMs: number;
  /**
   * When the server took `size` and `mtimeMs`, on its own clock. A file modified within the
   * file system's timestamp granularity of this moment could change again without changing
   * them, so the client keeps such a read only until something changes. Absent from older servers.
   */
  readAtMs?: number;
  /** The server watch that reports changes to this file, when one does. Absent from older servers. */
  watchId?: string;
}

export type ImageFileResult =
  | {
      status: 'ready';
      path: string;
      mimeType: RasterImageMime;
      data: Uint8Array;
      size: number;
      mtimeMs: number;
    }
  | {
      status: 'too-large';
      path: string;
      mimeType: RasterImageMime;
      size: number;
      mtimeMs: number;
      limit: number;
    }
  | {
      status: 'unsupported';
      path: string;
      size: number;
      mtimeMs: number;
    };

export interface GitResult {
  ok: true;
}

export type BranchSwitchResult =
  | { status: 'switched'; movedChanges: boolean }
  /** Nothing changed: these agents work in this folder and would end up on the other branch. */
  | { status: 'agents-working'; agents: string[] }
  | { status: 'blocked-local-changes'; files: string[] }
  | { status: 'moved-with-conflicts'; files: string[]; stashOid: string }
  | { status: 'move-restore-failed'; stashOid: string; recoveredChanges: boolean };

export type DeleteEntryResult = { deleted: true } | { deleted: false };

export interface CopyEntriesResult {
  copied: number;
  paths: string[];
}

export interface CutEntriesResult {
  cut: number;
  paths: string[];
  transferId: string;
}

export type PasteEntriesResult =
  | { status: 'pasted'; source: 'files' | 'image' | 'cut'; created: string[] }
  | { status: 'empty'; created: [] };

/** Files from outside the repository: on the server's computer, or uploaded to it. */
export type ImportSource = { paths: string[] } | { uploadId: string };
/** An item already in the folder under the name of one being added. */
export interface ImportConflict { name: string; directory: boolean }
/** What to do with the items the folder already has. It holds only for `names`, those the user was asked about. */
export interface ImportConflictAnswer { choice: 'keep-both' | 'replace' | 'skip'; names: string[] }
export type ImportEntriesResult =
  | {
    status: 'imported';
    created: string[];
    replaced: string[];
    skipped: number;
    /** What was replaced is in the system Trash, and Undo can't bring it back. */
    onlyInTrash: boolean;
  }
  /** Nothing was added: these need an answer first. */
  | { status: 'conflict'; conflicts: ImportConflict[] };

export type MoveEntryResult =
  | { status: 'moved'; from: string; to: string }
  | { status: 'noop'; path: string }
  | { status: 'conflict'; path: string };

export interface FileHistoryPathChange { from: string; to: string }

export interface MoveEntriesResult {
  moved: FileHistoryPathChange[];
  conflicts: string[];
}

export interface RepositoryProject {
  id: string;
  name: string;
  repositoryKeys: string[];
}

export interface RepositoryOrganization {
  repositoryProjects: RepositoryProject[];
  recentRepositories: RecentRepository[];
}

/**
 * What the server last read of a repository, saved so that starting up paints it
 * at once. Never current: the client reads the repository again behind it and
 * holds every change until that read lands.
 */
export interface RepositorySnapshot {
  /** When the status was read, by the server's clock. */
  savedAt: string;
  /** When each part was read: a part not read again keeps its own, older date. */
  readAt?: { status: string; branches: string | null; worktrees: string | null; files: string | null };
  status: RepositoryStatus;
  branches: BranchInfo[] | null;
  worktrees: WorktreeInfo[] | null;
  files: FileTreeEntry[] | null;
}

export interface FileHistoryState {
  canUndo: boolean;
  undoLabel: string | null;
  canRedo: boolean;
  redoLabel: string | null;
}

export type FileHistoryResult =
  | { status: 'applied'; direction: 'undo' | 'redo'; label: string; pathChanges: FileHistoryPathChange[]; removedPaths: string[]; restoredPaths: string[]; state: FileHistoryState }
  | { status: 'empty'; state: FileHistoryState }
  | { status: 'conflict'; label: string; message: string; state: FileHistoryState }
  | { status: 'system-trash'; label: string; paths: string[]; state: FileHistoryState };

export type RenameEntryResult =
  | { status: 'renamed'; from: string; to: string }
  | { status: 'noop'; path: string }
  | { status: 'conflict'; path: string };

export type CreateEntryResult =
  | { status: 'created'; path: string; kind: 'file' | 'directory' }
  | { status: 'conflict'; path: string };

export interface DeleteEntriesResult {
  deleted: number;
  recovery?: 'undo' | 'system-trash';
}

export type WriteFileResult =
  | { status: 'saved'; path: string; size: number; mtimeMs: number }
  | { status: 'conflict' };

export interface CommitResult extends GitResult {
  oid: string;
}

export type UndoLatestCommitResult =
  | { status: 'success'; undoneOid: string; newHeadOid: string; message: string; stagedCount: number }
  | { status: 'stale-head' }
  | { status: 'no-upstream' }
  | { status: 'not-local' }
  | { status: 'blocked-operation'; operation: string }
  | { status: 'unsupported-merge' }
  | { status: 'unsupported-root' };

export type PullResult =
  | {
    status: 'success'; commits: number; restoredLocalChanges: boolean; rebased: boolean; localCommits: number;
    /** A fast-forward-only pull moved the branch past local changes Git did not need to touch. */
    keptLocalChanges?: boolean;
  }
  | { status: 'up-to-date' }
  | { status: 'blocked-conflicts'; files: string[] }
  | { status: 'blocked-operation'; operation: string }
  | { status: 'no-upstream' }
  | { status: 'diverged'; ahead: number; behind: number }
  | { status: 'rebase-conflict'; files: string[] }
  | { status: 'stash-conflict'; files: string[]; stashOid: string; updated: boolean }
  | { status: 'restore-failed'; stashOid: string; updated: boolean; recoveredChanges: boolean }
  /** A fast-forward-only pull found local changes in files the pull changes; Git touched nothing. */
  | { status: 'blocked-local-changes'; files: string[] };

export interface PullOptions {
  /**
   * Only fast-forwards: no safety stash and no rebase. A branch with commits of its own answers
   * `diverged`, and local changes in the way answer `blocked-local-changes`, both with nothing
   * changed. Only on a server whose identity has `fastForwardPull`.
   */
  fastForwardOnly?: boolean;
}

export type FetchResult =
  | { status: 'success'; ahead: number; behind: number }
  | { status: 'failed'; message: string; access?: RemoteAccessProblem };

export interface PublishBranchOptions {
  remote: string;
  expectedBranch: string;
  expectedOid: string;
  /**
   * Push to `refs/heads/<branch>` and track it, for a branch whose upstream has
   * another name on the same remote. Only accepted for that configuration.
   */
  asNewBranch?: boolean;
}

export type PushResult =
  | { status: 'published'; branch: string; remote: string; /** The upstream it tracked before, when published as a new branch. */ previousUpstream?: string }
  | { status: 'remote-required'; branch: string; oid: string; remotes: string[] }
  | { status: 'success'; commits: number }
  | { status: 'up-to-date' }
  | { status: 'blocked-conflicts'; files: string[] }
  | { status: 'blocked-operation'; operation: string }
  | { status: 'no-upstream' }
  | {
    /** The upstream has commits this branch lacks, so the push has to wait for a pull. Nothing was overwritten. */
    status: 'diverged'; ahead: number; behind: number;
    /** The tracked branch, such as `origin/main`. */
    upstream?: string;
    /** The newest commits only the upstream has, each as `<short oid> <subject>`. */
    incoming?: string[];
    /** What Git printed when it refused; absent when OpenTig saw it coming and sent nothing. */
    details?: string;
  }
  | {
    status: 'rejected';
    /** `destination-exists`: the branch was being published under a name the remote already uses for other commits. */
    reason: 'authentication' | 'inaccessible' | 'permission' | 'remote-changed' | 'destination-exists' | 'hook' | 'network' | 'configuration' | 'unknown';
    /** A sentence OpenTig wrote for this case, or empty when the reason alone explains it. */
    message: string;
    /** What Git printed, to show only on request. */
    details?: string;
    access?: RemoteAccessProblem;
  };

export interface BranchDetailsRequest {
  repositoryId: string;
  fullName: string;
}

export interface WorktreeDetailsRequest {
  repositoryId: string;
  path: string;
}

export interface DeleteBranchRequest {
  repositoryId: string;
  fullName: string;
  /** The tip the renderer saw; a moved branch is refused rather than deleted. */
  expectedOid: string;
  /** Explicitly permits deleting a branch whose merge state is unsafe or unknown. */
  force: boolean;
}

export interface RemoteBranchMutationRequest extends BranchDetailsRequest {
  expectedOid: string;
}

export interface DeleteRemoteBranchRequest extends RemoteBranchMutationRequest {
  destinationId: string;
}

export interface CreateTrackingBranchRequest extends RemoteBranchMutationRequest {
  localName: string;
}

export interface RemoveWorktreeRequest {
  repositoryId: string;
  path: string;
  /** The HEAD the renderer saw; a moved worktree is refused rather than removed. */
  expectedOid: string;
  /** Explicitly permits permanent loss of uncommitted work in this worktree. */
  force: boolean;
  /** Also force-deletes the checked-out local branch after removing the worktree. */
  deleteBranch: boolean;
  /**
   * Only drops Git's record of a worktree it lost track of, and never deletes its
   * files. Refused if Git can use the worktree again, for example once a drive returns.
   */
  cleanupOnly?: boolean;
}

/**
 * Repairing rewrites only the asked worktree's `.git` file and never deletes anything.
 * `not-broken`: there was nothing to repair. `taken`: the folder belongs to another
 * repository now, so only this repository's entry can go. `failed`: the file was left as it
 * was, and `message` says why.
 */
export type WorktreeRepairResult =
  | { status: 'repaired' }
  | { status: 'not-broken' }
  | { status: 'missing' }
  | { status: 'taken' }
  | { status: 'failed'; message: string };

/**
 * Removing a worktree deletes its directory and invalidates only that
 * directory's recent entries. Its branch is deleted only by explicit request.
 */
export type WorktreeRemovalResult =
  | { status: 'removed'; path: string; branch: string | null; recentRepositories: RecentRepository[] }
  /** Git no longer tracks the worktree, but files or the branch remain. */
  | { status: 'partial'; path: string; branch: string | null; recentRepositories: RecentRepository[]; message: string }
  | WorktreeRemovalBlocked;

export type ThemePreference = 'system' | 'light' | 'dark';
export type DiffViewPreference = 'unified' | 'split';
export type ChangesLayoutPreference = 'tree' | 'list';
export type AiHarnessId = 'codex' | 'claude' | 'opencode' | 'grok';
export type AiAuthStatus = 'authenticated' | 'unauthenticated' | 'unknown';
export type AiAvailability = 'ready' | 'warning' | 'error';

export interface AiModelOption {
  id: string;
  label: string;
  description?: string;
}

export interface AiHarnessStatus {
  id: AiHarnessId;
  label: string;
  availability: AiAvailability;
  installed: boolean;
  authStatus: AiAuthStatus;
  installationStatus?: 'available' | 'not-found' | 'not-executable' | 'incompatible' | 'inspection-failed';
  executablePath?: string;
  executableSource?: 'configured' | 'process-path' | 'user-path' | 'known-location';
  discoveryWarning?: string;
  version?: string;
  message?: string;
  /** Installed CLI name when it differs from the harness id, e.g. OpenCode 2's `opencode2`. */
  cliName?: string;
  models: AiModelOption[];
  checkedAt: string;
}

/** CLIs that keep one account per data folder. OpenCode signs in to each provider instead. */
export type AiAccountHarnessId = Exclude<AiHarnessId, 'opencode'>;

export interface AiAccount {
  /** The CLI's data folder that holds it. */
  home: string;
  /** The same, short enough to show. */
  folder: string;
  isDefault: boolean;
  selected: boolean;
  /** `missing`: the chosen folder no longer exists. */
  state: 'signed-in' | 'signed-out' | 'unknown' | 'missing';
  /** Only Claude Code says whose it is. */
  email?: string;
  plan?: string;
}

export interface AiExecutable { path: string; source: NonNullable<AiHarnessStatus['executableSource']>; version?: string }

/** A CLI's own sign-in, run by the server. */
export interface CliSignIn {
  id: string;
  /** `waiting` for the user on the provider's page; `checking` the code they pasted. */
  state: 'starting' | 'waiting' | 'checking' | 'succeeded' | 'failed' | 'cancelled' | 'expired';
  /** The provider's page, while it waits. */
  url?: string;
  /** To type on that page. */
  code?: string;
  /** The page gives a code to paste here instead. */
  needsCode: boolean;
  message?: string;
}

export interface GenerateCommitMessageInput {
  repositoryId: string;
  harness: AiHarnessId;
  model: string;
  requestId: string;
}

export interface CommitPlanItem {
  subject: string;
  body: string;
  message: string;
  reason: string;
  paths: string[];
  /**
   * Fingerprint of this group's own working-tree contents. It is independent of
   * the index and of HEAD, so committing one group never invalidates the others
   * and every commit in the plan keeps its staleness check.
   */
  fingerprint: string;
}

export interface CommitSplitProposal {
  rationale: string;
  commits: CommitPlanItem[];
}

export interface GeneratedCommitMessage {
  subject: string;
  body: string;
  message: string;
  harness: AiHarnessId;
  model: string;
  contextWasTruncated: boolean;
  proposal: CommitSplitProposal | null;
  /** Why no split could be offered, when that was a system decision. */
  splitBlockedReason: string | null;
}

export interface PrepareCommitGroupInput {
  repositoryId: string;
  paths: string[];
  expectedStagedPaths: string[];
  /** `CommitPlanItem.fingerprint` of the group being prepared. */
  expectedFingerprint: string;
}

export interface GitHubRepositoryInfo {
  isGitHub: boolean;
  nameWithOwner: string | null;
}

export type GhAvailability = 'ready' | 'error';

export interface GhCliStatus {
  installed: boolean;
  availability: GhAvailability;
  authStatus: AiAuthStatus;
  version?: string;
  message?: string;
  checkedAt: string;
}

export type PullRequestState = 'OPEN' | 'CLOSED' | 'MERGED';
export type PullRequestCheckState = 'PASSING' | 'FAILING' | 'PENDING' | 'NONE';

export interface PullRequestLabel {
  name: string;
  color: string;
}

export interface PullRequestCommit {
  oid: string;
  messageHeadline: string;
  authoredAt: string;
  author: string;
  authorAvatarUrl: string | null;
}

/** `gh pr view --json commits` returns at most this many commits, without pagination. */
export const GITHUB_PR_COMMIT_PAGE = 100;

export interface PullRequestCommitList {
  commits: PullRequestCommit[];
  /** False when only GitHub's first page is available. */
  complete: boolean;
}

export interface PullRequestStackMembership {
  number: number;
  size: number;
  position: number;
  base: string;
}

export interface PullRequestStack {
  number: number;
  base: string;
  /** GitHub's native order, from bottom to top. */
  layers: Array<{ number: number; title: string; headRefName: string; state: PullRequestState; isDraft: boolean }>;
}

export interface PullRequestSummary {
  stack?: PullRequestStackMembership;

  number: number;
  title: string;
  state: PullRequestState;
  isDraft: boolean;
  author: string;
  authorAvatarUrl: string | null;
  headRefName: string;
  /** The PR head commit; for a merged PR, the commit GitHub merged. Empty when unknown. */
  headRefOid?: string;
  baseRefName: string;
  updatedAt: string;
  url: string;
  reviewDecision: string | null;
  additions: number;
  deletions: number;
  checksState: PullRequestCheckState;
  /** Set on a closed or merged PR of a list, whose line counts `listPullRequestLineCounts` reads afterwards. */
  lineCountsPending?: true;
}

export interface PullRequestLineCounts {
  number: number;
  additions: number;
  deletions: number;
}

export interface PullRequestDetails extends PullRequestSummary {
  body: string;
  changedFiles: number;
  labels: PullRequestLabel[];
  commits: PullRequestCommit[];
  /** Base commit GitHub compares against: the current base tip, or the one recorded at merge. */
  baseRefOid: string;
  headRefOid: string;
}

export type PullRequestMergeMethod = 'MERGE' | 'SQUASH' | 'REBASE';
export type PullRequestMergeStateStatus = 'BEHIND' | 'BLOCKED' | 'CLEAN' | 'DIRTY' | 'DRAFT' | 'HAS_HOOKS' | 'UNKNOWN' | 'UNSTABLE';

export interface PullRequestCheck {
  name: string;
  workflow: string | null;
  result: 'pass' | 'fail' | 'pending' | 'skipped' | 'action-required';
  required: boolean;
  url: string | null;
}

export interface PullRequestParticipant {
  login: string;
  avatarUrl: string | null;
  isBot: boolean;
}

export type PullRequestReviewVerdict = 'APPROVED' | 'CHANGES_REQUESTED' | 'COMMENTED' | 'DISMISSED' | 'PENDING';

export interface PullRequestLatestReview {
  author: PullRequestParticipant;
  verdict: 'APPROVED' | 'CHANGES_REQUESTED';
  /** The verdict was given on an earlier commit than the current head. */
  outdated: boolean;
}

export interface PullRequestConversationEntry {
  id: string;
  kind: 'comment' | 'review';
  author: PullRequestParticipant | null;
  body: string;
  createdAt: string;
  url: string | null;
  /** For a review; a comment has none. */
  verdict: PullRequestReviewVerdict | null;
  /** Hidden by a maintainer on GitHub. */
  minimized: boolean;
  /** The version the viewer has seen, which editing or deleting it must still match. */
  updatedAt: string;
  edited: boolean;
  /** The viewer's own text, when GitHub allows changing it. */
  canEdit: boolean;
  /** Never for a review: GitHub refuses once it's submitted, even while reporting `viewerCanDelete`. */
  canDelete: boolean;
}

export interface PullRequestConversation {
  /** Oldest first. */
  entries: PullRequestConversationEntry[];
  /** GitHub has more than the most recent page of comments or reviews. */
  truncated: boolean;
  /** GitHub withheld part of the response from this account. */
  partial: boolean;
}

/** What GitHub reports right now about an open or finished PR, refreshed while its viewer is visible. */
export interface PullRequestLiveState {
  id: string;
  number: number;
  state: PullRequestState;
  isDraft: boolean;
  headRefOid: string;
  headRefName: string;
  baseRefName: string;
  updatedAt: string;
  mergeable: 'MERGEABLE' | 'CONFLICTING' | 'UNKNOWN';
  mergeStateStatus: PullRequestMergeStateStatus;
  reviewDecision: string | null;
  latestReviews: PullRequestLatestReview[];
  isCrossRepository: boolean;
  /** `unknown` means the membership could not be read, which is different from not being in a stack. */
  stack: 'none' | 'member' | 'unknown';
  /** Where it sits in its stack, when it is a member. */
  stackMembership?: PullRequestStackMembership;
  autoMerge: { method: PullRequestMergeMethod } | null;
  mergeQueue: { enabled: boolean; queued: boolean };
  behindBy: number | null;
  checks: {
    rollup: PullRequestCheckState;
    items: PullRequestCheck[];
    /** GitHub has more checks than the first page returned. */
    truncated: boolean;
    /** GitHub withheld part of the response from this account, so some details may be missing. */
    partial: boolean;
  };
  head: { repositoryId: string | null; owner: string | null; defaultBranch: string | null; refOid: string | null };
  repository: {
    methods: PullRequestMergeMethod[];
    defaultMethod: PullRequestMergeMethod;
    autoMergeAllowed: boolean;
    deleteBranchOnMerge: boolean;
  };
  viewer: {
    canWrite: boolean;
    canUpdate: boolean;
    didAuthor: boolean;
    canUpdateBranch: boolean;
    canDeleteBranch: boolean;
  };
}

interface GitHubMutationBase {
  repositoryId: string;
  /** The identity the user reviewed. Mutations stop if the repository now resolves to another one. */
  expectedAccount: { login: string; revision: number };
}

type PullRequestMutationBase = GitHubMutationBase & { number: number };

export type PullRequestActionInput = PullRequestMutationBase & { expectedHeadOid: string } & (
  | { action: 'merge'; method: PullRequestMergeMethod; deleteBranch?: boolean }
  | { action: 'enable-auto-merge'; method: PullRequestMergeMethod }
  | { action: 'update-branch'; method: 'MERGE' | 'REBASE' }
  | { action: 'disable-auto-merge' | 'ready' | 'draft' | 'close' | 'reopen' | 'delete-branch' | 'revert' | 'approve-workflows' }
);

export type PullRequestAction = PullRequestActionInput['action'];

export interface PullRequestActionResult {
  outcome: 'merged' | 'auto-merge-enabled' | 'auto-merge-disabled' | 'queued' | 'updated' | 'done' | 'unconfirmed';
  /** GitHub's state after the action, or null when it could not be read again. */
  state: PullRequestLiveState | null;
  /** The PR the action opened, such as a revert. */
  created?: { url: string; number: number | null };
  branchDeleted?: boolean;
}

/** Fails if the PR changed after `expectedUpdatedAt`, so another person's or a bot's edit isn't overwritten. */
export type UpdatePullRequestInput = PullRequestMutationBase & { title: string; body: string; expectedUpdatedAt: string };

export type CommentOnPullRequestInput = PullRequestMutationBase & { body: string };

/** The head is the commit the verdict is about: a push in the meantime stops it. */
export type ReviewPullRequestInput = PullRequestMutationBase & { expectedHeadOid: string; verdict: 'approve' | 'request-changes' | 'comment'; body: string };

/** Stops if the comment or review changed after `expectedUpdatedAt`. */
export type DeletePullRequestEntryInput = PullRequestMutationBase & { entryId: string; expectedUpdatedAt: string };
export type EditPullRequestEntryInput = DeletePullRequestEntryInput & { body: string };

export interface ReleaseSummary {
  tagName: string;
  name: string;
  isDraft: boolean;
  isPrerelease: boolean;
  isLatest: boolean;
  isImmutable: boolean;
  createdAt: string;
  publishedAt: string | null;
}

export interface ReleaseDetails extends ReleaseSummary {
  databaseId: number;
  /** Raw, including any markers automation keeps in the notes. */
  body: string;
  /** Lets an edit stop if automation or someone else changed the notes in the meantime. */
  bodyHash: string;
  targetCommitish: string;
  url: string;
  assets: Array<{ name: string; size: number }>;
  /** Whether the tag exists on the remote. Only a definite answer from GitHub says it doesn't. */
  tagExists: boolean;
  viewerCanWrite: boolean;
}

/** Without the tag, `target` is the branch or commit GitHub creates it from when the draft is published. */
export type CreateReleaseInput = GitHubMutationBase & { tagName: string; title: string; notes: string; generateNotes: boolean; prerelease: boolean; expectedTagExists: boolean; target: string | null };
/** What the new draft dialog says about a tag before anything is created. */
export interface ReleaseTagCheck { exists: boolean; hasRelease: boolean; defaultBranch: string | null }
export type UpdateReleaseInput = GitHubMutationBase & { tagName: string; expectedDatabaseId: number; expectedBodyHash: string; title: string; notes: string };
export type DeleteDraftReleaseInput = GitHubMutationBase & { tagName: string; expectedDatabaseId: number };
/** `expectedTagExists` is what the confirmation said: publishing without the tag makes GitHub create it. */
export type PublishReleaseInput = GitHubMutationBase & { tagName: string; expectedDatabaseId: number; expectedTagExists: boolean };

export interface RepositoryWorkflow {
  id: number;
  name: string;
  path: string;
}

export interface RepositoryWorkflowList {
  workflows: RepositoryWorkflow[];
  defaultBranch: string | null;
  viewerCanWrite: boolean;
}


/** One input of a workflow's manual run, as its file declares it. */
export interface WorkflowInput {
  name: string;
  description: string | null;
  required: boolean;
  default: string | null;
  type: 'string' | 'boolean' | 'choice' | 'number' | 'environment';
  /** The choices of a `choice` input. */
  options: string[];
}

/** What starts a workflow. `inputs` is null when it can't be run manually. */
export interface WorkflowTriggers {
  events: string[];
  inputs: WorkflowInput[] | null;
}

export interface RunnableWorkflow extends RepositoryWorkflow {
  /** From the workflow file on the default branch; null when it couldn't be read. */
  triggers: WorkflowTriggers | null;
}

export interface RunnableWorkflowList {
  workflows: RunnableWorkflow[];
  defaultBranch: string | null;
  viewerCanWrite: boolean;
  /** Branches on GitHub a run can use, the default first; at most 100. */
  branches: string[];
}

/** Runs on `ref`, a branch on GitHub, with the inputs by name; GitHub checks them against the workflow file there. */
export type RunWorkflowInput = GitHubMutationBase & { path: string; ref: string; inputs: Record<string, string> };

/** One GitHub Actions workflow run. `status` and `conclusion` are GitHub's own values. */
export interface ActionRunSummary {
  id: number;
  number: number;
  attempt: number;
  title: string;
  workflowId: number;
  workflowName: string;
  status: string;
  conclusion: string | null;
  event: string;
  branch: string | null;
  headSha: string;
  url: string;
  createdAt: string;
  startedAt: string | null;
  updatedAt: string;
  /** Who started the run, or started it again. */
  actor: { login: string; avatarUrl: string | null } | null;
  /** The pull request a `pull_request` run belongs to, when GitHub names it (not for a fork's). */
  pullRequestNumber: number | null;
}

export interface ActionRunPage {
  runs: ActionRunSummary[];
  hasMore: boolean;
}

export interface ActionRunStep {
  number: number;
  name: string;
  status: string;
  conclusion: string | null;
  startedAt: string | null;
  completedAt: string | null;
}

export interface ActionRunJob {
  id: number;
  name: string;
  status: string;
  conclusion: string | null;
  startedAt: string | null;
  completedAt: string | null;
  url: string | null;
  runnerName: string | null;
  steps: ActionRunStep[];
}

/** A job of the workflow file, with the run's jobs it produced: several for a matrix, none yet while it waits. */
export interface ActionRunGraphNode {
  id: string;
  name: string;
  needs: string[];
  jobIds: number[];
}

export interface ActionRunDetails extends ActionRunSummary {
  path: string | null;
  jobs: ActionRunJob[];
  /** GitHub listed more jobs than OpenTig reads. */
  jobsTruncated: boolean;
  graph: ActionRunGraphNode[];
  /** `workflow` when the dependencies come from the run's workflow file; `jobs` when it couldn't be read. */
  graphSource: 'workflow' | 'jobs';
}

/** What a line of a job's log is, from GitHub's own markers (`##[error]`, `##[group]`, ...). */
export type ActionJobLogLineKind = 'output' | 'error' | 'warning' | 'notice' | 'debug' | 'command' | 'group' | 'endgroup';

export interface ActionJobLogLine {
  /** Its line number in the whole log, as GitHub numbers it. */
  number: number;
  /** When the runner wrote it, in milliseconds since the epoch; null when the line carried no time. */
  time: number | null;
  kind: ActionJobLogLineKind;
  /**
   * The text without its time or GitHub marker. It may hold ANSI color codes (SGR), and nothing
   * else that is not printable: it is shown as styled text, never as markup.
   */
  text: string;
  /** Longer than OpenTig shows: the rest is on GitHub. */
  clipped?: true;
}

export interface ActionJobLogStep {
  /** GitHub's step number; null for lines OpenTig could not place in a step. */
  number: number | null;
  name: string;
  status: string;
  conclusion: string | null;
  lines: ActionJobLogLine[];
  /** Lines of this step left out from its start because the log is larger than OpenTig shows. */
  omittedLines: number;
}

export type ActionJobLog =
  | {
    state: 'ready';
    jobId: number;
    steps: ActionJobLogStep[];
    /** Lines in what OpenTig read of the log. */
    totalLines: number;
    /** OpenTig read only the start of the log: it is larger than `ACTION_JOB_LOG_LIMITS.readBytes` or `readLines`. */
    readCut: boolean;
    /** Some lines were left out, or cut short, to stay within what OpenTig shows. */
    displayCut: boolean;
    /** OpenTig couldn't tell which lines belong to which step: `steps` holds the whole log as one. */
    unsplit?: true;
    /** Some steps were placed by their times, or among lines that fit as well: they may not line up exactly. */
    uncertain?: true;
  }
  /** GitHub serves a job's log once the job has finished. */
  | { state: 'pending'; jobId: number }
  /** GitHub has no log for it: the job never ran, or its log has expired. */
  | { state: 'unavailable'; jobId: number; reason: 'not-run' | 'expired' };

/** How much of a job's log OpenTig reads and shows. */
export const ACTION_JOB_LOG_LIMITS = {
  /** Read from GitHub; past this, only the start is shown. */
  readBytes: 16 * 1024 * 1024,
  /** Lines read, of a log of very short lines; past this, too, only the start is shown. */
  readLines: 500_000,
  /** Lines shown, of all steps; failed steps keep their last lines first. */
  lines: 20_000,
  /** UTF-8 bytes shown, of all lines as they are sent, well within what one answer may carry. */
  bytes: 2_400_000,
  /** Characters of one line. */
  lineCharacters: 2_000,
} as const;

export interface CreatePullRequestInput {
  expectedAccount?: { login: string; revision: number };
  repositoryId: string;
  title: string;
  body: string;
  base: string;
  draft: boolean;
}

export interface CreatePullRequestResult {
  url: string;
  number: number | null;
}

export interface GeneratePullRequestDraftInput {
  repositoryId: string;
  base: string;
  harness: AiHarnessId;
  model: string;
  requestId: string;
}

export interface GeneratedPullRequestDraft {
  coverage?: import('./pull-request-context').PullRequestContextCoverage;
  title: string;
  body: string;
  harness: AiHarnessId;
  model: string;
  contextWasTruncated: boolean;
}

export type UiFontPreference = 'geist' | 'plus-jakarta-sans' | 'space-grotesk';
export type MonoFontPreference = 'geist-mono' | 'jetbrains-mono' | 'inconsolata' | 'departure' | 'space-grotesk';

export interface Preferences {
  theme: ThemePreference;
  diffView: DiffViewPreference;
  changesLayout: ChangesLayoutPreference;
  wrapLines: boolean;
  sidebarWidth: number;
  /** Desktop only: the sidebar shows as a narrow rail of section icons. */
  sidebarCollapsed: boolean;
  showDotEnvFiles: boolean;
  /** The Files editor shows who last changed the hovered or caret line. */
  lineBlame: boolean;
  uiZoom: number;
  uiFont: UiFontPreference;
  monoFont: MonoFontPreference;
  commitMessageHarness: AiHarnessId;
  commitMessageModels: Partial<Record<AiHarnessId, string>>;
  aiExecutablePaths: Partial<Record<AiHarnessId, string>>;
  /** The data folder of the account each CLI uses; none for the CLI's own default. */
  aiAccountHomes: Partial<Record<AiHarnessId, string>>;
  shortcutOverrides: ShortcutOverrides;
  doubleControlShortcutEnabled: boolean;
  /** Seconds between background `git fetch` checks. `0` disables periodic fetch. */
  remoteFetchIntervalSeconds: number;
}

export type OpenTigRuntimeMode = 'desktop' | 'headless';
export type OpenTigPlatform = 'win32' | 'darwin' | 'linux' | 'other';

/** Serializable runtime and host capabilities exposed by the server boundary. */
export interface OpenTigCapabilities {
  runtimeMode: OpenTigRuntimeMode;
  platform: OpenTigPlatform;
  systemTrash: boolean;
  nativePicker: boolean;
  fileClipboard: boolean;
  revealInFileManager: boolean;
  githubCli: GhCliStatus;
  aiProviders: AiHarnessStatus[];
}

/**
 * Where a server with `repositoryPerClient` has the connection that asked, sent with the answer to
 * the bootstrap and to every open. `attached` is false when the open did not take, because the
 * connection was moved, reconnected or opened something else since it was asked. `ticket` orders
 * these answers and moves: the highest is where the server has the connection.
 */
export interface ClientAttachment {
  attached: boolean;
  repositoryId: string | null;
  ticket: number;
}

/** More about a `repository.changed` event, from a server with `repositoryPerClient`. */
export interface RepositoryChangeDetails {
  /** News of the watch that needs no read. */
  refresh?: false;
  /** The repository was relocated, to this id, with the saved repositories after it. */
  relocatedTo?: RepositoryInfo;
  recentRepositories?: RecentRepository[];
}

/** Why and from where a server moved a client (see the `repository.active-changed` event). */
export interface RepositoryMove {
  previousId: string;
  reason: 'removed' | 'relocated';
  recentRepositories?: RecentRepository[];
}

export interface BootstrapRequest {
  repositoryId?: string;
}

export interface BootstrapData {
  recentRepositories: RecentRepository[];
  repositoryProjects: RepositoryProject[];
  filesTreeStates: FilesTreeState[];
  openFilesStates: OpenFilesState[];
  activeRepository: RepositoryInfo | null;
  preferences: Preferences;
  performanceAutomation: boolean;
  /** Saved repositories whose folder no longer exists on the server. */
  unavailableRepositoryIds?: string[];
  /** The repository that was active last time, when it could not be restored because its folder is gone. */
  unavailableActiveRepositoryId?: string | null;
  /** Present when bootstrap arrived through the authoritative server transport. */
  server?: OpenTigServerIdentity;
  /**
   * How the active repository is watched for changes, with the watch's id while it reports every change.
   * Absent while the watch is being set up: an announcement follows.
   */
  activeRepositoryWatch?: { state: RepositoryWatchState; watchId?: string };
  /** See `ClientAttachment`. */
  attachment?: ClientAttachment;
  /** Saved repositories relocated during this server's run, by their old id: addresses and steps under one follow it. */
  relocatedRepositoryIds?: Record<string, string>;
}

/** Another saved repository found in the folder a moved repository now lives in. */
export interface RepositoryRelocationCandidate {
  id: string;
  name: string;
  previousPath: string;
  path: string;
}

export interface RepositoryRelocationSearch {
  /** The folder that was searched, shown so the user knows where OpenTig looked. */
  searchedPath: string;
  candidates: RepositoryRelocationCandidate[];
  /** Repositories that are still missing and were not found there. */
  unresolved: { id: string; name: string; previousPath: string }[];
}

export interface RepositoryRelocationResult {
  relocated: { previousId: string; repository: RepositoryInfo }[];
  failed: { id: string; name: string; message: string }[];
}

export interface ServerDirectoryListing {
  path: string;
  parentPath: string | null;
  repository: { branch: string | null } | null;
  locations: { name: string; path: string; kind: 'home' | 'documents' | 'downloads' }[];
  directories: { name: string; path: string; repository: { branch: string | null } | null }[];
}

/**
 * Compatibility facade exposed by the current preload bridge. Execution
 * ownership is defined by OpenTigServerApi and OpenTigDesktopApi.
 */
export interface OpenTigApi {
  app: {
    /**
     * `repositoryId`: the repository this client was on, which a server with `repositoryPerClient`
     * opens for it alone. Older servers ignore it.
     */
    bootstrap(request?: BootstrapRequest): Promise<BootstrapData>;
    gitStatus(): Promise<GitToolStatus>;
    /** Sets user.name/email globally; refuses to replace an existing global identity. */
    setGlobalGitIdentity(input: GitIdentityInput): Promise<void>;
    capabilities(): Promise<OpenTigCapabilities>;
    setPreferences(preferences: Partial<Preferences>): Promise<Preferences>;
    setFilesTreeExpandedPaths(repositoryId: string, expandedPaths: string[]): Promise<void>;
    setOpenFilesState(repositoryId: string, tabs: OpenFileTab[], activePath: string | null, previewPath: string | null): Promise<void>;
    setZoomFactor(factor: number): void;
    setTitleBarTheme(dark: boolean): Promise<void>;
  };
  clipboard: {
    /** Native file paths exposed only in direct response to an explicit paste action. */
    readFilePaths(): Promise<string[]>;
    /** Native clipboard image used by Files paste when no file paths are present. */
    readImagePng(): Promise<Uint8Array | null>;
  };
  repository: {
    /** Native directory picker only; opening and Git validation stay server-owned. */
    select(title?: string): Promise<string | null>;
    /** Native moved-repository confirmation and directory picker. */
    selectRelocation(repositoryName: string, previousPath: string): Promise<string | null>;
    openPath(path: string): Promise<RepositoryInfo>;
    /** Inspect a candidate without adding it or changing the active repository. */
    preparePath(path: string): Promise<RepositoryInfo>;
    /** Starts a server-side clone job that survives client disconnects. */
    clone(input: CloneRepositoryInput): Promise<CloneJob>;
    cloneStatus(jobId: string): Promise<CloneJob | null>;
    cancelClone(jobId: string): Promise<void>;
    /** Add/activate the candidate after reviewing its account configuration. */
    completeSetup(id: string, accountRevision: number): Promise<RepositoryInfo>;
    /** Browse folders on the server before opening a repository. Defaults to the server home. */
    browseDirectories(path?: string): Promise<ServerDirectoryListing>;
    openRecent(id: string): Promise<RepositoryInfo>;
    relocateRecent(id: string, path: string): Promise<RepositoryInfo>;
    /** Saved repositories whose folder no longer exists. */
    unavailableRecent(): Promise<string[]>;
    /** After one repository moved from previousPath to path, find the other missing repositories near its new folder. */
    findRelocations(previousPath: string, path: string): Promise<RepositoryRelocationSearch>;
    /** Updates several saved locations at once without changing the active repository. */
    relocateRecents(entries: { id: string; path: string }[]): Promise<RepositoryRelocationResult>;
    forget(repositoryKey: string): Promise<RepositoryOrganization>;
    getStatus(id: string, includeStats?: boolean): Promise<RepositoryStatus>;
    getFiles(id: string): Promise<FileTreeEntry[]>;
    /** One level of a folder the tree left collapsed (ignored folders such as node_modules/). */
    getDirectoryEntries(id: string, path: string): Promise<FileTreeEntry[]>;
    readFile(id: string, path: string, allowLarge?: boolean): Promise<FileResult>;
    readImage(id: string, path: string): Promise<ImageFileResult>;
    /** Who last changed each line of a tracked file; `draft` blames unsaved editor text instead of the saved file. */
    lineBlame(id: string, path: string, draft?: string): Promise<LineBlameResult>;
    /** Discovers a favicon or app icon in the repository root when one exists. */
    getFavicon(id: string): Promise<RepositoryFavicon | null>;
    writeFile(id: string, path: string, content: string, expectedContent: string): Promise<WriteFileResult>;
    getAbsolutePath(id: string, path: string): Promise<string>;
    copyEntries(id: string, paths: string[]): Promise<CopyEntriesResult>;
    cutEntries(id: string, paths: string[]): Promise<CutEntriesResult>;
    pasteEntries(id: string, targetDirectory: string, sourcePaths: string[], cutTransferId?: string | null, imagePng?: Uint8Array | null): Promise<PasteEntriesResult>;
    /** Which of these names a folder already has, to ask before adding files. Only on a server with `fileImports`. */
    importConflicts(id: string, targetDirectory: string, names: string[]): Promise<ImportConflict[]>;
    /** Copies files from outside the repository into one of its folders. Only on a server with `fileImports`. */
    importEntries(id: string, targetDirectory: string, source: ImportSource, answer: ImportConflictAnswer | null): Promise<ImportEntriesResult>;
    moveEntry(id: string, path: string, targetDirectory: string): Promise<MoveEntryResult>;
    moveEntries(id: string, paths: string[], targetDirectory: string): Promise<MoveEntriesResult>;
    deleteEntry(id: string, path: string): Promise<DeleteEntryResult>;
    deleteEntries(id: string, paths: string[]): Promise<DeleteEntriesResult>;
    revealEntry(id: string, path: string): Promise<void>;
    /** Opens the folder of the repository or worktree in the system's file manager. Desktop only. */
    openFolder(id: string): Promise<void>;
    renameEntry(id: string, path: string, newName: string): Promise<RenameEntryResult>;
    createEntry(id: string, targetDirectory: string, name: string, kind: 'file' | 'directory'): Promise<CreateEntryResult>;
    /** Full-text search over the working tree, ignoring files Git ignores. */
    search(id: string, options: SearchOptions): Promise<SearchResult>;
    replaceSearch(id: string, request: SearchReplaceRequest): Promise<SearchReplaceResult>;
    fileHistoryState(id: string): Promise<FileHistoryState>;
    /** The last state the server saved for the repository, or null. Only on a server whose identity has `repositorySnapshots`. */
    snapshot(id: string): Promise<RepositorySnapshot | null>;
    undoFileOperation(id: string): Promise<FileHistoryResult>;
    redoFileOperation(id: string): Promise<FileHistoryResult>;
  };
  diff: {
    get(request: DiffRequest): Promise<DiffResult>;
    getCommit(repositoryId: string, oid: string): Promise<DiffResult>;
    getCommitFile(repositoryId: string, oid: string, path: string, oldPath?: string): Promise<DiffResult>;
    /**
     * Both versions of the file a diff compares, whole, so the diff can be read in the context of the
     * whole file. `maxBytes` bounds the two together. Only on a server whose identity has `fileVersions`.
     */
    getFileVersions(request: FileVersionsRequest, maxBytes: number): Promise<FileVersionsResult>;
  };
  index: {
    stage(repositoryId: string, paths: string[]): Promise<GitResult>;
    unstage(repositoryId: string, paths: string[]): Promise<GitResult>;
    discard(repositoryId: string, paths: string[]): Promise<GitResult>;
    stageAll(repositoryId: string): Promise<GitResult>;
    unstageAll(repositoryId: string): Promise<GitResult>;
    /**
     * Clears one file Git lists as changed whose content is the staged version (a diff's `stat-only`):
     * Git records its size and times again. Stages nothing, and fails when the content differs.
     */
    refresh(repositoryId: string, path: string): Promise<GitResult>;
    prepareCommitGroup(input: PrepareCommitGroupInput): Promise<GitResult>;
    updateConflict(repositoryId: string, path: string, content: string): Promise<GitResult>;
    resolveConflict(repositoryId: string, path: string, content: string): Promise<GitResult>;
  };
  commits: {
    authorship(repositoryId: string): Promise<CommitAuthorship>;
    setAuthorship(repositoryId: string, input: SetCommitAuthorshipInput): Promise<CommitAuthorship>;
    create(repositoryId: string, message: string): Promise<CommitResult>;
    undoLatest(repositoryId: string, expectedOid: string): Promise<UndoLatestCommitResult>;
    list(repositoryId: string, cursor?: string): Promise<CommitPage>;
    files(repositoryId: string, oid: string): Promise<CommitFile[]>;
    /**
     * The commits that changed a file, newest first, following its renames, a page at a time from
     * `cursor`. Only on a server whose identity has `fileHistory`.
     */
    fileHistory(repositoryId: string, path: string, cursor?: string): Promise<FileHistoryPage>;
    /** Whether a full hash names a commit in the local repository, so a link to it can open the commit viewer. */
    /** `localOnly` looks in the clone alone, never fetching a missing object from a partial clone's remote. */
    recognize(repositoryId: string, oid: string, localOnly?: boolean): Promise<boolean>;
    /** Commits on HEAD that `oid` does not reach, such as those made after a merged pull request's head. Null when `oid` is not a commit in the local repository. */
    countAfter(repositoryId: string, oid: string): Promise<number | null>;
  };
  refs: {
    listBranches(repositoryId: string): Promise<BranchInfo[]>;
    /** Refuses with `agents-working` while an agent works in the folder, unless `allowAgents` confirms it. */
    switchBranch(repositoryId: string, branch: string, moveChanges: boolean, allowAgents?: boolean): Promise<BranchSwitchResult>;
    listWorktrees(repositoryId: string): Promise<WorktreeInfo[]>;
    /** Worktrees in which a coding agent is working, or that one made; the others are left out. */
    worktreeAgents(repositoryId: string): Promise<WorktreeAgents[]>;
    selectWorktree(repositoryId: string, path: string): Promise<RepositoryInfo>;
    pull(repositoryId: string, options?: PullOptions): Promise<PullResult>;
    pushContext(repositoryId: string, remote?: string): Promise<import('./repository-access').PublicationContext>;
    push(repositoryId: string, publish?: PublishBranchOptions, expectedContext?: string): Promise<PushResult>;
    /** Updates remote-tracking refs without merging or rebasing. */
    fetch(repositoryId: string): Promise<FetchResult>;
    /** Local and remote branches plus every worktree; runs no per-worktree status scan. */
    localRefsSnapshot(repositoryId: string): Promise<LocalRefsSnapshot>;
    branchDetails(request: BranchDetailsRequest): Promise<BranchDetails>;
    remoteBranchDetails(request: BranchDetailsRequest): Promise<RemoteBranchDetails>;
    createTrackingBranch(request: CreateTrackingBranchRequest): Promise<TrackingBranchCreationResult>;
    deleteRemoteBranch(request: DeleteRemoteBranchRequest): Promise<RemoteBranchDeletionResult>;
    fetchBranches(repositoryId: string): Promise<FetchResult>;
    worktreeDetails(request: WorktreeDetailsRequest): Promise<WorktreeDetails>;
    /** Deletes a branch safely unless the user explicitly confirmed force. */
    deleteBranch(request: DeleteBranchRequest): Promise<BranchDeletionResult>;
    /** Removes a worktree; dirty state and branch deletion require explicit confirmation. */
    removeWorktree(request: RemoveWorktreeRequest): Promise<WorktreeRemovalResult>;
    /** Reconnects a worktree whose `.git` file no longer leads back to this repository. */
    repairWorktree(request: WorktreeDetailsRequest): Promise<WorktreeRepairResult>;
  };
  ai: {
    repositoryInstructions(repositoryId: string): Promise<RepositoryAiInstructionsStatus>;
    setRepositoryInstructions(repositoryId: string, enabled: boolean): Promise<RepositoryAiInstructionsStatus>;
    statuses(forceRefresh?: boolean): Promise<AiHarnessStatus[]>;
    /** These, up to `cancelSignIn`, only on a server with `aiAccounts`. */
    accounts(harness: AiAccountHarnessId): Promise<AiAccount[]>;
    executables(harness: AiHarnessId): Promise<AiExecutable[]>;
    /** Runs the CLI's own sign-in; `signInStatus` says how it goes. */
    startSignIn(harness: AiAccountHarnessId, home: string): Promise<CliSignIn>;
    signInStatus(id: string): Promise<CliSignIn>;
    submitSignInCode(id: string, code: string): Promise<CliSignIn>;
    cancelSignIn(id: string): Promise<void>;
    generateCommitMessage(input: GenerateCommitMessageInput): Promise<GeneratedCommitMessage>;
    /** Local diagnostic history of AI runs. Metadata only; never prompts. */
    log(): Promise<AiLogEntry[]>;
    clearLog(): Promise<void>;
    cancelGeneration(requestId: string): Promise<void>;
  };
  github: {
    accountsStatus(forceRefresh?: boolean): Promise<GitHubAccountsStatus>;
    /** GitHub CLI's own sign-in, only on a server with `githubSignIn`. */
    startSignIn(): Promise<CliSignIn>;
    signInStatus(id: string): Promise<CliSignIn>;
    cancelSignIn(id: string): Promise<void>;
    setDefaultAccount(login: string): Promise<GitHubAccountsStatus>;
    /** The account for every repository of an organization or user that has none of its own; null removes it. */
    setOrganizationAccount(owner: string, login: string | null): Promise<GitHubAccountsStatus>;
    repositoryAccount(repositoryId: string, forceRefresh?: boolean): Promise<GitHubRepositoryAccount>;
    setRepositoryAccount(repositoryId: string, selection: GitHubAccountSelection, expectedRevision?: number): Promise<GitHubRepositoryAccount>;
    status(forceRefresh?: boolean): Promise<GhCliStatus>;
    repositoryInfo(repositoryId: string): Promise<GitHubRepositoryInfo>;
    /** Without stack membership, which `listPullRequestStacks` reads separately so the branch's PR doesn't wait for it. */
    findPullRequestForBranch(repositoryId: string, branchName: string): Promise<PullRequestSummary | null>;
    /** Without stack membership, which `listPullRequestStacks` reads separately so the list doesn't wait for it. */
    /** `fresh` asks GitHub even when the backend read the list moments ago, as a manual refresh should. */
    listPullRequests(repositoryId: string, states: PullRequestState[], fresh?: boolean): Promise<PullRequestSummary[]>;
    /** The line counts `listPullRequests` leaves out of its closed and merged PRs, for the same states. */
    listPullRequestLineCounts(repositoryId: string, states: PullRequestState[]): Promise<PullRequestLineCounts[]>;
    /** Which of these PRs belong to a native stack. Optional metadata: a failed read is an empty list. */
    listPullRequestStacks(repositoryId: string, numbers: number[]): Promise<Array<{ number: number; stack: PullRequestStackMembership }>>;
    /** `fresh` asks GitHub even when the backend read the pull request moments ago, as a manual refresh should. */
    getPullRequest(repositoryId: string, number: number, fresh?: boolean): Promise<PullRequestDetails>;
    getPullRequestLiveState(repositoryId: string, number: number): Promise<PullRequestLiveState>;
    getPullRequestConversation(repositoryId: string, number: number, fresh?: boolean): Promise<PullRequestConversation>;
    runPullRequestAction(input: PullRequestActionInput): Promise<PullRequestActionResult>;
    updatePullRequest(input: UpdatePullRequestInput): Promise<void>;
    commentOnPullRequest(input: CommentOnPullRequestInput): Promise<void>;
    reviewPullRequest(input: ReviewPullRequestInput): Promise<void>;
    editPullRequestEntry(input: EditPullRequestEntryInput): Promise<void>;
    deletePullRequestEntry(input: DeletePullRequestEntryInput): Promise<void>;
    getPullRequestStack(repositoryId: string, number: number): Promise<PullRequestStack | null>;
    /** `range` is the base and head from the PR's details, which spares asking GitHub for them again. */
    getPullRequestDiff(repositoryId: string, number: number, range?: { baseOid: string; headOid: string }): Promise<DiffResult>;
    getPullRequestCommitDiff(repositoryId: string, oid: string): Promise<DiffResult>;
    /** The files a pull request, or one of its commits, changes. Only on a server whose identity has `pullRequestFiles`. */
    getPullRequestFiles(repositoryId: string, number: number, scope: PullRequestFilesScope): Promise<PullRequestFileList>;
    /** One file's diff in a pull request or one of its commits. Only on a server whose identity has `pullRequestFiles`. */
    getPullRequestFileDiff(repositoryId: string, number: number, scope: PullRequestFilesScope, file: { path: string; oldPath?: string | null }): Promise<DiffResult>;
    /** Both versions of the file that diff compares, as `diff.getFileVersions` reads them. Only on a server whose identity has `fileVersions`. */
    getPullRequestFileVersions(repositoryId: string, number: number, scope: PullRequestFilesScope, file: { path: string; oldPath?: string | null }, maxBytes: number): Promise<FileVersionsResult>;
    getPullRequestCommits(repositoryId: string, number: number): Promise<PullRequestCommitList>;
    /**
     * The picture of a commit's author, as GitHub links that commit to an account in the repository's
     * GitHub remote. Null when there is none to show, for whatever reason. Only on a server whose
     * identity has `commitAuthorAvatars`.
     */
    getCommitAuthorAvatar(repositoryId: string, oid: string): Promise<string | null>;
    createPullRequest(input: CreatePullRequestInput): Promise<CreatePullRequestResult>;
    listReleases(repositoryId: string, fresh?: boolean): Promise<ReleaseSummary[]>;
    getRelease(repositoryId: string, tagName: string): Promise<ReleaseDetails>;
    checkReleaseTag(repositoryId: string, tagName: string): Promise<ReleaseTagCheck>;
    createRelease(input: CreateReleaseInput): Promise<void>;
    updateRelease(input: UpdateReleaseInput): Promise<void>;
    deleteDraftRelease(input: DeleteDraftReleaseInput): Promise<void>;
    publishRelease(input: PublishReleaseInput): Promise<void>;
    listWorkflows(repositoryId: string): Promise<RepositoryWorkflowList>;
    /** Active workflows, with what starts each one and the inputs of a manual run. */
    listRunnableWorkflows(repositoryId: string): Promise<RunnableWorkflowList>;
    /** The workflow file's triggers on another branch, whose inputs can differ. */
    getWorkflowTriggers(repositoryId: string, path: string, ref: string): Promise<WorkflowTriggers | null>;
    runWorkflow(input: RunWorkflowInput): Promise<void>;
    /** The latest workflow runs, optionally of one workflow. */
    listActionRuns(repositoryId: string, workflowId: number | null, page?: number): Promise<ActionRunPage>;
    /** A run with its jobs, steps and the dependency graph of its workflow. */
    getActionRun(repositoryId: string, runId: number): Promise<ActionRunDetails>;
    /** A finished job's log, by step. Only on a server whose identity has `actionJobLogs`. */
    getActionJobLog(repositoryId: string, jobId: number): Promise<ActionJobLog>;
    generateDraft(input: GeneratePullRequestDraftInput): Promise<GeneratedPullRequestDraft>;
    cancelDraft(requestId: string): Promise<void>;
  };
  diagnostics: {
    list(): Promise<ProblemLogEntry[]>;
    clear(): Promise<void>;
    record(entry: Pick<ProblemLogRecordInput, 'operation' | 'message'> & Partial<Pick<ProblemLogRecordInput, 'level' | 'code' | 'repositoryId'>>): Promise<void>;
  };
  events: {
    onAiInstructionsChanged(callback: (repositoryIds: string[]) => void): () => void;
    /** `detected` reports an account OpenTig chose for the listed repository because the default had no access. */
    onGitHubAccountsChanged(callback: (repositoryIds?: string[], inventoryChanged?: boolean, detected?: GitHubAccountDetection) => void): () => void;
    /** The connection to the server came back, after events may have been missed. */
    /** `data`: the start-up answer of the new connection, with the saved repositories and relocations as at start-up. */
    onReconnected(callback: (data?: BootstrapData) => void): () => void;
    /** `watch` is set when the server's watch of the repository ran into trouble or recovered. */
    /** `details.refresh === false`: news of the watch that needs no read (see the `repository.changed` event). */
    onRepositoryChanged(callback: (repositoryId: string, scope: RepositoryChangeScope, watch?: RepositoryWatchState, watchId?: string, details?: RepositoryChangeDetails) => void): () => void;
    /** `move`: a server with `repositoryPerClient` moved this client off a removed worktree or a relocated repository. */
    onActiveRepositoryChanged(callback: (repository: RepositoryInfo, move?: RepositoryMove) => void): () => void;
  };
  projects: {
    create(name: string): Promise<RepositoryOrganization>;
    rename(projectId: string, name: string): Promise<RepositoryOrganization>;
    remove(projectId: string): Promise<RepositoryOrganization>;
    assign(repositoryKey: string, projectId: string | null): Promise<RepositoryOrganization>;
    moveProject(projectId: string, toIndex: number): Promise<RepositoryOrganization>;
    moveRepository(repositoryKey: string, toIndex: number): Promise<RepositoryOrganization>;
  };
}

export type IpcResult<T> = { ok: true; value: T } | { ok: false; error: SerializedOperationError };

export const IPC = {
  gitStatus: 'app:git-status', gitSetGlobalIdentity: 'app:git-set-global-identity',
  repositoryClone: 'repository:clone', repositoryCloneStatus: 'repository:clone-status', repositoryCancelClone: 'repository:cancel-clone',
  bootstrap: 'app:bootstrap', capabilities: 'app:capabilities', preferences: 'app:preferences', filesTreeStateUpdate: 'app:files-tree-state', openFilesStateUpdate: 'app:open-files-state', projectCreate: 'projects:create', projectRename: 'projects:rename', projectRemove: 'projects:remove', projectAssign: 'projects:assign', projectMove: 'projects:move', projectMoveRepository: 'projects:move-repository',
  repositoryPreparePath: 'repository:prepare-path', repositoryCompleteSetup: 'repository:complete-setup', repositoryOpenPath: 'repository:open-path', repositoryBrowseDirectories: 'repository:browse-directories', repositoryOpenRecent: 'repository:open-recent', repositoryRelocateRecent: 'repository:relocate-recent', repositoryUnavailableRecent: 'repository:unavailable-recent', repositoryFindRelocations: 'repository:find-relocations', repositoryRelocateRecents: 'repository:relocate-recents', repositoryForget: 'repository:forget', repositoryStatus: 'repository:status', repositoryFiles: 'repository:files', repositoryDirectoryEntries: 'repository:directory-entries',
  repositoryReadFile: 'repository:read-file', repositoryReadImage: 'repository:read-image', repositoryLineBlame: 'repository:line-blame', repositoryGetFavicon: 'repository:favicon', repositoryWriteFile: 'repository:write-file', repositoryAbsolutePath: 'repository:absolute-path',
  repositoryCopyEntries: 'repository:copy-entries', repositoryCutEntries: 'repository:cut-entries', repositoryPasteEntries: 'repository:paste-entries', repositoryImportConflicts: 'repository:import-conflicts', repositoryImportEntries: 'repository:import-entries', repositoryMoveEntry: 'repository:move-entry', repositoryDeleteEntry: 'repository:delete-entry',
  repositoryMoveEntries: 'repository:move-entries', repositoryDeleteEntries: 'repository:delete-entries', repositoryRenameEntry: 'repository:rename-entry', repositoryCreateEntry: 'repository:create-entry',
  repositoryFileHistoryState: 'repository:file-history-state', repositorySnapshot: 'repository:snapshot', repositoryUndoFileOperation: 'repository:undo-file-operation', repositoryRedoFileOperation: 'repository:redo-file-operation',
  repositorySearch: 'repository:search', repositoryReplaceSearch: 'repository:replace-search',
  diffGet: 'diff:get', diffCommit: 'diff:commit', diffCommitFile: 'diff:commit-file', diffFileVersions: 'diff:file-versions', indexStage: 'index:stage',
  indexUnstage: 'index:unstage', indexDiscard: 'index:discard', indexStageAll: 'index:stage-all', indexUnstageAll: 'index:unstage-all', indexRefresh: 'index:refresh', indexPrepareCommitGroup: 'index:prepare-commit-group', indexUpdateConflict: 'index:update-conflict', indexResolveConflict: 'index:resolve-conflict', commitCreate: 'commit:create', commitUndoLatest: 'commit:undo-latest',
  commitsList: 'commits:list', commitsFiles: 'commits:files', commitsFileHistory: 'commits:file-history', commitsRecognize: 'commits:recognize', commitsCountAfter: 'commits:count-after', commitAuthorship: 'commits:authorship', commitSetAuthorship: 'commits:set-authorship', branchesList: 'refs:branches', branchSwitch: 'refs:switch', worktreesList: 'refs:worktrees', worktreeAgents: 'refs:worktree-agents',
  worktreeSelect: 'refs:select-worktree', refsPull: 'refs:pull', refsPush: 'refs:push', refsPushContext: 'refs:push-context', refsFetch: 'refs:fetch',
  localRefsSnapshot: 'refs:local-snapshot', branchDetails: 'refs:branch-details', worktreeDetails: 'refs:worktree-details',
  branchDelete: 'refs:delete-branch', worktreeRemove: 'refs:remove-worktree', worktreeRepair: 'refs:repair-worktree',
  remoteBranchDetails: 'refs:remote-branch-details', trackingBranchCreate: 'refs:create-tracking-branch', remoteBranchDelete: 'refs:delete-remote-branch', branchesFetch: 'refs:fetch-branches',
  aiRepositoryInstructions: 'ai:repository-instructions', aiSetRepositoryInstructions: 'ai:set-repository-instructions',
  aiStatuses: 'ai:statuses', aiAccounts: 'ai:accounts', aiExecutables: 'ai:executables', aiSignInStart: 'ai:sign-in-start', aiSignInStatus: 'ai:sign-in-status', aiSignInCode: 'ai:sign-in-code', aiSignInCancel: 'ai:sign-in-cancel', aiGenerateCommitMessage: 'ai:generate-commit-message', aiCancelGeneration: 'ai:cancel-generation', aiLog: 'ai:log', aiClearLog: 'ai:clear-log',
  diagnosticsList: 'diagnostics:list', diagnosticsClear: 'diagnostics:clear', diagnosticsRecord: 'diagnostics:record',
  githubAccountsStatus: 'github:accounts-status', githubSignInStart: 'github:sign-in-start', githubSignInStatus: 'github:sign-in-status', githubSignInCancel: 'github:sign-in-cancel', githubSetDefaultAccount: 'github:set-default-account', githubSetOrganizationAccount: 'github:set-organization-account', githubRepositoryAccount: 'github:repository-account', githubSetRepositoryAccount: 'github:set-repository-account',
  githubStatus: 'github:status', githubRepositoryInfo: 'github:repository-info', githubPrForBranch: 'github:pr-for-branch', githubPrList: 'github:pr-list', githubPrView: 'github:pr-view', githubPrLiveState: 'github:pr-live-state', githubPrConversation: 'github:pr-conversation', githubPrAction: 'github:pr-action', githubPrUpdate: 'github:pr-update', githubPrComment: 'github:pr-comment', githubPrReview: 'github:pr-review', githubPrEntryEdit: 'github:pr-entry-edit', githubPrEntryDelete: 'github:pr-entry-delete',
  githubPrStack: 'github:pr-stack', githubPrListStacks: 'github:pr-list-stacks', githubPrListLineCounts: 'github:pr-list-line-counts', githubPrDiff: 'github:pr-diff', githubPrCommitDiff: 'github:pr-commit-diff', githubPrFiles: 'github:pr-files', githubPrFileDiff: 'github:pr-file-diff', githubPrFileVersions: 'github:pr-file-versions', githubPrCommits: 'github:pr-commits', githubCommitAuthorAvatar: 'github:commit-author-avatar', githubPrCreate: 'github:pr-create', githubReleaseList: 'github:release-list', githubReleaseView: 'github:release-view', githubReleaseTag: 'github:release-tag', githubReleaseCreate: 'github:release-create', githubReleaseUpdate: 'github:release-update', githubReleaseDelete: 'github:release-delete', githubReleasePublish: 'github:release-publish', githubWorkflowList: 'github:workflow-list', githubWorkflowRunnable: 'github:workflow-runnable', githubWorkflowTriggers: 'github:workflow-triggers', githubWorkflowRun: 'github:workflow-run', githubActionRunList: 'github:action-run-list', githubActionRunView: 'github:action-run-view', githubActionJobLog: 'github:action-job-log', githubPrDraft: 'github:pr-draft', githubPrDraftCancel: 'github:pr-draft-cancel',
} as const;
