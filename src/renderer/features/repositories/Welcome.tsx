import { useMemo } from 'react';
import { IconArrowLeft, IconChevronRight, IconDownload, IconFolder, IconFolderOpen, IconRadar2 } from '@tabler/icons-react';
import type { BootstrapData, Preferences } from '../../../shared/contracts';
import { Button } from '@/components/ui/button';
import { AppName } from '@/components/AppName';
import { AssistantTiles } from '@/features/onboarding/AssistantTiles';
import { GitMissingPanel } from '@/features/onboarding/GitMissingPanel';
import { useToolChecks } from '@/features/onboarding/useToolChecks';
import type { SettingsSection } from '@/features/settings/settings-sections';
import { RepositoryFaviconImage } from './RepositoryFavicon';
import { useRepositoryFavicons } from './useRepositoryFavicons';
import { groupRecentRepositories } from './repository-select-model';
import '@/features/onboarding/onboarding.css';
import { publicAsset } from '@/lib/public-asset';

/** The start screen doubles as onboarding: one step to a repository, and AI for who wants it. What else is needed is asked for when it is. */
export function Welcome({ recent, unavailableRepositoryIds, preferences, onPreference, onOpen, onClone, onFind, onRecent, onSettings, onBack }: {
  recent: BootstrapData['recentRepositories'];
  /** Saved repositories whose folder no longer exists; choosing one asks for its new folder. */
  unavailableRepositoryIds?: ReadonlySet<string> | undefined;
  preferences: Preferences;
  onPreference(partial: Partial<Preferences>): unknown;
  onOpen(): void;
  onClone(): void;
  onFind(): void;
  onRecent(id: string): void;
  onSettings(section: SettingsSection): void;
  /** Present while onboarding is replayed over an open repository. */
  onBack?: (() => void) | undefined;
}) {
  const repositories = useMemo(() => groupRecentRepositories(recent), [recent]);
  const favicons = useRepositoryFavicons(repositories);
  const checks = useToolChecks();
  const gitBlocked = checks.git !== null && checks.git.state !== 'ready';
  const gitReady = checks.git?.state === 'ready';
  const here = window.opentigDesktop ? 'on this computer' : 'on your server';
  return (
    <div className="welcome">
      {window.opentigDesktop && <div className="welcome-titlebar" aria-hidden="true" />}
      {onBack && <div className="welcome-corner"><Button variant="ghost" size="sm" onClick={onBack}><IconArrowLeft />Back to workspace</Button></div>}
      <img className="welcome-logo" src={publicAsset('opentig.svg')} alt="" />
      <h1><AppName /></h1>
      <p>{repositories.length ? 'Pick up where you left off, or bring in another repository.' : 'Open a repository to get started.'}</p>
      {gitBlocked ? <GitMissingPanel status={checks.git!} checking={checks.checking} onRecheck={checks.recheck} /> : <div className="welcome-actions">
        {([
          [IconFolderOpen, 'Open a folder', `A repository already ${here}`, onOpen],
          [IconDownload, 'Clone from URL', 'GitHub, GitLab or any Git host', onClone],
          [IconRadar2, `Find ${window.opentigDesktop ? 'on this computer' : 'on the server'}`, 'Look in ~/code, ~/projects and similar folders', onFind],
        ] as const).map(([Icon, title, detail, run]) => <button key={title} type="button" disabled={!gitReady} onClick={run}>
          <Icon aria-hidden="true" /><span><strong>{title}</strong><small>{detail}</small></span><IconChevronRight aria-hidden="true" />
        </button>)}
      </div>}
      {/* Returning to a saved repository needs none of it. */}
      {(!repositories.length || onBack) && <AssistantTiles checks={checks} assistant={preferences.commitMessageHarness} onAssistant={(id) => void onPreference({ commitMessageHarness: id })} onSettings={onSettings} />}
      {repositories.length > 0 && <section className="welcome-repositories"><h2>Repositories</h2>{repositories.map((item) => <button key={item.key} disabled={gitBlocked} onClick={() => onRecent(item.recent.id)}><RepositoryFaviconImage src={favicons.get(item.key)} fallback={<IconFolder aria-hidden="true" />} /><span><strong>{item.name}</strong>{unavailableRepositoryIds?.has(item.recent.id) ? <small className="repository-missing">Not found · {item.rootPath}</small> : <small>{item.rootPath}</small>}</span></button>)}</section>}
    </div>
  );
}
