import { useCallback, useState } from 'react';

const STORAGE_KEY = 'opentig.viewed-files';
/** Commits and pull requests whose marks are kept, the most recently marked last. */
const MAX_DOCUMENTS = 200;
const MAX_FILES = 5_000;

/** What each file marked in a document held then, by the file's key; an empty string where it cannot change. */
type Marks = Record<string, string>;
type Stored = [documentKey: string, marks: Marks][];

function read(): Stored {
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? '[]');
    return Array.isArray(value) ? value.filter((entry): entry is Stored[number] => Array.isArray(entry) && typeof entry[0] === 'string' && typeof entry[1] === 'object' && entry[1] !== null) : [];
  } catch { return []; }
}

export function readViewedFiles(documentKey: string): Marks {
  return read().find(([key]) => key === documentKey)?.[1] ?? {};
}

/** Read again before writing, so what another tab marked in another document stays. */
export function markViewedFile(documentKey: string, fileKey: string, contents: string | null): Marks {
  const stored = read();
  const marks: Marks = { ...stored.find(([key]) => key === documentKey)?.[1] };
  if (contents === null) delete marks[fileKey];
  else if (Object.keys(marks).length < MAX_FILES) marks[fileKey] = contents;
  const rest = stored.filter(([key]) => key !== documentKey);
  const next: Stored = Object.keys(marks).length > 0 ? [...rest, [documentKey, marks]] : rest;
  try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next.slice(-MAX_DOCUMENTS))); } catch { /* Kept until the document closes. */ }
  return marks;
}

export interface ViewedFile { key: string; contents: string }

/**
 * The files of a commit or a pull request the user has marked as viewed, kept in
 * this browser. A mark holds what the file was then: once a new push changes the
 * file, it no longer counts.
 */
export function useViewedFiles(documentKey: string) {
  const [state, setState] = useState(() => ({ documentKey, marks: readViewedFiles(documentKey) }));
  const marks = state.documentKey === documentKey ? state.marks : readViewedFiles(documentKey);
  if (state.documentKey !== documentKey) setState({ documentKey, marks });
  const isViewed = (file: ViewedFile) => Object.hasOwn(marks, file.key) && marks[file.key] === file.contents;
  const setViewed = useCallback((file: ViewedFile, viewed: boolean) => {
    setState({ documentKey, marks: markViewedFile(documentKey, file.key, viewed ? file.contents : null) });
  }, [documentKey]);
  return { isViewed, setViewed };
}
