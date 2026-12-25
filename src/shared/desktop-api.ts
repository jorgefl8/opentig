import type { OpenTigApi, Preferences } from './contracts';
import type { DesktopUpdatesApi } from './desktop-updates';

export const OPEN_TIG_DESKTOP_IPC = {
  preferencesChanged: 'desktop:preferences-changed',
  titleBarTheme: 'desktop:title-bar-theme',
  clipboardReadFilePaths: 'desktop:clipboard-read-file-paths',
  clipboardReadImagePng: 'desktop:clipboard-read-image-png',
  repositorySelect: 'desktop:repository-select',
  repositorySelectRelocation: 'desktop:repository-select-relocation',
  repositoryRevealEntry: 'desktop:repository-reveal-entry',
  repositoryOpenFolder: 'desktop:repository-open-folder',
  webAccessStatus: 'desktop:web-access-status',
  webAccessSetEnabled: 'desktop:web-access-set-enabled',
  webAccessSetLanEnabled: 'desktop:web-access-set-lan-enabled',
  webAccessSetPublicOrigin: 'desktop:web-access-set-public-origin',
  webAccessCreatePairingLink: 'desktop:web-access-create-pairing-link',
  backgroundStatus: 'desktop:background-status',
  backgroundSetKeepRunning: 'desktop:background-set-keep-running',
  backgroundSetOpenAtLogin: 'desktop:background-set-open-at-login',
  backgroundAnswerClose: 'desktop:background-answer-close',
  updatesStatus: 'desktop:updates-status',
  updatesCheck: 'desktop:updates-check',
  updatesDownload: 'desktop:updates-download',
  updatesInstall: 'desktop:updates-install',
} as const;

export interface OpenTigWebAccessStatus {
  webAccessEnabled: boolean;
  lanAccessEnabled: boolean;
  publicOrigin: string | null;
  listeningOnLan: boolean;
  serverState: 'starting' | 'ready' | 'restarting' | 'failed' | 'stopped';
  actualPort: number | null;
  localEndpoint: string | null;
  networkEndpoints: string[];
  pairingEndpoints: string[];
  connectedSessionCount: number;
  /** Paired browsers connected now, without this app's own window. */
  connectedBrowserCount?: number;
  restartError: string | null;
  listenerHost?: string;
  recoveryCommand?: string;
}

export interface OpenTigPairingLink {
  url: string;
  expiresAt: string;
}

export interface OpenTigBackgroundStatus {
  /** Closing the window leaves OpenTig running, with its icon next to the clock. */
  keepRunning: boolean;
  openAtLogin: boolean;
}

export interface OpenTigBackgroundApi {
  getStatus(): Promise<OpenTigBackgroundStatus>;
  setKeepRunning(keepRunning: boolean): Promise<OpenTigBackgroundStatus>;
  setOpenAtLogin(openAtLogin: boolean): Promise<OpenTigBackgroundStatus>;
  /** Answers `ASK_BEFORE_CLOSING_EVENT`: remembers the choice and closes the window. */
  answerClose(keepRunning: boolean): Promise<void>;
}

/** Sent to the page when closing the window would disconnect browsers. A page that asks prevents its default. */
export const ASK_BEFORE_CLOSING_EVENT = 'opentig:ask-before-closing';
/** Sent to the page to open Settings. A page that can prevents its default. */
export const OPEN_SETTINGS_EVENT = 'opentig:open-settings';

export interface OpenTigWebAccessApi {
  getStatus(): Promise<OpenTigWebAccessStatus>;
  setEnabled(enabled: boolean): Promise<OpenTigWebAccessStatus>;
  setLanEnabled(enabled: boolean): Promise<OpenTigWebAccessStatus>;
  setPublicOrigin(origin: string): Promise<OpenTigWebAccessStatus>;
  createPairingLink(endpoint: string): Promise<OpenTigPairingLink>;
}

/**
 * Native desktop capabilities kept outside the server. Text clipboard and
 * external links are renderer-local browser actions and never enter preload.
 */
export interface OpenTigDesktopApi {
  app: Pick<OpenTigApi['app'], 'setZoomFactor' | 'setTitleBarTheme'> & {
    preferencesChanged(preferences: Preferences): Promise<void>;
  };
  clipboard: OpenTigApi['clipboard'];
  repository: Pick<OpenTigApi['repository'], 'select' | 'selectRelocation'> & {
    /** Absolute path already resolved and authorized by the server. */
    revealEntry(target: string): Promise<void>;
    /** The same kind of path, for a folder; anything else is refused. */
    openFolder(target: string): Promise<void>;
  };
  files: {
    /** Where a dropped file or folder is on this computer; empty when it isn't on disk, such as an image from a web page. */
    pathOf(file: File): string;
  };
  webAccess: OpenTigWebAccessApi;
  /** Only where the app can stay next to the clock, which is Windows. */
  background?: OpenTigBackgroundApi;
  updates: DesktopUpdatesApi;
}
