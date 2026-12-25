import { useEffect, useState } from 'react';
import { sileo } from 'sileo';
import type { OpenTigBackgroundStatus } from '@shared/desktop-api';
import type { ServerRunsAs } from '@shared/server-protocol';
import { Button } from '@/components/ui/button';
import { writeClipboardText } from '@/lib/browser-capabilities';
import { useServerFeatures } from '@/lib/server-features';
import { SettingGroup, SettingRow } from './SettingRows';

const SERVICE_COMMAND = 'npx --yes @opentig/cli@latest service install';

/** `stays` is left out where only someone at that computer knows it. */
const WAYS: Record<ServerRunsAs, { label: string; description: string; stays?: boolean }> = {
  app: { label: 'Desktop app', description: 'Runs in the app on its computer, and stops when that app quits.' },
  'service-at-boot': { label: 'Background service', description: 'Keeps running when you close the browser, and starts with its computer.', stays: true },
  'service-at-login': { label: 'Background service', description: 'Keeps running when you close the browser. Starts when you sign in to its computer, and stops when you sign out.', stays: true },
  terminal: { label: 'Terminal', description: 'Stops when you close the terminal it was started in.', stays: false },
  other: { label: 'Started by another program', description: 'A script, a container or a service of your own started it, and decides when it stops.' },
};

/** What keeps OpenTig running and when it stops, with what can be done about it from here. */
export function RunningSettings() {
  const { runsAs } = useServerFeatures();
  // Only in the Windows app: a browser can't decide when the computer's app quits.
  const background = window.opentigDesktop?.background;
  const [status, setStatus] = useState<OpenTigBackgroundStatus | null>(null);
  const [saving, setSaving] = useState(false);
  const [commandShown, setCommandShown] = useState(false);
  useEffect(() => { background?.getStatus().then(setStatus, () => undefined); }, [background]);
  const change = async (save: () => Promise<OpenTigBackgroundStatus>) => {
    setSaving(true);
    try { setStatus(await save()); }
    catch (reason) { sileo.error({ title: 'Could not change this setting', description: reason instanceof Error ? reason.message : String(reason) }); }
    finally { setSaving(false); }
  };
  const copy = async () => {
    try { await writeClipboardText(SERVICE_COMMAND); sileo.success({ title: 'Command copied' }); }
    catch (reason) { sileo.error({ title: 'Could not copy command', description: reason instanceof Error ? reason.message : String(reason) }); }
  };
  const keepRunning = status?.keepRunning === true;
  const openAtLogin = status?.openAtLogin === true;
  const known = window.opentigDesktop ? 'app' : runsAs;
  // A newer server could name a way this client doesn't know.
  let way = known ? WAYS[known] : undefined;
  if (!way) return null;
  if (window.opentigDesktop && (!background || status)) way = keepRunning
    ? { label: way.label, description: 'Keeps running next to the clock when you close its window, and stops when you sign out of Windows.', stays: true }
    : { label: way.label, description: 'Stops when you close its window.', stays: false };
  return <SettingGroup title="How OpenTig runs" setting="How OpenTig runs">
    <SettingRow label={way.label} description={way.description}>
      {way.stays !== undefined && <span className="settings-running-state" data-stops={way.stays ? undefined : ''}>{way.stays ? 'Keeps running' : 'Stops with it'}</span>}
    </SettingRow>
    {background && <>
      <SettingRow label="Keep running when the window is closed" description="Paired browsers stay connected. OpenTig waits next to the clock.">
        <button type="button" role="switch" aria-label="Keep running when the window is closed" aria-checked={keepRunning} disabled={!status || saving} className="settings-switch" onClick={() => void change(() => background.setKeepRunning(!keepRunning))}><span /></button>
      </SettingRow>
      <SettingRow label="Open when I sign in to Windows" description={keepRunning ? 'Starts next to the clock, without a window.' : 'Available when OpenTig keeps running.'}>
        <button type="button" role="switch" aria-label="Open when I sign in to Windows" aria-checked={openAtLogin} disabled={!keepRunning || saving} className="settings-switch" onClick={() => void change(() => background.setOpenAtLogin(!openAtLogin))}><span /></button>
      </SettingRow>
    </>}
    {known === 'terminal' && <>
      <SettingRow label="Keep it running" description="Install the background service on the computer where OpenTig runs. Stop it in its terminal first.">
        <Button variant="ghost" size="sm" aria-expanded={commandShown} onClick={() => setCommandShown(!commandShown)}>{commandShown ? 'Hide command' : 'Show command'}</Button>
      </SettingRow>
      {commandShown && <div className="settings-command"><code>{SERVICE_COMMAND}</code><Button variant="ghost" size="sm" aria-label="Copy command" onClick={() => void copy()}>Copy</Button></div>}
    </>}
  </SettingGroup>;
}
