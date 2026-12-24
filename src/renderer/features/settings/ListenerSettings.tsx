import { useEffect, useState } from 'react';
import type { OpenTigWebAccessStatus } from '@shared/desktop-api';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { updateBrowserWebAccess } from './browser-web-access';
import { canRestartForUpdate } from './update-api';

export function ListenerSettings({ status, disabled, onChange }: {
  status: OpenTigWebAccessStatus;
  disabled: boolean;
  onChange(status: OpenTigWebAccessStatus): void;
}) {
  const [host, setHost] = useState(status.listenerHost ?? (status.listeningOnLan ? '0.0.0.0' : '127.0.0.1'));
  const [port, setPort] = useState(String(status.actualPort ?? ''));
  const [confirmation, setConfirmation] = useState<{ listenerHost: string; listenerPort: number } | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { setHost(status.listenerHost ?? (status.listeningOnLan ? '0.0.0.0' : '127.0.0.1')); }, [status.listenerHost, status.listeningOnLan]);
  useEffect(() => { setPort(String(status.actualPort ?? '')); }, [status.actualPort]);
  const changed = host.trim() !== (status.listenerHost ?? (status.listeningOnLan ? '0.0.0.0' : '127.0.0.1')) || Number(port) !== status.actualPort;
  const apply = async () => {
    if (!confirmation) return;
    setPending(true);
    setError(null);
    try {
      if (!canRestartForUpdate()) throw new Error('Save your edited files and finish running operations before changing the listener.');
      onChange(await updateBrowserWebAccess(confirmation)); setConfirmation(null);
    }
    catch (error) { setError(error instanceof Error ? error.message : 'Could not change the listener.'); setConfirmation(null); }
    finally { setPending(false); }
  };
  return <details className="settings-disclosure">
    <summary>Connection details <span>Edit listener</span></summary>
    <form className="settings-disclosure-content" onSubmit={(event) => {
      event.preventDefault();
      setError(null);
      if (changed) setConfirmation({ listenerHost: host.trim(), listenerPort: Number(port) });
    }}>
      <div className="settings-row">
        <div className="settings-field-label"><label htmlFor="web-access-listener-host">Listening address</label></div>
        <input id="web-access-listener-host" className="field-input" value={host} onChange={(event) => setHost(event.target.value)} required maxLength={45} disabled={disabled || pending} autoComplete="off" spellCheck={false} aria-describedby="web-access-listener-help" />
      </div>
      <div className="settings-row">
        <div className="settings-field-label"><label htmlFor="web-access-listener-port">Port</label></div>
        <input id="web-access-listener-port" className="field-input" type="number" min="1" max="65535" step="1" value={port} onChange={(event) => setPort(event.target.value)} required disabled={disabled || pending} />
      </div>
      <p id="web-access-listener-help" className="settings-note">Use 127.0.0.1 for a tunnel on this server, 0.0.0.0 for all IPv4 interfaces, or a specific IPv4/IPv6 address. Changing the listener may disconnect browsers. Tunnel routing is configured separately.</p>
      {error && <p className="settings-error" role="alert">{error}</p>}
      <div className="settings-actions"><Button type="submit" variant="ghost" size="sm" disabled={disabled || pending || !changed}>Apply listener</Button></div>
    </form>
    <ConfirmDialog
      open={confirmation !== null}
      title="Change listening address?"
      description="This changes the listener for every client, so save edits on connected ones first. Direct connections may need the new address and port, and a tunnel its origin updated. Paired devices stay saved. If the new address can't be used, OpenTig restores the previous one."
      confirmLabel="Change listener"
      busy={pending}
      busyLabel="Applying…"
      onConfirm={() => void apply()}
      onCancel={() => setConfirmation(null)}
    >
      <div className="dialog-subject"><code>{confirmation?.listenerHost}:{confirmation?.listenerPort}</code></div>
      {status.recoveryCommand && <p className="settings-note">If you lose access, run <code>{status.recoveryCommand}</code> on the server and restart this instance.</p>}
    </ConfirmDialog>
  </details>;
}
