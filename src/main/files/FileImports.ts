import { randomUUID } from 'node:crypto';
import { cp, lstat, mkdir, open, readdir, realpath, rm, rmdir, stat } from 'node:fs/promises';
import path from 'node:path';
import type { ImportConflict, ImportConflictAnswer, ImportEntriesResult, ImportSource } from '../../shared/contracts';
import { GitOperationError } from '../../shared/errors';
import { MAX_IMPORT_BYTES, MAX_IMPORT_ENTRIES } from '../../shared/file-imports';
import type { RepositoryService } from '../git/RepositoryService';
import type { TrashAdapter } from '../platform/SystemTrash';
import type { FileOperationHistory, PreparedDelete } from './FileOperationHistory';
import { isSameOrInside, isValidEntryName, movePhysical, normalizeGitPath, pathExists, pathKey, uniqueDestination, type FileService, type FileSnapshot } from './FileService';

/**
 * Inside the repository's Git directory, so what arrives reaches its place by a rename on the
 * same disk, and until then neither Git, the Files tree nor the watcher sees it.
 */
const INCOMING_FOLDER = 'opentig-incoming';
/** An upload nothing was added to for this long was left behind by a page that closed. */
const UPLOAD_IDLE_MS = 60 * 60_000;
/** Left by a server that stopped halfway, and no longer known to any. */
const ABANDONED_MS = 24 * 60 * 60_000;
const MAX_UPLOADS_PER_OWNER = 4;
const MAX_DEPTH = 64;
/** What an upload added is kept in memory to redo it only while it is this small. */
const MAX_REDO_BYTES = 5_000_000;

interface Upload {
  owner: string;
  repositoryId: string;
  directory: string;
  bytes: number;
  entries: number;
  closed: boolean;
  expiry: NodeJS.Timeout;
}

interface ImportItem { name: string; source: string; directory: boolean }

/** Brings files from outside a repository into it: copied from this computer, or uploaded by a browser. */
export class FileImports {
  private readonly uploads = new Map<string, Upload>();

  constructor(
    private readonly files: FileService,
    private readonly repositories: RepositoryService,
    private readonly history: FileOperationHistory,
    private readonly trash: TrashAdapter,
    private readonly maxBytes = MAX_IMPORT_BYTES,
  ) {}

  async conflicts(repositoryId: string, targetDirectory: string, names: string[]): Promise<ImportConflict[]> {
    const target = await this.target(repositoryId, targetDirectory);
    return existingNames(target, names.map(entryName));
  }

  async begin(owner: string, repositoryId: string): Promise<string> {
    if ([...this.uploads.values()].filter((upload) => upload.owner === owner).length >= MAX_UPLOADS_PER_OWNER) {
      throw invalid('Too many uploads are in progress. Wait for one to finish.');
    }
    const directory = await this.incoming(repositoryId);
    const id = randomUUID();
    this.uploads.set(id, { owner, repositoryId, directory, bytes: 0, entries: 0, closed: false, expiry: this.expireLater(id) });
    return id;
  }

  async addFolder(owner: string, id: string, relativePath: string): Promise<void> {
    const upload = this.upload(owner, id);
    this.count(upload);
    await mkdir(path.join(upload.directory, ...uploadSegments(relativePath)), { recursive: true });
  }

  /** Adds the next part of a file, which starts at `offset`; a file is sent in parts so proxies with small limits let it through. */
  async append(owner: string, id: string, relativePath: string, offset: number, chunks: AsyncIterable<Uint8Array>): Promise<void> {
    const upload = this.upload(owner, id);
    const target = path.join(upload.directory, ...uploadSegments(relativePath));
    if (!Number.isSafeInteger(offset) || offset < 0) throw invalid('The upload is out of step.');
    if (offset === 0) {
      this.count(upload);
      await mkdir(path.dirname(target), { recursive: true });
    }
    const handle = await open(target, offset === 0 ? 'wx' : 'r+');
    try {
      if ((await handle.stat()).size !== offset) throw invalid('The upload is out of step.');
      let position = offset;
      for await (const chunk of chunks) {
        if (upload.closed) throw invalid('The upload was cancelled.');
        upload.bytes += chunk.byteLength;
        if (upload.bytes > this.maxBytes) throw invalid('The upload is too large.');
        for (let written = 0; written < chunk.byteLength;) {
          const { bytesWritten } = await handle.write(chunk, written, chunk.byteLength - written, position);
          written += bytesWritten;
          position += bytesWritten;
        }
      }
    } finally { await handle.close(); }
  }

  async cancel(owner: string, id: string): Promise<void> {
    if (this.uploads.get(id)?.owner === owner) await this.discard(id);
  }

  /** Discards what is still arriving, as the server stops. */
  async close(): Promise<void> {
    await Promise.all([...this.uploads.keys()].map((id) => this.discard(id)));
  }

  /**
   * Puts every item in the folder, or none and the names that need an answer first: those the folder
   * already has that `answer` doesn't cover. A replaced item goes to the Trash once its replacement is ready.
   */
  import(owner: string, repositoryId: string, targetDirectory: string, source: ImportSource, answer: ImportConflictAnswer | null): Promise<ImportEntriesResult> {
    return this.history.serialize(repositoryId, async () => {
      const repository = this.repositories.get(repositoryId);
      const target = await this.target(repositoryId, targetDirectory);
      const items = 'uploadId' in source ? await this.uploadedItems(owner, source.uploadId, repositoryId) : await localItems(source.paths, target);
      const conflicts = await existingNames(target, items.map((item) => item.name));
      if (conflicts.some(({ name }) => !answer?.names.includes(name))) return { status: 'conflict', conflicts };

      const existing = new Set(conflicts.map(({ name }) => name));
      const wanted = answer?.choice === 'skip' ? items.filter((item) => !existing.has(item.name)) : items;
      const reserved = new Set<string>();
      const planned: Array<ImportItem & { destination: string; relative: string; replaces: boolean }> = [];
      for (const item of wanted) {
        const own = path.join(target, item.name);
        const replaces = existing.has(item.name) && answer?.choice === 'replace' && !reserved.has(pathKey(own));
        const destination = replaces ? own : await uniqueDestination(target, item.name, item.directory, reserved);
        reserved.add(pathKey(destination));
        planned.push({ ...item, destination, relative: normalizeGitPath(path.relative(repository.path, destination)), replaces });
      }

      const local = 'paths' in source;
      const staging = local && planned.length > 0 ? await this.incoming(repositoryId) : null;
      const placed: typeof planned = [];
      const replacedPaths = planned.filter((item) => item.replaces).map((item) => item.relative);
      let replaced: PreparedDelete | null = null;
      const record = async () => {
        if (placed.length === 0) return;
        const done = placed.filter((item) => item.replaces).map((item) => item.relative);
        const snapshots = local ? null : await this.redoSnapshots(repositoryId, placed.map((item) => item.relative));
        this.history.recordPaste(repositoryId, {
          label: placed.length === 1 ? 'Add item' : `Add ${placed.length} items`,
          created: placed.map((item) => item.relative),
          ...(local ? { sources: placed.map((item) => ({ source: item.source, destination: item.relative })) } : {}),
          ...(snapshots ? { snapshots } : {}),
          ...(replaced?.recovery === 'undo' && done.length > 0 ? { replaced: replaced.snapshots.filter((item) => done.includes(item.path)) } : {}),
        });
      };
      try {
        // Everything is copied before anything is replaced, so a copy that fails leaves the folder as it was.
        const ready = new Map<ImportItem, string>();
        for (const [index, item] of planned.entries()) {
          if (!staging) { ready.set(item, item.source); continue; }
          const copy = path.join(staging, String(index));
          await cp(item.source, copy, { recursive: item.directory, errorOnExist: true, force: false, preserveTimestamps: true, verbatimSymlinks: true });
          ready.set(item, copy);
        }
        if (replacedPaths.length > 0) replaced = await this.history.prepareDelete(repositoryId, replacedPaths);
        for (const item of planned) {
          if (item.replaces) await this.trash.trashItem(item.destination);
          else if (await pathExists(item.destination)) throw invalid(`An item named "${path.basename(item.destination)}" has just appeared in the folder.`);
          await movePhysical(ready.get(item)!, item.destination, item.directory);
          placed.push(item);
        }
      } catch (error) {
        // What reached its place stays, and can be undone like any other.
        await record();
        throw error;
      } finally {
        if (staging) await removeIncoming(staging);
        if ('uploadId' in source) await this.discard(source.uploadId);
      }
      await record();
      return {
        status: 'imported',
        created: placed.map((item) => item.relative),
        replaced: replacedPaths,
        skipped: items.length - planned.length,
        // Undo can't bring these back; they are in the Trash.
        onlyInTrash: replacedPaths.length > 0 && (replaced as PreparedDelete | null)?.recovery === 'system-trash',
      };
    });
  }

  private async target(repositoryId: string, targetDirectory: string): Promise<string> {
    const target = await this.files.resolveDirectory(repositoryId, targetDirectory, 'import-files');
    if (path.relative(this.repositories.get(repositoryId).path, target).split(path.sep).some(isGitName)) {
      throw invalid('Files can\'t be added to the Git directory.');
    }
    return target;
  }

  /** A new folder for what is arriving; also clears what earlier servers left there. */
  private async incoming(repositoryId: string): Promise<string> {
    const root = path.join(this.repositories.get(repositoryId).commonDir, INCOMING_FOLDER);
    const known = new Set([...this.uploads.values()].map((upload) => upload.directory));
    for (const name of await readdir(root).catch(() => [])) {
      const left = path.join(root, name);
      const age = await stat(left).then((metadata) => Date.now() - metadata.mtimeMs, () => 0);
      if (age > ABANDONED_MS && !known.has(left)) await rm(left, { recursive: true, force: true }).catch(() => undefined);
    }
    const directory = path.join(root, randomUUID());
    await mkdir(directory, { recursive: true });
    return directory;
  }

  private upload(owner: string, id: string): Upload {
    const upload = this.uploads.get(id);
    if (!upload || upload.owner !== owner) throw invalid('This upload is no longer in progress.');
    clearTimeout(upload.expiry);
    upload.expiry = this.expireLater(id);
    return upload;
  }

  private expireLater(id: string): NodeJS.Timeout {
    return setTimeout(() => void this.discard(id), UPLOAD_IDLE_MS).unref();
  }

  private count(upload: Upload): void {
    upload.entries += 1;
    if (upload.entries > MAX_IMPORT_ENTRIES) throw invalid('The upload has too many files.');
  }

  private async discard(id: string): Promise<void> {
    const upload = this.uploads.get(id);
    if (!upload) return;
    this.uploads.delete(id);
    upload.closed = true;
    clearTimeout(upload.expiry);
    await removeIncoming(upload.directory);
  }

  private async uploadedItems(owner: string, id: string, repositoryId: string): Promise<ImportItem[]> {
    const upload = this.upload(owner, id);
    if (upload.repositoryId !== repositoryId) throw invalid('This upload belongs to another repository.');
    return (await readdir(upload.directory, { withFileTypes: true }))
      .map((entry) => ({ name: entry.name, source: path.join(upload.directory, entry.name), directory: entry.isDirectory() }));
  }

  /** Null when it can't be redone: folders, or more than is worth keeping in memory. */
  private async redoSnapshots(repositoryId: string, paths: string[]): Promise<FileSnapshot[] | null> {
    const snapshots: FileSnapshot[] = [];
    let left = MAX_REDO_BYTES;
    for (const item of paths) {
      const snapshot = await this.files.snapshot(repositoryId, item, left).catch(() => null);
      if (!snapshot) return null;
      left -= snapshot.bytes.byteLength;
      snapshots.push(snapshot);
    }
    return snapshots;
  }
}

async function localItems(paths: string[], target: string): Promise<ImportItem[]> {
  if (paths.length === 0 || paths.length > 1_000) throw invalid('Add between 1 and 1,000 items at once.');
  return Promise.all(paths.map(async (value) => {
    if (!path.isAbsolute(value) || value.includes('\0')) throw invalid('A dropped file has an invalid path.');
    const source = path.resolve(value);
    const metadata = await lstat(source);
    if (metadata.isDirectory() && isSameOrInside(await realpath(source), target)) throw invalid('A folder cannot be copied into itself.');
    return { name: entryName(path.basename(source)), source, directory: metadata.isDirectory() };
  }));
}

async function existingNames(target: string, names: string[]): Promise<ImportConflict[]> {
  const found: ImportConflict[] = [];
  for (const name of new Set(names)) {
    const metadata = await lstat(path.join(target, name)).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
    if (metadata) found.push({ name, directory: metadata.isDirectory() });
  }
  return found;
}

/** The parts of an uploaded path. Uploads never bring a Git directory: its hooks and settings run programs. */
function uploadSegments(value: string): string[] {
  const segments = value.split('/');
  if (segments.length > MAX_DEPTH) throw invalid('A dropped folder is nested too deeply.');
  return segments.map(entryName);
}

function entryName(name: string): string {
  // On Windows these characters name devices, streams or other folders, and a trailing dot or space is dropped.
  const unusable = process.platform === 'win32' && (/[<>:"|?*]|[. ]$/.test(name) || /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(name));
  if (!isValidEntryName(name) || unusable) throw invalid(`"${name.slice(0, 100)}" can't be used as a file name here.`);
  if (isGitName(name)) throw invalid('A .git folder can\'t be added.');
  return name;
}

const isGitName = (name: string): boolean => /^(?:\.git|git~1)$/i.test(name);

async function removeIncoming(directory: string): Promise<void> {
  // An interrupted write may hold its file open for a moment, which Windows doesn't delete.
  await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => undefined);
  // Only the last one out removes the shared folder.
  await rmdir(path.dirname(directory)).catch(() => undefined);
}

function invalid(message: string): GitOperationError {
  return new GitOperationError({ code: 'INVALID_ARGUMENT', operation: 'import-files', message });
}
