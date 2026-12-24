import { MAX_IMPORT_BYTES, MAX_IMPORT_ENTRIES } from '@shared/file-imports';

/** What was dropped from outside the app, taken while the drop event lasts: afterwards the browser clears it. */
export interface DroppedItem {
  name: string;
  /** Reads the item, and a folder's contents. Missing in browsers without it, which then drop only files. */
  entry: FileSystemEntry | null;
  file: File | null;
}

/** Every file of a drop with its path from the folder it goes to. Folders are listed too, so empty ones arrive. */
export interface DroppedTree {
  folders: string[];
  files: Array<{ path: string; file: File }>;
  bytes: number;
}

// An image or a link dragged within the page also claims to carry files.
let dragBeganHere = false;

/** Whether a drag brings files from outside the app. */
export function bringsFiles(transfer: DataTransfer | null): boolean {
  return !dragBeganHere && transfer !== null && transfer.types.includes('Files');
}

/**
 * Stops the browser from opening a file dropped anywhere but where files are taken
 * (`data-takes-files`), which would leave the app, and editors from inserting its text.
 */
export function guardFileDrops(target: Window): () => void {
  const began = () => { dragBeganHere = true; };
  const ended = () => { dragBeganHere = false; };
  const guard = (event: DragEvent) => {
    if (!bringsFiles(event.dataTransfer)) return;
    if (event.target instanceof Element && event.target.closest('[data-takes-files]')) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'none';
  };
  target.addEventListener('dragstart', began, true);
  target.addEventListener('dragend', ended, true);
  for (const type of ['dragenter', 'dragover', 'drop'] as const) target.addEventListener(type, guard, true);
  return () => {
    target.removeEventListener('dragstart', began, true);
    target.removeEventListener('dragend', ended, true);
    for (const type of ['dragenter', 'dragover', 'drop'] as const) target.removeEventListener(type, guard, true);
    dragBeganHere = false;
  };
}

export function droppedItems(transfer: DataTransfer): DroppedItem[] {
  return [...transfer.items].filter((item) => item.kind === 'file').flatMap((item) => {
    const entry = item.webkitGetAsEntry();
    const file = item.getAsFile();
    const name = entry?.name ?? file?.name;
    return name ? [{ name, entry, file }] : [];
  });
}

/** Where the items are on this computer, in the desktop app; null when any isn't on disk, or in a browser. */
export function localPaths(items: readonly DroppedItem[]): string[] | null {
  const files = window.opentigDesktop?.files;
  if (!files) return null;
  const paths = items.map((item) => item.file ? files.pathOf(item.file) : '');
  return paths.every(Boolean) ? paths : null;
}

/** Reads dropped folders whole. Refuses what the server would refuse, before anything is sent. */
export async function readDroppedTree(items: readonly DroppedItem[]): Promise<DroppedTree> {
  const tree: DroppedTree = { folders: [], files: [], bytes: 0 };
  const addFile = (path: string, file: File) => {
    tree.files.push({ path, file });
    tree.bytes += file.size;
    if (tree.bytes > MAX_IMPORT_BYTES) throw new Error(`From a browser you can add up to ${MAX_IMPORT_BYTES / 1024 ** 3} GB at once.`);
  };
  const read = async (entry: FileSystemEntry, path: string): Promise<void> => {
    if (/^\.git$/i.test(entry.name)) {
      throw new Error(path === entry.name ? 'A .git folder can\'t be added.' : `${path.slice(0, -entry.name.length - 1)} is a Git repository. Clone it, or drop it without its .git folder.`);
    }
    if (tree.files.length + tree.folders.length >= MAX_IMPORT_ENTRIES) {
      throw new Error(`From a browser you can add up to ${MAX_IMPORT_ENTRIES.toLocaleString('en')} files at once.`);
    }
    if (entry.isFile) {
      addFile(path, await new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject)));
      return;
    }
    tree.folders.push(path);
    const reader = (entry as FileSystemDirectoryEntry).createReader();
    // Browsers hand a folder over in batches, and an empty one says it is done.
    for (;;) {
      const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
      if (batch.length === 0) return;
      for (const child of batch) await read(child, `${path}/${child.name}`);
    }
  };
  for (const item of items) {
    if (item.entry) await read(item.entry, item.name);
    else if (item.file) addFile(item.name, item.file);
  }
  return tree;
}
