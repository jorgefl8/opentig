import { UPLOAD_PART_BYTES } from '@shared/file-imports';
import type { DroppedTree } from './dropped-files';

/** Small files mostly wait for the network, so a few travel at once. */
const PARALLEL_FILES = 4;

/** Sends a drop to the server, which keeps it aside until `importEntries` puts it in place. Returns the upload's id. */
export async function uploadFiles(repositoryId: string, tree: DroppedTree, options: { signal: AbortSignal; onProgress(sentBytes: number): void }): Promise<string> {
  const { id } = await (await post('/api/uploads', JSON.stringify({ repositoryId }), options.signal)).json() as { id: string };
  try {
    for (const folder of tree.folders) await post(`/api/uploads/${id}/folder?${new URLSearchParams({ path: folder })}`, null, options.signal);
    // One file that fails stops the others.
    const stop = new AbortController();
    const signal = AbortSignal.any([options.signal, stop.signal]);
    const pending = [...tree.files];
    let sent = 0;
    const sendNext = async (): Promise<void> => {
      for (let next = pending.shift(); next; next = pending.shift()) {
        const { path, file } = next;
        let offset = 0;
        do {
          const part = file.slice(offset, offset + UPLOAD_PART_BYTES);
          await post(`/api/uploads/${id}/file?${new URLSearchParams({ path, offset: String(offset) })}`, part, signal);
          offset += part.size;
          sent += part.size;
          options.onProgress(sent);
        } while (offset < file.size);
      }
    };
    await Promise.all(Array.from({ length: PARALLEL_FILES }, () => sendNext().catch((error: unknown) => { stop.abort(error); throw error; })));
    return id;
  } catch (error) {
    cancelUpload(id);
    throw error;
  }
}

export function cancelUpload(id: string): void {
  // The server discards what is left of an upload by itself, later, if this doesn't reach it.
  void fetch(`/api/uploads/${id}/cancel`, { method: 'POST', credentials: 'include', keepalive: true }).catch(() => undefined);
}

async function post(url: string, body: BodyInit | null, signal: AbortSignal): Promise<Response> {
  const response = await fetch(url, { method: 'POST', credentials: 'include', body, signal });
  if (response.ok) return response;
  const answer = await response.json().catch(() => null) as { error?: unknown } | null;
  throw new Error(typeof answer?.error === 'string' ? answer.error : `The upload failed (${response.status}).`);
}
