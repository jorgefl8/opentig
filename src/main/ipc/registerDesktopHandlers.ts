import { lstat, stat } from 'node:fs/promises';
import path from 'node:path';
import { ipcMain } from 'electron';
import type { IpcResult } from '../../shared/contracts';
import type { DesktopUpdatesApi, DesktopUpdateStatus } from '../../shared/desktop-updates';
import type { IpcMainInvokeEvent } from 'electron';
import {
  OPEN_TIG_DESKTOP_IPC,
  type OpenTigBackgroundApi,
  type OpenTigBackgroundStatus,
  type OpenTigPairingLink,
  type OpenTigWebAccessStatus,
} from '../../shared/desktop-api';
import { serializeError } from '../../shared/errors';
import type { OpenTigHost } from '../runtime/OpenTigHost';
import { booleanArg, stringArg } from '../runtime/validators';

export function registerDesktopHandlers(
  host: OpenTigHost,
  onDoubleControlShortcutChanged?: (enabled: boolean) => void,
  webAccess?: {
    getStatus(): Promise<OpenTigWebAccessStatus>;
    setEnabled(enabled: boolean): Promise<OpenTigWebAccessStatus>;
    setLanEnabled(enabled: boolean): Promise<OpenTigWebAccessStatus>;
    setPublicOrigin(origin: string): Promise<OpenTigWebAccessStatus>;
    createPairingLink(endpoint: string): Promise<OpenTigPairingLink>;
  },
  updates?: Omit<DesktopUpdatesApi, 'getStatus'> & { getStatus(): DesktopUpdateStatus | Promise<DesktopUpdateStatus> },
  trustedUpdateSender?: (event: IpcMainInvokeEvent) => boolean,
  background?: Omit<OpenTigBackgroundApi, 'getStatus' | 'setOpenAtLogin'> & {
    getStatus(): OpenTigBackgroundStatus;
    setOpenAtLogin(openAtLogin: boolean): OpenTigBackgroundStatus;
  },
): () => void {
  const channels: string[] = [];
  const handle = <T>(
    channel: string,
    operation: string,
    handler: (...args: unknown[]) => Promise<T> | T,
  ) => {
    channels.push(channel);
    ipcMain.handle(channel, async (_event, ...args): Promise<IpcResult<T>> => {
      if (/^desktop:(web-access|background)-/.test(channel) && trustedUpdateSender && !trustedUpdateSender(_event)) return { ok: false, error: { code: 'INVALID_ARGUMENT', operation: channel, message: 'These controls are unavailable from this frame.' } };
      try { return { ok: true, value: await handler(...args) }; }
      catch (error) { return { ok: false, error: serializeError(error, operation) }; }
    });
  };

  handle(OPEN_TIG_DESKTOP_IPC.preferencesChanged, 'desktop-preferences-changed', (preferences) => {
    if (!preferences || typeof preferences !== 'object' || Array.isArray(preferences)) {
      throw new Error('Invalid desktop preferences.');
    }
    const enabled = booleanArg(
      (preferences as Record<string, unknown>).doubleControlShortcutEnabled,
      'desktop-preferences-changed',
    );
    onDoubleControlShortcutChanged?.(enabled);
  });
  handle(OPEN_TIG_DESKTOP_IPC.titleBarTheme, 'title-bar-theme', (dark) => {
    host.setTitleBarTheme(booleanArg(dark, 'title-bar-theme'));
  });
  handle(OPEN_TIG_DESKTOP_IPC.clipboardReadFilePaths, 'clipboard-read-file-paths', () => host.readClipboardFilePaths());
  handle(OPEN_TIG_DESKTOP_IPC.clipboardReadImagePng, 'clipboard-read-image-png', () => host.readClipboardImagePng());

  handle(OPEN_TIG_DESKTOP_IPC.repositorySelect, 'select-repository', (title) => host.selectDirectory(
    title === undefined ? 'Open Git repository' : stringArg(title, 'select-repository', 256),
  ));
  handle(OPEN_TIG_DESKTOP_IPC.repositorySelectRelocation, 'select-repository-relocation', async (repositoryName, previousPath) => {
    const name = stringArg(repositoryName, 'select-repository-relocation', 512);
    const oldPath = stringArg(previousPath, 'select-repository-relocation', 32_768);
    const locate = await host.confirm({
      title: 'Repository unavailable',
      message: `OpenTig could not open ${name}.`,
      detail: `${oldPath}\n\nIf the repository moved, locate its new folder. Its project assignment, open tabs, and expanded folders will be preserved.`,
      confirmLabel: 'Locate repository',
      defaultAction: 'confirm',
    });
    return locate ? host.selectDirectory(`Locate ${name}`) : null;
  });

  handle(OPEN_TIG_DESKTOP_IPC.repositoryRevealEntry, 'reveal-entry', async (value) => {
    const target = stringArg(value, 'reveal-entry', 32_768);
    if (!path.isAbsolute(target)) throw new Error('Reveal requires an absolute path.');
    await lstat(target);
    host.revealItem(target);
  });
  handle(OPEN_TIG_DESKTOP_IPC.repositoryOpenFolder, 'open-folder', async (value) => {
    const target = stringArg(value, 'open-folder', 32_768);
    if (!path.isAbsolute(target)) throw new Error('Opening a folder requires an absolute path.');
    // The system opens a file with its own program, and runs it when it is one.
    if (!(await stat(target)).isDirectory()) throw new Error('This path is not a folder.');
    await host.openFolder(target);
  });

  handle(OPEN_TIG_DESKTOP_IPC.webAccessStatus, 'web-access-status', () => requireWebAccess(webAccess).getStatus());
  handle(OPEN_TIG_DESKTOP_IPC.webAccessSetEnabled, 'web-access-set-enabled', (enabled) => (
    requireWebAccess(webAccess).setEnabled(booleanArg(enabled, 'web-access-set-enabled'))
  ));
  handle(OPEN_TIG_DESKTOP_IPC.webAccessCreatePairingLink, 'web-access-create-pairing-link', (endpoint) => (
    requireWebAccess(webAccess).createPairingLink(stringArg(endpoint, 'web-access-create-pairing-link', 2_048))
  ));
  handle(OPEN_TIG_DESKTOP_IPC.webAccessSetLanEnabled, 'web-access-set-lan-enabled', (enabled) => (
    requireWebAccess(webAccess).setLanEnabled(booleanArg(enabled, 'web-access-set-lan-enabled'))
  ));
  handle(OPEN_TIG_DESKTOP_IPC.webAccessSetPublicOrigin, 'web-access-set-public-origin', (origin) => (
    requireWebAccess(webAccess).setPublicOrigin(origin === '' ? '' : stringArg(origin, 'web-access-set-public-origin', 2_048))
  ));
  const requireBackground = () => {
    if (!background) throw new Error('OpenTig can’t stay in the background here.');
    return background;
  };
  handle(OPEN_TIG_DESKTOP_IPC.backgroundStatus, 'background-status', () => requireBackground().getStatus());
  handle(OPEN_TIG_DESKTOP_IPC.backgroundSetKeepRunning, 'background-set-keep-running', (value) => (
    requireBackground().setKeepRunning(booleanArg(value, 'background-set-keep-running'))
  ));
  handle(OPEN_TIG_DESKTOP_IPC.backgroundSetOpenAtLogin, 'background-set-open-at-login', (value) => (
    requireBackground().setOpenAtLogin(booleanArg(value, 'background-set-open-at-login'))
  ));
  handle(OPEN_TIG_DESKTOP_IPC.backgroundAnswerClose, 'background-answer-close', (value) => (
    requireBackground().answerClose(booleanArg(value, 'background-answer-close'))
  ));
  for (const [channel, action] of [
    [OPEN_TIG_DESKTOP_IPC.updatesStatus, 'getStatus'],
    [OPEN_TIG_DESKTOP_IPC.updatesCheck, 'check'],
    [OPEN_TIG_DESKTOP_IPC.updatesDownload, 'download'],
    [OPEN_TIG_DESKTOP_IPC.updatesInstall, 'install'],
  ] as const) {
    channels.push(channel);
    ipcMain.handle(channel, async (event, ...args): Promise<IpcResult<unknown>> => {
      try {
        if (!updates || !trustedUpdateSender?.(event) || args.length !== 0) throw new Error('Update controls are unavailable from this frame.');
        return { ok: true, value: await updates[action]() };
      } catch (error) { return { ok: false, error: serializeError(error, action) }; }
    });
  }
  return () => { for (const channel of channels) ipcMain.removeHandler(channel); };
}

function requireWebAccess<T>(value: T | undefined): T {
  if (!value) throw new Error('Web Access controls are unavailable.');
  return value;
}
