import type { IncomingMessage, ServerResponse } from 'node:http';
import { GitOperationError } from '../../../src/shared/errors';
import { readJsonObject, sendJson, type OpenTigHttpContext } from './http';

/**
 * Files a browser drops into Files. They come over HTTP, a part at a time straight to disk,
 * because a WebSocket message is held in memory whole. The caller has checked the origin:
 *
 *     POST /api/uploads                              { repositoryId } → { id }
 *     POST /api/uploads/<id>/file?path=…&offset=…    the bytes
 *     POST /api/uploads/<id>/folder?path=…
 *     POST /api/uploads/<id>/cancel
 *
 * Then `repository:import-entries` puts them in place.
 */
export async function handleUpload(context: Pick<OpenTigHttpContext, 'auth' | 'runtime' | 'logger'>, request: IncomingMessage, response: ServerResponse, rawPath: string): Promise<void> {
  const owner = context.auth.authenticate(request.headers);
  if (!owner) return sendJson(response, 401, { error: 'Authentication required.' }, { Connection: 'close' });
  const imports = context.runtime.services.imports;
  const [, id, action] = /^\/api\/uploads(?:\/([0-9a-f-]{36})\/(file|folder|cancel))?$/.exec(rawPath) ?? [null];
  try {
    if (rawPath === '/api/uploads') {
      const body = await readJsonObject(request, response);
      if (!body) return;
      if (typeof body.repositoryId !== 'string') return sendJson(response, 400, { error: 'Invalid repository.' });
      return sendJson(response, 200, { id: await imports.begin(owner, body.repositoryId) });
    }
    if (!id || !action) return sendJson(response, 404, { error: 'Not found.' }, { Connection: 'close' });
    if (action === 'cancel') {
      await imports.cancel(owner, id);
      return sendJson(response, 204, null);
    }
    const query = new URL(request.url ?? '/', 'http://localhost').searchParams;
    const path = query.get('path') ?? '';
    if (action === 'folder') await imports.addFolder(owner, id, path);
    else await imports.append(owner, id, path, Number(query.get('offset') ?? 0), request);
    return sendJson(response, 204, null);
  } catch (error) {
    // The page went away or cancelled: there is nobody to answer.
    if (request.destroyed && !request.complete) { response.destroy(); return; }
    // Part of the body may be unread, so the connection can't be used again.
    const close = { Connection: 'close' };
    if (error instanceof GitOperationError) return sendJson(response, 400, { error: error.message }, close);
    const code = (error as NodeJS.ErrnoException).code;
    context.logger('error', `An upload failed${code ? ` (${code})` : ''}.`);
    return sendJson(response, 500, { error: code === 'ENOSPC' ? 'The disk of the computer running OpenTig is full.' : 'The file could not be saved.' }, close);
  }
}
