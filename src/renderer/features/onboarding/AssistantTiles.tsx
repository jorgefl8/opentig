import { useEffect, useRef, useState } from 'react';
import { IconCheck, IconExternalLink } from '@tabler/icons-react';
import { sileo } from 'sileo';
import type { AiAccount, AiAccountHarnessId, AiHarnessId, AiHarnessStatus } from '@shared/contracts';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogDescription, DialogFooter, DialogHeader, DialogPopup, DialogTitle } from '@/components/ui/dialog';
import { ShimmeringText } from '@/components/ui/shimmering-text';
import { Spinner } from '@/components/ui/spinner';
import { AiProviderIcon } from '@/features/ai/AiProviderIcon';
import { AiSignInDialog } from '@/features/ai/AiSignInDialog';
import { harnessLabel } from '@/features/ai/harness-copy';
import type { SettingsSection } from '@/features/settings/settings-sections';
import { opentig } from '@/lib/opentig-api';
import { useServerFeatures } from '@/lib/server-features';
import { assistantStep, type AssistantStep } from './onboarding-model';
import type { ToolChecks } from './useToolChecks';

const ASSISTANTS = ['claude', 'codex', 'opencode', 'grok'] as const satisfies readonly AiHarnessId[];
const INSTALL_GUIDES: Record<AiHarnessId, string> = {
  claude: 'https://code.claude.com/docs/en/setup',
  codex: 'https://developers.openai.com/codex/cli',
  opencode: 'https://opencode.ai/docs',
  grok: 'https://docs.x.ai/build',
};
const STEP_LABELS: Record<Exclude<AssistantStep, 'ready'>, string> = { 'sign-in': 'Sign in', install: 'Install', 'set-up': 'Set up' };

/** The AI assistants and what each still needs, so choosing one takes one press. All of it is optional. */
export function AssistantTiles({ checks, assistant, onAssistant, onSettings }: {
  checks: ToolChecks;
  assistant: AiHarnessId;
  onAssistant(id: AiHarnessId): void;
  onSettings(section: SettingsSection): void;
}) {
  const features = useServerFeatures();
  const { ai, recheck } = checks;
  const [installing, setInstalling] = useState<AiHarnessId | null>(null);
  const [opening, setOpening] = useState<AiHarnessId | null>(null);
  const [signIn, setSignIn] = useState<{ harness: AiAccountHarnessId; account: AiAccount } | null>(null);
  const status = (id: AiHarnessId): AiHarnessStatus | undefined => ai?.find((item) => item.id === id);
  const step = (id: AiHarnessId) => assistantStep(status(id), id !== 'opencode' && features.aiAccounts);
  const chosen = ai && step(assistant) === 'ready' ? assistant : null;

  // The assistant set by default may not be on this computer while another one is ready to use.
  const usable = ai && !chosen && ['install', 'sign-in'].includes(step(assistant)) ? ASSISTANTS.find((id) => step(id) === 'ready') : undefined;
  const choose = useRef(onAssistant);
  useEffect(() => { choose.current = onAssistant; });
  useEffect(() => { if (usable) choose.current(usable); }, [usable]);

  const press = async (id: AiHarnessId) => {
    const next = step(id);
    if (next === 'ready') onAssistant(id);
    else if (next === 'install') setInstalling(id);
    else if (next === 'set-up' || id === 'opencode') onSettings('ai');
    else {
      setOpening(id);
      try {
        const accounts = await opentig.ai.accounts(id);
        const account = accounts.find((item) => item.selected) ?? accounts[0];
        if (account) setSignIn({ harness: id, account });
        else onSettings('ai');
      } catch (reason) {
        sileo.error({ title: `Could not sign in to ${harnessLabel(id)}`, description: reason instanceof Error ? reason.message : undefined });
      } finally { setOpening(null); }
    }
  };
  return <section className="assistant-tiles" aria-labelledby="assistant-tiles-title">
    <h2 id="assistant-tiles-title">Draft commit messages with AI</h2>
    <p>Optional. {!ai ? <ShimmeringText text="Looking for assistants…" /> : chosen ? `Using ${harnessLabel(chosen)}.` : 'Choose the one you use.'}</p>
    <div>
      {ASSISTANTS.map((id) => {
        const next = step(id);
        return <button key={id} type="button" aria-pressed={chosen === id} disabled={!ai || opening !== null} onClick={() => void press(id)}>
          <AiProviderIcon harness={id} />
          <strong>{harnessLabel(id)}</strong>
          {!ai || opening === id ? <Spinner />
            : chosen === id ? <small className="ready"><IconCheck />Ready</small>
              : <small>{next === 'ready' ? 'Use' : STEP_LABELS[next]}</small>}
        </button>;
      })}
    </div>
    {signIn && <AiSignInDialog harness={signIn.harness} account={signIn.account} onClose={() => setSignIn(null)}
      onSignedIn={() => { onAssistant(signIn.harness); recheck(); }} />}
    {installing && <Dialog open onOpenChange={(open) => { if (!open) setInstalling(null); }}>
      <DialogPopup size="small">
        <DialogHeader>
          <DialogTitle>Install {harnessLabel(installing)}</DialogTitle>
          <DialogDescription>OpenTig didn’t find it {window.opentigDesktop ? 'on this computer' : 'on your server'}.</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <p>Follow its guide {window.opentigDesktop ? 'on this computer' : 'on the computer where OpenTig runs'}, then check again.</p>
          <Button variant="outline" size="sm" className="self-start" nativeButton={false} render={<a href={INSTALL_GUIDES[installing]} target="_blank" rel="noopener noreferrer" />}><IconExternalLink /> Open install guide</Button>
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={() => setInstalling(null)}>Cancel</Button>
          <Button onClick={() => { setInstalling(null); recheck(); }}>Check again</Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>}
  </section>;
}
