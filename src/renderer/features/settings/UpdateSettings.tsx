import { formatDateTime } from '@shared/date-format';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { DesktopUpdateStatus } from '../../../shared/desktop-updates';
import { Popover } from '@base-ui/react/popover';
import { IconAlertTriangle, IconCheck, IconDownload, IconExternalLink, IconRefresh } from '@tabler/icons-react';
import { summarizeUpdateReleaseNotes } from './update-release-notes';
import { Button } from '@/components/ui/button';
import { ShimmeringText } from '@/components/ui/shimmering-text';
import { appDisplayName, isDevProfile } from '@/lib/app-identity';
import { SettingGroup, SettingRow } from './SettingRows';
import { updatesApi } from './update-api';
import { Spinner } from '@/components/ui/spinner';

type UpdateAction = 'check' | 'download' | 'install';

function useUpdateStatus(interval: number) {
  const [status, setStatus] = useState<DesktopUpdateStatus | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const [failure, setFailure] = useState<{ message: string; phase: DesktopUpdateStatus['phase']; checkedAt: string | null } | null>(null);
  const [pending, setPending] = useState(false);
  const running = useRef(false);
  useEffect(() => {
    const api = updatesApi();
    if (!api) return;
    let active = true;
    const refresh = () => { void api.getStatus().then((next) => {
      if (active) { setStatus(next); setReadError(null); }
    }).catch(() => { if (active) setReadError('Could not read update status. Try reopening settings.'); }); };
    refresh();
    const timer = window.setInterval(refresh, interval);
    return () => { active = false; window.clearInterval(timer); };
  }, [interval]);
  const run = async (action: UpdateAction) => {
    const api = updatesApi();
    if (!api || !status || running.current) return;
    running.current = true;
    setPending(true); setFailure(null);
    try { setStatus(await api[action]()); }
    catch (error) {
      const next = await api.getStatus().catch(() => status);
      setStatus(next);
      setFailure({ message: error instanceof Error ? error.message : 'The update action could not be completed. Try again.', phase: next.phase, checkedAt: next.checkedAt });
    }
    finally { running.current = false; setPending(false); }
  };
  // What failed stays readable until the updates move on, for example because a later check worked.
  const current = failure && failure.phase === status?.phase && failure.checkedAt === status.checkedAt ? failure.message : null;
  return { status, error: readError ?? current, pending, run };
}

export function UpdateSettings() {
  const { status, error, pending, run } = useUpdateStatus(1_000);
  if (!status) return error ? <p role="status">{error}</p> : <p className="web-access-loading" role="status"><Spinner /><ShimmeringText text="Checking update settings…" /></p>;
  const busy = pending || ['checking', 'downloading', 'installing'].includes(status.phase);
  const installedReleaseUrl = !isDevProfile && /^\d+\.\d+\.\d+$/.test(status.currentVersion)
    ? `https://github.com/jorgefl8/opentig/releases/tag/v${status.currentVersion}` : null;
  const devUpdateCopy = window.opentigDesktop
    ? 'When developing from source, rebuild and relaunch OpenTig Dev. For a downloaded build, replace it with a new Dev ZIP.'
    : 'Rebuild and restart the Dev server to apply source changes.';
  const liveCopy = error ?? (isDevProfile ? devUpdateCopy : status.phase === 'error' ? updateCopy(status) : status.message ?? updateCopy(status));
  const label = `${appDisplayName}${isDevProfile ? ' · Base version ' : ' '}${status.currentVersion}`;
  const description = isDevProfile ? 'Development build. Automatic updates to stable releases are disabled.' : status.phase === 'unavailable' ? 'This build does not check for automatic updates.' : window.opentigDesktop
    ? 'Stable releases are checked at startup, every 10 minutes, and when returning to the app if a check is due. Download and restart when you are ready.'
    : 'The server checks for stable releases at startup and every 10 minutes. Download and restart when you are ready.';
  return <SettingGroup title="Version" className="settings-update">
    <SettingRow setting="Version" label={label} description={description}>
      {['idle', 'error', 'checking'].includes(status.phase) && <Button variant="ghost" size="sm" disabled={busy} onClick={() => void run('check')}>{status.phase === 'checking' ? <ShimmeringText text="Checking…" /> : 'Check for updates'}</Button>}
      {status.phase === 'available' && <Button size="sm" disabled={busy} onClick={() => void run('download')}>Download {status.availableVersion}</Button>}
      {status.phase === 'error' && status.availableVersion && <Button size="sm" disabled={busy} onClick={() => void run('download')}>Try again</Button>}
      {status.phase === 'ready' && <Button size="sm" disabled={busy} onClick={() => void run('install')}>{status.reloadRequired ? 'Reload app' : 'Restart and install'}</Button>}
    </SettingRow>
    {liveCopy !== description && <p className="settings-update-status" role="status" aria-live="polite">{!error && busy ? <ShimmeringText text={liveCopy} /> : liveCopy}</p>}
    {status.phase === 'downloading' && <progress className="w-full" aria-label="Update download" max={100} value={status.progress ?? 0} />}
    {(installedReleaseUrl || status.releaseUrl) && <p className="settings-update-links">
      {installedReleaseUrl && <a href={installedReleaseUrl} target="_blank" rel="noreferrer">Release notes · {status.currentVersion} (installed)</a>}
      {status.releaseUrl && <a href={status.releaseUrl} target="_blank" rel="noreferrer">Release notes · {status.availableVersion} (update)</a>}
    </p>}
    {status.checkedAt && <p className="settings-note">Last checked: {formatDateTime(status.checkedAt, { seconds: true })}</p>}
    {status.phase === 'ready' && !status.reloadRequired && <p className="settings-note">Save your edits and finish Git operations before restarting. Closing normally will not install the update.</p>}
  </SettingGroup>;
}

/** Update status and actions live in the toolbar, without floating notices. */
export function DesktopUpdateIndicator() {
  const { status, error, pending, run } = useUpdateStatus(1_000);
  const [open, setOpen] = useState(false);
  const suppressFocus = useRef(false);
  const triggerId = useId();
  const releaseLink = useRef<HTMLAnchorElement>(null);
  const notes = useMemo(() => summarizeUpdateReleaseNotes(status?.releaseNotes), [status?.releaseNotes]);
  if (!status || ['idle', 'checking', 'unavailable'].includes(status.phase)) return null;
  const unavailable = pending || status.phase === 'downloading' || status.phase === 'installing';
  const label = status.reloadRequired ? 'Server updated. Save edited files and click to reload.' : status.phase === 'available'
    ? `Update ${status.availableVersion} is available. Click to download.`
    : status.phase === 'ready'
      ? `Update ${status.availableVersion} downloaded. Click to restart and install.`
      : status.phase === 'error' ? `${failureCopy(status)} Click to retry.` : updateCopy(status);
  const progress = Math.max(0, Math.min(100, status.progress ?? 0));
  // The icon is the action; the hover card is only release information.
  const act = () => {
    if (unavailable) return;
    void run(status.phase === 'ready' ? 'install' : status.availableVersion ? 'download' : 'check');
  };
  return <Popover.Root open={open} triggerId={triggerId} onOpenChange={(next, details) => {
    if (details.reason === 'trigger-press') { details.cancel(); return; }
    if (!next && details.reason === 'escape-key') suppressFocus.current = true;
    setOpen(next);
  }}>
    <Popover.Trigger id={triggerId} openOnHover delay={300} closeDelay={150}
      render={<Button variant="ghost" size="icon-sm" className="desktop-update-indicator relative" aria-label={label} aria-disabled={unavailable || undefined}
        onClick={act}
        onFocus={(event) => {
          if (suppressFocus.current) { suppressFocus.current = false; return; }
          if (event.currentTarget.matches(':focus-visible')) setOpen(true);
        }}
        onBlur={() => { suppressFocus.current = false; }}
        onKeyDown={(event) => {
          if (event.key === 'Tab' && !event.shiftKey && open && releaseLink.current) {
            event.preventDefault(); releaseLink.current.focus();
          }
        }} />}
    >
      {status.phase === 'available' || status.phase === 'downloading' ? <IconDownload /> : status.phase === 'installing' ? <Spinner /> : status.phase === 'error' ? <IconAlertTriangle /> : <IconRefresh />}
      {status.phase === 'downloading' && <svg className="pointer-events-none absolute inset-0 size-full! -rotate-90" viewBox="0 0 32 32" aria-hidden="true">
        <circle cx="16" cy="16" r="14" fill="none" stroke="currentColor" strokeOpacity="0.2" strokeWidth="2" />
        <circle cx="16" cy="16" r="14" pathLength="100" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeDasharray="100" strokeDashoffset={100 - progress} className="transition-[stroke-dashoffset] motion-reduce:transition-none" />
      </svg>}
      {status.phase === 'available' && <span className="absolute -bottom-0.5 -right-0.5 size-2.5 rounded-full border-2 border-background bg-primary" aria-hidden="true" />}
      {status.phase === 'ready' && <span className="absolute -bottom-0.5 -right-0.5 grid size-3.5 place-items-center rounded-full border-2 border-background bg-primary text-primary-foreground" aria-hidden="true"><IconCheck className="size-2.5!" /></span>}
    </Popover.Trigger>
    <Popover.Portal>
      <Popover.Positioner side="bottom" align="end" sideOffset={8} className="isolate z-50 outline-none">
        <Popover.Popup initialFocus={false} className="desktop-update-card flex w-[min(25rem,calc(100vw-2rem))] max-h-[var(--available-height)] flex-col gap-4 overflow-y-auto rounded-lg border bg-popover p-4 text-popover-foreground shadow-xl" aria-label="Update details">
          <p className="text-sm font-medium" aria-live="polite">{label}</p>
          {(error || status.message) && <p className="text-xs text-muted-foreground" role="status">{error ?? status.message}</p>}
          {status.availableVersion && !status.reloadRequired && <section className="min-h-0 text-xs">
            <h3 className="mb-2 font-medium">What's changed</h3>
            {notes.items.length > 0 ? <ul className="list-disc space-y-2 pl-4 leading-relaxed text-muted-foreground">
              {notes.items.map((item, index) => <li key={index} className="break-words">{item}</li>)}
            </ul> : <p className="text-muted-foreground">No release notes were provided for this update.</p>}
          </section>}
          {status.releaseUrl && <a ref={releaseLink} className="inline-flex shrink-0 items-center gap-1 text-xs text-muted-foreground underline decoration-dotted underline-offset-4 hover:text-foreground" href={status.releaseUrl} target="_blank" rel="noreferrer">
            {notes.omitted ? `${notes.omitted} more ${notes.omitted === 1 ? 'change' : 'changes'} on GitHub` : 'View release on GitHub'}<IconExternalLink className="size-3" />
          </a>}
        </Popover.Popup>
      </Popover.Positioner>
    </Popover.Portal>
  </Popover.Root>;
}

function updateCopy(status: DesktopUpdateStatus): string {
  switch (status.phase) {
    case 'available': return `OpenTig ${status.availableVersion} is available.`;
    case 'downloading': return `Downloading… ${Math.round(status.progress ?? 0)}%`;
    case 'ready': return `OpenTig ${status.availableVersion} is ready to install.`;
    case 'checking': return 'Checking for a new stable release…';
    case 'installing': return window.opentigDesktop ? 'Closing OpenTig to install the update…' : 'Restarting the server. Reconnecting…';
    case 'idle': return status.checkedAt ? 'You are using the latest stable version.' : 'No update check has completed yet.';
    case 'error': return [failureCopy(status), status.message].filter(Boolean).join(' ');
    default: return status.message ?? 'Updates are unavailable.';
  }
}

function failureCopy(status: DesktopUpdateStatus): string {
  return `Could not ${status.failedStep ?? 'install'} ${status.availableVersion ? `OpenTig ${status.availableVersion}` : 'the update'}.`;
}
