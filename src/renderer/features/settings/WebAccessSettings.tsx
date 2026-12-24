import { formatDateTime } from '@shared/date-format';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { normalizePairingOrigin } from '@shared/web-access';
import { IconCopy, IconEdit, IconTrash, IconX } from '@tabler/icons-react';
import { renderSVG } from 'uqr';
import { sileo } from 'sileo';
import { ShimmeringText } from '@/components/ui/shimmering-text';
import type { OpenTigPairingLink, OpenTigWebAccessStatus } from '@shared/desktop-api';
import type { OpenTigOwnerSession } from '@shared/server-protocol';
import { StatusWord, type StatusTone } from '@/components/StatusWord';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { Dialog, DialogBody, DialogDescription, DialogError, DialogFooter, DialogHeader, DialogPopup, DialogTitle } from '@/components/ui/dialog';
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { writeClipboardText } from '@/lib/browser-capabilities';
import { loadOwnerSessions, renameOwnerSession, revokeAllBrowserSessions, revokeOwnerSession } from './owner-sessions';
import { PairingRequests } from './web-access-pairing';
import { browserConfiguration, browserWebAccessApi, loadBrowserWebAccessStatus } from './browser-web-access';
import { ListenerSettings } from './ListenerSettings';
import { SettingGroup, SettingRow } from './SettingRows';
import { canRestartForUpdate } from './update-api';
import { Spinner } from '@/components/ui/spinner';

const STATUS_COPY: Record<OpenTigWebAccessStatus['serverState'], string> = {
  starting: 'Starting',
  ready: 'Ready',
  restarting: 'Restarting',
  failed: 'Failed',
  stopped: 'Stopped',
};
const STATUS_TONE: Record<OpenTigWebAccessStatus['serverState'], StatusTone> = {
  starting: 'attention',
  ready: 'ready',
  restarting: 'attention',
  failed: 'danger',
  stopped: 'neutral',
};

type Action = 'toggle' | 'lan' | 'origin' | 'revoke-all' | `rename:${string}` | `revoke:${string}`;
type PairingDestination = 'current' | 'local' | 'lan' | 'public';

export function WebAccessSettings() {
  const isBrowser = !window.opentigDesktop?.webAccess;
  const accessApi = window.opentigDesktop?.webAccess ?? browserWebAccessApi;
  const [status, setStatus] = useState<OpenTigWebAccessStatus | null>(null);
  const [sessions, setSessions] = useState<OpenTigOwnerSession[]>([]);
  const [pairing, setPairing] = useState<OpenTigPairingLink | null>(null);
  const [destination, setDestination] = useState<PairingDestination>(isBrowser ? 'current' : 'local');
  const [lanEndpoint, setLanEndpoint] = useState('');
  const [editingPublicOrigin, setEditingPublicOrigin] = useState(false);
  const [publicOriginInput, setPublicOriginInput] = useState('');
  const [originError, setOriginError] = useState<string | null>(null);
  const originInput = useRef<HTMLInputElement>(null);
  const [pairingPending, setPairingPending] = useState(false);
  const [pairingVisible, setPairingVisible] = useState(false);
  const [pairingRequest, setPairingRequest] = useState<number | null>(null);
  const requests = useRef(new PairingRequests());
  const displayedRequest = useRef<number | null>(null);
  const mounted = useRef(true);
  const [loading, setLoading] = useState(true);
  const [action, setAction] = useState<Action | null>(null);
  const [exposureConfirmation, setExposureConfirmation] = useState<'enable' | 'disable' | null>(null);
  const [lanConfirmation, setLanConfirmation] = useState<boolean | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<OpenTigOwnerSession | 'all' | null>(null);
  const [renameTarget, setRenameTarget] = useState<OpenTigOwnerSession | null>(null);
  /** What went wrong in the open dialog, which stays so it can be tried again. */
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [renameInput, setRenameInput] = useState('');
  const lanEndpoints = status?.webAccessEnabled && status.listeningOnLan
    ? status.networkEndpoints.filter((endpoint) => status.pairingEndpoints.includes(endpoint)) : [];
  const selectedEndpoint = destination === 'current' ? window.location.origin : destination === 'public' ? status?.publicOrigin ?? ''
    : destination === 'lan' ? lanEndpoint : status?.localEndpoint ?? '';
  const showOriginEditor = destination === 'public' && (!status?.publicOrigin || editingPublicOrigin);
  const webAccessEnabled = status?.webAccessEnabled;
  const canCreateLink = webAccessEnabled && status?.serverState === 'ready'
    && (destination === 'current' || status.pairingEndpoints.includes(selectedEndpoint))
    && !showOriginEditor && action === null && !pairingPending;
  const destinations: { value: PairingDestination; label: string }[] = [
    ...(isBrowser ? [{ value: 'current' as const, label: 'Current address' }] : []),
    { value: 'local', label: 'Local' },
    ...(lanEndpoints.length ? [{ value: 'lan' as const, label: 'LAN' }] : []),
    { value: 'public', label: 'My domain' },
  ];
  const dismissPairing = useCallback(() => {
    requests.current.dismiss();
    displayedRequest.current = null;
    setPairing(null);
    setPairingVisible(false);
  }, []);

  useEffect(() => {
    const currentRequests = requests.current;
    mounted.current = true;
    return () => { mounted.current = false; currentRequests.dismiss(); };
  }, []);
  useEffect(() => { setPublicOriginInput(status?.publicOrigin ?? ''); }, [status?.publicOrigin]);
  useEffect(() => {
    if (webAccessEnabled === false) {
      dismissPairing();
      setEditingPublicOrigin(false);
      setOriginError(null);
      setPublicOriginInput(status?.publicOrigin ?? '');
    }
  }, [webAccessEnabled, status?.publicOrigin, dismissPairing]);
  useEffect(() => { if (webAccessEnabled && showOriginEditor) originInput.current?.focus(); }, [webAccessEnabled, showOriginEditor]);
  useEffect(() => { dismissPairing(); }, [selectedEndpoint, dismissPairing]);
  useEffect(() => {
    if (!pairing || pairingRequest === null) return;
    const timer = window.setTimeout(() => {
      if (requests.current.isCurrent(pairingRequest)) dismissPairing();
    }, Math.max(0, Date.parse(pairing.expiresAt) - Date.now()));
    return () => window.clearTimeout(timer);
  }, [pairing, pairingRequest, dismissPairing]);

  const loadState = useCallback(async (showErrors = true) => {
    const displayed = displayedRequest.current;
    const results = await Promise.allSettled([
      !isBrowser ? accessApi.getStatus().then((value) => { if (mounted.current) setStatus(value); })
        : loadBrowserWebAccessStatus().then((value) => {
          if (!mounted.current) return;
          setStatus(browserConfiguration(value));
          if (!value.pairingAvailable && displayed !== null && requests.current.isCurrent(displayed)) dismissPairing();
        }),
      loadOwnerSessions(),
    ]);
    if (!mounted.current) return;
    if (results[0].status === 'rejected' && showErrors) sileo.error({ title: 'Could not read web access status', description: messageOf(results[0].reason) });
    if (results[1].status === 'fulfilled') setSessions(results[1].value);
    else if (showErrors) sileo.error({ title: 'Could not read owner sessions', description: messageOf(results[1].reason) });
    setLoading(false);
  }, [accessApi, isBrowser, dismissPairing]);

  useEffect(() => {
    void loadState();
    const timer = window.setInterval(() => void loadState(false), 2_000);
    return () => window.clearInterval(timer);
  }, [loadState]);

  useEffect(() => {
    if (!status) return;
    const endpoints = status.listeningOnLan ? status.networkEndpoints.filter((endpoint) => status.pairingEndpoints.includes(endpoint)) : [];
    if (!endpoints.includes(lanEndpoint)) setLanEndpoint(endpoints[0] ?? '');
    if (destination === 'lan' && endpoints.length === 0) setDestination('local');
  }, [lanEndpoint, destination, status]);

  const qrSource = useMemo(() => pairing
    ? `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(renderSVG(pairing.url, { ecc: 'M', border: 2 }))}`
    : null, [pairing]);
  const pairingCode = useMemo(() => pairing
    ? new URLSearchParams(new URL(pairing.url).hash.slice(1)).get('token') ?? ''
    : '', [pairing]);

  if (loading && !status && sessions.length === 0) {
    return <div className="web-access-loading" role="status"><Spinner /><ShimmeringText text="Loading web access…" /></div>;
  }

  const changeExposure = async (enabled: boolean) => {
    setAction('toggle');
    setDialogError(null);
    dismissPairing();
    try {
      if (isBrowser && !enabled && !canRestartForUpdate()) throw new Error('Save your edited files and finish running operations before pausing web access.');
      setStatus(await accessApi.setEnabled(enabled));
      setExposureConfirmation(null);
      sileo.success({ title: enabled ? 'Web access enabled' : 'Web access paused; paired devices saved' });
    } catch (error) {
      setDialogError(messageOf(error));
      await loadState(false);
    } finally {
      setAction(null);
    }
  };

  const changeLan = async (enabled: boolean) => {
    setAction('lan');
    dismissPairing();
    try {
      if (!canRestartForUpdate()) throw new Error('Save your edited files and finish running operations before changing LAN access.');
      setStatus(await accessApi.setLanEnabled(enabled));
    }
    catch (error) { sileo.error({ title: 'Could not change LAN access', description: messageOf(error) }); await loadState(false); }
    finally { setAction(null); }
  };

  const savePublicOrigin = async (clear = false) => {
    setOriginError(null);
    let origin: string;
    try {
      const input = publicOriginInput.trim();
      origin = clear ? '' : normalizePairingOrigin(input && !input.includes('://') ? `https://${input}` : input);
    }
    catch (error) { setOriginError(messageOf(error)); return; }
    setAction('origin');
    dismissPairing();
    try {
      const updated = await accessApi.setPublicOrigin(origin);
      setStatus(updated);
      setPublicOriginInput(updated.publicOrigin ?? '');
      setEditingPublicOrigin(false);
      setDestination(updated.publicOrigin ? 'public' : 'local');
    } catch (error) { setOriginError(messageOf(error)); }
    finally { setAction(null); }
  };

  const chooseDestination = (next: PairingDestination) => {
    dismissPairing();
    setDestination(next);
    setEditingPublicOrigin(false);
    setPublicOriginInput(status?.publicOrigin ?? '');
    setOriginError(null);
  };

  const cancelOriginEdit = () => {
    setPublicOriginInput(status?.publicOrigin ?? '');
    setOriginError(null);
    setEditingPublicOrigin(false);
    if (!status?.publicOrigin) setDestination('local');
  };

  const createLink = async () => {
    if (!canCreateLink) return;
    const request = requests.current.begin();
    if (request === null) return;
    setPairing(null);
    setPairingRequest(request);
    setPairingVisible(true);
    setPairingPending(true);
    try {
      const result = await accessApi.createPairingLink(selectedEndpoint);
      if (mounted.current && requests.current.isCurrent(request)) {
        displayedRequest.current = request;
        setPairing(result);
      }
    } catch (error) {
      if (mounted.current && requests.current.isCurrent(request)) {
        setPairingVisible(false);
        sileo.error({ title: 'Could not create pairing link', description: messageOf(error) });
      }
    } finally {
      requests.current.finish(request);
      if (mounted.current) setPairingPending(false);
    }
  };

  const copyLink = async () => {
    if (!pairing) return;
    try {
      await writeClipboardText(pairing.url);
      sileo.success({ title: 'Pairing link copied' });
    } catch (error) { sileo.error({ title: 'Could not copy pairing link', description: messageOf(error) }); }
  };

  const copyCode = async () => {
    if (!pairingCode) return;
    try {
      await writeClipboardText(pairingCode);
      sileo.success({ title: 'Pairing code copied' });
    } catch (error) { sileo.error({ title: 'Could not copy pairing code', description: messageOf(error) }); }
  };

  const renaming = action?.startsWith('rename:') === true;
  const closeRename = () => { setRenameTarget(null); setDialogError(null); };
  const renameConfirmed = async () => {
    const target = renameTarget;
    const name = renameInput.trim();
    if (!target || !name || name.length > 64) return;
    setAction(`rename:${target.id}`);
    setDialogError(null);
    try {
      await renameOwnerSession(target.id, name);
      sileo.success({ title: 'Device renamed' });
      await loadState(false);
      setRenameTarget(null);
    } catch (error) { setDialogError(messageOf(error)); }
    finally { setAction(null); }
  };

  const revokeConfirmed = async () => {
    const target = revokeTarget;
    if (!target) return;
    const nextAction: Action = target === 'all' ? 'revoke-all' : `revoke:${target.id}`;
    setAction(nextAction);
    setDialogError(null);
    try {
      const count = target === 'all'
        ? await revokeAllBrowserSessions()
        : await revokeOwnerSession(target.id);
      setPairing(null);
      setRevokeTarget(null);
      sileo.success({ title: `${count} browser ${count === 1 ? 'session' : 'sessions'} revoked` });
      await loadState(false);
    } catch (error) { setDialogError(messageOf(error)); }
    finally { setAction(null); }
  };

  const ready = status?.serverState === 'ready';
  const browserSessions = sessions.filter((session) => session.kind !== 'desktop');
  // Only a standalone server reports a recovery command; its paused page shows it. A desktop-hosted one is restored from the desktop app.
  const recoveryCommand = isBrowser ? status?.recoveryCommand : undefined;

  return (
    <div>
      {status && <SettingGroup>
        <SettingRow label="Web access" description={<>Paired browsers can use OpenTig. Turning it off disconnects them but keeps them paired.{isBrowser ? '' : ' Enable it again to restore their access; the desktop stays connected.'}</>}>
          <button
            type="button"
            role="switch"
            aria-label="Web access"
            aria-checked={status.webAccessEnabled}
            className="settings-switch"
            disabled={action !== null || !ready}
            onClick={() => setExposureConfirmation(status.webAccessEnabled ? 'disable' : 'enable')}
          ><span /></button>
        </SettingRow>


        {status.restartError && <p className="settings-error" role="alert">{status.restartError}</p>}

        {!status.webAccessEnabled && <p className="settings-note">Browser access is paused, including through tunnels. Paired devices are saved; the private desktop session stays connected.</p>}
        {status.serverState !== 'ready' && <SettingRow label="Server"><StatusWord tone={STATUS_TONE[status.serverState]}>{STATUS_COPY[status.serverState]}</StatusWord></SettingRow>}
      </SettingGroup>}

      {webAccessEnabled && <SettingGroup title="Pair a browser" setting="Pair a browser" className="web-access-actions">
        {status && <>
          <SettingRow label="Address" description="Where the link opens. It works once, for five minutes.">
            <fieldset className="plain-options" disabled={action !== null}>
              <legend className="sr-only">Pairing destination</legend>
              {destinations.map(({ value, label }) => (
                <label key={value} className="plain-option">
                  <input className="sr-only" type="radio" name="web-access-destination" value={value} checked={destination === value} onChange={() => chooseDestination(value)} />
                  {label}
                </label>
              ))}
            </fieldset>
          </SettingRow>
          <div className="web-access-pairing-options">
            {destination === 'public' ? (
              showOriginEditor ? <form className="web-access-domain" onSubmit={(event) => { event.preventDefault(); void savePublicOrigin(); }}>
                <label htmlFor="web-access-public-origin">Your domain</label>
                <input ref={originInput} id="web-access-public-origin" className="field-input" value={publicOriginInput}
                  onChange={(event) => { setPublicOriginInput(event.target.value); setOriginError(null); }} placeholder="https://git.example.com"
                  aria-invalid={originError !== null} aria-describedby={`web-access-origin-help${originError ? ' web-access-origin-error' : ''}`}
                  maxLength={2_048} disabled={action !== null} autoComplete="off" spellCheck={false} inputMode="url" />
                <p id="web-access-origin-help" className="settings-note">Your tunnel address, without a path. It will be used in the link and QR. Point your tunnel at the local endpoint in Network details.</p>
                {originError && <p id="web-access-origin-error" className="settings-error" role="alert">{originError}</p>}
                <div className="settings-actions">
                  <Button type="submit" variant="ghost" size="sm" disabled={action !== null || !publicOriginInput.trim()}>Save and use</Button>
                  <Button type="button" variant="ghost" size="sm" onClick={cancelOriginEdit} disabled={action !== null}>Cancel</Button>
                  {status.publicOrigin && <Button type="button" variant="ghost" size="sm" onClick={() => void savePublicOrigin(true)} disabled={action !== null}>Remove</Button>}
                </div>
              </form> : <SettingRow label={<code className="web-access-saved-domain">{status.publicOrigin}</code>} description="Saved and selected for this link and QR.">
                <Button variant="ghost" size="sm" onClick={() => { dismissPairing(); setEditingPublicOrigin(true); }} disabled={action !== null}><IconEdit /> Edit</Button>
              </SettingRow>
            ) : destination === 'lan' ? (
              <SettingRow label={<label htmlFor="web-access-endpoint">Network address</label>}>
                <Select value={lanEndpoint} onValueChange={(endpoint) => { if (endpoint) setLanEndpoint(endpoint); }} disabled={action !== null}>
                  <SelectTrigger id="web-access-endpoint" className="plain-select"><SelectValue>{lanEndpoint}</SelectValue></SelectTrigger>
                  <SelectContent align="end" alignItemWithTrigger={false}>
                    <SelectGroup>{lanEndpoints.map((endpoint) => <SelectItem key={endpoint} value={endpoint}>{endpoint}</SelectItem>)}</SelectGroup>
                  </SelectContent>
                </Select>
              </SettingRow>
            ) : <p className="settings-note">{destination === 'current' ? 'Use this browser’s address, including through a tunnel.' : 'For a browser on the server itself.'}</p>}
          </div>
        </>}
        <div className="settings-row web-access-link-destination">
          <div className="settings-field-label">
            <strong>Address for the link and QR</strong>
            <code>{selectedEndpoint || (destination === 'public' ? 'Add your domain above' : 'Unavailable')}</code>
          </div>
          <div className="settings-row-control">
            <Button size="sm" onClick={() => void createLink()} disabled={!canCreateLink}>
              {pairingPending && <Spinner />} Create pairing link
            </Button>
          </div>
        </div>

        {pairingVisible && (
          <div className="web-access-pairing" role="status">
            <div className="web-access-pairing-copy">
              {!pairing && <Spinner />}
              <div><strong>{pairing ? 'Pairing link ready' : <ShimmeringText text="Creating pairing link…" />}</strong><span>{pairing ? `Expires ${formatDateTime(pairing.expiresAt, { seconds: true })}.` : 'You can close this while the link is being created.'}</span></div>
              <Tooltip><TooltipTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Close pairing link" onClick={dismissPairing} />}><IconX /></TooltipTrigger><TooltipContent>Close pairing link</TooltipContent></Tooltip>
            </div>
            {pairing && <>
            {qrSource && <img src={qrSource} alt="QR code for the one-use OpenTig pairing link" />}
            <div className="web-access-link-row">
              <Tooltip><TooltipTrigger render={<code className="web-access-link" />}>{pairing.url}</TooltipTrigger><TooltipContent side="bottom">One-use link; do not share publicly</TooltipContent></Tooltip>
              <Tooltip><TooltipTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Copy pairing link" onClick={() => void copyLink()} />}><IconCopy /></TooltipTrigger><TooltipContent>Copy pairing link</TooltipContent></Tooltip>
            </div>
            <div className="web-access-link-row">
              <Tooltip><TooltipTrigger render={<code className="web-access-link" />}>{pairingCode}</TooltipTrigger><TooltipContent side="bottom">Paste this code on any /pair page served by this OpenTig instance</TooltipContent></Tooltip>
              <Tooltip><TooltipTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Copy pairing code" onClick={() => void copyCode()} />}><IconCopy /></TooltipTrigger><TooltipContent>Copy pairing code</TooltipContent></Tooltip>
            </div>
            <p className="settings-note">Closing hides this code. A copied code remains valid until used, replaced, or expired. Turning off Web access invalidates it.</p>
            </>}
          </div>
        )}
      </SettingGroup>}

      <SettingGroup title="Paired browsers">
        <SettingRow label="Paired browsers" description={<>{isBrowser ? '' : 'Desktop authentication stays private. '}Rename or disconnect one below, or all at once.</>}>
          <Button variant="ghost" size="sm" className="danger-action" onClick={() => setRevokeTarget('all')} disabled={browserSessions.length === 0 || action !== null}>
            Revoke browsers
          </Button>
        </SettingRow>
        <div className="web-access-session-list" aria-live="polite">
          {sessions.length === 0
            ? <p className="settings-note">No owner sessions found.</p>
            : sessions.map((session) => (
              <div className="web-access-session" key={session.id}>
                <span className={`status-dot tone-${session.connected ? 'ready' : 'neutral'}`} aria-hidden="true" />
                <div className="web-access-session-copy">
                  <div><strong>{session.clientName}</strong>{session.current && <small>This session</small>}{session.kind === 'desktop' && <small>Desktop</small>}</div>
                  <span>{session.connected ? `Connected${session.connectionCount > 1 ? ` (${session.connectionCount} tabs)` : ''}` : session.lastConnectedAt ? `Last connected ${formatDateTime(session.lastConnectedAt, { seconds: true })}` : 'Not yet connected'} · {session.browser && session.os ? `${session.browser} on ${session.os}` : session.browser ?? session.os ?? deviceLabel(session.deviceType)}{session.viaProxy ? ' · Via proxy' : ''}{session.remoteAddress ? ` · ${session.remoteAddress}` : ''}</span>
                </div>
                {session.kind !== 'desktop' && (
                  <div className="web-access-session-controls">
                    <Tooltip>
                      <TooltipTrigger render={<Button variant="ghost" size="icon-sm" aria-label={`Rename ${session.clientName}`} onClick={() => { setRenameTarget(session); setRenameInput(session.clientName); }} disabled={action !== null} />}><IconEdit /></TooltipTrigger>
                      <TooltipContent>Rename this device</TooltipContent>
                    </Tooltip>
                    <Tooltip>
                      <TooltipTrigger render={<Button variant="ghost" size="icon-sm" className="repository-row-delete" aria-label={`Revoke ${session.clientName} session`} onClick={() => setRevokeTarget(session)} disabled={action !== null} />}><IconTrash /></TooltipTrigger>
                      <TooltipContent>Revoke this browser session</TooltipContent>
                    </Tooltip>
                  </div>
                )}
              </div>
            ))}
        </div>
      </SettingGroup>

      {status && <SettingGroup className="web-access-network">
        <details className="settings-disclosure">
          <summary>Network details</summary>
          <div className="web-access-facts" aria-live="polite">
            <SettingRow label="LAN access" description={<>Direct connections from the server&apos;s network. A tunnel on the same host doesn&apos;t need it. Changing it reconnects clients.</>}>
              <button type="button" role="switch" aria-label="LAN access" aria-checked={status.listeningOnLan} className="settings-switch"
                disabled={!status.webAccessEnabled || action !== null || !ready} onClick={() => isBrowser ? setLanConfirmation(!status.listeningOnLan) : void changeLan(!status.listeningOnLan)}><span /></button>
            </SettingRow>
            <WebAccessFact label="Server status"><StatusWord tone={STATUS_TONE[status.serverState]}>{STATUS_COPY[status.serverState]}</StatusWord></WebAccessFact>
            <WebAccessFact label="Actual port"><code>{status.actualPort ?? 'Unavailable'}</code></WebAccessFact>
            <WebAccessFact label="Listening on"><span>{status.listenerHost ?? (status.listeningOnLan ? 'All network interfaces' : 'This computer (loopback)')}</span></WebAccessFact>
            <WebAccessFact label="Local endpoint"><Endpoint value={status.localEndpoint} /></WebAccessFact>
            <WebAccessFact label="LAN endpoints">
              <div className="web-access-endpoints">
                {status.networkEndpoints.length === 0
                  ? <span>None detected</span>
                  : status.networkEndpoints.map((endpoint) => <Endpoint key={endpoint} value={endpoint} muted={!status.webAccessEnabled || !status.listeningOnLan} />)}
              </div>
            </WebAccessFact>
            <ListenerSettings status={status} disabled={action !== null || !ready} onChange={setStatus} />
          </div>
        </details>
      </SettingGroup>}

      <ConfirmDialog
        open={lanConfirmation !== null}
        title={lanConfirmation ? 'Enable LAN access?' : 'Disable LAN access?'}
        description={`${lanConfirmation ? 'Other devices on the server’s network will be able to reach OpenTig. They still need pairing. Use a trusted LAN or VPN.' : 'Direct LAN connections will stop. If you use a LAN address, this browser will disconnect. A tunnel on the same server can still connect.'} Paired devices are preserved.`}
        confirmLabel={lanConfirmation ? 'Enable LAN access' : 'Disable LAN access'}
        onConfirm={() => { const enabled = lanConfirmation!; setLanConfirmation(null); void changeLan(enabled); }}
        onCancel={() => setLanConfirmation(null)}
      />
      <ConfirmDialog
        open={exposureConfirmation !== null}
        title={exposureConfirmation === 'disable' ? 'Disable Web access?' : 'Enable browser access?'}
        description={exposureConfirmation === 'disable'
          ? `Connected browsers will disconnect and cannot access OpenTig until Web access is enabled again. Paired devices stay saved and can reconnect with their valid sessions. ${!isBrowser ? 'The desktop stays connected.'
            : recoveryCommand ? 'You will lose access from this browser. The paused page explains how to restore it.' : 'You will lose access from this browser. Restore it from the desktop app.'}`
          : 'Paired browsers can edit or delete files and act with your OS user permissions. Saved paired devices can reconnect. Use only devices you trust. LAN exposure is configured separately.'}
        destructive={exposureConfirmation === 'disable'}
        confirmLabel={exposureConfirmation === 'disable' ? 'Disable Web access' : 'Enable Web access'}
        busy={action === 'toggle'}
        disabled={action !== null || !ready}
        error={dialogError}
        onConfirm={() => void changeExposure(exposureConfirmation === 'enable')}
        onCancel={() => { setExposureConfirmation(null); setDialogError(null); }}
      />
      <ConfirmDialog
        open={revokeTarget !== null}
        title={revokeTarget === 'all' ? 'Revoke all browser sessions?' : 'Revoke this browser session?'}
        description={revokeTarget === 'all' ? 'Every paired browser disconnects immediately. The private desktop session remains signed in.' : revokeTarget?.current ? 'This browser will disconnect immediately and require a new pairing link.' : 'That browser disconnects immediately and will require a new pairing link.'}
        destructive
        confirmLabel="Revoke"
        busy={action?.startsWith('revoke') === true}
        disabled={action !== null}
        error={dialogError}
        onConfirm={() => void revokeConfirmed()}
        onCancel={() => { setRevokeTarget(null); setDialogError(null); }}
      >
        {revokeTarget && revokeTarget !== 'all' && <div className="dialog-subject"><span>{revokeTarget.clientName}</span></div>}
      </ConfirmDialog>

      <Dialog open={renameTarget !== null} onOpenChange={(open) => { if (!open && !renaming) closeRename(); }}>
        <DialogPopup size="small" locked={renaming}>
          <form onSubmit={(event) => { event.preventDefault(); void renameConfirmed(); }}>
            <DialogHeader>
              <DialogTitle>Rename paired device</DialogTitle>
              <DialogDescription>Use a name that makes this browser easy to identify later.</DialogDescription>
            </DialogHeader>
            <DialogBody>
              <input className="field-input" value={renameInput} onChange={(event) => { setRenameInput(event.target.value); setDialogError(null); }} maxLength={64} aria-label="Device name" autoComplete="off" />
              <DialogError>{dialogError}</DialogError>
            </DialogBody>
            <DialogFooter>
              <Button type="button" variant="ghost" disabled={renaming} onClick={closeRename}>Cancel</Button>
              <Button type="submit" disabled={action !== null || !renameInput.trim()}>{renaming && <Spinner />}Rename</Button>
            </DialogFooter>
          </form>
        </DialogPopup>
      </Dialog>
    </div>
  );
}

function WebAccessFact({ label, children }: { label: string; children: ReactNode }) {
  return <SettingRow label={label}>{children}</SettingRow>;
}

function Endpoint({ value, muted = false }: { value: string | null; muted?: boolean }) {
  if (!value) return <span>Unavailable</span>;
  return <Tooltip><TooltipTrigger render={<code className={muted ? 'muted' : undefined} />}>{value}</TooltipTrigger><TooltipContent side="bottom">{muted ? 'Enable Web access and LAN access to use this endpoint' : value}</TooltipContent></Tooltip>;
}

function deviceLabel(type: OpenTigOwnerSession['deviceType']): string {
  return type === 'desktop' ? 'Desktop browser' : type === 'mobile' ? 'Mobile browser' : type === 'tablet' ? 'Tablet browser' : type === 'bot' ? 'Automated client' : 'Unknown browser';
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
