import { appDisplayName } from '@/lib/app-identity';
import { Suspense, memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { lazyWithRetry } from '@/lib/lazy-with-retry';
import {
  IconArrowDown, IconArrowUp, IconBrandGithub, IconChevronDown, IconChevronLeft, IconChevronRight, IconFolderOpen, IconHierarchy2, IconPlus, IconSettings,
} from '@tabler/icons-react';
import type { BootstrapData, GitHubRepositoryInfo, Preferences, PullRequestSummary, RecentRepository, RepositoryInfo, RepositoryOrganization, RepositoryProject } from '../../shared/contracts';
import type { BranchInfo, RepositoryStatus, WorktreeAgents, WorktreeInfo } from '../../shared/git-types';
import { Button } from '@/components/ui/button';
import { Kbd } from '@/components/ui/kbd';
import { SearchablePicker, type SearchablePickerItem } from '@/components/SearchablePicker';
import { pickerItemMatches } from '@/components/searchable-picker-filter';
import { AppName } from '@/components/AppName';
import { OpenTigMark } from '@/components/OpenTigMark';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { isEditableTarget } from '@/features/files/file-tree';
import type { LocalRefsFocus, LocalRefsTab } from '@/features/refs/local-refs-model';
import { agentsAt, creatorOf, listAgents, samePath } from '@/features/refs/local-refs-model';
import { describeDetachedHead, detachedHeadLabel } from '@/features/refs/detached-head';
import { AgentLabel } from '@/features/refs/AgentLabel';
import { RepositoryFaviconImage } from '@/features/repositories/RepositoryFavicon';
import { useRepositoryFavicons } from '@/features/repositories/useRepositoryFavicons';
import { buildRepositoryPickerModel, formatRepositoryCheckout, getRepositoryPickerDisplayOrder, shortenRepositoryPath, type RepositoryOption } from '@/features/repositories/repository-select-model';
import { countsAfterFailedFetch, needsBranchPublication, syncCountsOf, visibleRepositorySyncActions, type ProjectSyncAction, type RepositorySyncCounts } from '@/features/repositories/project-sync';
import { createBackgroundSyncPool, type BackgroundSyncPool, type BackgroundSyncProgress } from '@/features/repositories/background-sync-pool';
import { RepositoryCheckProgress } from '@/features/repositories/RepositoryCheckProgress';
import { joinsPullAll, pullAllRowNote, type PullAllRun } from '@/features/repositories/pull-all';
import { PullAllControl, PullAllRowChip } from '@/features/repositories/PullAllControls';
import { useServerFeatures } from '@/lib/server-features';
import { DesktopUpdateIndicator } from '@/features/settings/UpdateSettings';
import type { SettingsSection } from '@/features/settings/settings-sections';
import { normalizeRepositoryKey } from '../../shared/repository-projects';
import { opentig } from '@/lib/opentig-api';
import { inBackground } from '@/lib/websocket-transport';
import { useShortcuts } from './useShortcuts';
import { useNavigationKeys } from './navigation-keys';
import { useMobileLayout } from '@/lib/use-mobile-layout';
import { MobileToolbar, type MobileContext, type MobileViewerBarProps } from './MobileToolbar';
import { TrailButton, type ListTrailSteps } from './TrailMenu';
import { RepositoryLoadIndicator, type RepositoryLoadPhase } from './RepositoryLoadIndicator';
import { RemoteAccessIndicator } from './RemoteAccessIndicator';
import type { RemoteAccessProblem, UpstreamNameMismatch } from '@shared/repository-access';
import type { RemoteAccessAction } from '@/features/repositories/remote-access';
import { BranchCombobox } from './BranchCombobox';
import { openOnGitHub } from '@/features/pulls/gh-utils';
import { BranchPullRequestMenu } from './BranchPullRequestMenu';
import { mergedBranchCleanUp, mergedBranchCleanUpStep, type MergedBranchCleanUp } from '@/features/pulls/merged-branch';
import { Spinner } from '@/components/ui/spinner';
import { RefreshIcon } from '@/components/ui/refresh-icon';

export interface ToolbarProps {
  onOnboarding?(): void;
  /** On a phone with a viewer showing, the top bar becomes that viewer's. */
  mobileViewer?: MobileViewerBarProps | undefined;
  repository: RepositoryInfo; recent: BootstrapData['recentRepositories']; repositoryProjects: RepositoryProject[]; status: RepositoryStatus | null;
  branches: BranchInfo[]; worktrees: WorktreeInfo[]; preferences: Preferences; busy: string | null;
  /** A manual refresh is still reading what GitHub shows, after its Git part is done. */
  githubRefreshing?: boolean;
  /** Worktrees in which coding agents are working. */
  worktreeAgents?: readonly WorktreeAgents[] | undefined;
  githubInfo: GitHubRepositoryInfo | null;
  branchPullRequest: PullRequestSummary | null;
  /** Commits the branch gained after its merged pull request; null while that is unknown. */
  branchPullRequestNewCommits?: number | null | undefined;
  /** A branch switch is running or waiting for the user's answer to one of its prompts. */
  branchSwitchPending?: boolean | undefined;
  /** What is shown has not been confirmed by a read yet: no branch or worktree is switched on its strength. */
  unconfirmed?: boolean | undefined;
  onCreatePullRequest?: (() => void) | undefined;
  /** The current branch tracks a branch with another name on the remote it pushes to. */
  upstreamMismatch?: UpstreamNameMismatch | null | undefined;
  onOpenPullRequest(number: number): void;
  onOpen(): void; onRecent(id: string | null): void; onBranch(name: string | null): void; onWorktree(path: string | null): void;
  /** The repository being opened from the picker, before it replaces the current one. */
  pendingRepositoryId: string | null;
  repositoryLoadPhase: RepositoryLoadPhase | null;
  repositoryLoadVisible: boolean;
  repositoryLoadSlow: boolean;
  /** The last background fetch was refused by GitHub. */
  remoteProblem: { access: RemoteAccessProblem; message: string } | null;
  onRemoteAccessAction(action: RemoteAccessAction): void;
  /** OpenTig runs where the repository is, so its folder can be opened here. */
  canOpenFolder: boolean;
  onOpenFolder(): void;
  onRefresh(): void; onPreference(partial: Partial<Preferences>): void;
  /** Back and Forward through the places visited; the phone's own arrow walks the same trail. */
  canGoBack: boolean;
  canGoForward: boolean;
  onBack(): void;
  onForward(): void;
  /** The steps each way, for the lists Back and Forward open, and a jump to one of them. */
  listTrailSteps: ListTrailSteps;
  onGo(offset: number): void;
  onForgetRepository(repository: RepositoryOption): Promise<RepositoryOrganization>;
  onRelocateRepository(repository: RepositoryOption, path: string): Promise<void>;
  /** Saved repositories whose folder no longer exists; picking one asks for its new folder. */
  unavailableRepositoryIds: ReadonlySet<string>;
  /** The picker opened, a good moment to recheck which saved folders still exist. */
  onRepositoryPickerOpen(): void;
  onOrganizationChange(organization: RepositoryOrganization): void;
  /** `commonDir` is the Git folder of the repository the branch or worktree was managed in, which may no longer be open when it is done. */
  onRefsManaged(recentRepositories: RecentRepository[] | null, commonDir: string): void;
  onPull(): void; onPush(): void;
  repositorySyncOperations: ReadonlyMap<string, ProjectSyncAction>;
  /**
   * `settled` reads the row's counts again after the action, and after any follow-up the user
   * takes from its notice. The operation holds the row until it has.
   */
  onRepositorySync(repository: RepositoryOption, projectName: string | null, action: ProjectSyncAction, settled: () => Promise<void>): Promise<void>;
  /** Pull all's run, while its states show on the list's rows. */
  pullAllRun?: PullAllRun | null | undefined;
  /** Fast-forwards these rows; `recount` reads a row's counts again once its pull is done. */
  onPullAll(entries: ReadonlyArray<{ item: RepositoryOption; projectName: string | null }>, recount: (repositoryId: string) => Promise<void>): void;
  onStopPullAll(): void;
  /** The list closed after the run ended: its rows go back to what they always show. */
  onClearPullAll(): void;
  settingsOpen: boolean; settingsSection: SettingsSection;
  onSettingsOpen(open: boolean): void; onSettingsSection(section: SettingsSection): void;
}

/** Saved repositories fetched at once while the picker is open. */
const PICKER_SYNC_CONCURRENCY = 4;

const SettingsDialog = lazyWithRetry(() => import('@/features/settings/SettingsDialog').then((module) => ({ default: module.SettingsDialog })));
const LocalRefsDialog = lazyWithRetry(() => import('@/features/refs/LocalRefsDialog').then((module) => ({ default: module.LocalRefsDialog })));
const RepositoryProjectsDialog = lazyWithRetry(() => import('@/features/repositories/RepositoryProjectsDialog').then((module) => ({ default: module.RepositoryProjectsDialog })));

/** Memoized: it redraws when one of its props changes, which `App` keeps the same otherwise. */
export const Toolbar = memo(function Toolbar(props: ToolbarProps) {
  const { onRecent } = props;
  const mobile = useMobileLayout();
  // The repository sheet is the picker's own open state, so its shortcut and its number keys work the same.
  const [branchSheetOpen, setBranchSheetOpen] = useState(false);
  useEffect(() => { if (!mobile) setBranchSheetOpen(false); }, [mobile]);
  const publishBranch = needsBranchPublication(props.status);
  const shortcuts = useShortcuts();
  const navigation = useNavigationKeys();
  const repoSwitcherKey = shortcuts.repoSwitcher.toLowerCase();
  const [repositorySelectOpen, setRepositorySelectOpen] = useState(false);
  const [repositorySearch, setRepositorySearch] = useState('');
  const features = useServerFeatures();
  const pullAllRun = props.pullAllRun ?? null;
  const [projectsOpen, setProjectsOpen] = useState(false);
  const [refsOpen, setRefsOpen] = useState(false);
  const [refsTab, setRefsTab] = useState<LocalRefsTab>('branches');
  const [repositorySyncCounts, setRepositorySyncCounts] = useState<ReadonlyMap<string, RepositorySyncCounts>>(() => new Map());
  const repositoryNumberBuffer = useRef('');
  const repositoryNumberTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const repositoryStatusVersions = useRef<Map<string, number>>(new Map());
  const [refsBusy, setRefsBusy] = useState(false);
  const [refsFocus, setRefsFocus] = useState<LocalRefsFocus | undefined>(undefined);
  const closeMobileSheets = () => { setBranchSheetOpen(false); if (mobile) setRepositorySelectOpen(false); };
  const openRefsManager = (tab: LocalRefsTab) => { closeMobileSheets(); setRefsTab(tab); setRefsFocus(undefined); setRefsOpen(true); };
  const currentWorktree = props.worktrees.find((item) => samePath(item.path, props.repository.path));
  // Cleaning up a merged branch leaves it first, through the usual switch and its prompts,
  // and only then opens the manager on it, where the deletion is reviewed and confirmed.
  const branchCleanUp = props.branchPullRequest?.state === 'MERGED' && props.status?.branch
    ? mergedBranchCleanUp({ pullRequest: props.branchPullRequest, branch: props.status.branch, repositoryPath: props.repository.path, branches: props.branches, worktrees: props.worktrees })
    : null;
  const [startedCleanUp, setStartedCleanUp] = useState<MergedBranchCleanUp | null>(null);
  const startCleanUp = (cleanUp: MergedBranchCleanUp) => {
    setStartedCleanUp(cleanUp);
    if (cleanUp.kind === 'worktree') props.onWorktree(cleanUp.mainPath);
    else props.onBranch(cleanUp.base.fullName);
  };
  const cleanUpStep = startedCleanUp && mergedBranchCleanUpStep(startedCleanUp, {
    repositoryPath: props.repository.path,
    branch: props.status?.branch ?? null,
    switching: startedCleanUp.kind === 'worktree' ? props.busy === 'worktree' : props.branchSwitchPending === true,
    conflicts: props.status?.changes.some((change) => change.conflict) ?? false,
  });
  useEffect(() => {
    if (!startedCleanUp || !cleanUpStep || cleanUpStep === 'wait') return;
    setStartedCleanUp(null);
    if (cleanUpStep !== 'open') return;
    setBranchSheetOpen(false);
    setRefsTab(startedCleanUp.kind === 'worktree' ? 'worktrees' : 'branches');
    setRefsFocus(startedCleanUp.kind === 'worktree' ? { worktree: startedCleanUp.from } : { branch: startedCleanUp.branch });
    setRefsOpen(true);
  }, [startedCleanUp, cleanUpStep]);
  const picker = useMemo(() => buildRepositoryPickerModel(props.recent, props.repositoryProjects), [props.recent, props.repositoryProjects]);
  const visibleRepositories = useMemo(() => getRepositoryPickerDisplayOrder(picker), [picker]);
  const repositoryIndex = useMemo(
    () => new Map(visibleRepositories.map((repository, index) => [repository.key, index + 1])),
    [visibleRepositories],
  );
  const currentRepositoryKey = normalizeRepositoryKey(props.repository.commonDir);
  const pendingRepository = picker.repositories.find((group) => group.recent.id === props.pendingRepositoryId) ?? null;
  const loadingRepositoryName = pendingRepository?.name ?? props.repository.repositoryName;
  const loadIndicator = <RepositoryLoadIndicator phase={props.repositoryLoadPhase} visible={props.repositoryLoadVisible} slow={props.repositoryLoadSlow} name={loadingRepositoryName} />;
  const currentRepositorySyncBusy = props.repositorySyncOperations.has(props.repository.id);
  const faviconSources = useMemo(
    () => [{ key: currentRepositoryKey, recent: { id: props.repository.id } }, ...picker.repositories],
    [currentRepositoryKey, picker.repositories, props.repository.id],
  );
  const favicons = useRepositoryFavicons(faviconSources);

  // A ref, so the availability check that runs as the picker opens does not fetch every repository twice.
  const unavailableRepositoryIds = useRef(props.unavailableRepositoryIds);
  useEffect(() => { unavailableRepositoryIds.current = props.unavailableRepositoryIds; }, [props.unavailableRepositoryIds]);
  const shownStatus = useRef({ repositoryId: props.repository.id, status: props.status });
  useEffect(() => { shownStatus.current = { repositoryId: props.repository.id, status: props.status }; }, [props.repository.id, props.status]);
  const syncRepositoryCounts = useCallback(async (repositoryId: string) => {
    const version = (repositoryStatusVersions.current.get(repositoryId) ?? 0) + 1;
    repositoryStatusVersions.current.set(repositoryId, version);
    try {
      const fetched = await inBackground(() => opentig.refs.fetch(repositoryId));
      if (repositoryStatusVersions.current.get(repositoryId) !== version) return;
      const status = await inBackground(() => opentig.repository.getStatus(repositoryId, false));
      if (repositoryStatusVersions.current.get(repositoryId) !== version) return;
      setRepositorySyncCounts((current) => {
        const next = new Map(current);
        next.set(repositoryId, fetched.status === 'success' ? { ...syncCountsOf(status), ahead: fetched.ahead, behind: fetched.behind } : syncCountsOf(status));
        return next;
      });
    } catch {
      if (repositoryStatusVersions.current.get(repositoryId) !== version) return;
      const open = shownStatus.current;
      setRepositorySyncCounts((current) => countsAfterFailedFetch(current, repositoryId, open));
    }
  }, []);
  const syncPool = useRef<BackgroundSyncPool | null>(null);
  const [checkProgress, setCheckProgress] = useState<BackgroundSyncProgress | null>(null);
  const refreshRepositorySyncCounts = useCallback((repositories: RepositoryOption[]) => {
    syncPool.current ??= createBackgroundSyncPool(PICKER_SYNC_CONCURRENCY, syncRepositoryCounts, setCheckProgress);
    syncPool.current.request(repositories.filter((item) => !unavailableRepositoryIds.current.has(item.recent.id)).map((item) => item.recent.id));
  }, [syncRepositoryCounts]);
  // After a pull or push the repository's own status is enough: the operation has just talked to the
  // remote, so a fetch would add nothing. A list fetch that began before it is not kept over this read.
  const recountRepository = useCallback(async (repositoryId: string) => {
    const version = (repositoryStatusVersions.current.get(repositoryId) ?? 0) + 1;
    repositoryStatusVersions.current.set(repositoryId, version);
    try {
      const status = await opentig.repository.getStatus(repositoryId, false);
      if (repositoryStatusVersions.current.get(repositoryId) !== version) return;
      setRepositorySyncCounts((current) => new Map(current).set(repositoryId, syncCountsOf(status)));
    } catch {
      if (repositoryStatusVersions.current.get(repositoryId) !== version) return;
      const open = shownStatus.current;
      setRepositorySyncCounts((current) => countsAfterFailedFetch(current, repositoryId, open));
    }
  }, []);

  useEffect(() => {
    const currentStatus = props.status;
    if (!currentStatus) return;
    const repositoryId = props.repository.id;
    repositoryStatusVersions.current.set(repositoryId, (repositoryStatusVersions.current.get(repositoryId) ?? 0) + 1);
    setRepositorySyncCounts((current) => new Map(current).set(repositoryId, syncCountsOf(currentStatus)));
  }, [props.repository.id, props.status]);

  useEffect(() => {
    if (repositorySelectOpen) refreshRepositorySyncCounts(picker.repositories);
  }, [picker.repositories, refreshRepositorySyncCounts, repositorySelectOpen]);
  // A run's states stay while the list is open, and when it opens again after closing mid-run;
  // closing it once the run has ended lets the rows go back to what they always show.
  const pickerWasOpen = useRef(false);
  const pullAllFinished = pullAllRun?.finished === true;
  const { onClearPullAll } = props;
  useEffect(() => {
    if (pickerWasOpen.current && !repositorySelectOpen) {
      setRepositorySearch('');
      if (pullAllFinished) onClearPullAll();
    }
    pickerWasOpen.current = repositorySelectOpen;
  }, [onClearPullAll, pullAllFinished, repositorySelectOpen]);
  const { onRepositoryPickerOpen } = props;
  useEffect(() => {
    if (repositorySelectOpen) onRepositoryPickerOpen();
  }, [onRepositoryPickerOpen, repositorySelectOpen]);

  const clearRepositoryNumberShortcut = useCallback(() => {
    repositoryNumberBuffer.current = '';
    if (repositoryNumberTimer.current !== null) {
      clearTimeout(repositoryNumberTimer.current);
      repositoryNumberTimer.current = null;
    }
  }, []);

  const selectRepositoryAt = useCallback((oneBasedIndex: number) => {
    const repository = visibleRepositories[oneBasedIndex - 1];
    if (!repository) return false;
    clearRepositoryNumberShortcut();
    setRepositorySelectOpen(false);
    onRecent(repository.recent.id);
    return true;
  }, [clearRepositoryNumberShortcut, onRecent, visibleRepositories]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.repeat || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || isEditableTarget(event.target)) return;

      if (!repositorySelectOpen && event.key.toLowerCase() === repoSwitcherKey) {
        const anotherPopupIsOpen = document.querySelector(
          '[data-slot="dialog-popup"][data-open], [data-slot="select-content"][data-open], [data-slot="combobox-content"][data-open], [data-slot="dropdown-menu-content"][data-open], .mobile-sheet, .confirm-popover',
        );
        if (projectsOpen || refsOpen || props.settingsOpen || anotherPopupIsOpen) return;
        event.preventDefault();
        setRepositorySelectOpen(true);
        return;
      }

      if (!repositorySelectOpen) return;
      if (event.key.toLowerCase() === repoSwitcherKey) {
        event.preventDefault();
        event.stopPropagation();
        clearRepositoryNumberShortcut();
        setRepositorySelectOpen(false);
        return;
      }
      if (event.key === 'Enter' && repositoryNumberBuffer.current) {
        event.preventDefault();
        event.stopPropagation();
        selectRepositoryAt(Number(repositoryNumberBuffer.current));
        return;
      }
      if (!/^\d$/.test(event.key)) return;

      event.preventDefault();
      event.stopPropagation();
      const availableIndices = visibleRepositories.map((_, index) => String(index + 1));
      let nextBuffer = repositoryNumberBuffer.current + event.key;
      if (!availableIndices.some((index) => index.startsWith(nextBuffer))) nextBuffer = event.key;
      if (!availableIndices.some((index) => index.startsWith(nextBuffer))) {
        clearRepositoryNumberShortcut();
        return;
      }

      repositoryNumberBuffer.current = nextBuffer;
      if (repositoryNumberTimer.current !== null) clearTimeout(repositoryNumberTimer.current);
      const exactMatch = availableIndices.includes(nextBuffer);
      const hasLongerMatch = availableIndices.some((index) => index !== nextBuffer && index.startsWith(nextBuffer));
      if (exactMatch && !hasLongerMatch) {
        selectRepositoryAt(Number(nextBuffer));
      } else if (exactMatch) {
        repositoryNumberTimer.current = setTimeout(() => selectRepositoryAt(Number(nextBuffer)), 650);
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      clearRepositoryNumberShortcut();
    };
  }, [mobile, clearRepositoryNumberShortcut, projectsOpen, props.settingsOpen, refsOpen, repoSwitcherKey, repositorySelectOpen, selectRepositoryAt, visibleRepositories]);

  const repositoryItem = (group: RepositoryOption, projectName: string | null = null): SearchablePickerItem => {
    const counts = repositorySyncCounts.get(group.recent.id);
    const checkout = counts && (counts.branch !== undefined || counts.detached !== undefined)
      ? { branch: counts.branch ?? null, detached: counts.detached === true }
      : group.recent.id === props.repository.id && props.status
        ? { branch: props.status.branch, detached: props.status.detached }
        : undefined;
    const checkoutLabel = formatRepositoryCheckout(group, checkout);
    if (props.unavailableRepositoryIds.has(group.recent.id)) {
      return {
        value: group.key,
        label: group.name,
        description: shortenRepositoryPath(group.recent.path),
        search: group.recent.path,
        tooltip: `Not found at ${group.recent.path}. Choose it to locate its new folder.`,
        icon: <RepositoryFaviconImage src={favicons.get(group.key)} />,
        trailing: <>
          <span className="repository-missing-badge">Not found</span>
          <Kbd className="repo-select-index">{repositoryIndex.get(group.key)}</Kbd>
        </>,
      };
    }
    const runState = pullAllRun?.rows.get(group.recent.id);
    // A row that is pulling or pushing, or waiting its turn to, already says so.
    const checking = checkProgress?.running.has(group.recent.id) && !props.repositorySyncOperations.has(group.recent.id)
      && runState?.phase !== 'queued' && runState?.phase !== 'running';
    return {
      value: group.key,
      label: group.name,
      description: checkoutLabel || 'Repository',
      note: pullAllRowNote(runState),
      search: group.recent.path,
      tooltip: group.recent.path,
      icon: <RepositoryFaviconImage src={favicons.get(group.key)} />,
      trailing: <>
      {checking && <Spinner label="Checking for changes" className="repository-check repository-check-row" />}
      {runState?.phase !== 'running' && <PullAllRowChip state={runState} />}
      {runState?.phase !== 'queued' && <span className="repository-sync-actions">
        {visibleRepositorySyncActions(counts, props.repositorySyncOperations.get(group.recent.id)).map((action) => {
          const running = props.repositorySyncOperations.get(group.recent.id);
          const disabled = Boolean(running) || Boolean(counts?.readOnly || counts?.operation) || (Boolean(props.busy) && group.recent.id === props.repository.id);
          const publishing = action === 'push' && needsBranchPublication(counts);
          const label = action === 'pull' ? 'Pull' : publishing ? 'Publish branch' : 'Push';
          const count = action === 'pull' ? counts?.behind ?? 0 : counts?.ahead ?? 0;
          return (
            <Tooltip key={action}>
              <TooltipTrigger render={(
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  data-sync={action === 'pull' ? 'pull' : publishing ? 'publish' : 'push'}
                  disabled={disabled}
                  aria-label={`${label} ${group.name}`}
                  onPointerDown={(event) => { event.preventDefault(); event.stopPropagation(); }}
                  onKeyDown={(event) => event.stopPropagation()}
                  onClick={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    void props.onRepositorySync(group, projectName, action, () => recountRepository(group.recent.id));
                  }}
                />
              )}>
                {running === action ? <Spinner data-icon="inline-start" /> : action === 'pull' ? <IconArrowDown data-icon="inline-start" /> : <IconArrowUp data-icon="inline-start" />}
                <span>{publishing ? 'Publish' : count}</span>
              </TooltipTrigger>
              <TooltipContent>{publishing ? 'Publish branch' : `${label} ${count} ${count === 1 ? 'commit' : 'commits'}`} · {checkoutLabel}</TooltipContent>
            </Tooltip>
          );
        })}
      </span>}
      <Kbd className="repo-select-index">{repositoryIndex.get(group.key)}</Kbd>
      </>,
    };
  };
  const githubUrl = props.githubInfo?.isGitHub && props.githubInfo.nameWithOwner ? `https://github.com/${props.githubInfo.nameWithOwner}` : null;
  const repositorySections = [
    ...picker.projectSections.map((section) => ({ id: section.id, label: section.name, projectName: section.name as string | null, repositories: section.repositories })),
    { id: 'unassigned', label: 'Repositories', projectName: null, repositories: picker.unassigned },
  ];
  const repositoryGroups = repositorySections.map((section) => ({
    id: section.id,
    label: section.label,
    items: section.repositories.map((repository) => repositoryItem(repository, section.projectName)),
  }));
  // Pull all takes the rows the search leaves on screen, with the counts known so far: the
  // button shows with the first counts to arrive and its number grows as the rest do.
  const shownRepositories = repositorySections.flatMap((section, index) => section.repositories
    .filter((_, row) => pickerItemMatches(section.label, repositoryGroups[index]!.items[row]!, repositorySearch))
    .map((item) => ({ item, projectName: section.projectName })));
  const pullAllEntries = features.fastForwardPull ? shownRepositories.filter(({ item }) => joinsPullAll(repositorySyncCounts.get(item.recent.id), {
    running: props.repositorySyncOperations.has(item.recent.id),
    unavailable: props.unavailableRepositoryIds.has(item.recent.id),
    openAndBusy: item.recent.id === props.repository.id && Boolean(props.busy),
    previous: pullAllRun?.rows.get(item.recent.id),
  })) : [];
  const pullAllLeftOut = shownRepositories.filter(({ item }) => {
    const counts = repositorySyncCounts.get(item.recent.id);
    return Boolean(counts && counts.behind > 0 && counts.ahead > 0) && !props.repositorySyncOperations.has(item.recent.id) && !props.unavailableRepositoryIds.has(item.recent.id);
  }).map(({ item }) => item.name);
  const repositoryControl = (
      <SearchablePicker
        groups={repositoryGroups}
        searchAction={<>
          {checkProgress && (!pullAllRun || pullAllRun.finished) && <RepositoryCheckProgress progress={checkProgress} compact={pullAllEntries.length > 0} />}
          {features.fastForwardPull && (
            <PullAllControl run={pullAllRun} count={pullAllEntries.length} searching={repositorySearch.trim() !== ''} leftOut={pullAllLeftOut}
              onPull={() => props.onPullAll(pullAllEntries, recountRepository)} onStop={props.onStopPullAll} />
          )}
        </>}
        inline={mobile}
        open={repositorySelectOpen}
        onOpenChange={(open) => { setRepositorySelectOpen(open); if (!open) clearRepositoryNumberShortcut(); }}
        onSearchChange={(query) => { setRepositorySearch(query); clearRepositoryNumberShortcut(); }}
        focusSearch={false}
        value={pendingRepository?.key ?? currentRepositoryKey}
        onValueChange={(key) => { onRecent(picker.repositories.find((group) => group.key === key)?.recent.id ?? null); }}
        label="Select project or repository"
        triggerLabel={pendingRepository ? `Opening ${pendingRepository.name}…` : props.repository.repositoryName}
        icon={props.repositoryLoadPhase ? <Spinner /> : <RepositoryFaviconImage src={favicons.get(currentRepositoryKey)} />}
        triggerHint={`Switch repository (${repoSwitcherKey.toUpperCase()})`}
        shortcut={repoSwitcherKey.toUpperCase()}
        triggerClassName="toolbar-segment toolbar-segment-repository"
        triggerIndicator={<><Kbd aria-hidden="true">{repoSwitcherKey.toUpperCase()}</Kbd><IconChevronDown className="toolbar-segment-chevron" /></>}
        contentClassName="repository-picker"
        align="start"
        placeholder="Search repositories…"
        // The phone sheet has its own buttons for these.
        management={mobile ? undefined : [
          { label: 'Open repository…', icon: <IconPlus />, shortcut: shortcuts.openRepository, onClick: props.onOpen },
          ...(!githubUrl ? [] : [{ label: 'Open on GitHub', icon: <IconBrandGithub />, onClick: () => openOnGitHub(githubUrl) }]),
          { label: 'Manage projects…', onClick: () => setProjectsOpen(true) },
        ]}
      />
  );
  const currentWorktreeName = currentWorktree?.path.split(/[\\/]/).pop() ?? props.repository.name;
  const inLinkedWorktree = currentWorktree?.main === false;
  const worktreeControl = (
      <SearchablePicker
        groups={[{ id: 'worktrees', label: 'Worktrees', items: props.worktrees.map((item) => ({ item, agents: agentsAt(props.worktreeAgents, item.path), createdBy: creatorOf(props.worktreeAgents, item.path) })).map(({ item, agents, createdBy }) => ({
          value: item.path,
          label: item.path.split(/[\\/]/).pop() ?? item.path,
          description: `${item.branch ?? detachedHeadLabel(item.oid, props.branches)}${item.locked ? ' · Locked' : item.prunable ? ' · Prunable' : item.bare ? ' · Bare' : ''}`,
          trailing: <AgentLabel agents={agents} createdBy={createdBy} compact />,
          search: item.path,
          // A locked worktree opens like any other; the lock says why it can't be removed, often a tool's session using it.
          tooltip: `${item.locked && item.locked !== 'locked' ? `${item.path} · Locked: ${item.locked}` : item.path}${agents.length > 0 ? ` · ${listAgents(agents)} working here` : createdBy ? ` · Created by ${createdBy}` : ''}`,
          icon: <IconHierarchy2 />,
          disabled: Boolean(item.prunable || item.bare),
        })) }]}
        value={currentWorktree?.path ?? props.repository.path}
        onValueChange={props.onWorktree}
        inline={mobile}
        {...(mobile ? { onOpenChange: (open: boolean) => { if (!open) closeMobileSheets(); } } : {})}
        label={mobile ? 'Select worktree' : `Select worktree, in ${currentWorktreeName}`}
        // The main worktree has the repository's name beside it already; another one says which it is.
        triggerLabel={inLinkedWorktree ? currentWorktreeName : String(props.worktrees.length)}
        triggerHint={`Worktree: ${currentWorktreeName}${inLinkedWorktree ? ` · ${props.worktrees.length} worktrees` : ''}`}
        triggerIndicator={<span className="hidden" />}
        align="start"
        icon={<IconHierarchy2 />}
        triggerClassName="toolbar-segment toolbar-segment-worktree"
        placeholder="Search worktrees…"
        management={mobile ? undefined : [{ label: 'Manage worktrees…', onClick: () => openRefsManager('worktrees') }]}
        disabled={refsBusy}
      />
  );
  const detachedHead = useMemo(() => describeDetachedHead(props.status, props.branches), [props.status, props.branches]);
  const checkout = detachedHead?.label ?? props.status?.branch ?? 'Detached HEAD';
  const branchControl = (
      <BranchCombobox
        branches={props.branches}
        currentLabel={checkout}
        detached={detachedHead}
        disabled={refsBusy || props.unconfirmed === true}
        readOnly={props.status?.readOnly}
        sheet={mobile ? { onClose: closeMobileSheets } : undefined}
        worktrees={{ items: props.worktrees, agents: props.worktreeAgents, onSelect: props.onWorktree, onManage: () => openRefsManager('worktrees') }}
        onBranch={props.onBranch}
        onManage={() => openRefsManager('branches')}
      />
  );
  const mobileContext: MobileContext | null = repositorySelectOpen ? 'repository' : branchSheetOpen ? 'branch' : null;
  return (
    <>
    {mobile ? <MobileToolbar props={props} branchCleanUp={branchCleanUp} onBranchCleanUp={startCleanUp} repositoryControl={repositoryControl} worktreeControl={worktreeControl} branchControl={branchControl} pendingRepositoryName={pendingRepository?.name ?? null} loadIndicator={loadIndicator} 
      repositoryIcon={<RepositoryFaviconImage src={favicons.get(pendingRepository?.key ?? currentRepositoryKey)} />} context={mobileContext} onContext={(context) => { setRepositorySelectOpen(context === 'repository'); setBranchSheetOpen(context === 'branch'); }}
      onManageProjects={() => setProjectsOpen(true)} onManageRefs={openRefsManager} syncBusy={currentRepositorySyncBusy} /> : <header className="toolbar">
      <div className="toolbar-brand" aria-label={appDisplayName}>
        <OpenTigMark />
        <AppName />
      </div>
      <span className="toolbar-brand-divider" aria-hidden="true" />
      <div className="toolbar-crumbs">
        {/* One box says where you are, each part with its own menu. */}
        <div className="toolbar-context">
        {repositoryControl}
        {props.worktrees.length > 1 && worktreeControl}
        {branchControl}
        {props.branchPullRequest && (
          <BranchPullRequestMenu repositoryId={props.repository.id} key={props.branchPullRequest.url} pullRequest={props.branchPullRequest} onOpenPullRequest={props.onOpenPullRequest}
            newCommits={props.branchPullRequestNewCommits} cleanUp={branchCleanUp} onCleanUp={startCleanUp} onCreatePullRequest={props.onCreatePullRequest} />
        )}
        </div>
        {props.upstreamMismatch && (
          <span className="toolbar-upstream-chip"><span className="sr-only">Tracks </span><span aria-hidden="true">→ </span>{props.upstreamMismatch.remote}/{props.upstreamMismatch.branch}</span>
        )}
      </div>
      <div className="toolbar-spacer" />
      {props.status && (props.status.behind > 0 || props.busy === 'pull') && (
        <Tooltip>
          <TooltipTrigger render={<Button variant="ghost" size="sm" data-sync="pull" focusableWhenDisabled disabled={Boolean(props.busy) || currentRepositorySyncBusy} onClick={props.onPull} aria-label={`Pull ${props.status.behind} commits`} />}>
            {props.busy === 'pull' ? <Spinner data-icon="inline-start" /> : <IconArrowDown data-icon="inline-start" />}
            {props.status.behind > 0 && <span>{props.status.behind}</span>}
          </TooltipTrigger>
          <TooltipContent>{props.busy === 'pull' ? 'Pulling changes…' : `Pull ${props.status.behind} ${props.status.behind === 1 ? 'commit' : 'commits'}`}</TooltipContent>
        </Tooltip>
      )}
      {props.status && (publishBranch || props.status.unborn || props.status.ahead > 0 || props.busy === 'push') && (
        <Tooltip>
          <TooltipTrigger render={<Button variant="ghost" size="sm" data-sync={publishBranch || props.status.unborn ? 'publish' : 'push'} focusableWhenDisabled disabled={Boolean(props.busy) || currentRepositorySyncBusy || props.status.readOnly || props.status.unborn || props.status.detached} onClick={props.onPush} aria-label={publishBranch || props.status.unborn ? 'Publish branch' : `Push ${props.status.ahead} commits`} />}>
            {props.busy === 'push' ? <Spinner data-icon="inline-start" /> : <IconArrowUp data-icon="inline-start" />}
            {publishBranch || props.status.unborn ? <span>Publish</span> : props.status.ahead > 0 && <span>{props.status.ahead}</span>}
          </TooltipTrigger>
          <TooltipContent>{props.status.unborn ? 'Create the first commit before publishing this branch' : props.busy === 'push' ? 'Pushing…' : publishBranch ? 'Publish branch and set upstream' : `Push ${props.status.ahead} ${props.status.ahead === 1 ? 'commit' : 'commits'}`}</TooltipContent>
        </Tooltip>
      )}
      <div className="toolbar-history" role="group" aria-label="Navigation history">
        <TrailButton direction="back" enabled={props.canGoBack} keys={navigation.back} keysAria={navigation.backAria} onStep={props.onBack} listSteps={props.listTrailSteps} onGo={props.onGo}><IconChevronLeft /></TrailButton>
        <TrailButton direction="forward" enabled={props.canGoForward} keys={navigation.forward} keysAria={navigation.forwardAria} onStep={props.onForward} listSteps={props.listTrailSteps} onGo={props.onGo}><IconChevronRight /></TrailButton>
      </div>
      <span className="toolbar-history-divider" aria-hidden="true" />
      {props.canOpenFolder && (
        <Tooltip>
          <TooltipTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Open in File Explorer" onClick={props.onOpenFolder} />}><IconFolderOpen /></TooltipTrigger>
          <TooltipContent>Open in File Explorer</TooltipContent>
        </Tooltip>
      )}
      <Tooltip><TooltipTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Refresh" onClick={props.onRefresh} disabled={Boolean(props.busy) || currentRepositorySyncBusy} />}><RefreshIcon turning={props.busy === 'refresh' || props.githubRefreshing === true} /></TooltipTrigger><TooltipContent>Refresh (Ctrl+R)</TooltipContent></Tooltip>
      <DesktopUpdateIndicator />
      {props.remoteProblem && <RemoteAccessIndicator problem={props.remoteProblem.access} message={props.remoteProblem.message} onAction={props.onRemoteAccessAction} />}
      <Tooltip>
        <TooltipTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Settings" onClick={() => props.onSettingsOpen(true)} />}><IconSettings /></TooltipTrigger>
        <TooltipContent>Settings</TooltipContent>
      </Tooltip>
      {loadIndicator}
    </header>}
      {projectsOpen && (
        <Suspense fallback={null}>
          <RepositoryProjectsDialog open={projectsOpen} onOpenChange={setProjectsOpen} projects={props.repositoryProjects} repositories={picker.repositories} onOrganizationChange={props.onOrganizationChange} onForgetRepository={props.onForgetRepository} onRelocateRepository={props.onRelocateRepository} />
        </Suspense>
      )}
      {refsOpen && (
        <Suspense fallback={null}>
          <LocalRefsDialog
            open={refsOpen}
            tab={refsTab}
            focus={refsFocus}
            repositoryId={props.repository.id}
            worktreeAgents={props.worktreeAgents}
            onOpenChange={setRefsOpen}
            onTabChange={setRefsTab}
            onOpenWorktree={(path) => { setRefsOpen(false); props.onWorktree(path); }}
            onMutated={(recentRepositories) => props.onRefsManaged(recentRepositories, props.repository.commonDir)}
            onBusyChange={setRefsBusy}
          />
        </Suspense>
      )}
      {props.settingsOpen && (
        <Suspense fallback={null}>
          <SettingsDialog
            onOnboarding={props.onOnboarding}
            repository={props.repository}
            preferences={props.preferences}
            onPreference={props.onPreference}
            open={props.settingsOpen}
            onOpenChange={props.onSettingsOpen}
            section={props.settingsSection}
            onSectionChange={props.onSettingsSection}
          />
        </Suspense>
      )}
    </>
  );
});
