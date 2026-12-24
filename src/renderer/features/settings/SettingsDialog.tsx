import { RepositoryAiSettings } from './RepositoryAiSettings';
import { GitHubSettings } from './GitHubSettings';
import { useServerFeatures } from '@/lib/server-features';
import { AiAccountSettings } from './AiAccountSettings';
import { AiExecutableSettings } from './AiExecutableSettings';
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { aiSetupKey } from '@shared/ai-status';
import { formatDateTime } from '@shared/date-format';
import { IconArrowLeft, IconChevronRight, IconRefresh, IconSearch, IconSparkles, IconX } from '@tabler/icons-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { sileo } from 'sileo';
import type { AiHarnessId, AiHarnessStatus, Preferences, RepositoryInfo } from '../../../shared/contracts';
import { StatusWord, type StatusTone } from '@/components/StatusWord';
import { Button } from '@/components/ui/button';
import { Dialog, DialogClose, DialogPopup, DialogTitle } from '@/components/ui/dialog';
import { MobileSheet } from '@/components/MobileSheet';
import { ShimmeringText } from '@/components/ui/shimmering-text';
import { SearchablePicker, type SearchablePickerGroup } from '@/components/SearchablePicker';
import { AiLogDialog } from '@/features/ai/AiLogDialog';
import { AiProviderIcon } from '@/features/ai/AiProviderIcon';
import { harnessLabel } from '@/features/ai/harness-copy';
import { opentig } from '@/lib/opentig-api';
import { queryKeys } from '@/lib/query-client';
import { useMobileLayout } from '@/lib/use-mobile-layout';
import { AppearanceSettings, GeneralSettings } from './GeneralSettings';
import { ProblemsLogDialog } from './ProblemsLogDialog';
import { SettingGroup, SettingRow } from './SettingRows';
import { searchSettings } from './settings-search';
import { SETTINGS_SECTIONS, type SettingsPage, type SettingsSection } from './settings-sections';
import { ShortcutsSettings } from './ShortcutsSettings';
import { UpdateSettings } from './UpdateSettings';
import { WebAccessSettings } from './WebAccessSettings';
import { Spinner } from '@/components/ui/spinner';

export function SettingsDialog({ preferences, onPreference, open, onOpenChange, section: requestedSection, onSectionChange, repository = null, onOnboarding }: {
  repository?: RepositoryInfo | null;
  onOnboarding?: (() => void) | undefined;
  preferences: Preferences;
  onPreference(partial: Partial<Preferences>): void | Promise<boolean>;
  open: boolean;
  onOpenChange(open: boolean): void;
  section: SettingsSection;
  onSectionChange(section: SettingsSection): void;
}) {
  // Phone browsers have no hardware keyboard to configure.
  const phone = useMobileLayout();
  const phoneBrowser = phone && !window.opentigDesktop;
  const sections = SETTINGS_SECTIONS.filter(({ id }) => !(id === 'shortcuts' && phoneBrowser) && !(id === 'repository' && !repository))
    .map((item) => item.id === 'repository' ? { ...item, label: repository!.name } : item);
  // Without a page of its own to show, a wide window starts with General and a phone with the list.
  const section: SettingsSection = requestedSection === 'repository' && !repository ? 'github'
    : sections.some(({ id }) => id === requestedSection) ? requestedSection : phone ? 'home' : 'general';
  const [query, setQuery] = useState('');
  const results = searchSettings(query, sections);
  const searching = query.trim() !== '';
  /** The row a search result leads to, until its page has drawn it. */
  const [target, setTarget] = useState<string | null>(null);
  const goTo = (id: SettingsSection, setting: string | null = null) => { setQuery(''); setTarget(setting); onSectionChange(id); };
  const queryClient = useQueryClient();
  const setupKey = aiSetupKey(preferences);
  const statusQueryKey = queryKeys.aiStatuses(setupKey);
  const features = useServerFeatures();
  const statusQuery = useQuery({
    queryKey: statusQueryKey,
    queryFn: () => opentig.ai.statuses(false),
    enabled: open && section === 'ai',
    staleTime: Infinity,
    gcTime: Infinity,
    placeholderData: keepPreviousData,
  });
  const statuses = statusQuery.data ?? [];
  const loadingStatuses = statusQuery.isFetching;
  const [aiLogOpen, setAiLogOpen] = useState(false);
  const [problemsOpen, setProblemsOpen] = useState(false);
  const settingsBodyRef = useRef<HTMLDivElement>(null);
  const reduceMotion = useReducedMotion();
  const settingsTransition = reduceMotion
    ? { duration: 0 }
    : { duration: 0.16, ease: [0.22, 1, 0.36, 1] as const };

  useEffect(() => { if (!open) { setQuery(''); setTarget(null); } }, [open]);
  useEffect(() => {
    if (!open || !target) return;
    // A page may read something before it draws the row.
    let frame = requestAnimationFrame(look);
    const deadline = performance.now() + 3_000;
    function look() {
      const row = [...settingsBodyRef.current?.querySelectorAll<HTMLElement>('[data-setting]') ?? []].find((element) => element.dataset.setting === target);
      if (!row) {
        if (performance.now() < deadline) frame = requestAnimationFrame(look);
        else setTarget(null);
        return;
      }
      for (let details = row.closest('details'); details; details = details.parentElement?.closest('details') ?? null) details.open = true;
      row.scrollIntoView({ block: 'center' });
      row.classList.add('settings-found');
      row.addEventListener('animationend', () => row.classList.remove('settings-found'), { once: true });
      row.querySelector<HTMLElement>('.settings-row-control :is(button, input), :is(button, input, summary)')?.focus({ preventScroll: true });
      setTarget(null);
    }
    return () => cancelAnimationFrame(frame);
  }, [open, section, target]);

  const previousSetupKey = useRef(setupKey);
  useEffect(() => {
    if (previousSetupKey.current !== setupKey) {
      // Returning to a previous path or account must check it again rather than revive its old UI cache.
      queryClient.removeQueries({ queryKey: queryKeys.aiStatuses(previousSetupKey.current), exact: true });
      previousSetupKey.current = setupKey;
    }
  }, [setupKey, queryClient]);
  useEffect(() => {
    if (statusQuery.error) sileo.error({ title: 'Could not check local AI', description: messageOf(statusQuery.error) });
  }, [statusQuery.error]);

  const checkStatuses = () => queryClient.fetchQuery({
    queryKey: statusQueryKey, queryFn: () => opentig.ai.statuses(true), staleTime: 0,
  }).catch(() => undefined);

  useLayoutEffect(() => {
    if (open && settingsBodyRef.current) settingsBodyRef.current.scrollTop = 0;
  }, [open, section]);

  const selectedHarness = preferences.commitMessageHarness;
  const accountHarness = features.aiAccounts && selectedHarness !== 'opencode' ? selectedHarness : null;
  const selectedStatus = statuses.find((status) => status.id === selectedHarness);
  const selectedModel = preferences.commitMessageModels[selectedHarness] ?? 'default';
  const modelOptions = selectedStatus?.models ?? [{ id: 'default', label: 'Default (CLI)' }];
  const visibleModels = modelOptions.some((model) => model.id === selectedModel)
    ? modelOptions
    : [...modelOptions, { id: selectedModel, label: `${selectedModel} (unavailable)` }];
  const modelGroups: SearchablePickerGroup[] = [];
  for (const model of visibleModels) {
    const providerSeparator = selectedHarness === 'opencode' ? model.id.indexOf('/') : -1;
    const provider = providerSeparator > 0 ? model.id.slice(0, providerSeparator) : selectedHarness;
    const groupId = model.id === 'default' ? 'default' : `provider:${provider}`;
    let group = modelGroups.find((candidate) => candidate.id === groupId);
    if (!group) {
      group = { id: groupId, label: model.id === 'default' ? '' : providerSeparator > 0 ? provider : harnessLabel(selectedHarness), items: [] };
      modelGroups.push(group);
    }
    group.items.push({
      value: model.id,
      label: providerSeparator > 0 && model.label === model.id ? model.id.slice(providerSeparator + 1) : model.label,
      search: model.id,
      tooltip: model.id === 'default' || model.label === model.id ? model.label : `${model.label} · ${model.id}`,
      pinned: model.id === 'default',
      icon: <IconSparkles />,
    });
  }
  const selectedModelLabel = visibleModels.find((model) => model.id === selectedModel)?.label ?? selectedModel;
  const title = searching ? 'Results' : sections.find(({ id }) => id === section)?.label ?? 'Settings';
  const page = section === 'home' ? null : section === 'github' ? <GitHubSettings key="accounts" scope="accounts" repository={repository} />
    : section === 'repository' ? <>
      <p className="settings-lead">Saved on the server for this repository, its worktrees and all connected clients.</p>
      <GitHubSettings key={repository?.id} scope="repository" repository={repository} onManageAccounts={() => goTo('github')} />
      <RepositoryAiSettings key={`${repository?.id}:ai`} repository={repository} />
    </>
    : section === 'general' ? <GeneralSettings preferences={preferences} onPreference={onPreference} {...(onOnboarding ? { onOnboarding } : {})} />
    : section === 'appearance' ? <AppearanceSettings preferences={preferences} onPreference={onPreference} />
    : section === 'shortcuts' ? <ShortcutsSettings preferences={preferences} onPreference={onPreference} />
    : section === 'webAccess' ? <WebAccessSettings />
    : section === 'about' ? <>
      <UpdateSettings />
      <SettingGroup title="Diagnostics">
        <SettingRow label="Problem history" description="Failed Git, file, and network operations, kept on this machine. Prompts and file contents are never stored.">
          <Button variant="ghost" size="sm" onClick={() => setProblemsOpen(true)}>View problems</Button>
        </SettingRow>
      </SettingGroup>
      <ProblemsLogDialog open={problemsOpen} onOpenChange={setProblemsOpen} />
    </>
    : <>
      <SettingGroup title="Tool" setting="Tool">
        <SettingRow label="Local tools" description={<>OpenTig uses their session and stores no credentials.{selectedStatus && <> Last checked: {formatDateTime(selectedStatus.checkedAt, { seconds: true })}</>}</>}>
          <Button variant="ghost" size="sm" onClick={() => void checkStatuses()} disabled={loadingStatuses}>
            {loadingStatuses ? <Spinner /> : <IconRefresh />} {loadingStatuses ? <ShimmeringText text={statuses.length ? 'Checking…' : 'Loading…'} /> : 'Check again'}
          </Button>
        </SettingRow>
        <div className="ai-harness-list" role="radiogroup" aria-label="Harness for AI assistance">
          {(['codex', 'claude', 'opencode', 'grok'] as const).map((harness) => {
            const harnessStatus = statuses.find((status) => status.id === harness);
            const selected = selectedHarness === harness;
            return (
              <button key={harness} type="button" role="radio" aria-checked={selected} className="ai-harness-row" onClick={() => onPreference({ commitMessageHarness: harness })}>
                <AiProviderIcon harness={harness} />
                <span className="ai-harness-copy">
                  <strong>{harnessLabel(harness)}</strong>
                  {/* What's wrong matters for the one in use, or for one that's there but fails. */}
                  {harnessStatus?.installed !== false && <small>{harnessStatus?.version || (harnessStatus ? harnessStatus.installationStatus === 'inspection-failed' ? 'Inspection unavailable' : 'Version unavailable' : loadingStatuses ? <ShimmeringText text="Loading…" /> : 'Status not checked')}</small>}
                  {harnessStatus?.message && (selected || harnessStatus.installed) && <small>{harnessStatus.message}</small>}
                </span>
                <StatusWord tone={!selected && harnessStatus?.installed === false ? 'neutral' : availabilityTone(harnessStatus)}>{availabilityLabel(harnessStatus)}</StatusWord>
              </button>
            );
          })}
        </div>
        {selectedStatus?.authStatus === 'unauthenticated' && !accountHarness && <p className="settings-note">Sign in from a terminal with <code>{loginCommand(selectedHarness, selectedStatus.cliName)}</code> and check again.</p>}
      </SettingGroup>
      {accountHarness && <AiAccountSettings key={accountHarness} harness={accountHarness} preferences={preferences} onPreference={onPreference} onSignedIn={() => void checkStatuses()} />}
      <SettingGroup title={`${harnessLabel(selectedHarness)} options`}>
        <SettingRow label="Model" description="Kept for each tool. Default is the tool’s own; your CLI configuration isn’t used when generating.">
          <SearchablePicker
            key={selectedHarness}
            groups={modelGroups}
            value={selectedModel}
            onValueChange={(model) => onPreference({ commitMessageModels: { ...preferences.commitMessageModels, [selectedHarness]: model } })}
            label={`${harnessLabel(selectedHarness)} model`}
            triggerLabel={selectedModelLabel}
            triggerClassName="plain-select"
            contentClassName="ai-model-picker"
            size="default"
            align="end"
            placeholder="Search models…"
          />
        </SettingRow>
        <AiExecutableSettings key={selectedHarness} harness={selectedHarness} preferences={preferences} status={selectedStatus} onPreference={onPreference} />
      </SettingGroup>
      <SettingGroup title="History">
        <SettingRow label="Generation history" description="Outcome, duration, tokens, and cost of recent runs, kept on this machine.">
          <Button variant="ghost" size="sm" onClick={() => setAiLogOpen(true)}>View history</Button>
        </SettingRow>
      </SettingGroup>
      <p className="settings-lead">OpenTig sends the relevant diff, summary and commit subjects to the selected tool, plus the repository’s instructions when you turn them on. What it writes waits for your review.</p>
      <AiLogDialog open={aiLogOpen} onOpenChange={setAiLogOpen} />
    </>;
  const panel = searching ? (
    <div className="settings-group"><div className="settings-card settings-results" role="list" aria-label="Settings found">
      {results.map((entry) => <div role="listitem" key={`${entry.section}:${entry.label}`}>
        <button type="button" className="settings-row settings-result" onClick={() => goTo(entry.section, entry.label)}>
          <span className="settings-field-label"><strong><Found text={entry.label} query={query} /></strong><span>{entry.sectionLabel}</span></span>
          <IconChevronRight aria-hidden="true" />
        </button>
      </div>)}
      {results.length === 0 && <p className="settings-no-results">No settings match “{query.trim()}”.</p>}
    </div></div>
  ) : page;
  const search = (
    <label className="settings-search">
      <IconSearch aria-hidden="true" />
      <input value={query} onChange={(event) => setQuery(event.target.value)} aria-label="Search settings" placeholder="Search settings…" autoComplete="off" spellCheck={false}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && results[0]) { event.preventDefault(); goTo(results[0].section, results[0].label); }
          // Escape clears the search first, and only then closes Settings.
          else if (event.key === 'Escape' && query) { event.preventDefault(); event.stopPropagation(); setQuery(''); }
        }} />
      {query && <button type="button" aria-label="Clear search" onClick={(event) => { setQuery(''); event.currentTarget.parentElement?.querySelector('input')?.focus(); }}><IconX /></button>}
    </label>
  );
  const summaries: Partial<Record<SettingsPage, string>> = {
    appearance: preferences.theme === 'system' ? 'System' : preferences.theme === 'dark' ? 'Dark' : 'Light',
    ai: harnessLabel(selectedHarness),
  };
  if (phone) {
    const home = section === 'home';
    return (
      <MobileSheet
        open={open}
        onOpenChange={onOpenChange}
        title={home ? 'Settings' : title}
        tall
        bodyRef={settingsBodyRef}
        leading={home ? undefined : <Button variant="ghost" size="icon" className="mobile-bar-button" aria-label="Back to Settings" autoFocus onClick={() => goTo('home')}><IconArrowLeft /></Button>}
      >
        <div className="settings-sheet">
          {home && search}
          {panel}
          {home && !searching && <nav aria-label="Settings sections">
            {sectionGroups(sections).map(({ group, items }) => (
              <section className="settings-group" key={group}>
                <h3>{group}</h3>
                <div className="settings-card">
                  {items.map(({ id, label, icon: Icon }) => (
                    <button key={id} type="button" className="settings-nav-item" onClick={() => goTo(id)}>
                      <Icon aria-hidden="true" /><span>{label}</span>
                      {summaries[id] && <small>{summaries[id]}</small>}
                      <IconChevronRight aria-hidden="true" />
                    </button>
                  ))}
                </div>
              </section>
            ))}
          </nav>}
        </div>
      </MobileSheet>
    );
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup size="list" className="settings-dialog" style={{
        '--settings-ui-scale': window.opentigDesktop || window.matchMedia('(max-width: 767px)').matches ? 1 : preferences.uiZoom / 100,
      } as CSSProperties}>
        <div className="settings-shell">
          <aside className="settings-nav">
            {search}
            <nav aria-label="Settings sections">
              {sectionGroups(sections).map(({ group, items }) => (
                <div key={group} role="group" aria-label={group}>
                  <div className="settings-nav-title" aria-hidden="true">{group}</div>
                  {items.map(({ id, label, icon: Icon }) => (
                    <button key={id} type="button" className={`settings-nav-item ${!searching && section === id ? 'active' : ''}`} onClick={() => goTo(id)} aria-current={!searching && section === id}>
                      <Icon aria-hidden="true" /><span>{label}</span>
                    </button>
                  ))}
                </div>
              ))}
            </nav>
          </aside>
          <section className="settings-panel">
            <header className="settings-panel-header">
              <DialogTitle>{title}</DialogTitle>
              <DialogClose render={<Button variant="ghost" size="icon-sm" aria-label="Close settings" />}><IconX /></DialogClose>
            </header>
            <div ref={settingsBodyRef} className="settings-panel-body">
              <AnimatePresence initial={false} mode="wait">
                <motion.div
                  key={searching ? 'results' : section}
                  className="settings-panel-section"
                  initial={reduceMotion ? false : { opacity: 0, y: 7 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={reduceMotion ? { opacity: 1 } : { opacity: 0, y: -5 }}
                  transition={settingsTransition}
                >
                  {panel}
                </motion.div>
              </AnimatePresence>
            </div>
          </section>
        </div>
      </DialogPopup>
    </Dialog>
  );
}

function sectionGroups<T extends { group: string }>(sections: readonly T[]): { group: string; items: T[] }[] {
  const groups: { group: string; items: T[] }[] = [];
  for (const section of sections) {
    const last = groups.at(-1);
    if (last?.group === section.group) last.items.push(section);
    else groups.push({ group: section.group, items: [section] });
  }
  return groups;
}

/** The label with the part that was typed marked, when it has it. */
function Found({ text, query }: { text: string; query: string }) {
  const needle = query.trim().toLocaleLowerCase();
  const at = text.toLocaleLowerCase().indexOf(needle);
  return at < 0 ? text : <>{text.slice(0, at)}<mark>{text.slice(at, at + needle.length)}</mark>{text.slice(at + needle.length)}</>;
}

function availabilityLabel(status: AiHarnessStatus | undefined): string {
  if (!status) return 'Not checked';
  if (status.installationStatus === 'inspection-failed') return 'Check failed';
  if (status.installationStatus === 'not-executable') return 'Cannot run';
  if (status.installationStatus === 'incompatible') return 'Incompatible';
  if (!status.installed) return 'Not found';
  if (status.authStatus === 'unauthenticated') return 'Not authenticated';
  if (status.availability === 'ready') return 'Available';
  return 'Check';
}

function availabilityTone(status: AiHarnessStatus | undefined): StatusTone {
  if (!status) return 'neutral';
  if (!status.installed || status.authStatus === 'unauthenticated' || status.availability === 'error') return 'danger';
  return status.availability === 'ready' ? 'ready' : 'attention';
}

function loginCommand(harness: AiHarnessId, cliName?: string): string {
  if (harness === 'codex') return 'codex login';
  if (harness === 'claude') return 'claude auth login';
  if (harness === 'grok') return 'grok login';
  return cliName === 'opencode2' ? 'opencode2 auth login' : 'opencode auth login';
}

function messageOf(reason: unknown): string {
  return reason instanceof Error ? reason.message : 'An unexpected error occurred.';
}
