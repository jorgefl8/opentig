import type { IncomingMessage, ServerResponse } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import { networkInterfaces } from 'node:os';
import type { OpenTigRuntime } from '../../../src/main/runtime/OpenTigRuntime';
import type { OpenTigServerIdentity } from '../../../src/shared/server-protocol';
import type { OpenTigOwnerSession } from '../../../src/shared/server-protocol';
import { normalizePairingOrigin, type OpenTigBrowserWebAccessStatus } from '../../../src/shared/web-access';
import { OpenTigSessionAuth } from './auth';
import { isAllowedOrigin, requestOriginIsSecure } from './origin';
import { HTML_PREVIEW_BODY_LIMIT, HTML_PREVIEW_CSP, htmlPreviewDocumentFromFormBody } from './html-preview';
import { embedHtmlPreviewAssets } from './html-preview-assets';
import { handleUpload } from './uploads';
import { serveStatic, STATIC_SECURITY_HEADERS } from './static';
import { isDirectLocalClient } from './client-locality';

import type { DesktopUpdatesApi } from '../../../src/shared/desktop-updates';
import type { OpenTigWebAccessStatus } from '../../../src/shared/desktop-api';

const AUTH_BODY_LIMIT = 64 * 1024;

export type OpenTigServerMode = 'desktop' | 'web-access';
export type OpenTigServerLogger = (level: 'info' | 'warn' | 'error', message: string) => void;

export interface OpenTigHttpContext {
  webAccess?: {
    getStatus(): OpenTigWebAccessStatus;
    update(patch: unknown): Promise<OpenTigWebAccessStatus>;
  };
  updates?: DesktopUpdatesApi;
  beginUpdate?(): boolean;
  cancelUpdate?(): void;
  runtime: OpenTigRuntime;
  clientRoot: string;
  auth: OpenTigSessionAuth;
  identity: OpenTigServerIdentity;
  mode: OpenTigServerMode;
  isReady(): boolean;
  listenerAddress(): { host: string; port: number };
  sessionConnectionCount(sessionId: string): number;
  onSessionsRevoked(sessionIds: readonly string[]): void;
  logger: OpenTigServerLogger;
  admin?: {
    token: string;
    instanceId: string;
    createPairingToken(): { token: string; expiresAt: string };
  };
}

export function createOpenTigHttpHandler(context: OpenTigHttpContext) {
  return async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    try {
      await handleRequest(context, request, response);
    } catch {
      context.logger('error', 'HTTP request failed.');
      if (!response.headersSent) sendJson(response, 500, { error: 'Internal server error.' });
      else response.destroy();
    }
  };
}

async function handleRequest(context: OpenTigHttpContext, request: IncomingMessage, response: ServerResponse): Promise<void> {
  const method = request.method ?? 'GET';
  const rawPath = (request.url ?? '/').split(/[?#]/, 1)[0] ?? '/';

  if (method === 'GET' && rawPath === '/healthz') return sendJson(response, 200, { status: 'ok' });
  if (method === 'GET' && rawPath === '/readyz') {
    return sendJson(response, context.isReady() ? 200 : 503, {
      status: context.isReady() ? 'ready' : 'not-ready',
      ...context.identity,
    });
  }
  if (method === 'GET' && rawPath === '/api/auth/descriptor') {
    const currentSessionId = context.auth.authenticate(request.headers);
    return sendJson(response, 200, {
      ...context.auth.descriptor(),
      authenticated: currentSessionId !== null,
      currentSessionKind: currentSessionId
        ? context.auth.sessions().find((session) => session.id === currentSessionId)?.kind ?? null
        : null,
      mode: context.mode,
      ...context.identity,
    });
  }

  if (rawPath === '/api/updates' || rawPath.startsWith('/api/updates/')) {
    if (!context.auth.authenticate(request.headers)) return sendJson(response, 401, { error: 'Authentication required.' });
    if (method === 'POST' && !isAllowedOrigin(request)) return sendJson(response, 403, { error: 'Forbidden origin.' });
    if (!context.updates) return sendJson(response, 200, {
      phase: 'unavailable', currentVersion: context.identity.appVersion, availableVersion: null,
      progress: null, checkedAt: null, releaseUrl: null, releaseNotes: null,
      message: 'Updates for this instance are managed from the desktop app or terminal.',
    });
    if (method === 'GET' && rawPath === '/api/updates') {
      const status = await context.updates.getStatus();
      if (status.phase === 'error') context.cancelUpdate?.();
      return sendJson(response, 200, status);
    }
    if (method === 'POST') {
      const action = rawPath.slice('/api/updates/'.length);
      if (action === 'check') {
        try { return sendJson(response, 200, await context.updates.check()); }
        catch (error) { return sendJson(response, 503, { error: error instanceof Error ? error.message : 'Could not check for updates.' }); }
      }
      if (action === 'download') return sendJson(response, 200, await context.updates.download());
      if (action === 'install') {
        if ((await context.updates.getStatus()).phase !== 'ready') return sendJson(response, 409, { error: 'No prepared update is ready.' });
        if (!context.beginUpdate?.()) return sendJson(response, 409, { error: 'Wait for running operations to finish, then retry the update.' });
        try {
          const status = await context.updates.install();
          if (status.phase !== 'installing') context.cancelUpdate?.();
          return sendJson(response, 200, status);
        } catch (error) { context.cancelUpdate?.(); throw error; }
      }
    }
    return sendJson(response, 404, { error: 'Not found.' });
  }

  if (method === 'GET' && rawPath === '/api/auth/web-access') {
    if (!context.auth.authenticate(request.headers)) return sendJson(response, 401, { error: 'Authentication required.' });
    const listener = context.listenerAddress();
    const status: OpenTigBrowserWebAccessStatus = {
      webAccessEnabled: context.auth.descriptor().browserAccessEnabled,
      pairingAvailable: context.auth.descriptor().pairingAvailable,
      listeningOnLan: !isLoopbackAddress(listener.host),
      listenerHost: listener.host,
      actualPort: listener.port,
      ready: context.isReady(),
      ...(context.webAccess ? { configuration: context.webAccess.getStatus(), recoveryCommand: context.webAccess.getStatus().recoveryCommand } : {}),
    };
    return sendJson(response, 200, status);
  }

  if (method === 'GET' && rawPath === '/api/auth/sessions') {
    const currentSessionId = context.auth.authenticate(request.headers);
    if (!currentSessionId) return sendJson(response, 401, { error: 'Authentication required.' });
    const sessions: OpenTigOwnerSession[] = context.auth.sessions().map((session) => {
      const connectionCount = context.sessionConnectionCount(session.id);
      return {
        ...session,
        connected: connectionCount > 0,
        connectionCount,
        current: session.id === currentSessionId,
      };
    });
    return sendJson(response, 200, { sessions });
  }

  if (method === 'POST' && (rawPath === '/api/admin/pair' || rawPath === '/api/admin/status')) {
    return handleLocalAdminRequest(context, request, response, rawPath === '/api/admin/status');
  }

  if (method === 'POST' && rawPath.startsWith('/api/')) {
    if (!isAllowedOrigin(request)) return sendJson(response, 403, { error: 'Forbidden origin.' });

    if (rawPath === '/api/auth/web-access') {
      if (!context.auth.authenticate(request.headers)) return sendJson(response, 401, { error: 'Authentication required.' });
      if (!context.webAccess) return sendJson(response, 503, { error: 'Web access settings are unavailable.' });
      const body = await readJsonObject(request, response);
      if (!body) return;
      try {
        return sendJson(response, 200, await context.webAccess.update(body), { Connection: 'close' });
      } catch (error) {
        return sendJson(response, 400, { error: error instanceof Error ? error.message : 'Could not change web access.' }, { Connection: 'close' });
      }
    }

    if (rawPath === '/api/uploads' || rawPath.startsWith('/api/uploads/')) return handleUpload(context, request, response, rawPath);

    if (rawPath === '/api/html-preview') return handleHtmlPreview(context, request, response);

    if (rawPath === '/api/auth/pairing-link') {
      if (!context.auth.authenticate(request.headers)) return sendJson(response, 401, { error: 'Authentication required.' });
      if (!context.auth.descriptor().browserAccessEnabled) return sendJson(response, 403, { error: 'Web access is disabled.', code: 'WEB_ACCESS_DISABLED' });
      if (!context.isReady()) return sendJson(response, 503, { error: 'Server is not ready.' });
      // Origin has passed the same-authority check, including trusted loopback proxies.
      const body = request.headers['content-length'] && request.headers['content-length'] !== '0' || request.headers['transfer-encoding'] ? await readJsonObject(request, response) : {};
      if (!body) return;
      let endpoint: string;
      try { endpoint = body.endpoint === undefined ? request.headers.origin! : normalizePairingOrigin(typeof body.endpoint === 'string' ? body.endpoint : ''); }
      catch { return sendJson(response, 400, { error: 'Enter a valid pairing endpoint.' }); }
      const status = context.webAccess?.getStatus();
      if (!endpoint || (endpoint !== request.headers.origin && !status?.pairingEndpoints.includes(endpoint))) return sendJson(response, 400, { error: 'Select an active pairing endpoint or save its domain.' });
      const url = new URL('/pair', endpoint);
      const pairing = context.auth.createPairingToken();
      url.hash = new URLSearchParams({ token: pairing.token }).toString();
      return sendJson(response, 200, { url: url.href, expiresAt: pairing.expiresAt });
    }

    if (rawPath === '/api/auth/renew') {
      const cookie = await context.auth.renewBrowserCookie(request.headers, requestOriginIsSecure(request));
      if (!cookie) return sendJson(response, 401, { error: 'Authentication required.' });
      return sendJson(response, 204, null, { 'Set-Cookie': cookie });
    }

    if (rawPath === '/api/auth/pair' || rawPath === '/api/auth/desktop') {
      if (rawPath === '/api/auth/pair' && !context.auth.descriptor().browserAccessEnabled) return sendJson(response, 403, { error: 'Web access is disabled.', code: 'WEB_ACCESS_DISABLED' });
      const body = await readJsonObject(request, response);
      if (!body) return;
      const secure = requestOriginIsSecure(request);
      let cookie: string | null;
      if (rawPath.endsWith('/pair')) {
        const clientName = normalizeClientName(body.clientName);
        if (!clientName) return sendJson(response, 400, { error: 'Enter a device name between 1 and 64 characters.' });
        cookie = await context.auth.exchangePairingToken(body.token, browserSessionMetadata(request, clientName), secure);
      } else {
        cookie = await context.auth.exchangeDesktopSecret(body.secret);
      }
      if (!cookie && rawPath === '/api/auth/pair' && !context.auth.descriptor().browserAccessEnabled) return sendJson(response, 403, { error: 'Web access is disabled.', code: 'WEB_ACCESS_DISABLED' });
      if (!cookie) return sendJson(response, 401, { error: 'Authentication failed.' });
      return sendJson(response, 204, null, { 'Set-Cookie': cookie });
    }

    if (rawPath === '/api/auth/logout') {
      const sessionId = await context.auth.revoke(request.headers);
      if (!sessionId) return sendJson(response, 401, { error: 'Authentication required.' });
      context.onSessionsRevoked([sessionId]);
      return sendJson(response, 204, null, { 'Set-Cookie': context.auth.expiredCookie(requestOriginIsSecure(request)) });
    }


    if (rawPath === '/api/auth/sessions/revoke') {
      const currentSessionId = context.auth.authenticate(request.headers);
      if (!currentSessionId) return sendJson(response, 401, { error: 'Authentication required.' });
      const body = await readJsonObject(request, response);
      if (!body) return;
      if (typeof body.sessionId !== 'string' || !/^[A-Za-z0-9_-]{24}$/.test(body.sessionId)) {
        return sendJson(response, 400, { error: 'Invalid session.' });
      }
      if (!await context.auth.revokeBrowserSession(body.sessionId)) {
        return sendJson(response, 404, { error: 'Browser session not found.' });
      }
      context.onSessionsRevoked([body.sessionId]);
      return sendJson(response, 200, { revokedCount: 1 }, body.sessionId === currentSessionId
        ? { 'Set-Cookie': context.auth.expiredCookie(requestOriginIsSecure(request)) }
        : {});
    }

    if (rawPath === '/api/auth/sessions/rename') {
      const currentSessionId = context.auth.authenticate(request.headers);
      if (!currentSessionId) return sendJson(response, 401, { error: 'Authentication required.' });
      const body = await readJsonObject(request, response);
      if (!body) return;
      if (typeof body.sessionId !== 'string' || !/^[A-Za-z0-9_-]{24}$/.test(body.sessionId)) {
        return sendJson(response, 400, { error: 'Invalid session.' });
      }
      const clientName = normalizeClientName(body.clientName);
      if (!clientName) return sendJson(response, 400, { error: 'Enter a device name between 1 and 64 characters.' });
      if (!await context.auth.renameBrowserSession(body.sessionId, clientName)) {
        return sendJson(response, 404, { error: 'Browser session not found.' });
      }
      return sendJson(response, 200, { renamed: true });
    }

    if (rawPath === '/api/auth/sessions/revoke-all') {
      const currentSessionId = context.auth.authenticate(request.headers);
      if (!currentSessionId) return sendJson(response, 401, { error: 'Authentication required.' });
      const revoked = await context.auth.revokeBrowserSessions();
      context.onSessionsRevoked(revoked);
      return sendJson(response, 200, { revokedCount: revoked.length }, revoked.includes(currentSessionId)
        ? { 'Set-Cookie': context.auth.expiredCookie(requestOriginIsSecure(request)) }
        : {});
    }

    if (rawPath === '/api/auth/revoke-all') {
      const sessionId = context.auth.authenticate(request.headers);
      if (!sessionId) return sendJson(response, 401, { error: 'Authentication required.' });
      const revoked = await context.auth.revokeAll();
      context.onSessionsRevoked(revoked);
      return sendJson(response, 204, null, { 'Set-Cookie': context.auth.expiredCookie() });
    }
  }

  if (method === 'GET' && rawPath.startsWith('/api/pdf/')) {
    if (!context.auth.authenticate(request.headers)) return sendJson(response, 401, { error: 'Authentication required.' });
    const target = parseImageTarget(rawPath, '/api/pdf/');
    if (!target || !/\.pdf$/i.test(target.path)) return sendJson(response, 400, { error: 'Invalid PDF path.' });
    const result = await context.runtime.services.files.readPreviewAsset(target.repositoryId, target.path, 32 * 1024 * 1024);
    if (!result.data) return sendJson(response, 413, { error: 'PDF preview is limited to 32 MB.' });
    if (!result.data.subarray(0, 1024).includes(Buffer.from('%PDF-'))) return sendJson(response, 415, { error: 'This file is not a PDF document.' });
    response.writeHead(200, {
      ...STATIC_SECURITY_HEADERS,
      'Cache-Control': 'private, no-store',
      'Content-Type': 'application/pdf',
      'Content-Disposition': 'attachment',
      'Content-Length': String(result.data.length),
    });
    response.end(result.data);
    return;
  }

  if (method === 'GET' && rawPath.startsWith('/api/image/')) {
    const sessionId = context.auth.authenticate(request.headers);
    if (!sessionId) return sendJson(response, 401, { error: 'Authentication required.' });
    const target = parseImageTarget(rawPath);
    if (!target) return sendJson(response, 400, { error: 'Invalid image path.' });
    const result = await context.runtime.services.files.readImage(target.repositoryId, target.path);
    if (result.status === 'too-large') return sendJson(response, 413, result);
    if (result.status === 'unsupported') return sendJson(response, 415, result);
    const bytes = Buffer.from(result.data);
    response.writeHead(200, {
      ...STATIC_SECURITY_HEADERS,
      'Cache-Control': 'private, no-store',
      'Content-Length': String(bytes.byteLength),
      'Content-Type': result.mimeType,
      'X-OpenTig-Mtime-Ms': String(result.mtimeMs),
    });
    response.end(bytes);
    return;
  }

  if (rawPath.startsWith('/api/')) return sendJson(response, 404, { error: 'Not found.' });
  if (method !== 'GET') return sendJson(response, 405, { error: 'Method not allowed.' }, { Allow: 'GET' });
  await serveStatic(context.clientRoot, request.url ?? '/', response, context.identity.profile === 'dev', {
    acceptEncoding: singleHeader(request.headers['accept-encoding']) ?? undefined,
    local: isDirectLocalClient(request),
  });
}

function browserSessionMetadata(request: IncomingMessage, clientName: string): {
  clientName: string;
  deviceType: 'desktop' | 'mobile' | 'tablet' | 'bot' | 'unknown';
  os: string | null;
  browser: string | null;
  remoteAddress: string | null;
  viaProxy: boolean;
} {
  const userAgent = Array.isArray(request.headers['user-agent']) ? undefined : request.headers['user-agent'];
  const proxy = isLoopbackAddress(request.socket.remoteAddress) ? forwardedClientAddress(request) : null;
  return {
    clientName,
    deviceType: deviceType(userAgent),
    os: operatingSystem(userAgent),
    browser: browserName(userAgent),
    remoteAddress: proxy ?? normalizedRemoteAddress(request.socket.remoteAddress),
    viaProxy: proxy !== null || Boolean(request.headers.forwarded || request.headers['x-forwarded-host']),
  };
}

function browserName(userAgent: string | undefined): string | null {
  if (!userAgent) return null;
  const candidates: Array<[RegExp, string]> = [
    [/Edg\//, 'Microsoft Edge'],
    [/Firefox\//, 'Firefox'],
    [/OPR\//, 'Opera'],
    [/Chrome\//, 'Chrome'],
    [/Safari\//, 'Safari'],
  ];
  return candidates.find(([pattern]) => pattern.test(userAgent))?.[1] ?? null;
}

function operatingSystem(userAgent: string | undefined): string | null {
  if (!userAgent) return null;
  const candidates: Array<[RegExp, string]> = [
    [/Windows NT/, 'Windows'],
    [/Android/, 'Android'],
    [/(?:iPhone|iPod)/, 'iOS'],
    [/iPad/, 'iPadOS'],
    [/CrOS/, 'ChromeOS'],
    [/Macintosh|Mac OS X/, 'macOS'],
    [/Linux/, 'Linux'],
  ];
  return candidates.find(([pattern]) => pattern.test(userAgent))?.[1] ?? null;
}

function deviceType(userAgent: string | undefined): 'desktop' | 'mobile' | 'tablet' | 'bot' | 'unknown' {
  if (!userAgent) return 'unknown';
  if (/bot|crawler|spider|headless/i.test(userAgent)) return 'bot';
  if (/iPad|Tablet/i.test(userAgent)) return 'tablet';
  if (/Mobile|iPhone|iPod|Android/i.test(userAgent)) return 'mobile';
  if (/Windows NT|Macintosh|CrOS|Linux/i.test(userAgent)) return 'desktop';
  return 'unknown';
}

function forwardedClientAddress(request: IncomingMessage): string | null {
  const cloudflare = singleHeader(request.headers['cf-connecting-ip']);
  if (cloudflare) return normalizedRemoteAddress(cloudflare);
  const forwardedFor = singleHeader(request.headers['x-forwarded-for'])?.split(',', 1)[0]?.trim();
  return normalizedRemoteAddress(forwardedFor);
}

function singleHeader(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function normalizedRemoteAddress(value: string | undefined): string | null {
  if (!value) return null;
  const normalized = value.startsWith('::ffff:') ? value.slice('::ffff:'.length) : value;
  return isIP(normalized) ? normalized : null;
}

function normalizeClientName(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const name = value.trim();
  return name.length > 0 && name.length <= 64 && ![...name].some((character) => {
    const code = character.charCodeAt(0);
    return code <= 31 || code === 127;
  }) ? name : null;
}

function isLoopbackAddress(value: string | undefined): boolean {
  if (!value) return false;
  const normalized = value.startsWith('::ffff:') ? value.slice('::ffff:'.length) : value;
  return normalized === '::1' || normalized.startsWith('127.');
}

async function handleLocalAdminRequest(
  context: OpenTigHttpContext,
  request: IncomingMessage,
  response: ServerResponse,
  statusOnly = false,
): Promise<void> {
  const admin = context.admin;
  const suppliedToken = request.headers['x-opentig-admin'];
  if (!admin
    || !isLocalAddress(request.socket.remoteAddress)
    || typeof suppliedToken !== 'string'
    || !sameSecret(admin.token, suppliedToken)) {
    return sendJson(response, 404, { error: 'Not found.' });
  }
  const body = await readJsonObject(request, response);
  if (!body) return;
  if (body.instanceId !== admin.instanceId) {
    return sendJson(response, 409, { error: 'OpenTig server identity mismatch.' });
  }
  if (statusOnly) return sendJson(response, context.isReady() ? 200 : 503, {
    status: context.isReady() ? 'ready' : 'not-ready', ...context.identity, instanceId: admin.instanceId, pid: process.pid,
  });
  const origin = typeof body.publicOrigin === 'string' ? normalizePublicOrigin(body.publicOrigin) : null;
  if (!origin) return sendJson(response, 400, { error: 'Invalid public origin.' });
  if (!context.auth.descriptor().browserAccessEnabled) return sendJson(response, 403, { error: 'Web access is disabled.', code: 'WEB_ACCESS_DISABLED' });
  const pairing = admin.createPairingToken();
  const url = new URL('/pair', origin);
  url.hash = new URLSearchParams({ token: pairing.token }).toString();
  return sendJson(response, 200, { url: url.href, expiresAt: pairing.expiresAt });
}

function parseImageTarget(rawPath: string, prefix = '/api/image/'): { repositoryId: string; path: string } | null {
  try {
    const decoded = decodeURIComponent(rawPath.slice(prefix.length));
    if (!decoded || decoded.includes('\0') || decoded.includes('\\')) return null;
    const parts = decoded.split('/');
    const repositoryId = parts.shift();
    if (!repositoryId || repositoryId.length > 64 || parts.length === 0 || parts.some((part) => !part || part === '.' || part === '..')) return null;
    return { repositoryId, path: parts.join('/') };
  } catch {
    return null;
  }
}

function isLocalAddress(value: string | undefined): boolean {
  if (!value) return false;
  const normalized = value.startsWith('::ffff:') ? value.slice('::ffff:'.length) : value;
  if (normalized === '127.0.0.1' || normalized === '::1') return true;
  return Object.values(networkInterfaces()).flat().some((address) => address?.address === normalized);
}

function sameSecret(expected: string, actual: string): boolean {
  const left = Buffer.from(expected);
  const right = Buffer.from(actual);
  return left.byteLength === right.byteLength && timingSafeEqual(left, right);
}

function normalizePublicOrigin(value: string): string | null {
  try {
    const url = new URL(value);
    if (url.protocol !== 'http:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) return null;
    return url.origin;
  } catch {
    return null;
  }
}

async function handleHtmlPreview(context: OpenTigHttpContext, request: IncomingMessage, response: ServerResponse): Promise<void> {
  if (!context.auth.authenticate(request.headers)) {
    sendHtmlPreview(response, 401, '<!doctype html><meta charset="utf-8"><title>Preview</title><p>Sign in to preview HTML.</p>');
    request.resume();
    return;
  }
  if (request.headers['content-type']?.split(';', 1)[0]?.trim().toLowerCase() !== 'application/x-www-form-urlencoded') {
    sendHtmlPreview(response, 415, '<!doctype html><meta charset="utf-8"><title>Preview</title><p>The preview request format is not supported.</p>');
    request.resume();
    return;
  }
  const body = await readLimitedText(request, response, HTML_PREVIEW_BODY_LIMIT);
  if (body === null) return;
  const document = htmlPreviewDocumentFromFormBody(body);
  if (document === null) {
    return sendHtmlPreview(response, 400, '<!doctype html><meta charset="utf-8"><title>Preview</title><p>The preview request was incomplete.</p>');
  }
  const params = new URLSearchParams(body);
  const repositoryId = params.get('repositoryId');
  const filePath = params.get('path');
  const bundled = repositoryId && filePath
    ? await embedHtmlPreviewAssets(document, filePath, (asset, limit) => context.runtime.services.files.readPreviewAsset(repositoryId, asset, limit), params.get('navigationId') ?? undefined)
    : document;
  sendHtmlPreview(response, 200, bundled);
}

function sendHtmlPreview(response: ServerResponse, status: number, html: string): void {
  const body = Buffer.from(html, 'utf8');
  response.writeHead(status, {
    'Cache-Control': 'no-store',
    'Content-Length': String(body.byteLength),
    'Content-Security-Policy': HTML_PREVIEW_CSP,
    'Content-Type': 'text/html; charset=utf-8',
    'Permissions-Policy': STATIC_SECURITY_HEADERS['Permissions-Policy'],
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
  });
  response.end(body);
}

async function readLimitedText(request: IncomingMessage, response: ServerResponse, limit: number): Promise<string | null> {
  const declared = request.headers['content-length'];
  if (Array.isArray(declared) || (declared !== undefined && !/^\d+$/.test(declared))) {
    sendHtmlPreview(response, 400, '<!doctype html><meta charset="utf-8"><title>Preview</title><p>The preview request was incomplete.</p>');
    request.resume();
    return null;
  }
  if (declared !== undefined && Number(declared) > limit) {
    sendHtmlPreview(response, 413, '<!doctype html><meta charset="utf-8"><title>Preview</title><p>This HTML file is too large to preview.</p>');
    request.resume();
    return null;
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += bytes.byteLength;
    if (size > limit) {
      sendHtmlPreview(response, 413, '<!doctype html><meta charset="utf-8"><title>Preview</title><p>This HTML file is too large to preview.</p>');
      request.resume();
      return null;
    }
    chunks.push(bytes);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export async function readJsonObject(request: IncomingMessage, response: ServerResponse): Promise<Record<string, unknown> | null> {
  const declaredLength = Number(request.headers['content-length'] ?? 0);
  if (!Number.isFinite(declaredLength) || declaredLength < 0 || declaredLength > AUTH_BODY_LIMIT) {
    sendJson(response, 413, { error: 'Request body is too large.' });
    return null;
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += bytes.byteLength;
    if (size > AUTH_BODY_LIMIT) {
      sendJson(response, 413, { error: 'Request body is too large.' });
      return null;
    }
    chunks.push(bytes);
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('invalid');
    return value as Record<string, unknown>;
  } catch {
    sendJson(response, 400, { error: 'Invalid JSON body.' });
    return null;
  }
}

export function sendJson(
  response: ServerResponse,
  status: number,
  value: unknown,
  headers: Readonly<Record<string, string>> = {},
): void {
  const body = status === 204 ? '' : JSON.stringify(value);
  response.writeHead(status, {
    ...STATIC_SECURITY_HEADERS,
    'Cache-Control': 'no-store',
    'Content-Length': String(Buffer.byteLength(body)),
    'Content-Type': 'application/json; charset=utf-8',
    ...headers,
  });
  response.end(body);
}
