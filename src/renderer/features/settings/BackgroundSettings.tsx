import { useEffect, useState } from 'react';
import { sileo } from 'sileo';
import type { OpenTigBackgroundStatus } from '@shared/desktop-api';
import { SettingGroup, SettingRow } from './SettingRows';

/** Only in the Windows app: a browser can't decide when the computer's app quits. */
export function BackgroundSettings() {
  const background = window.opentigDesktop?.background;
  const [status, setStatus] = useState<OpenTigBackgroundStatus | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => { background?.getStatus().then(setStatus, () => undefined); }, [background]);
  if (!background) return null;

  const change = async (save: () => Promise<OpenTigBackgroundStatus>) => {
    setSaving(true);
    try { setStatus(await save()); }
    catch (reason) { sileo.error({ title: 'Could not change this setting', description: reason instanceof Error ? reason.message : String(reason) }); }
    finally { setSaving(false); }
  };
  const keepRunning = status?.keepRunning === true;
  const openAtLogin = status?.openAtLogin === true;
  return <SettingGroup title="Background">
    <SettingRow label="Keep running when the window is closed" description="Paired browsers stay connected. OpenTig waits next to the clock.">
      <button type="button" role="switch" aria-label="Keep running when the window is closed" aria-checked={keepRunning} disabled={!status || saving} className="settings-switch" onClick={() => void change(() => background.setKeepRunning(!keepRunning))}><span /></button>
    </SettingRow>
    <SettingRow label="Open when I sign in to Windows" description={keepRunning ? 'Starts next to the clock, without a window.' : 'Available when OpenTig keeps running.'}>
      <button type="button" role="switch" aria-label="Open when I sign in to Windows" aria-checked={openAtLogin} disabled={!keepRunning || saving} className="settings-switch" onClick={() => void change(() => background.setOpenAtLogin(!openAtLogin))}><span /></button>
    </SettingRow>
  </SettingGroup>;
}
