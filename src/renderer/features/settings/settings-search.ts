import { SHORTCUT_DEFINITIONS } from '@shared/shortcuts';
import type { SettingsPage } from './settings-sections';

export interface SettingEntry {
  section: SettingsPage;
  /** The row's own label, which is how it is found on its page. */
  label: string;
  /** Other words people look for it by. */
  words?: string;
}

/** Every setting the search can open. A row's label and its entry here change together. */
export const SETTING_ENTRIES: readonly SettingEntry[] = [
  { section: 'general', label: 'Changes layout', words: 'tree list folders' },
  { section: 'general', label: 'Wrap long lines', words: 'word wrap diff viewer' },
  { section: 'general', label: 'Show ignored files', words: 'gitignore hidden env' },
  { section: 'general', label: 'Check remotes every', words: 'fetch interval sync periodic background' },
  { section: 'general', label: 'How OpenTig runs', words: 'background service terminal desktop app server stop close startup' },
  ...(typeof window !== 'undefined' && window.opentigDesktop?.background ? [
    { section: 'general', label: 'Keep running when the window is closed', words: 'background tray clock quit minimize' },
    { section: 'general', label: 'Open when I sign in to Windows', words: 'startup login autostart boot background' },
  ] satisfies SettingEntry[] : []),
  { section: 'general', label: 'Onboarding', words: 'getting started start screen tour' },
  { section: 'appearance', label: 'Theme', words: 'dark light system colors' },
  { section: 'appearance', label: 'Interface font', words: 'typeface text' },
  { section: 'appearance', label: 'Code font', words: 'monospace typeface editor diff' },
  { section: 'appearance', label: 'Interface size', words: 'zoom scale bigger' },
  { section: 'appearance', label: 'Text preview', words: 'font sample' },
  { section: 'shortcuts', label: 'Show and focus from anywhere', words: 'global double control' },
  ...SHORTCUT_DEFINITIONS.map((item): SettingEntry => ({ section: 'shortcuts', label: item.label, words: `shortcut key ${item.description ?? ''}` })),
  { section: 'github', label: 'Default account', words: 'github login user' },
  { section: 'github', label: 'Accounts by organization', words: 'github owner company team' },
  { section: 'github', label: 'Saved accounts', words: 'github add login sign in reconnect' },
  { section: 'github', label: 'GitHub CLI', words: 'gh version' },
  { section: 'ai', label: 'Tool', words: 'codex claude opencode grok harness provider commit message' },
  { section: 'ai', label: 'Model', words: 'codex claude opencode grok' },
  { section: 'ai', label: 'AI account', words: 'codex claude grok sign in login' },
  { section: 'ai', label: 'Program path', words: 'executable cli detection binary' },
  { section: 'ai', label: 'Generation history', words: 'log tokens cost' },
  { section: 'webAccess', label: 'Web access', words: 'browser phone remote server' },
  { section: 'webAccess', label: 'Pair a browser', words: 'link qr phone code domain tunnel' },
  { section: 'webAccess', label: 'Paired browsers', words: 'sessions devices revoke rename' },
  { section: 'webAccess', label: 'LAN access', words: 'network local wifi' },
  { section: 'webAccess', label: 'Listening address', words: 'port host listener network' },
  { section: 'repository', label: 'GitHub account', words: 'login pull push fetch credentials' },
  { section: 'repository', label: 'Commit author', words: 'name email authorship identity' },
  { section: 'repository', label: 'Access', words: 'github permission check' },
  { section: 'repository', label: 'Use repository instructions', words: 'ai agents claude conventions' },
  { section: 'about', label: 'Version', words: 'update release notes' },
  { section: 'about', label: 'Problem history', words: 'diagnostics errors log' },
];

/** Every word typed has to appear; a label that starts with the query comes first, then one that has it. */
export function searchSettings(query: string, sections: readonly { id: SettingsPage; label: string }[]): (SettingEntry & { sectionLabel: string })[] {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return [];
  const words = needle.split(/\s+/);
  const rank = (label: string) => label.toLocaleLowerCase().startsWith(needle) ? 0 : label.toLocaleLowerCase().includes(needle) ? 1 : 2;
  return SETTING_ENTRIES.flatMap((entry) => {
    const section = sections.find(({ id }) => id === entry.section);
    if (!section) return [];
    const text = `${entry.label} ${entry.words ?? ''} ${section.label}`.toLocaleLowerCase();
    return words.every((word) => text.includes(word)) ? [{ ...entry, sectionLabel: section.label }] : [];
  }).sort((a, b) => rank(a.label) - rank(b.label));
}
