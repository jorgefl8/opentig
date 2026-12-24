import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { AiAccount, AiAccountHarnessId, Preferences } from '@shared/contracts';
import { StatusWord, type StatusTone } from '@/components/StatusWord';
import { Button } from '@/components/ui/button';
import { ShimmeringText } from '@/components/ui/shimmering-text';
import { harnessLabel } from '@/features/ai/harness-copy';
import { opentig } from '@/lib/opentig-api';
import { queryKeys } from '@/lib/query-client';
import { AiSignInDialog } from '@/features/ai/AiSignInDialog';
import { SettingGroup } from './SettingRows';

const STATES: Record<AiAccount['state'], { tone: StatusTone; label: string }> = {
  'signed-in': { tone: 'ready', label: 'Signed in' },
  'signed-out': { tone: 'danger', label: 'Signed out' },
  unknown: { tone: 'attention', label: 'Not checked' },
  missing: { tone: 'danger', label: 'Folder not found' },
};

/** The accounts a CLI has on the server's computer: which one OpenTig uses, and signing in to them. */
export function AiAccountSettings({ harness, preferences, onPreference, onSignedIn }: {
  harness: AiAccountHarnessId;
  preferences: Preferences;
  onPreference(partial: Partial<Preferences>): void | Promise<boolean>;
  onSignedIn(): void;
}) {
  const client = useQueryClient();
  const chosen = preferences.aiAccountHomes?.[harness] ?? '';
  const [saving, setSaving] = useState(false);
  const [signingIn, setSigningIn] = useState<AiAccount | null>(null);
  // Accounts change in terminals too, so they are read each time the section opens.
  const accounts = useQuery({ queryKey: queryKeys.aiAccounts(harness), queryFn: () => opentig.ai.accounts(harness), staleTime: 0 });
  const choose = async (account: AiAccount) => {
    setSaving(true);
    try { await onPreference({ aiAccountHomes: { ...preferences.aiAccountHomes, [harness]: account.isDefault ? '' : account.home } }); }
    finally { setSaving(false); }
  };
  return (
    <SettingGroup title={`${harnessLabel(harness)} account`} setting="AI account">
      {accounts.isPending && <p role="status" className="settings-note"><ShimmeringText text="Looking for accounts…" /></p>}
      {accounts.error && <p role="alert" className="settings-notice">{accounts.error instanceof Error ? accounts.error.message : 'Could not look for accounts.'}</p>}
      {accounts.data && <div className="ai-harness-list" role="radiogroup" aria-label={`${harnessLabel(harness)} account`}>
        {accounts.data.map((account) => {
          const details = [account.plan, account.email ? account.folder : null, account.isDefault ? 'Default' : null].filter(Boolean).join(' · ');
          const { tone, label } = STATES[account.state];
          return (
            <div key={account.home} className="ai-account-row">
              <button type="button" role="radio" className="ai-harness-row" aria-checked={chosen ? account.home === chosen : account.isDefault} disabled={saving || account.state === 'missing'} onClick={() => void choose(account)}>
                <span className="ai-harness-copy"><strong>{account.email ?? account.folder}</strong>{details && <small>{details}</small>}</span>
                <StatusWord tone={tone}>{label}</StatusWord>
              </button>
              {account.state === 'signed-out' && <Button variant="outline" size="sm" aria-label={`Sign in to ${account.folder}`} onClick={() => setSigningIn(account)}>Sign in</Button>}
            </div>
          );
        })}
      </div>}
      {signingIn && <AiSignInDialog
        harness={harness}
        account={signingIn}
        onClose={() => setSigningIn(null)}
        onSignedIn={() => { void client.invalidateQueries({ queryKey: queryKeys.aiAccounts(harness) }); onSignedIn(); }}
      />}
    </SettingGroup>
  );
}
