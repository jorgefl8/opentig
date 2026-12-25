import { readFile } from 'node:fs/promises';
import type { OpenTigBackgroundStatus } from '../../shared/desktop-api';
import { writeFileAtomically } from '../persistence/atomicWrite';

/** Passed when Windows opens OpenTig at sign-in, which then shows only its icon. */
export const BACKGROUND_ARGUMENT = '--background';

/** The operating system's own list of what opens at sign-in, which its settings can also change. */
export interface LoginItem {
  get(): boolean;
  set(enabled: boolean): void;
}

/** Whether OpenTig keeps running without a window. Null until the person has said so. */
export class DesktopBackground {
  private keepRunning: boolean | null = null;
  private pendingWrite: Promise<void> = Promise.resolve();

  constructor(private readonly filePath: string, private readonly loginItem: LoginItem) {}

  async load(): Promise<void> {
    try {
      const value = JSON.parse(await readFile(this.filePath, 'utf8')) as { keepRunning?: unknown } | null;
      if (typeof value?.keepRunning === 'boolean') this.keepRunning = value.keepRunning;
    } catch { /* Not chosen yet, or unreadable: ask again. */ }
  }

  get enabled(): boolean { return this.keepRunning === true; }

  status(): OpenTigBackgroundStatus {
    return { keepRunning: this.enabled, openAtLogin: this.enabled && this.loginItem.get() };
  }

  async setKeepRunning(keepRunning: boolean): Promise<OpenTigBackgroundStatus> {
    const write = this.pendingWrite.then(() => writeFileAtomically(this.filePath, `${JSON.stringify({ keepRunning }, null, 2)}\n`, { parseJson: true }));
    this.pendingWrite = write.catch(() => undefined);
    await write;
    this.keepRunning = keepRunning;
    // Opening at sign-in without a window makes no sense for an app that quits with its window.
    if (!keepRunning && this.loginItem.get()) this.loginItem.set(false);
    return this.status();
  }

  setOpenAtLogin(openAtLogin: boolean): OpenTigBackgroundStatus {
    if (openAtLogin && !this.enabled) throw new Error('OpenTig opens at sign-in only when it keeps running in the background.');
    this.loginItem.set(openAtLogin);
    return this.status();
  }

  /** Closing the window is worth a question once, and only when it would cut someone off. */
  async shouldAsk(connectedBrowsers: () => Promise<number>): Promise<number> {
    if (this.keepRunning !== null) return 0;
    return connectedBrowsers().catch(() => 0);
  }
}
