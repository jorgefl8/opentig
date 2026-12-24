import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { IpcResult } from '../../shared/contracts';
import { OPEN_TIG_DESKTOP_IPC } from '../../shared/desktop-api';

const electron = vi.hoisted(() => {
  const handlers = new Map<string, (event: unknown, ...args: unknown[]) => Promise<unknown>>();
  return {
    handlers,
    ipcMain: {
      handle: vi.fn((channel: string, handler: (event: unknown, ...args: unknown[]) => Promise<unknown>) => {
        handlers.set(channel, handler);
      }),
      removeHandler: vi.fn(),
    },
  };
});

vi.mock('electron', () => ({ ipcMain: electron.ipcMain }));

import { registerDesktopHandlers } from './registerDesktopHandlers';

function fixture() {
  const host = {
    capabilities: { nativePicker: true, fileClipboard: true, revealInFileManager: true },
    preferencesChanged: vi.fn(),
    setTitleBarTheme: vi.fn(),
    readClipboardFilePaths: vi.fn(async () => ['C:\\source.txt']),
    readClipboardImagePng: vi.fn<() => Promise<Buffer | null>>(async () => null),
    selectDirectory: vi.fn(async () => 'C:\\repo'),
    confirm: vi.fn(async () => true),
    revealItem: vi.fn(),
    openFolder: vi.fn(async () => {}),
  };
  const webAccess = {
    getStatus: vi.fn(async () => ({
      webAccessEnabled: false, lanAccessEnabled: false, publicOrigin: null, listeningOnLan: false,
      serverState: 'ready' as const,
      actualPort: 6767,
      localEndpoint: 'http://127.0.0.1:6767',
      networkEndpoints: ['http://192.168.1.50:6767'],
      pairingEndpoints: ['http://127.0.0.1:6767'],
      connectedSessionCount: 1,
      restartError: null,
    })),
    setEnabled: vi.fn(async (enabled: boolean) => ({
      webAccessEnabled: enabled, lanAccessEnabled: false, publicOrigin: null, listeningOnLan: false,
      serverState: 'ready' as const,
      actualPort: 6767,
      localEndpoint: 'http://127.0.0.1:6767',
      networkEndpoints: ['http://192.168.1.50:6767'],
      pairingEndpoints: ['http://127.0.0.1:6767'],
      connectedSessionCount: 1,
      restartError: null,
    })),
    createPairingLink: vi.fn(async () => ({ url: 'http://192.168.1.50:6767/pair#token=secret', expiresAt: '2030-01-01T00:00:00.000Z' })),
    setLanEnabled: vi.fn(async () => ({ webAccessEnabled: true, lanAccessEnabled: true, publicOrigin: null, listeningOnLan: true, serverState: 'ready' as const, actualPort: 6767, localEndpoint: null, networkEndpoints: [], pairingEndpoints: [], connectedSessionCount: 1, restartError: null })),
    setPublicOrigin: vi.fn(async () => ({ webAccessEnabled: true, lanAccessEnabled: false, publicOrigin: 'https://git.example.com', listeningOnLan: false, serverState: 'ready' as const, actualPort: 6767, localEndpoint: null, networkEndpoints: [], pairingEndpoints: [], connectedSessionCount: 1, restartError: null })),
  };
  return { host, webAccess };
}

async function invoke<T>(channel: string, ...args: unknown[]): Promise<IpcResult<T>> {
  const handler = electron.handlers.get(channel);
  if (!handler) throw new Error(`Missing handler: ${channel}`);
  return handler({}, ...args) as Promise<IpcResult<T>>;
}

describe('desktop IPC boundary', () => {
  it('awaits clipboard image data and serializes asynchronous failures', async () => {
    const value = fixture();
    const image = Buffer.from('png');
    value.host.readClipboardImagePng.mockImplementation(async () => image);
    registerDesktopHandlers(value.host);
    expect(await invoke(OPEN_TIG_DESKTOP_IPC.clipboardReadImagePng)).toEqual({ ok: true, value: image });
    value.host.readClipboardImagePng.mockRejectedValueOnce(new Error('Clipboard unavailable'));
    expect(await invoke(OPEN_TIG_DESKTOP_IPC.clipboardReadImagePng)).toMatchObject({ ok: false, error: { operation: 'clipboard-read-image-png' } });
  });
  it('registers only the named native desktop channels', () => {
    electron.handlers.clear();
    const value = fixture();
    registerDesktopHandlers(value.host, undefined, value.webAccess);

    expect([...electron.handlers.keys()].sort()).toEqual(Object.values(OPEN_TIG_DESKTOP_IPC).sort());
    expect([...electron.handlers.keys()].every((channel) => channel.startsWith('desktop:'))).toBe(true);
  });

  it('reports validated preference changes to Electron', async () => {
    electron.handlers.clear();
    const changed = vi.fn();
    const value = fixture();
    registerDesktopHandlers(value.host, changed);

    await expect(invoke(OPEN_TIG_DESKTOP_IPC.preferencesChanged, {
      doubleControlShortcutEnabled: true,
    })).resolves.toEqual({ ok: true, value: undefined });
    expect(changed).toHaveBeenCalledWith(true);
  });

  it('keeps network exposure behind validated desktop-only handlers', async () => {
    electron.handlers.clear();
    const value = fixture();
    registerDesktopHandlers(value.host, undefined, value.webAccess);

    await expect(invoke(OPEN_TIG_DESKTOP_IPC.webAccessSetEnabled, true)).resolves.toEqual(expect.objectContaining({
      ok: true,
      value: expect.objectContaining({ webAccessEnabled: true }),
    }));
    expect(value.webAccess.setEnabled).toHaveBeenCalledWith(true);
    await expect(invoke(OPEN_TIG_DESKTOP_IPC.webAccessSetEnabled, 'yes')).resolves.toEqual(expect.objectContaining({ ok: false }));
    await expect(invoke(OPEN_TIG_DESKTOP_IPC.webAccessCreatePairingLink, 'http://192.168.1.50:6767')).resolves.toEqual(expect.objectContaining({
      ok: true,
      value: expect.objectContaining({ url: expect.stringContaining('#token=') }),
    }));
    expect(value.webAccess.createPairingLink).toHaveBeenCalledWith('http://192.168.1.50:6767');
  });

  it('accepts only an absolute server-resolved reveal target', async () => {
    electron.handlers.clear();
    const value = fixture();
    registerDesktopHandlers(value.host);

    await expect(invoke(OPEN_TIG_DESKTOP_IPC.repositoryRevealEntry, 'relative.txt')).resolves.toEqual(expect.objectContaining({ ok: false }));
    expect(value.host.revealItem).not.toHaveBeenCalled();
  });

  it('opens a folder, and never a file, which the system could run', async () => {
    const folder = await mkdtemp(path.join(os.tmpdir(), 'opentig-open-folder-'));
    try {
      const program = path.join(folder, 'tool.exe');
      await writeFile(program, '');
      const value = fixture();
      registerDesktopHandlers(value.host);

      for (const refused of [program, 'relative', path.join(folder, 'missing')]) {
        expect(await invoke(OPEN_TIG_DESKTOP_IPC.repositoryOpenFolder, refused), refused).toMatchObject({ ok: false });
      }
      expect(value.host.openFolder).not.toHaveBeenCalled();
      expect(await invoke(OPEN_TIG_DESKTOP_IPC.repositoryOpenFolder, folder)).toMatchObject({ ok: true });
      expect(value.host.openFolder).toHaveBeenCalledWith(folder);
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });

  it('rejects all web access controls from untrusted frames', async () => {
    const value = fixture();
    registerDesktopHandlers(value.host, undefined, value.webAccess, undefined, () => false);
    for (const channel of Object.values(OPEN_TIG_DESKTOP_IPC).filter((channel) => channel.startsWith('desktop:web-access-'))) {
      expect(await invoke(channel, true)).toMatchObject({ ok: false });
    }
    for (const method of Object.values(value.webAccess)) expect(method).not.toHaveBeenCalled();
  });

  it('allows clearing the public origin and validates LAN and URL arguments', async () => {
    const value = fixture();
    registerDesktopHandlers(value.host, undefined, value.webAccess, undefined, () => true);
    expect(await invoke(OPEN_TIG_DESKTOP_IPC.webAccessSetPublicOrigin, '')).toMatchObject({ ok: true });
    expect(value.webAccess.setPublicOrigin).toHaveBeenCalledWith('');
    expect(await invoke(OPEN_TIG_DESKTOP_IPC.webAccessSetLanEnabled, true)).toMatchObject({ ok: true });
    expect(value.webAccess.setLanEnabled).toHaveBeenCalledWith(true);
    expect(await invoke(OPEN_TIG_DESKTOP_IPC.webAccessSetLanEnabled, 'yes')).toMatchObject({ ok: false });
    expect(await invoke(OPEN_TIG_DESKTOP_IPC.webAccessSetPublicOrigin, {})).toMatchObject({ ok: false });
  });

  it('rejects update actions from other frames and accepts no caller-controlled arguments', async () => {
    const value = fixture();
    const status = { phase: 'idle' as const, currentVersion: '0.1.0', availableVersion: null, progress: null, checkedAt: null, message: null, releaseUrl: null, releaseNotes: null };
    const updates = { getStatus: vi.fn(async () => status), check: vi.fn(async () => status), download: vi.fn(async () => status), install: vi.fn(async () => status) };
    registerDesktopHandlers(value.host, undefined, undefined, updates, () => false);
    expect(await invoke(OPEN_TIG_DESKTOP_IPC.updatesInstall)).toMatchObject({ ok: false });
    expect(updates.install).not.toHaveBeenCalled();
    registerDesktopHandlers(value.host, undefined, undefined, updates, () => true);
    expect(await invoke(OPEN_TIG_DESKTOP_IPC.updatesDownload, 'https://untrusted.example/update.exe')).toMatchObject({ ok: false });
    expect(updates.download).not.toHaveBeenCalled();
    expect(await invoke(OPEN_TIG_DESKTOP_IPC.updatesCheck)).toMatchObject({ ok: true, value: status });
    expect(updates.check).toHaveBeenCalledOnce();
  });
});
