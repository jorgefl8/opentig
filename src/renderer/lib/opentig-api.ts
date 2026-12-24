import type { OpenTigApi } from '@shared/contracts';
import { createOpenTigServerClient } from './server-client';
import { isRepositoryMutation } from '@shared/protocol';
import { doubtWatch, noteChange } from '@/features/viewer/content-cache';

export const serverClient = createOpenTigServerClient();
// A change this client sends may change what the viewer keeps, before the file watcher says so.
serverClient.transport.onMutation((command) => { if (isRepositoryMutation(command)) noteChange(); });
// Changes reported while the connection is down are lost: nothing kept is trusted until the server confirms its watch again.
serverClient.transport.observeState(() => { if (serverClient.transport.getState() !== 'connected') doubtWatch(); });

const desktop = window.opentigDesktop;
const server = serverClient.api;

/** Renderer facade: domain calls use the server; only native affordances use preload. */
export const opentig: OpenTigApi = {
  ...server,
  app: {
    ...server.app,
    bootstrap: async (request) => {
      const data = await server.app.bootstrap(request);
      await desktop?.app.preferencesChanged(data.preferences);
      return data;
    },
    capabilities: async () => {
      const capabilities = await server.app.capabilities();
      return {
        ...capabilities,
        runtimeMode: desktop ? 'desktop' : capabilities.runtimeMode,
        nativePicker: Boolean(desktop),
        fileClipboard: Boolean(desktop),
        revealInFileManager: Boolean(desktop),
      };
    },
    setPreferences: async (preferences) => {
      const result = await server.app.setPreferences(preferences);
      await desktop?.app.preferencesChanged(result);
      return result;
    },
    setZoomFactor: (factor) => {
      if (desktop) desktop.app.setZoomFactor(factor);
      else document.documentElement.style.zoom = String(Math.max(0.8, Math.min(1.3, Number(factor) || 1)));
    },
    setTitleBarTheme: (dark) => desktop?.app.setTitleBarTheme(dark) ?? Promise.resolve(),
  },
  clipboard: {
    readFilePaths: () => desktop?.clipboard.readFilePaths() ?? Promise.resolve([]),
    readImagePng: () => desktop?.clipboard.readImagePng() ?? Promise.resolve(null),
  },
  repository: {
    ...server.repository,
    select: async (title) => {
      if (desktop) return desktop.repository.select(title);
      const value = window.prompt(title ?? 'Repository path on the OpenTig server');
      return value?.trim() || null;
    },
    selectRelocation: async (repositoryName, previousPath) => {
      if (desktop) return desktop.repository.selectRelocation(repositoryName, previousPath);
      const value = window.prompt(`New server path for ${repositoryName}`, previousPath);
      return value?.trim() || null;
    },
    revealEntry: async (repositoryId, filePath) => {
      if (!desktop) throw new Error('Reveal in file manager is available only in the desktop app.');
      const target = await server.repository.getAbsolutePath(repositoryId, filePath);
      await desktop.repository.revealEntry(target);
    },
    openFolder: async (repositoryId) => {
      if (!desktop) throw new Error('Opening the folder is available only in the desktop app.');
      const target = await server.repository.getAbsolutePath(repositoryId, '.');
      await desktop.repository.openFolder(target);
    },
  },
};
