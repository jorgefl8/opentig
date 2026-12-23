export const DESKTOP_UPDATE_CHECK_INTERVAL_MS = 10 * 60 * 1_000;

export type DesktopUpdatePhase = 'unavailable' | 'idle' | 'checking' | 'available' | 'downloading' | 'ready' | 'installing' | 'error';

export interface DesktopUpdateStatus {
  reloadRequired?: boolean;
  phase: DesktopUpdatePhase;
  /** What failed in the `error` phase. A failed check never gets here: it only answers whoever asked for it. */
  failedStep?: 'download' | 'install' | undefined;
  currentVersion: string;
  availableVersion: string | null;
  progress: number | null;
  checkedAt: string | null;
  message: string | null;
  releaseUrl: string | null;
  releaseNotes: string | null;
}

export interface DesktopUpdatesApi {
  getStatus(): Promise<DesktopUpdateStatus>;
  /** Rejects when the check could not finish. Automatic checks fail silently instead. */
  check(): Promise<DesktopUpdateStatus>;
  download(): Promise<DesktopUpdateStatus>;
  install(): Promise<DesktopUpdateStatus>;
}
