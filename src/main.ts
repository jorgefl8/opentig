import { enableCompileCache } from './main/process/compile-cache';
// First, so what this process loads afterwards is compiled from the cache.
enableCompileCache();
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import {
  app,
  BrowserWindow,
  dialog,
  Menu,
  nativeTheme,
  screen,
  session,
  shell,
  utilityProcess,
  type WebContents,
} from 'electron';
import { createElectronHostAdapter } from './main/ipc/ElectronHostAdapter';
import { registerDesktopHandlers } from './main/ipc/registerDesktopHandlers';
import { createPerformanceSampler, type PerformanceSampler } from './main/performance/PerformanceSampler';
import { startPerformanceAutomation } from './main/performance/PerformanceAutomation';
import {
  ServerProcessManager,
  type ServerProcessAddress,
  type ServerProcessState,
} from './main/server/ServerProcessManager';
import { DesktopServerSettings } from './main/server/DesktopServerSettings';
import { hasActiveBrowserSessions } from './main/persistence/BrowserSessionFile';
import { normalizePairingOrigin } from './shared/web-access';
import { startGlobalDoubleControlShortcut } from './main/shortcuts/GlobalDoubleControlShortcut';
import { boundsVisibleOnDisplays, browserWindowBounds, DesktopWindowState } from './main/window/DesktopWindowState';
import { DESKTOP_MIN_WINDOW_HEIGHT, DESKTOP_MIN_WINDOW_WIDTH } from './main/window/desktop-window-size';
import { getWindowTitleBarOptions, readStartupDark, startupBackground } from './main/window/WindowTitleBar';
import { BACKGROUND_ARGUMENT, DesktopBackground } from './main/window/DesktopBackground';
import { DesktopTray } from './main/window/DesktopTray';
import { serverErrorPageUrl, serverRecoveryAction } from './main/window/ServerErrorPage';
import { isDevToolsShortcut } from './main/window/ApplicationMenu';
import { normalizeExternalUrl } from './shared/external-url';
import { ASK_BEFORE_CLOSING_EVENT, OPEN_SETTINGS_EVENT, type OpenTigPairingLink, type OpenTigWebAccessStatus } from './shared/desktop-api';
import { applicationName, preferredServerPort, sessionCookieName } from './shared/application-profile';
import { configureDesktopProfile } from './main/profile/DesktopProfile';
import { clearStaleGpuCaches } from './main/profile/stale-gpu-caches';
import { createDesktopUpdater } from './main/updates/createDesktopUpdater';
import type { DesktopUpdater } from './main/updates/DesktopUpdater';
import { ProblemsLogStore, problemsLogPathFromSettings } from './main/persistence/ProblemsLogStore';

const applicationProfile = (() => {
  try { return configureDesktopProfile(app, __OPENTIG_BUILD_PROFILE__, process.platform); }
  catch (error) {
    dialog.showErrorBox('OpenTig profile error', error instanceof Error ? error.message : 'Could not initialize the application profile.');
    app.exit(1);
    throw error;
  }
})();
const displayName = applicationName(applicationProfile);
const desktopCookieName = sessionCookieName(applicationProfile);
const hasLock = app.requestSingleInstanceLock();
if (!hasLock) app.exit(0);
else clearStaleGpuCaches(app.getPath('userData'), process.versions.electron);

let mainWindow: BrowserWindow | null = null;
let desktopUpdater: DesktopUpdater | null = null;
/** Updates run in this process, so their failures are added here to the history the server shows. */
let updateProblems: ProblemsLogStore | null = null;
let serverManager: ServerProcessManager | null = null;
let desktopServerSettings: DesktopServerSettings | null = null;
let windowState: DesktopWindowState | null = null;
/** Null where OpenTig can't stay without a window. */
let background: DesktopBackground | null = null;
let tray: DesktopTray | null = null;
let openingWindow: Promise<void> | null = null;
/** The window may close without asking: the person answered, or chose to quit. */
let closeAnswered = false;
/** Closing the window ends the app even when it keeps running in the background. */
let quitRequested = false;
let allowedServerOrigin: string | null = null;
let performanceSampler: PerformanceSampler | null = null;
let stopGlobalDoubleControlShortcut: (() => void) | null = null;
let shutdownStarted = false;
let shutdownReady = false;
let webAccessEnabled = false;
let lanAccessEnabled = false;
let publicOrigin: string | null = null;
let listenerHost: string | null = null;
let listenerPort: number | undefined;
let serverState: ServerProcessState = { status: 'stopped' };
let webAccessMutation: Promise<void> = Promise.resolve();

const SHOW_WINDOW_FALLBACK_MS = 8_000;

function getAppIconPath(): string {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'opentig.ico')
    : path.join(app.getAppPath(), 'assets', 'opentig.ico');
}

function showAndFocusMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    void openWindow();
    return;
  }
  // Still hidden while it starts, it shows itself once there is something to see.
  if (openingWindow && !mainWindow.isVisible()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

/** Opens the window of an app running without one. */
function openWindow(): Promise<void> {
  if (!serverManager || !windowState || shutdownStarted) return Promise.resolve();
  openingWindow ??= createWindow().catch((error) => {
    console.error('Could not open the OpenTig window.', error);
  }).finally(() => { openingWindow = null; });
  return openingWindow;
}

/** Whether the page took the event on. A page still loading, or showing an error, doesn't. */
async function pageHandles(event: string): Promise<boolean> {
  if (!mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isLoadingMainFrame()) return false;
  const page = mainWindow.webContents.executeJavaScript(`!window.dispatchEvent(new Event(${JSON.stringify(event)}, { cancelable: true }))`) as Promise<boolean>;
  return Promise.race([page.catch(() => false), delay(2_000, false, { ref: false })]);
}

async function openSettings(): Promise<void> {
  showAndFocusMainWindow();
  await openingWindow;
  for (let attempt = 0; attempt < 50 && mainWindow; attempt += 1) {
    if (await pageHandles(OPEN_SETTINGS_EVENT)) return;
    await delay(200, undefined, { ref: false });
  }
}

async function connectedBrowsers(): Promise<number> {
  const status = await getWebAccessStatus();
  return status.connectedBrowserCount ?? 0;
}

function quitApplication(): void {
  // The window goes first: it stays open when it has edits to save, and so does everything else.
  if (mainWindow && !mainWindow.isDestroyed()) {
    quitRequested = true;
    mainWindow.close();
  } else app.quit();
}

/** Asks in the window when closing it would cut off a connected browser; otherwise closes it. */
async function closeOrAsk(): Promise<void> {
  const connected = await Promise.race([background!.shouldAsk(connectedBrowsers), delay(2_000, 0, { ref: false })]);
  if (connected > 0 && await pageHandles(ASK_BEFORE_CLOSING_EVENT)) return;
  closeAnswered = true;
  mainWindow?.close();
}

function applyDoubleControlShortcutPreference(enabled: boolean): void {
  if (enabled === (stopGlobalDoubleControlShortcut !== null)) return;
  if (enabled) {
    try {
      stopGlobalDoubleControlShortcut = startGlobalDoubleControlShortcut(showAndFocusMainWindow);
    } catch (error) {
      console.error('Could not start the global double-Control shortcut.', error);
    }
  } else {
    stopGlobalDoubleControlShortcut?.();
    stopGlobalDoubleControlShortcut = null;
  }
}

async function createWindow(): Promise<void> {
  if (!serverManager || !windowState) throw new Error('Desktop services are not initialized.');
  const manager = serverManager;
  const placement = await windowState.load();
  const bounds = boundsVisibleOnDisplays(
    browserWindowBounds(placement),
    screen.getAllDisplays().map((display) => display.workArea),
    screen.getPrimaryDisplay().workArea,
  );
  const dark = await readStartupDark(path.join(app.getPath('userData'), 'settings.json'), nativeTheme.shouldUseDarkColors);
  const backgroundColor = startupBackground(dark);
  let errorPageUrl: string | null = null;
  let restartRequested = false;
  const serverLogPath = path.join(app.getPath('userData'), 'logs', 'server.log');

  mainWindow = new BrowserWindow({
    ...bounds,
    minWidth: Math.min(DESKTOP_MIN_WINDOW_WIDTH, bounds.width),
    minHeight: Math.min(DESKTOP_MIN_WINDOW_HEIGHT, bounds.height),
    show: false,
    backgroundColor,
    title: `${displayName} — Starting…`,
    icon: getAppIconPath(),
    autoHideMenuBar: true,
    ...getWindowTitleBarOptions(dark, process.platform),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      // Hidden Chromium windows throttle rAF, so the HTML boot splash would
      // not paint and ready-to-show would stall. Restore throttling after
      // the first reveal.
      backgroundThrottling: false,
    },
  });
  mainWindow.on('focus', () => desktopUpdater?.checkIfDue());
  mainWindow.on('page-title-updated', (event) => {
    event.preventDefault();
    mainWindow?.setTitle(displayName);
  });
  // Restore maximized while still hidden, and wait until Windows has applied
  // the work-area size, so the first HTML splash layout fills the window.
  // maximize() can also show the window on Windows; hide again if it leaked.
  if (placement.isMaximized) await maximizeWhileHidden(mainWindow);

  let revealed = false;
  let allowReveal = false;
  const revealWindow = (force = false) => {
    if (revealed || !mainWindow || mainWindow.isDestroyed()) return;
    if (!force && !allowReveal) return;
    revealed = true;
    clearTimeout(revealTimer);
    mainWindow.webContents.setBackgroundThrottling(true);
    mainWindow.setTitle(displayName);
    mainWindow.show();
    mainWindow.focus();
  };
  const revealTimer = setTimeout(() => revealWindow(true), SHOW_WINDOW_FALLBACK_MS);
  mainWindow.once('ready-to-show', () => revealWindow());

  let stopPerformanceAutomation: () => void = () => {};
  const host = createElectronHostAdapter(mainWindow);
  const removeHandlers = registerDesktopHandlers(host, applyDoubleControlShortcutPreference, {
    getStatus: getWebAccessStatus,
    setEnabled: setWebAccessEnabled,
    setLanEnabled: setLanAccessEnabled,
    setPublicOrigin,
    createPairingLink,
  }, desktopUpdater ?? undefined, (event) => (
    event.sender === mainWindow?.webContents
    && event.senderFrame === mainWindow?.webContents.mainFrame
    && allowedServerOrigin !== null && safeOrigin(event.senderFrame.url) === allowedServerOrigin
  ), background ? {
    getStatus: () => background!.status(),
    setKeepRunning: async (keepRunning) => {
      const status = await background!.setKeepRunning(keepRunning);
      tray?.setVisible(keepRunning);
      return status;
    },
    setOpenAtLogin: (openAtLogin) => background!.setOpenAtLogin(openAtLogin),
    answerClose: async (keepRunning) => {
      await background!.setKeepRunning(keepRunning);
      tray?.setVisible(keepRunning);
      closeAnswered = true;
      // After this answer has reached the page.
      setImmediate(() => mainWindow?.close());
    },
  } : undefined);
  mainWindow.webContents.on('will-prevent-unload', () => {
    closeAnswered = false;
    quitRequested = false;
    desktopUpdater?.cancelInstall();
  });
  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (!isDevToolsShortcut(input, applicationProfile)) return;
    event.preventDefault();
    mainWindow?.webContents.toggleDevTools();
  });

  const openExternal = (value: string) => {
    const url = normalizeExternalUrl(value);
    if (url) void shell.openExternal(url).catch((error) => console.error('Could not open external URL.', error));
  };
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (url === errorPageUrl || (allowedServerOrigin && safeOrigin(url) === allowedServerOrigin)) return;
    event.preventDefault();
    const recovery = serverRecoveryAction(mainWindow?.webContents.getURL() ?? '', errorPageUrl, url);
    if (recovery === 'restart') {
      if (!restartRequested && !shutdownStarted) {
        restartRequested = true;
        app.relaunch();
        app.quit();
      }
      return;
    }
    if (recovery === 'openLog') {
      void shell.openPath(serverLogPath).then((message) => {
        if (message) dialog.showErrorBox('Could not open the server log', message);
      }).catch((error) => dialog.showErrorBox('Could not open the server log', String(error)));
      return;
    }
    openExternal(url);
  });
  mainWindow.on('close', (event) => {
    if (!mainWindow || !windowState) return;
    if (background && !background.enabled && !closeAnswered && !quitRequested && !shutdownStarted && !desktopUpdater?.installRequested) {
      event.preventDefault();
      void closeOrAsk();
      return;
    }
    const normal = mainWindow.getNormalBounds();
    void windowState.save({
      width: normal.width,
      height: normal.height,
      x: normal.x,
      y: normal.y,
      isMaximized: mainWindow.isMaximized(),
    });
  });
  mainWindow.on('closed', () => {
    clearTimeout(revealTimer);
    stopPerformanceAutomation();
    removeHandlers();
    mainWindow = null;
    closeAnswered = false;
  });

  try {
    await manager.start();
    const server = manager.current;
    if (!server) throw new Error('OpenTig server stopped during startup.');
    allowedServerOrigin = server.origin;
    allowReveal = true;
    await mainWindow.loadURL(server.origin);
    if (!mainWindow.isDestroyed()) {
      stopPerformanceAutomation = startPerformanceAutomation(mainWindow, performanceSampler);
      // Catch up if ready-to-show already fired while the window was still
      // hidden waiting for the server. The HTML boot splash is in the document
      // by this point, so this is not the empty-chrome frame.
      revealWindow();
    }
  } catch (error) {
    await manager.recordDesktopFailure(error);
    allowedServerOrigin = null;
    errorPageUrl = serverErrorPageUrl({ displayName, dark, logPath: serverLogPath, appVersion: app.getVersion(), error });
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setTitle(`${displayName} — Server error`);
      allowReveal = true;
      await mainWindow.loadURL(errorPageUrl).catch(() => undefined);
      revealWindow(true);
    }
  }
}

function createServerManager(): ServerProcessManager {
  const userData = app.getPath('userData');
  const serverRoot = app.isPackaged
    ? path.join(process.resourcesPath, 'opentig-server')
    : path.join(app.getAppPath(), 'packages', 'server', '.resource', 'opentig-server');
  return new ServerProcessManager({
    modulePath: path.join(serverRoot, 'utility.mjs'),
    cwd: userData,
    logPath: path.join(userData, 'logs', 'server.log'),
    settingsPath: path.join(userData, 'settings.json'),
    aiLogPath: path.join(userData, 'ai-log.jsonl'),
    serverDataPath: path.join(userData, 'server'),
    clientRoot: path.join(serverRoot, 'client'),
    ...(app.isPackaged
      ? { trashModulePath: path.join(process.resourcesPath, 'app.asar.unpacked', 'node_modules', 'trash', 'index.js') }
      : {}),
    appVersion: app.getVersion(),
    profile: applicationProfile,
    preferredPort: preferredServerPort(applicationProfile),
    platform: normalizePlatform(process.platform),
    host: listenerHost ?? (webAccessEnabled && lanAccessEnabled ? '0.0.0.0' : '127.0.0.1'),
    ...(listenerPort ? { port: listenerPort } : {}),
    browserAccessEnabled: webAccessEnabled,
    fork: (modulePath, args, options) => utilityProcess.fork(modulePath, args, options),
    onReady: installDesktopSession,
    onState: applyServerState,
  });
}

function applyServerState(state: ServerProcessState): void {
  serverState = state;
  tray?.setTooltip(state.status === 'failed' ? `${displayName} — Server offline` : displayName);
  if (state.status === 'ready') {
    if (allowedServerOrigin && allowedServerOrigin !== state.origin && mainWindow && !mainWindow.isDestroyed()) {
      const previousOrigin = allowedServerOrigin;
      const reconnect = async (): Promise<void> => {
        if (!mainWindow || mainWindow.isDestroyed() || allowedServerOrigin !== state.origin || shutdownStarted) return;
        const canReload = await mainWindow.webContents.executeJavaScript("window.dispatchEvent(new Event('opentig:before-update', { cancelable: true }))");
        if (!canReload) {
          setTimeout(() => void reconnect().catch(error => void serverManager?.recordDesktopFailure(error)), 1000).unref();
          return;
        }
        if (allowedServerOrigin !== state.origin) return;
        const cookieOrigin = safeOrigin(mainWindow.webContents.getURL()) ?? previousOrigin;
        const cookies = await session.defaultSession.cookies.get({ url: cookieOrigin, name: desktopCookieName });
        const value = cookies[0]?.value;
        if (value) await installDesktopSessionCookie(state.origin, `${desktopCookieName}=${value}`);
        if (mainWindow && !mainWindow.isDestroyed()) await mainWindow.loadURL(state.origin);
      };
      // Begin after adopting the new trusted origin; retain dirty renderer state.
      queueMicrotask(() => void reconnect().catch(error => void serverManager?.recordDesktopFailure(error)));
    }
    allowedServerOrigin = state.origin;
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.setTitle(displayName);
  } else if (state.status === 'restarting') {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.setTitle(`${displayName} — Reconnecting…`);
  } else if (state.status === 'failed') {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.setTitle(`${displayName} — Server offline`);
  }
}

function setWebAccessEnabled(enabled: boolean): Promise<OpenTigWebAccessStatus> {
  return mutateWebAccess(() => serverManager!.updateWebAccess({ webAccessEnabled: enabled }));
}

function setPublicOrigin(value: string): Promise<OpenTigWebAccessStatus> {
  return mutateWebAccess(() => serverManager!.updateWebAccess({ publicOrigin: value.trim() || null }));
}

function mutateWebAccess(operation: () => Promise<OpenTigWebAccessStatus>): Promise<OpenTigWebAccessStatus> {
  const pending = webAccessMutation.then(operation);
  webAccessMutation = pending.then(() => undefined, () => undefined);
  return pending;
}

function setLanAccessEnabled(enabled: boolean): Promise<OpenTigWebAccessStatus> {
  return mutateWebAccess(() => serverManager!.updateWebAccess({ lanAccessEnabled: enabled }));
}

async function getWebAccessStatus(): Promise<OpenTigWebAccessStatus> {
  if (serverManager?.current) return serverManager.getWebAccessStatus();
  return {
    webAccessEnabled, lanAccessEnabled, publicOrigin,
    listeningOnLan: false, serverState: serverState.status,
    actualPort: null, localEndpoint: null, networkEndpoints: [], pairingEndpoints: [],
    connectedSessionCount: 0, restartError: null,
  };
}

async function createPairingLink(endpoint: string): Promise<OpenTigPairingLink> {
  const manager = serverManager;
  if (!manager?.current) throw new Error('OpenTig server is not ready.');
  const status = await getWebAccessStatus();
  if (!status.webAccessEnabled) throw new Error('Web access is disabled.');
  const origin = normalizePairingOrigin(endpoint);
  if (!status.pairingEndpoints.includes(origin)) throw new Error('Select an active OpenTig pairing endpoint or save its public URL.');
  return manager.createPairingLink(origin);
}

async function installDesktopSession(server: ServerProcessAddress, desktopSecret: string): Promise<void> {
  const cookies = await session.defaultSession.cookies.get({ url: server.origin, name: desktopCookieName });
  const currentCookie = cookies[0]?.value;
  const descriptor = await fetch(`${server.origin}/api/auth/descriptor`, {
    headers: currentCookie ? { Cookie: `${desktopCookieName}=${currentCookie}` } : {},
  });
  if (descriptor.ok) {
    const state = await descriptor.json() as { authenticated?: unknown; currentSessionKind?: unknown };
    if (state.authenticated === true && state.currentSessionKind === 'desktop') return;
  }
  const response = await fetch(`${server.origin}/api/auth/desktop`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: server.origin },
    body: JSON.stringify({ secret: desktopSecret }),
  });
  if (response.status !== 204) throw new Error('Could not authenticate the desktop with the OpenTig server.');
  const cookie = response.headers.get('set-cookie');
  if (!cookie) throw new Error('OpenTig server did not return a desktop session.');
  await installDesktopSessionCookie(server.origin, cookie);
}

async function installDesktopSessionCookie(origin: string, cookie: string): Promise<void> {
  const value = cookie.match(new RegExp(`^${desktopCookieName}=([^;]+)`))?.[1];
  if (!value) throw new Error('OpenTig server returned an invalid desktop session.');
  await session.defaultSession.cookies.set({
    url: origin,
    name: desktopCookieName,
    value,
    path: '/',
    httpOnly: true,
    sameSite: 'strict',
  });
  const cookies = await session.defaultSession.cookies.get({ url: origin, name: desktopCookieName });
  if (cookies.length === 0) throw new Error('Could not install the OpenTig desktop session.');
}

function safeOrigin(value: string): string | null {
  try { return new URL(value).origin; } catch { return null; }
}
function normalizePlatform(platform: NodeJS.Platform): 'win32' | 'darwin' | 'linux' | 'other' {
  return platform === 'win32' || platform === 'darwin' || platform === 'linux' ? platform : 'other';
}

/** Listed as OpenTig among the apps Windows opens at sign-in, where it can also be turned off. */
const signInItem = {
  get: () => app.getLoginItemSettings({ args: [BACKGROUND_ARGUMENT] }).launchItems
    .some((item) => item.scope === 'user' && item.name === displayName && item.enabled),
  set: (openAtLogin: boolean) => {
    if (!app.isPackaged) throw new Error('Only the installed app can open at sign-in.');
    app.setLoginItemSettings({ openAtLogin, enabled: openAtLogin, name: displayName, args: [BACKGROUND_ARGUMENT] });
  },
};

async function savedDoubleControlShortcut(settingsPath: string): Promise<boolean> {
  try {
    const { preferences } = JSON.parse(await readFile(settingsPath, 'utf8')) as { preferences?: { doubleControlShortcutEnabled?: unknown } };
    return preferences?.doubleControlShortcutEnabled === true;
  } catch { return false; }
}

/** Maximize a still-hidden window and wait for the OS size before first paint. */
function maximizeWhileHidden(win: BrowserWindow): Promise<void> {
  return new Promise((resolve) => {
    if (win.isDestroyed() || win.isMaximized()) {
      resolve();
      return;
    }
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      win.removeListener('maximize', finish);
      if (!win.isDestroyed() && win.isVisible()) win.hide();
      resolve();
    };
    win.once('maximize', finish);
    win.maximize();
    if (win.isMaximized()) finish();
    else setTimeout(finish, 100);
  });
}

app.on('second-instance', (_event, argv) => {
  if (!argv.includes(BACKGROUND_ARGUMENT)) showAndFocusMainWindow();
});

app.whenReady().then(async () => {
  // Electron's default menu is hidden behind the custom title bar but keeps its
  // accelerators, which would shadow OpenTig's own shortcuts: Ctrl+R reloads the app,
  // Ctrl+W closes the window, Ctrl+Shift+I opens DevTools, and Ctrl+= or Ctrl+- zoom
  // outside Interface size. macOS keeps it for the standard Edit and Quit commands.
  if (process.platform !== 'darwin') Menu.setApplicationMenu(null);
  // The server starts first: the window waits for it, and the updater and the rest do not need it.
  const userData = app.getPath('userData');
  desktopServerSettings = new DesktopServerSettings(path.join(userData, 'desktop-server.json'));
  const serverSettings = await desktopServerSettings.load(() => hasActiveBrowserSessions(path.join(userData, 'server')));
  webAccessEnabled = serverSettings.webAccessEnabled;
  lanAccessEnabled = serverSettings.lanAccessEnabled;
  publicOrigin = serverSettings.publicOrigin;
  listenerHost = serverSettings.listenerHost ?? null;
  listenerPort = serverSettings.listenerPort;
  serverManager = createServerManager();
  // The window awaits the same start and reports its failure; this only begins it sooner.
  void serverManager.start().catch(() => undefined);
  updateProblems = new ProblemsLogStore(problemsLogPathFromSettings(path.join(userData, 'settings.json')));
  desktopUpdater = await createDesktopUpdater(applicationProfile, () => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.close();
    else app.quit();
  }, updateProblems);
  try {
    performanceSampler = await createPerformanceSampler(app);
    performanceSampler?.start();
  } catch (error) {
    console.error('Could not start the OpenTig performance sampler.', error);
  }
  windowState = new DesktopWindowState(
    path.join(userData, 'desktop-window.json'),
    path.join(userData, 'settings.json'),
  );

  const clipboardPermissions = new Set(['clipboard-read', 'clipboard-sanitized-write']);
  const trustedClipboardRequest = (webContents: WebContents | null, permission: string) => (
    webContents === mainWindow?.webContents && clipboardPermissions.has(permission)
  );
  session.defaultSession.setPermissionCheckHandler((webContents, permission) => trustedClipboardRequest(webContents, permission));
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => callback(trustedClipboardRequest(webContents, permission)));
  if (process.platform === 'win32') {
    background = new DesktopBackground(path.join(userData, 'desktop-background.json'), signInItem);
    await background.load();
    tray = new DesktopTray(path.dirname(getAppIconPath()), displayName, {
      open: showAndFocusMainWindow, openSettings: () => void openSettings(), quit: quitApplication, connectedBrowsers,
    });
    tray.setVisible(background.enabled);
  }
  if (background?.enabled && process.argv.includes(BACKGROUND_ARGUMENT)) {
    // The page reports this preference once it opens; until then it comes from the saved settings.
    applyDoubleControlShortcutPreference(await savedDoubleControlShortcut(path.join(userData, 'settings.json')));
  } else await openWindow();
  desktopUpdater.start();
});

app.on('before-quit', (event) => {
  if (shutdownReady) {
    tray?.setVisible(false);
    return;
  }
  event.preventDefault();
  if (shutdownStarted) return;
  shutdownStarted = true;
  desktopUpdater?.stop();
  stopGlobalDoubleControlShortcut?.();
  stopGlobalDoubleControlShortcut = null;
  const sampler = performanceSampler;
  const manager = serverManager;
  const desktopState = windowState;
  const serverSettings = desktopServerSettings;
  performanceSampler = null;
  serverManager = null;
  windowState = null;
  desktopServerSettings = null;
  const tasks: Promise<unknown>[] = [];
  if (manager) tasks.push(manager.stop());
  if (sampler) tasks.push(sampler.stop());
  if (desktopState) tasks.push(desktopState.flush());
  if (serverSettings) tasks.push(serverSettings.flush());
  void Promise.allSettled(tasks).then((results) => {
    for (const result of results) {
      if (result.status === 'rejected') console.error('Could not finish an OpenTig shutdown task.', result.reason);
    }
  }).finally(async () => {
    shutdownReady = true;
    if (desktopUpdater?.installRequested) {
      if (desktopUpdater.finishInstall()) return;
      await updateProblems?.flush();
      dialog.showErrorBox('OpenTig update could not start', 'Your current installation has been preserved. Reopen OpenTig to try the update again.');
    }
    app.quit();
  });
});

app.on('window-all-closed', () => {
  if (process.platform === 'darwin') return;
  if (background?.enabled && !quitRequested && !shutdownStarted && !desktopUpdater?.installRequested) return;
  app.quit();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) void openWindow();
});
