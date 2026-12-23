import type { AppUpdater } from 'electron-updater';
import { DESKTOP_UPDATE_CHECK_INTERVAL_MS, type DesktopUpdateStatus } from '../../shared/desktop-updates';
import { UpdateProblems } from './update-problems';

/** Owns update state independently of windows; nothing installs on ordinary application exit. */
export class DesktopUpdater {
  private status: DesktopUpdateStatus;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private started = false;
  private lastAttemptAt: number | null = null;
  private checking: Promise<void> | null = null;
  private stopped = false;
  private pendingInstall = false;

  constructor(
    private readonly updater: AppUpdater | null,
    version: string,
    private readonly repository: string | null,
    private readonly requestClose: () => void,
    unavailableReason = 'Updates are available in the installed Windows release of OpenTig.',
    private readonly problems = new UpdateProblems(),
  ) {
    this.status = { phase: updater ? 'idle' : 'unavailable', currentVersion: version, availableVersion: null,
      progress: null, checkedAt: null, message: updater ? null : unavailableReason, releaseUrl: null, releaseNotes: null };
    if (!updater) return;
    updater.autoDownload = false;
    updater.autoInstallOnAppQuit = false;
    updater.allowPrerelease = false;
    updater.allowDowngrade = false;
    updater.disableWebInstaller = true;
    updater.logger = null;
    // A failed check or download also rejects its own call; only the installer has no other way to report.
    updater.on('error', (error) => { if (this.status.phase === 'installing') this.fail('install', error); });
    updater.on('download-progress', ({ percent }) => {
      if (this.status.phase === 'downloading' && Number.isFinite(percent)) this.status.progress = Math.max(0, Math.min(100, percent));
    });
    updater.on('update-downloaded', (info) => {
      if (this.status.phase === 'downloading' && info.version === this.status.availableVersion) {
        this.status = { ...this.status, phase: 'ready', progress: 100, message: null };
      }
    });
  }

  getStatus = (): DesktopUpdateStatus => ({ ...this.status });

  start(): void {
    if (!this.updater || this.started || this.stopped) return;
    this.started = true;
    this.scheduleCheck(10_000);
  }

  stop(): void {
    this.stopped = true;
    clearTimeout(this.timer);
  }

  /** Focusing after sleep can precede the delayed timer; never poll on every focus. */
  checkIfDue(): void {
    if (this.started && this.lastAttemptAt !== null && Date.now() - this.lastAttemptAt >= DESKTOP_UPDATE_CHECK_INTERVAL_MS) {
      this.checkQuietly();
    }
  }

  private scheduleCheck(delay: number): void {
    clearTimeout(this.timer);
    if (!this.started || this.stopped) return;
    this.timer = setTimeout(() => this.checkQuietly(), delay);
    this.timer.unref();
  }

  /** A check someone asked for: they are told when it fails. */
  check = async (): Promise<DesktopUpdateStatus> => {
    if (this.updater && !this.stopped && ['idle', 'checking', 'error'].includes(this.status.phase)) await this.runCheck();
    return this.getStatus();
  };

  /** Nobody asked for this one and another follows by itself, so a failure changes nothing on screen. */
  private checkQuietly(): void {
    if (!this.stopped && this.status.phase === 'idle') void this.runCheck().catch(() => undefined);
  }

  private runCheck(): Promise<void> {
    this.checking ??= this.readLatestRelease().finally(() => { this.checking = null; });
    return this.checking;
  }

  private async readLatestRelease(): Promise<void> {
    const previous = this.status;
    clearTimeout(this.timer);
    this.lastAttemptAt = Date.now();
    this.status = { ...previous, phase: 'checking', failedStep: undefined, availableVersion: null, progress: null, message: null, releaseUrl: null, releaseNotes: null };
    try {
      const result = await this.updater!.checkForUpdates();
      if (this.stopped) return;
      const version = result?.isUpdateAvailable ? result.updateInfo.version : null;
      if (version && !/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Unexpected release version.');
      this.problems.checked();
      this.status = { ...this.status, phase: version ? 'available' : 'idle', availableVersion: version,
        checkedAt: new Date().toISOString(), message: null,
        releaseNotes: version ? releaseNotesForVersion(result?.updateInfo.releaseNotes, version) : null,
        releaseUrl: version && this.repository ? `https://github.com/${this.repository}/releases/tag/v${version}` : null };
    } catch (error) {
      this.status = previous;
      throw new Error(`Could not check for updates. ${this.problems.failed('check', error)}`, { cause: error });
    } finally { this.scheduleCheck(DESKTOP_UPDATE_CHECK_INTERVAL_MS); }
  }

  /** A failed update keeps its version on offer, so this also retries it. */
  download = async (): Promise<DesktopUpdateStatus> => {
    const { phase, availableVersion } = this.status;
    if (!this.updater || this.stopped || !(phase === 'available' || (phase === 'error' && availableVersion))) return this.getStatus();
    this.status = { ...this.status, phase: 'downloading', failedStep: undefined, progress: 0, message: null };
    try { await this.updater.downloadUpdate(); }
    catch (error) { this.fail('download', error); }
    return this.getStatus();
  };

  install = async (): Promise<DesktopUpdateStatus> => {
    if (!this.updater || this.stopped || this.status.phase !== 'ready') return this.getStatus();
    this.pendingInstall = true;
    this.status = { ...this.status, phase: 'installing', message: null };
    try { this.requestClose(); }
    catch (error) { this.pendingInstall = false; this.fail('install', error); }
    return this.getStatus();
  };

  cancelInstall(): void {
    if (!this.pendingInstall) return;
    this.pendingInstall = false;
    this.status = { ...this.status, phase: 'ready', message: 'Save or close your edited files before restarting to install.' };
  }

  get installRequested(): boolean { return this.pendingInstall; }

  /** Called only after the window accepted closing and the server/settings finished shutdown. */
  finishInstall(): boolean {
    if (!this.pendingInstall || !this.updater) return false;
    this.pendingInstall = false;
    try { this.updater.quitAndInstall(false, true); }
    catch (error) { this.fail('install', error); }
    return this.status.phase !== 'error';
  }

  private fail(step: 'download' | 'install', error: unknown): void {
    this.status = { ...this.status, phase: 'error', failedStep: step, progress: null,
      message: `${this.problems.failed(step, error)} Your current version still works.` };
  }
}

/** Keep metadata bounded and tied to the exact version offered for download. */
function releaseNotesForVersion(notes: unknown, version: string): string | null {
  const value = Array.isArray(notes)
    ? notes.find((entry) => entry && entry.version === version)?.note
    : notes;
  return typeof value === 'string' && value.trim() ? value.slice(0, 64_000) : null;
}
