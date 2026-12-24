import { GitOperationError } from '../../shared/errors';
import { FILE_VERSION_MAX_BYTES } from '../../shared/contracts';
import { AiOperationError, GhOperationError } from '../../shared/errors';
import type { AiAccountHarnessId, AiHarnessId, BranchDetailsRequest, CommentOnPullRequestInput, CreatePullRequestInput, CreateReleaseInput, DeleteDraftReleaseInput, DeletePullRequestEntryInput, EditPullRequestEntryInput, PublishReleaseInput, RunWorkflowInput, UpdateReleaseInput, PullRequestActionInput, ReviewPullRequestInput, UpdatePullRequestInput, DeleteBranchRequest, FileVersionsRequest, GenerateCommitMessageInput, GeneratePullRequestDraftInput, PrepareCommitGroupInput, PublishBranchOptions, PullOptions, PullRequestFilesScope, PullRequestState, RemoveWorktreeRequest, WorktreeDetailsRequest, ImportConflictAnswer, ImportSource } from '../../shared/contracts';
import { MAX_PROJECT_NAME_LENGTH, MAX_REPOSITORY_KEY_LENGTH, normalizeRepositoryKey } from '../../shared/repository-projects';
import { isFilesTreeRepositoryId, MAX_FILES_TREE_PATHS, normalizeExpandedPaths, normalizeFilesTreePath } from '../../shared/files-tree-state';
import { isOpenFilesRepositoryId, MAX_OPEN_FILE_TABS, normalizeOpenFilePath, type OpenFileTab } from '../../shared/open-files-state';
import { SEARCH_MAX_QUERY_LENGTH, SEARCH_MAX_REPLACEMENT_LENGTH, SEARCH_REPLACE_MAX_FILES, type SearchOptions, type SearchReplaceRequest } from '../../shared/search';
import { z } from 'zod';
import type { CreateTrackingBranchRequest, DeleteRemoteBranchRequest } from '../../shared/contracts';
import { booleanWithDefaultSchema, boundedStringSchema, parseRecord } from '../schemas/runtime';

const plainStringArraySchema = z.array(z.string());
const searchOptionsSchema = z.object({
  query: z.string().min(1).max(SEARCH_MAX_QUERY_LENGTH).refine((value) => !value.includes('\0')),
  matchCase: z.unknown().optional(),
  wholeWord: z.unknown().optional(),
  regex: z.unknown().optional(),
  includeIgnored: z.unknown().optional(),
});
const openFileTabSchema = z.object({ path: z.unknown(), pinned: z.boolean() });
const aiHarnessSchema = z.enum(['codex', 'claude', 'opencode', 'grok']);
const pullRequestStateSchema = z.enum(['OPEN', 'CLOSED', 'MERGED']);

export function stringArg(value: unknown, operation: string, maxLength = 32_768): string {
  const parsed = boundedStringSchema(maxLength, { controls: false }).safeParse(value);
  if (!parsed.success) {
    throw new GitOperationError({ code: 'INVALID_ARGUMENT', operation, message: 'Invalid argument.' });
  }
  return parsed.data;
}

/** What a client asks of the bootstrap: the repository it was on, by the id this server gave it. */
export function bootstrapRequestArg(value: unknown): { repositoryId: string | null } {
  // Older clients send no argument.
  if (value === undefined || value === null) return { repositoryId: null };
  if (typeof value !== 'object' || Array.isArray(value)) throw new GitOperationError({ code: 'INVALID_ARGUMENT', operation: 'bootstrap', message: 'Invalid bootstrap request.' });
  const { repositoryId, ...rest } = value as Record<string, unknown>;
  if (Object.keys(rest).length > 0) throw new GitOperationError({ code: 'INVALID_ARGUMENT', operation: 'bootstrap', message: 'Invalid bootstrap request.' });
  if (repositoryId === undefined || repositoryId === null) return { repositoryId: null };
  if (typeof repositoryId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(repositoryId)) throw new GitOperationError({ code: 'INVALID_ARGUMENT', operation: 'bootstrap', message: 'Invalid repository.' });
  return { repositoryId };
}

export function searchOptionsArg(value: unknown, operation: string): SearchOptions {
  const parsed = searchOptionsSchema.safeParse(value);
  if (!parsed.success) {
    throw new GitOperationError({ code: 'INVALID_ARGUMENT', operation, message: 'Invalid search.' });
  }
  return {
    query: parsed.data.query,
    matchCase: parsed.data.matchCase === true,
    wholeWord: parsed.data.wholeWord === true,
    regex: parsed.data.regex === true,
    includeIgnored: parsed.data.includeIgnored === true,
  };
}

export function pathsArg(value: unknown, operation: string): string[] {
  const parsed = plainStringArraySchema.safeParse(value);
  if (!parsed.success) {
    throw new GitOperationError({ code: 'INVALID_ARGUMENT', operation, message: 'Invalid path selection.' });
  }
  return parsed.data;
}

const importSourceSchema = z.union([
  z.strictObject({ paths: z.array(z.string().min(1).max(32_768)).min(1).max(1_000) }),
  z.strictObject({ uploadId: z.uuid() }),
]);
const importAnswerSchema = z.strictObject({ choice: z.enum(['keep-both', 'replace', 'skip']), names: z.array(z.string().max(255)).max(10_000) }).nullable();

export function importSourceArg(value: unknown, operation: string): ImportSource {
  const parsed = importSourceSchema.safeParse(value);
  if (!parsed.success) throw new GitOperationError({ code: 'INVALID_ARGUMENT', operation, message: 'Invalid argument.' });
  return parsed.data;
}

export function importAnswerArg(value: unknown, operation: string): ImportConflictAnswer | null {
  const parsed = importAnswerSchema.safeParse(value ?? null);
  if (!parsed.success) throw new GitOperationError({ code: 'INVALID_ARGUMENT', operation, message: 'Invalid argument.' });
  return parsed.data;
}

export function aiHarnessArg(value: unknown, operation: string): AiHarnessId {
  const parsed = aiHarnessSchema.safeParse(value);
  if (!parsed.success) throw new GitOperationError({ code: 'INVALID_ARGUMENT', operation, message: 'Invalid argument.' });
  return parsed.data;
}

export function aiAccountHarnessArg(value: unknown, operation: string): AiAccountHarnessId {
  const harness = aiHarnessArg(value, operation);
  if (harness === 'opencode') throw new GitOperationError({ code: 'INVALID_ARGUMENT', operation, message: 'OpenCode has no accounts to choose.' });
  return harness;
}

export function textArg(value: unknown, operation: string, maxLength: number): string {
  const parsed = boundedStringSchema(maxLength, { empty: true, controls: false }).safeParse(value);
  if (!parsed.success) {
    throw new GitOperationError({ code: 'INVALID_ARGUMENT', operation, message: 'Invalid content.' });
  }
  return parsed.data;
}

export function filesTreeStateArg(repositoryId: unknown, value: unknown, operation: string): { repositoryId: string; expandedPaths: string[] } {
  const paths = z.array(z.unknown()).max(MAX_FILES_TREE_PATHS).safeParse(value);
  if (!isFilesTreeRepositoryId(repositoryId) || !paths.success) {
    throw new GitOperationError({ code: 'INVALID_ARGUMENT', operation, message: 'Invalid Files tree state.' });
  }
  const expandedPaths: string[] = [];
  const seen = new Set<string>();
  for (const candidate of paths.data) {
    const normalized = normalizeFilesTreePath(candidate);
    if (!normalized) throw new GitOperationError({ code: 'INVALID_ARGUMENT', operation, message: 'Invalid Files tree state.' });
    if (!seen.has(normalized)) {
      seen.add(normalized);
      expandedPaths.push(normalized);
    }
  }
  return { repositoryId, expandedPaths: normalizeExpandedPaths(expandedPaths) };
}

/**
 * Validates one worktree's open-file tabs. The renderer supplies no timestamp:
 * the store stamps it, so a replayed message cannot outrank a newer record.
 */
export function openFilesStateArg(
  repositoryId: unknown,
  tabs: unknown,
  activePath: unknown,
  previewPath: unknown,
  operation: string,
): { repositoryId: string; tabs: OpenFileTab[]; activePath: string | null; previewPath: string | null } {
  const invalid = () => new GitOperationError({ code: 'INVALID_ARGUMENT', operation, message: 'Invalid open files state.' });
  const parsedTabs = z.array(openFileTabSchema).max(MAX_OPEN_FILE_TABS).safeParse(tabs);
  if (!isOpenFilesRepositoryId(repositoryId) || !parsedTabs.success) throw invalid();

  const normalizedTabs: OpenFileTab[] = [];
  const seen = new Set<string>();
  for (const input of parsedTabs.data) {
    const path = normalizeOpenFilePath(input.path);
    if (!path || typeof input.pinned !== 'boolean') throw invalid();
    if (seen.has(path)) continue;
    seen.add(path);
    normalizedTabs.push({ path, pinned: input.pinned });
  }

  const active = optionalOpenFilePath(activePath, invalid);
  const preview = optionalOpenFilePath(previewPath, invalid);
  if (active && !seen.has(active)) throw invalid();
  if (preview && !seen.has(preview)) throw invalid();

  return { repositoryId, tabs: normalizedTabs, activePath: active, previewPath: preview };
}

function optionalOpenFilePath(value: unknown, invalid: () => GitOperationError): string | null {
  if (value === null || value === undefined) return null;
  const normalized = normalizeOpenFilePath(value);
  if (!normalized) throw invalid();
  return normalized;
}

export function projectNameArg(value: unknown, operation: string): string {
  const parsed = z.string().safeParse(value);
  if (!parsed.success) throw invalidProject(operation);
  const name = parsed.data.trim();
  if (!name || name.length > MAX_PROJECT_NAME_LENGTH || hasControlCharacters(name)) throw invalidProject(operation);
  return name;
}

export function projectIdArg(value: unknown, operation: string): string {
  const parsed = boundedStringSchema(64).safeParse(value);
  if (!parsed.success) throw invalidProject(operation);
  return parsed.data;
}

export function nullableProjectIdArg(value: unknown, operation: string): string | null {
  return value === null ? null : projectIdArg(value, operation);
}

export function repositoryKeyArg(value: unknown, operation: string): string {
  const parsed = boundedStringSchema(MAX_REPOSITORY_KEY_LENGTH).safeParse(value);
  if (!parsed.success) throw invalidProject(operation);
  const key = normalizeRepositoryKey(parsed.data);
  if (!key) throw invalidProject(operation);
  return key;
}

export function oidArg(value: unknown, operation: string): string {
  const oid = stringArg(value, operation, 64);
  if (!z.string().regex(/^[0-9a-f]{40,64}$/i).safeParse(oid).success) {
    throw new GitOperationError({ code: 'INVALID_ARGUMENT', operation, message: 'Invalid commit.' });
  }
  return oid;
}

/** A pull request's base and head commits, when the caller already knows them. */
export function pullRequestRangeArg(value: unknown, operation: string): { baseOid: string; headOid: string } | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'object') throw new GitOperationError({ code: 'INVALID_ARGUMENT', operation, message: 'Invalid commit range.' });
  const range = value as Record<string, unknown>;
  return { baseOid: oidArg(range.baseOid, operation), headOid: oidArg(range.headOid, operation) };
}

/** Which changes of a pull request a file list or a file's diff is of: its range, and one of its commits or none. */
export function pullRequestFilesScopeArg(value: unknown, operation: string): PullRequestFilesScope {
  const range = pullRequestRangeArg(value, operation);
  if (!range) throw new GitOperationError({ code: 'INVALID_ARGUMENT', operation, message: 'Invalid commit range.' });
  const commitOid = (value as Record<string, unknown>).commitOid;
  return commitOid === undefined || commitOid === null ? range : { ...range, commitOid: oidArg(commitOid, operation) };
}

/** A file of a pull request, by its path and, for a rename, the path it had. */
export function pullRequestFileArg(value: unknown, operation: string): { path: string; oldPath: string | null } {
  if (!value || typeof value !== 'object') throw new GitOperationError({ code: 'INVALID_ARGUMENT', operation, message: 'Invalid file.' });
  const file = value as Record<string, unknown>;
  return { path: stringArg(file.path, operation, 4096), oldPath: file.oldPath === undefined || file.oldPath === null ? null : stringArg(file.oldPath, operation, 4096) };
}

/** Which diff's two versions of a file to read: a change in the worktree or the index, or a commit's. */
export function fileVersionsRequestArg(value: unknown, operation: string): FileVersionsRequest {
  if (!value || typeof value !== 'object') throw new GitOperationError({ code: 'INVALID_ARGUMENT', operation, message: 'Invalid file.' });
  const request = value as Record<string, unknown>;
  const repositoryId = stringArg(request.repositoryId, operation, 64);
  const path = stringArg(request.path, operation, 4096);
  if (request.kind === 'staged' || request.kind === 'unstaged') return { kind: request.kind, repositoryId, path };
  if (request.kind !== 'commit') throw new GitOperationError({ code: 'INVALID_ARGUMENT', operation, message: 'Invalid file.' });
  const oldPath = request.oldPath === undefined || request.oldPath === null ? undefined : stringArg(request.oldPath, operation, 4096);
  return { kind: 'commit', repositoryId, oid: oidArg(request.oid, operation), path, ...(oldPath === undefined ? {} : { oldPath }) };
}

/** How much both versions of a file may weigh together, at most what two versions at the limit do. */
export function fileVersionsBytesArg(value: unknown, operation: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > 2 * FILE_VERSION_MAX_BYTES) {
    throw new GitOperationError({ code: 'INVALID_ARGUMENT', operation, message: 'Invalid size.' });
  }
  return value;
}

const MAX_BRANCH_REF_LENGTH = 512;
const MAX_WORKTREE_PATH_LENGTH = 4_096;

export function publishBranchArg(value: unknown): PublishBranchOptions | undefined {
  if (value == null) return undefined;
  const request = requestObject(value, 'push');
  return {
    remote: refsString(request.remote, 'push', MAX_BRANCH_REF_LENGTH),
    expectedBranch: refsString(request.expectedBranch, 'push', MAX_BRANCH_REF_LENGTH),
    expectedOid: oidArg(request.expectedOid, 'push'),
    ...(request.asNewBranch === true ? { asNewBranch: true } : {}),
  };
}

/** A pull's options. Absent means the full pull, so an older client's request means what it always did. */
export function pullOptionsArg(value: unknown): PullOptions {
  if (value == null) return {};
  const request = requestObject(value, 'pull');
  if (request.fastForwardOnly !== undefined && typeof request.fastForwardOnly !== 'boolean') {
    throw new GitOperationError({ code: 'INVALID_ARGUMENT', operation: 'pull', message: 'Invalid pull options.' });
  }
  return request.fastForwardOnly ? { fastForwardOnly: true } : {};
}

export function branchDetailsArg(value: unknown, operation: string): BranchDetailsRequest {
  const request = requestObject(value, operation);
  return { repositoryId: refsString(request.repositoryId, operation, 64), fullName: refsString(request.fullName, operation, MAX_BRANCH_REF_LENGTH) };
}

export function worktreeDetailsArg(value: unknown, operation: string): WorktreeDetailsRequest {
  const request = requestObject(value, operation);
  return { repositoryId: refsString(request.repositoryId, operation, 64), path: refsString(request.path, operation, MAX_WORKTREE_PATH_LENGTH) };
}

export function deleteBranchArg(value: unknown, operation: string): DeleteBranchRequest {
  const request = requestObject(value, operation);
  return {
    repositoryId: refsString(request.repositoryId, operation, 64),
    fullName: refsString(request.fullName, operation, MAX_BRANCH_REF_LENGTH),
    expectedOid: oidArg(request.expectedOid, operation),
    force: booleanArg(request.force, operation),
  };
}

export function createTrackingBranchArg(value: unknown): CreateTrackingBranchRequest {
  const operation = 'create-tracking-branch';
  const request = requestObject(value, operation);
  return { ...branchDetailsArg(request, operation), expectedOid: oidArg(request.expectedOid, operation),
    localName: refsString(request.localName, operation, MAX_BRANCH_REF_LENGTH) };
}

export function deleteRemoteBranchArg(value: unknown): DeleteRemoteBranchRequest {
  const operation = 'delete-remote-branch';
  const request = requestObject(value, operation);
  const destinationId = refsString(request.destinationId, operation, 64);
  if (!/^[0-9a-f]{64}$/.test(destinationId)) throw new GitOperationError({ code: 'INVALID_ARGUMENT', operation, message: 'Invalid remote destination.' });
  return { ...branchDetailsArg(request, operation), expectedOid: oidArg(request.expectedOid, operation), destinationId };
}

export function removeWorktreeArg(value: unknown, operation: string): RemoveWorktreeRequest {
  const request = requestObject(value, operation);
  return {
    repositoryId: refsString(request.repositoryId, operation, 64),
    path: refsString(request.path, operation, MAX_WORKTREE_PATH_LENGTH),
    expectedOid: oidArg(request.expectedOid, operation),
    force: booleanArg(request.force, operation),
    deleteBranch: booleanArg(request.deleteBranch, operation),
    ...(request.cleanupOnly === undefined ? {} : { cleanupOnly: booleanArg(request.cleanupOnly, operation) }),
  };
}

export function searchReplaceArg(value: unknown, operation: string): SearchReplaceRequest {
  const input = parseRecord(value) as Partial<SearchReplaceRequest> | null;
  if (!input || typeof input.replacement !== 'string'
    || input.replacement.length > SEARCH_MAX_REPLACEMENT_LENGTH || input.replacement.includes('\0')) {
    throw new GitOperationError({ code: 'INVALID_ARGUMENT', operation, message: 'Invalid replacement.' });
  }
  const options = searchOptionsArg(input.options, operation);
  const scope = input.scope as SearchReplaceRequest['scope'] | undefined;
  if (!scope || typeof scope !== 'object') throw new GitOperationError({ code: 'INVALID_ARGUMENT', operation, message: 'Invalid replacement scope.' });
  if (scope.kind === 'match') {
    if (!validReplacementTarget(scope) || !Number.isInteger(scope.line) || scope.line < 1 || !Number.isInteger(scope.column) || scope.column < 1) {
      throw new GitOperationError({ code: 'INVALID_ARGUMENT', operation, message: 'Invalid replacement match.' });
    }
    return { options, replacement: input.replacement, scope: { kind: 'match', path: scope.path, revision: scope.revision, line: scope.line, column: scope.column } };
  }
  if (scope.kind === 'file') {
    if (!validReplacementTarget(scope)) throw new GitOperationError({ code: 'INVALID_ARGUMENT', operation, message: 'Invalid replacement file.' });
    return { options, replacement: input.replacement, scope: { kind: 'file', path: scope.path, revision: scope.revision } };
  }
  if (scope.kind === 'all' && Array.isArray(scope.files) && scope.files.length > 0 && scope.files.length <= SEARCH_REPLACE_MAX_FILES && scope.files.every(validReplacementTarget)) {
    return { options, replacement: input.replacement, scope: { kind: 'all', files: scope.files.map(({ path, revision }) => ({ path, revision })) } };
  }
  throw new GitOperationError({ code: 'INVALID_ARGUMENT', operation, message: 'Invalid replacement scope.' });
}

function validReplacementTarget(value: unknown): value is { path: string; revision: string } {
  const target = value as { path?: unknown; revision?: unknown } | null;
  return Boolean(target && typeof target.path === 'string' && target.path.length > 0 && target.path.length <= 32_768 && !target.path.includes('\0')
    && typeof target.revision === 'string' && /^[0-9a-f]{64}$/.test(target.revision));
}

export function prepareCommitGroupArg(value: unknown, operation: string): PrepareCommitGroupInput {
  const input = requestObject(value, operation);
  const paths = pathsArg(input.paths, operation);
  if (paths.length === 0) throw new GitOperationError({ code: 'INVALID_ARGUMENT', operation, message: 'Select at least one file.' });
  const expectedStagedPaths = Array.isArray(input.expectedStagedPaths) && input.expectedStagedPaths.length === 0
    ? []
    : pathsArg(input.expectedStagedPaths, operation);
  // Every group of a plan carries its own fingerprint, so this is now mandatory:
  // an omitted one used to mean "no staleness check at all".
  const expectedFingerprint = stringArg(input.expectedFingerprint, operation, 64);
  if (!/^[0-9a-f]{64}$/i.test(expectedFingerprint)) {
    throw new GitOperationError({ code: 'INVALID_ARGUMENT', operation, message: 'Invalid commit group snapshot.' });
  }
  return { repositoryId: stringArg(input.repositoryId, operation, 64), paths, expectedStagedPaths, expectedFingerprint };
}

/**
 * Destructive refs requests arrive as one typed object rather than several
 * unchecked positional strings. Arrays are rejected so an array's numeric keys
 * can never stand in for named fields.
 */
function requestObject(value: unknown, operation: string): Record<string, unknown> {
  const parsed = parseRecord(value);
  if (!parsed) {
    throw new GitOperationError({ code: 'INVALID_ARGUMENT', operation, message: 'Invalid request.' });
  }
  return parsed;
}

function refsString(value: unknown, operation: string, maxLength: number): string {
  const parsed = boundedStringSchema(maxLength).safeParse(value);
  if (!parsed.success) {
    throw new GitOperationError({ code: 'INVALID_ARGUMENT', operation, message: 'Invalid request.' });
  }
  return parsed.data;
}

export function generateCommitMessageArg(value: unknown): GenerateCommitMessageInput {
  const operation = 'ai-generate-commit-message';
  const input = parseRecord(value) as Partial<GenerateCommitMessageInput> | null;
  if (!input) throw invalidAi(operation);
  const harness = aiHarnessSchema.safeParse(input.harness);
  if (!harness.success) throw invalidAi(operation);
  return {
    repositoryId: aiString(input.repositoryId, operation, 64),
    harness: harness.data as AiHarnessId,
    model: aiString(input.model, operation, 200, true),
    requestId: aiString(input.requestId, operation, 100, true),
  };
}

export function prNumberArg(value: unknown, operation: string): number {
  const parsed = z.number().safe().int().positive().max(1_000_000_000).safeParse(value);
  if (!parsed.success) {
    throw new GhOperationError({ code: 'GH_PROCESS_FAILED', operation, message: 'Invalid pull request number.' });
  }
  return parsed.data;
}

/** The PRs a list shows, at most a few pages of them. */
export function prNumbersArg(value: unknown, operation: string): number[] {
  if (!Array.isArray(value) || value.length > 200) throw new GhOperationError({ code: 'GH_PROCESS_FAILED', operation, message: 'Invalid pull request numbers.' });
  return [...new Set(value.map((number) => prNumberArg(number, operation)))];
}

export function pullRequestStatesArg(value: unknown, operation: string): PullRequestState[] {
  if (!Array.isArray(value) || value.length > 3 || new Set(value).size !== value.length) throw invalidGh(operation);
  const allowed: PullRequestState[] = pullRequestStateSchema.options;
  if (!z.array(pullRequestStateSchema).safeParse(value).success) throw invalidGh(operation);
  return allowed.filter((state) => value.includes(state));
}

export function createPullRequestArg(value: unknown): CreatePullRequestInput {
  const operation = 'gh-pr-create';
  const input = parseRecord(value) as Partial<CreatePullRequestInput> | null;
  if (!input) throw invalidGh(operation);
  if (typeof input.title !== 'string' || !input.title.trim() || input.title.length > 300 || input.title.includes('\0')) throw invalidGh(operation);
  if (typeof input.body !== 'string' || input.body.length > 100 * 1024 || input.body.includes('\0')) throw invalidGh(operation);
  if (typeof input.base !== 'string' || !input.base || input.base.length > 300 || input.base.includes('\0')) throw invalidGh(operation);
  if (typeof input.draft !== 'boolean') throw invalidGh(operation);
  if (typeof input.repositoryId !== 'string' || !input.repositoryId || input.repositoryId.length > 64) throw invalidGh(operation);
  const expected = input.expectedAccount;
  if (expected !== undefined && (!expected || typeof expected.login !== 'string' || !/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/.test(expected.login)
    || !Number.isSafeInteger(expected.revision) || expected.revision < 0)) throw invalidGh(operation);
  return { repositoryId: input.repositoryId, title: input.title.trim(), body: input.body, base: input.base, draft: input.draft,
    ...(expected ? { expectedAccount: { login: expected.login, revision: expected.revision } } : {}) };

}

const expectedAccountSchema = z.object({
  login: z.string().regex(/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/),
  revision: z.number().int().safe().nonnegative(),
});
const pullRequestActionBaseSchema = z.object({
  repositoryId: z.string().min(1).max(64),
  number: z.number().safe().int().positive().max(1_000_000_000),
  expectedHeadOid: z.string().regex(/^[0-9a-f]{40,64}$/i),
  expectedAccount: expectedAccountSchema,
});
const mergeMethodSchema = z.enum(['MERGE', 'SQUASH', 'REBASE']);
const pullRequestActionSchema = z.discriminatedUnion('action', [
  pullRequestActionBaseSchema.extend({ action: z.literal('merge'), method: mergeMethodSchema, deleteBranch: z.boolean().optional() }),
  pullRequestActionBaseSchema.extend({ action: z.literal('enable-auto-merge'), method: mergeMethodSchema }),
  pullRequestActionBaseSchema.extend({ action: z.literal('update-branch'), method: z.enum(['MERGE', 'REBASE']) }),
  pullRequestActionBaseSchema.extend({ action: z.enum(['disable-auto-merge', 'ready', 'draft', 'close', 'reopen', 'delete-branch', 'revert', 'approve-workflows']) }),
]);

export function pullRequestActionArg(value: unknown): PullRequestActionInput {
  const parsed = pullRequestActionSchema.safeParse(value);
  if (!parsed.success) throw invalidGh('gh-pr-action');
  return parsed.data as PullRequestActionInput;
}

const pullRequestTextSchema = z.string().max(100 * 1024).refine((value) => !value.includes('\0'));

export function updatePullRequestArg(value: unknown): UpdatePullRequestInput {
  const parsed = pullRequestActionBaseSchema.omit({ expectedHeadOid: true }).extend({
    title: z.string().trim().min(1).max(300).refine((title) => !title.includes('\0')),
    body: pullRequestTextSchema,
    expectedUpdatedAt: z.string().min(1).max(64),
  }).safeParse(value);
  if (!parsed.success) throw invalidGh('gh-pr-update');
  return parsed.data;
}

export function commentOnPullRequestArg(value: unknown): CommentOnPullRequestInput {
  const parsed = pullRequestActionBaseSchema.omit({ expectedHeadOid: true }).extend({ body: pullRequestTextSchema.refine((body) => Boolean(body.trim())) }).safeParse(value);
  if (!parsed.success) throw invalidGh('gh-pr-comment');
  return parsed.data;
}

export function reviewPullRequestArg(value: unknown): ReviewPullRequestInput {
  // Only an approval can go without text; GitHub CLI asks for it in the others.
  const parsed = pullRequestActionBaseSchema.extend({ verdict: z.enum(['approve', 'request-changes', 'comment']), body: pullRequestTextSchema })
    .refine((input) => input.verdict === 'approve' || Boolean(input.body.trim())).safeParse(value);
  if (!parsed.success) throw invalidGh('gh-pr-review');
  return parsed.data;
}

const pullRequestEntrySchema = pullRequestActionBaseSchema.omit({ expectedHeadOid: true }).extend({
  entryId: z.string().regex(/^[\w=+/-]{1,200}$/),
  expectedUpdatedAt: z.string().min(1).max(64),
});

export function editPullRequestEntryArg(value: unknown): EditPullRequestEntryInput {
  const parsed = pullRequestEntrySchema.extend({ body: pullRequestTextSchema.refine((body) => Boolean(body.trim())) }).safeParse(value);
  if (!parsed.success) throw invalidGh('gh-pr-entry-edit');
  return parsed.data;
}

export function deletePullRequestEntryArg(value: unknown): DeletePullRequestEntryInput {
  const parsed = pullRequestEntrySchema.safeParse(value);
  if (!parsed.success) throw invalidGh('gh-pr-entry-delete');
  return parsed.data;
}

const releaseTitleSchema = z.string().trim().min(1).max(300).refine((title) => !title.includes('\0'));
const releaseNotesSchema = z.string().max(125_000).refine((notes) => !notes.includes('\0'));
// A leading dash could be read as a flag; the rest are never valid in a Git tag.
const tagNameSchema = z.string().min(1).max(250).refine((tag) => !tag.startsWith('-') && !tag.includes('..') && ![...tag].some((character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127) && !/[\s~^:?*[\\]/.test(tag));
const releaseBaseSchema = z.object({ repositoryId: z.string().min(1).max(64), expectedAccount: expectedAccountSchema, tagName: tagNameSchema });
const releaseIdentitySchema = releaseBaseSchema.extend({ expectedDatabaseId: z.number().int().safe().positive() });

function parsedRelease<T>(result: z.ZodSafeParseResult<T>, operation: string): T {
  if (!result.success) throw new GhOperationError({ code: 'GH_PROCESS_FAILED', operation, message: 'Invalid release data.' });
  return result.data;
}

export function tagNameArg(value: unknown, operation: string): string {
  return parsedRelease(tagNameSchema.safeParse(value), operation);
}

export function createReleaseArg(value: unknown): CreateReleaseInput {
  // A branch or commit follows the same rules as a tag, so it can't pass for an option either.
  return parsedRelease(releaseBaseSchema.extend({ title: releaseTitleSchema, notes: releaseNotesSchema, generateNotes: z.boolean(), prerelease: z.boolean(), expectedTagExists: z.boolean(), target: tagNameSchema.nullable() }).safeParse(value), 'gh-release-create');
}

export function updateReleaseArg(value: unknown): UpdateReleaseInput {
  return parsedRelease(releaseIdentitySchema.extend({ expectedBodyHash: z.string().regex(/^[0-9a-f]{64}$/), title: releaseTitleSchema, notes: releaseNotesSchema }).safeParse(value), 'gh-release-update');
}

export function deleteDraftReleaseArg(value: unknown): DeleteDraftReleaseInput {
  return parsedRelease(releaseIdentitySchema.safeParse(value), 'gh-release-delete');
}

export function publishReleaseArg(value: unknown): PublishReleaseInput {
  return parsedRelease(releaseIdentitySchema.extend({ expectedTagExists: z.boolean() }).safeParse(value), 'gh-release-publish');
}

const workflowPathSchema = z.string().max(300).regex(/^\.github\/workflows\/[A-Za-z0-9._ -]+\.ya?ml$/);

/** A GitHub database id, such as a workflow or a workflow run. */
export function githubIdArg(value: unknown, operation: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) throw new GitOperationError({ code: 'INVALID_ARGUMENT', operation, message: 'Invalid GitHub id.' });
  return value;
}

/** A page of a GitHub list, within what its API serves. */
export function runPageArg(value: unknown, operation: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1 || value > 20) throw new GitOperationError({ code: 'INVALID_ARGUMENT', operation, message: 'Invalid page.' });
  return value;
}

export function workflowPathArg(value: unknown, operation: string): string {
  return parsedRelease(workflowPathSchema.safeParse(value), operation);
}

export function runWorkflowArg(value: unknown): RunWorkflowInput {
  // GitHub allows 25 inputs; names follow its identifier rules, so none can pass for an option.
  const inputs = z.record(z.string().regex(/^[A-Za-z_][A-Za-z0-9_-]{0,99}$/), z.string().max(65_536)).refine((record) => Object.keys(record).length <= 25);
  return parsedRelease(z.object({ repositoryId: z.string().min(1).max(64), expectedAccount: expectedAccountSchema, path: workflowPathSchema, ref: tagNameSchema, inputs }).safeParse(value), 'gh-workflow-run');
}

export function generatePullRequestDraftArg(value: unknown): GeneratePullRequestDraftInput {
  const operation = 'ai-pr-draft';
  const input = parseRecord(value) as Partial<GeneratePullRequestDraftInput> | null;
  if (!input) throw invalidAi(operation);
  const harness = aiHarnessSchema.safeParse(input.harness);
  if (!harness.success) throw invalidAi(operation);
  return {
    repositoryId: aiString(input.repositoryId, operation, 64),
    base: aiString(input.base, operation, 300, true),
    harness: harness.data as AiHarnessId,
    model: aiString(input.model, operation, 200, true),
    requestId: aiString(input.requestId, operation, 100, true),
  };
}

function invalidGh(operation: string): GhOperationError {
  return new GhOperationError({ code: 'GH_PROCESS_FAILED', operation, message: 'Invalid pull request data.' });
}

export function booleanArg(value: unknown, operation: string, fallback = false): boolean {
  const parsed = booleanWithDefaultSchema(fallback).safeParse(value);
  if (!parsed.success) {
    throw new GitOperationError({ code: 'INVALID_ARGUMENT', operation, message: 'Invalid argument.' });
  }
  return parsed.data;
}

export function aiString(value: unknown, operation: string, maxLength: number, rejectControls = false): string {
  const parsed = boundedStringSchema(maxLength, { controls: rejectControls }).safeParse(value);
  if (!parsed.success) {
    throw invalidAi(operation);
  }
  return parsed.data;
}

function hasControlCharacters(value: string): boolean {
  return [...value].some((character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127);
}

function invalidAi(operation: string): AiOperationError {
  return new AiOperationError({ code: 'AI_PROCESS_FAILED', operation, message: 'Invalid AI configuration.' });
}

function invalidProject(operation: string): GitOperationError {
  return new GitOperationError({ code: 'INVALID_ARGUMENT', operation, message: 'Invalid project data.' });
}

export function orderingIndexArg(value: unknown, operation: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw invalidProject(operation);
  return value;
}
