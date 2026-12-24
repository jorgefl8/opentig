import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { opentig } from '@/lib/opentig-api';
import { queryKeys } from '@/lib/query-client';
import { useServerFeatures } from '@/lib/server-features';
import { ShimmeringText } from '@/components/ui/shimmering-text';
import type { AiHarnessId, AiHarnessStatus, Preferences } from '../../../shared/contracts';
import { Button } from '@/components/ui/button';
import { harnessLabel } from '@/features/ai/harness-copy';

export function AiExecutableSettings({ harness, preferences, status, onPreference }: {
  harness: AiHarnessId;
  preferences: Preferences;
  status: AiHarnessStatus | undefined;
  onPreference(partial: Partial<Preferences>): void | Promise<boolean>;
}) {
  const saved = preferences.aiExecutablePaths[harness] ?? '';
  const [draft, setDraft] = useState(saved);
  const [saving, setSaving] = useState(false);
  const [opened, setOpened] = useState(false);
  const lists = useServerFeatures().aiAccounts;
  // Asking each copy for its version takes a moment, so only once this is opened.
  const found = useQuery({ queryKey: queryKeys.aiExecutables(harness), queryFn: () => opentig.ai.executables(harness), enabled: lists && opened, staleTime: 0 });
  const save = async (value: string) => {
    setSaving(true);
    try {
      const result = await onPreference({ aiExecutablePaths: { ...preferences.aiExecutablePaths, [harness]: value } });
      if (result !== false) setDraft(value);
    } finally { setSaving(false); }
  };
  return <details className="settings-disclosure" data-setting="Program path" onToggle={(event) => setOpened(event.currentTarget.open)}>
    <summary>Program path</summary>
    <div className="settings-disclosure-content">
      {lists && <div className="ai-harness-list" role="radiogroup" aria-label={`${harnessLabel(harness)} copy to use`}>
        <button type="button" role="radio" className="ai-harness-row" aria-checked={!saved} disabled={saving} onClick={() => void save('')}>
          <span className="ai-harness-copy"><strong>Automatic</strong><small>The first copy that works, in this order</small></span>
        </button>
        {found.data?.map((copy) => (
          <button key={copy.path} type="button" role="radio" className="ai-harness-row" aria-checked={saved === copy.path} disabled={saving} onClick={() => void save(copy.path)}>
            <span className="ai-harness-copy"><strong>{copy.path}</strong><small>{copy.version ?? 'Could not run'}</small></span>
          </button>
        ))}
        {found.isPending && opened && <p className="settings-note" role="status"><ShimmeringText text="Looking for installed copies…" /></p>}
      </div>}
      <label className="settings-field-label" htmlFor="ai-executable-path">
        <strong>{harnessLabel(harness)} executable</strong>
        <span>{lists ? 'For a copy that isn’t listed, enter' : 'Leave on Automatic, or enter'} an absolute executable path without arguments. For web access, use a path on the server.</span>
      </label>
      <input className="field-input ai-executable-input" id="ai-executable-path" value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="Automatic" maxLength={4096} spellCheck={false} autoComplete="off" disabled={saving} />
      <div className="settings-actions">
        <Button size="sm" onClick={() => void save(draft)} disabled={saving || draft === saved}>Save path</Button>
        <Button size="sm" variant="ghost" onClick={() => void save('')} disabled={saving || (!saved && !draft)}>Reset to Automatic</Button>
      </div>
      {status?.executablePath && <div className="settings-note ai-executable-diagnostic"><span>Detected executable</span><code>{status.executablePath}</code><span>Source: {sourceLabel(status.executableSource)}</span></div>}
      {status?.discoveryWarning && <p className="settings-note">{status.discoveryWarning}</p>}
    </div>
  </details>;
}

function sourceLabel(source: AiHarnessStatus['executableSource']): string {
  return source === 'configured' ? 'Configured path' : source === 'process-path' ? 'Inherited PATH' : source === 'user-path' ? 'Refreshed user PATH' : 'Known installation location';
}
