import { formatDate, formatDateTime } from '@shared/date-format';
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  IconAlertTriangle, IconCheck, IconCopy, IconExternalLink, IconGitBranch,
  IconLink, IconRefresh, IconSearch, IconX,
} from '@tabler/icons-react';
import type { PullRequestSummary, RecentRepository, WorktreeRepairResult } from '../../../shared/contracts';
import type { BranchDetails, LocalRefsSnapshot, RemoteBranchDetails, WorktreeAgents, WorktreeDetails, WorktreeRemovalState } from '../../../shared/git-types';
import { StatusWord } from '@/components/StatusWord';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogClose, DialogPopup, DialogTitle } from '@/components/ui/dialog';
import { ShimmeringText } from '@/components/ui/shimmering-text';
import { opentig } from '@/lib/opentig-api';
import { UNCONFIRMED_RESULT_MESSAGE, isUnconfirmedResult } from '@/lib/websocket-transport';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import {
  agentsAt, creatorOf, samePath, branchBadges, branchDeleteEligibility, branchDetailBadges, branchKey, brokenLinkExplanation, filterBranches, filterWorktrees, unreachableHeadNote,
  localChangeSummary, mergedPullRequestTip, nextSelectionKey, removingWorktreeBadges, worktreeBadges, worktreeKey, worktreeName, worktreeRemoveEligibility,
  normalizeWorktreePath, type LocalRefsFocus, type LocalRefsTab, type RefBadge,
} from './local-refs-model';
import { openOnGitHub } from '@/features/pulls/gh-utils';
import { queryKeys } from '@/lib/query-client';
import { writeClipboardText } from '@/lib/browser-capabilities';
import { SearchablePicker } from '@/components/SearchablePicker';
import { RemoteBranchDetailPanel } from './RemoteBranchDetailPanel';
import { AgentLabel } from './AgentLabel';
import { Spinner } from '@/components/ui/spinner';
import { detachedHeadLabel, shortCommitId } from './detached-head';
import { useServerFeatures } from '@/lib/server-features';

const DISMISSED_NOTICES_KEY = 'opentig.dismissedWorktreeRemovalNotices';

function readDismissedNotices(): ReadonlySet<string> {
  try { return new Set(JSON.parse(sessionStorage.getItem(DISMISSED_NOTICES_KEY) ?? '[]') as string[]); }
  catch { return new Set(); }
}

interface LocalRefsDialogProps {
  open: boolean;
  tab: LocalRefsTab;
  /** Opens on this branch or worktree, as when cleaning up a merged branch. A focused worktree starts with its branch marked for deletion too. */
  focus?: LocalRefsFocus | undefined;
  repositoryId: string;
  /** True while a destructive manager operation is pending anywhere in the app. */
  onOpenChange(open: boolean): void;
  onTabChange(tab: LocalRefsTab): void;
  /** Worktrees in which coding agents work, or that one made. */
  worktreeAgents?: readonly WorktreeAgents[] | undefined;
  /** Reuses the toolbar's existing worktree switching flow. */
  onOpenWorktree(path: string): void;
  /** Called after any successful mutation so the app can refresh in the background. */
  onMutated(recentRepositories: RecentRepository[] | null): void;
  onBusyChange(busy: boolean): void;
}

export function LocalRefsDialog(props: LocalRefsDialogProps) {
  const { open, tab, repositoryId, onMutated, onBusyChange } = props;
  const queryClient = useQueryClient();
  const [query, setQuery] = useState('');
  const [branchScope, setBranchScope] = useState<'all' | 'local' | 'remote'>('all');
  const [remoteFilter, setRemoteFilter] = useState('');
  const [mobileDetail, setMobileDetail] = useState(false);
  const [selectedBranch, setSelectedBranch] = useState<string | null>(props.focus?.branch ?? null);
  const [selectedWorktree, setSelectedWorktree] = useState<string | null>(props.focus?.worktree ? normalizeWorktreePath(props.focus.worktree) : null);
  // On a phone the focused item opens straight on its details.
  const focusPending = useRef(Boolean(props.focus?.branch || props.focus?.worktree));
  const [confirming, setConfirming] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  // The worktree whose link is being repaired, and the one whose link was just repaired, until another one is selected.
  const [repairingPath, setRepairingPath] = useState<string | null>(null);
  const [repairedPath, setRepairedPath] = useState<string | null>(null);
  // After a repair, focus belongs on what the worktree now offers until the user moves it.
  const repairFocus = useRef(false);
  // Read out by screen readers: the button that started a repair is gone once it succeeds.
  const [announcement, setAnnouncement] = useState('');
  // Removals this window started, shown until the server's snapshot takes over.
  const [startedRemovals, setStartedRemovals] = useState<ReadonlySet<string>>(new Set());
  // Kept for the session, so a dismissed notice doesn't return while the server still holds it.
  const [dismissedNotices, setDismissedNotices] = useState(readDismissedNotices);
  // The previous ordering, so a deleted row hands its place to a neighbour.
  const snapshotRef = useRef<LocalRefsSnapshot | null>(null);

  useEffect(() => { setMobileDetail(focusPending.current); focusPending.current = false; }, [open, repositoryId]);

  const snapshotQuery = useQuery({
    queryKey: queryKeys.localRefs(repositoryId),
    queryFn: () => opentig.refs.localRefsSnapshot(repositoryId),
    enabled: open,
    // A removal can outlive its request, so follow it here rather than through the request's result.
    refetchInterval: (query) => startedRemovals.size > 0 || query.state.data?.worktreeRemovals?.some((removal) => removal.state === 'running') ? 2_000 : false,
  });
  const snapshot = snapshotQuery.data ?? null;
  const removingPaths = useMemo(() => new Set([
    ...startedRemovals,
    ...(snapshot?.worktreeRemovals ?? []).filter((removal) => removal.state === 'running').map((removal) => removal.path),
  ]), [snapshot, startedRemovals]);
  const removalNotices = (snapshot?.worktreeRemovals ?? []).filter((removal) => removal.state !== 'running' && !dismissedNotices.has(removalNoticeKey(removal)));
  const loading = snapshotQuery.isFetching;
  const error = snapshotQuery.error ? messageOf(snapshotQuery.error) : null;

  const branches = useMemo(() => filterBranches(snapshot?.branches ?? [], query).filter(item =>
    (branchScope === 'all' || item.remote === (branchScope === 'remote'))
    && (!item.remote || !remoteFilter || item.remoteName === remoteFilter)), [snapshot, query, branchScope, remoteFilter]);
  const branchGroups = useMemo(() => {
    const names = [...new Set(branches.filter(item => item.remote).map(item => item.remoteName ?? 'Unmapped references'))];
    return [{ label: 'Local', branches: branches.filter(item => !item.remote) },
      ...names.map(name => ({ label: name, branches: branches.filter(item => item.remote && (item.remoteName ?? 'Unmapped references') === name) }))]
      .filter(group => group.branches.length > 0);
  }, [branches]);
  const worktrees = useMemo(() => filterWorktrees(snapshot?.worktrees ?? [], query), [snapshot, query]);
  const branch = branches.find((item) => branchKey(item) === selectedBranch) ?? null;
  const worktree = worktrees.find((item) => worktreeKey(item) === selectedWorktree) ?? null;
  const branchDetailsQuery = useQuery({
    queryKey: queryKeys.branchDetails(repositoryId, branch?.fullName ?? ''),
    queryFn: () => opentig.refs.branchDetails({ repositoryId, fullName: branch!.fullName }),
    enabled: open && tab === 'branches' && branch !== null && !branch.remote,
  });
  const branchDetails = branchDetailsQuery.data ?? null;
  const remoteDetailsQuery = useQuery({
    queryKey: queryKeys.remoteBranchDetails(repositoryId, branch?.fullName ?? ''),
    queryFn: () => opentig.refs.remoteBranchDetails({ repositoryId, fullName: branch!.fullName }),
    enabled: open && tab === 'branches' && branch?.remote === true,
    staleTime: 30_000,
  });
  const remoteDetails = remoteDetailsQuery.data ?? null;
  const pullBranchName = branch?.remote ? remoteDetails?.branchName : branchDetails?.name;
  const branchPullRequestQuery = useQuery({
    queryKey: queryKeys.branchPullRequest(repositoryId, pullBranchName ?? ''),
    queryFn: () => opentig.github.findPullRequestForBranch(repositoryId, pullBranchName!),
    enabled: open && tab === 'branches' && Boolean(pullBranchName) && (branch?.remote
      ? remoteDetails?.remote === 'origin' : branchDetails !== null && (branchDetails.deletion === 'unknown' || branchDetails.deletion === 'unmerged')),
  });
  const branchPullRequest = branch?.remote && remoteDetails?.remote !== 'origin' ? null : branchPullRequestQuery.data ?? null;
  const worktreeDetailsQuery = useQuery({
    queryKey: queryKeys.worktreeDetails(repositoryId, worktree?.path ?? ''),
    queryFn: () => opentig.refs.worktreeDetails({ repositoryId, path: worktree!.path }),
    enabled: open && tab === 'worktrees' && worktree !== null,
  });
  const worktreeDetails = worktreeDetailsQuery.data ?? null;
  const activeDetailsQuery = tab === 'branches' ? branch?.remote ? remoteDetailsQuery : branchDetailsQuery : worktreeDetailsQuery;
  const detailsLoading = activeDetailsQuery.isFetching;
  const detailsError = activeDetailsQuery.error ? messageOf(activeDetailsQuery.error) : null;

  const load = useCallback(async () => {
    await snapshotQuery.refetch();
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['repository', repositoryId, 'branch-details'] }),
      queryClient.invalidateQueries({ queryKey: ['repository', repositoryId, 'remote-branch-details'] }),
      queryClient.invalidateQueries({ queryKey: ['repository', repositoryId, 'worktree-details'] }),
      queryClient.invalidateQueries({ queryKey: ['repository', repositoryId, 'branch-pull-request'] }),
    ]);
  }, [queryClient, repositoryId, snapshotQuery]);

  useEffect(() => {
    if (!snapshot) return;
    const previous = snapshotRef.current;
    snapshotRef.current = snapshot;
    setSelectedBranch((selected) => nextSelectionKey(branches.map(branchKey), (previous?.branches ?? []).map(branchKey), selected));
    setSelectedWorktree((selected) => nextSelectionKey(snapshot.worktrees.map(worktreeKey), (previous?.worktrees ?? []).map(worktreeKey), selected));
  }, [snapshot, branches]);

  useEffect(() => {
    if (open) return;
    setQuery('');
    setBranchScope('all');
    setRemoteFilter('');
    setConfirming(null);
    setActionError(null);
    setCopied(false);
    setRepairedPath(null);
    repairFocus.current = false;
    setAnnouncement('');
  }, [open]);

  useEffect(() => {
    setConfirming(null);
    setActionError(null);
    setCopied(false);
    setRepairedPath(null);
    repairFocus.current = false;
    setAnnouncement('');
  }, [tab, selectedBranch, selectedWorktree]);

  const run = async (operation: string, action: () => Promise<boolean>) => {
    setBusy(operation);
    onBusyChange(true);
    setActionError(null);
    try {
      if (await action()) setConfirming(null);
    } catch (reason) {
      setActionError(actionFailure(reason));
      void load().catch(() => undefined);
    } finally {
      setBusy(null);
      onBusyChange(false);
    }
  };

  const deleteBranch = (target: BranchDetails, force: boolean) => run('delete-branch', async () => {
    const result = await opentig.refs.deleteBranch({ repositoryId, fullName: target.fullName, expectedOid: target.oid, force });
    if (result.status !== 'deleted') {
      setActionError(branchFailure(result.status));
      await load();
      return false;
    }
    onMutated(null);
    await load();
    return true;
  });

  const deleteRemoteBranch = (target: RemoteBranchDetails) => run('delete-remote-branch', async () => {
    const result = await opentig.refs.deleteRemoteBranch({ repositoryId, fullName: target.fullName, expectedOid: target.oid, destinationId: target.destinationId });
    if (result.status !== 'deleted') {
      setActionError(result.status === 'rejected' ? result.message : remoteBranchFailure(result.status));
      await load();
      return false;
    }
    const fetched = await opentig.refs.fetchBranches(repositoryId);
    onMutated(null);
    await load();
    if (fetched.status === 'failed') setActionError('The remote branch was deleted, but fetching failed. Fetch again to update the list.');
    return true;
  });

  const createTrackingBranch = (target: RemoteBranchDetails, localName: string) => run('create-tracking-branch', async () => {
    const result = await opentig.refs.createTrackingBranch({ repositoryId, fullName: target.fullName, expectedOid: target.oid, localName });
    if (result.status !== 'created') {
      setActionError(result.status === 'exists' ? 'That local branch already exists. Choose another name.' : remoteBranchFailure(result.status));
      await load();
      return false;
    }
    onMutated(null);
    await load();
    setQuery(''); setBranchScope('local'); setRemoteFilter(''); setSelectedBranch(result.fullName);
    return true;
  });

  const fetchBranches = () => run('fetch-branches', async () => {
    const result = await opentig.refs.fetchBranches(repositoryId);
    onMutated(null);
    await load();
    if (result.status === 'failed') setActionError(result.message);
    return result.status === 'success';
  });

  // Deleting a large folder can take minutes, so this doesn't lock the dialog: the
  // server finishes the removal and reports it even if this window closes.
  const removeWorktree = async (target: WorktreeDetails, force: boolean, deleteBranch: boolean, cleanupOnly: boolean) => {
    setActionError(null);
    setConfirming(null);
    setStartedRemovals((current) => new Set(current).add(target.path));
    try {
      const result = await opentig.refs.removeWorktree({ repositoryId, path: target.path, expectedOid: target.oid, force, deleteBranch, ...(cleanupOnly ? { cleanupOnly } : {}) });
      if (result.status === 'removed' || result.status === 'partial') onMutated(result.recentRepositories);
      else setActionError(`${worktreeName(target.path)}: ${worktreeFailure(result.status)}`);
    } catch (reason) {
      // When the server still knows about this removal, its notice or running state says more.
      const { data } = await snapshotQuery.refetch();
      if (!data?.worktreeRemovals?.some((removal) => removal.path === target.path)) setActionError(`${worktreeName(target.path)}: ${actionFailure(reason)}`);
    } finally {
      setStartedRemovals((current) => {
        const remaining = new Set(current);
        remaining.delete(target.path);
        return remaining;
      });
      void load().catch(() => undefined);
    }
  };

  // Repairing deletes nothing, so it asks no confirmation; reading the worktree again shows its real state.
  const repairWorktree = (target: WorktreeDetails) => {
    setRepairingPath(target.path);
    setAnnouncement('');
    return run('repair-worktree', async () => {
      try {
        const result = await opentig.refs.repairWorktree({ repositoryId, path: target.path });
        await load();
        // Only a repair made here is reported; one made elsewhere just shows the worktree as it is now.
        if (result.status === 'repaired') {
          repairFocus.current = true;
          setRepairedPath(target.path);
          setAnnouncement('Link repaired.');
        }
        if (result.status === 'repaired' || result.status === 'not-broken') {
          onMutated(null);
          return true;
        }
        const message = repairFailure(result);
        setActionError(message);
        setAnnouncement(message);
        return false;
      } finally {
        setRepairingPath(null);
      }
    });
  };

  const dismissNotice = (removal: WorktreeRemovalState) => {
    const dismissed = new Set(dismissedNotices).add(removalNoticeKey(removal));
    setDismissedNotices(dismissed);
    try { sessionStorage.setItem(DISMISSED_NOTICES_KEY, JSON.stringify([...dismissed])); }
    catch { /* It stays dismissed until the dialog closes. */ }
  };

  const copyPath = async (value: string) => {
    try {
      await writeClipboardText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch (reason) {
      setActionError(messageOf(reason));
    }
  };

  const detailPanelShowsError = !detailsLoading && !detailsError
    && (tab === 'worktrees' ? Boolean(worktreeDetails && worktree) : Boolean(branchDetails && branch && !branch.remote));
  const counts = { branches: snapshot?.branches.length ?? 0, worktrees: snapshot?.worktrees.length ?? 0 };
  const listEmpty = tab === 'branches' ? branches.length === 0 : worktrees.length === 0;

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!busy) props.onOpenChange(next); }}>
      <DialogPopup className="local-refs-dialog">
        <p className="sr-only" role="status" aria-live="polite">{announcement}</p>
        <header className="local-refs-header">
          <DialogTitle>Branches and worktrees</DialogTitle>
          <DialogClose render={<Button variant="ghost" size="icon-sm" aria-label="Close the refs manager" disabled={Boolean(busy)} />}><IconX /></DialogClose>
        </header>

        <div className="local-refs-toolbar">
          <div className="tab-list local-refs-tabs" role="tablist" aria-label="Branches and worktrees">
            {(['branches', 'worktrees'] as const).map((value) => (
              <button
                key={value}
                type="button"
                role="tab"
                id={`local-refs-tab-${value}`}
                aria-selected={tab === value}
                aria-controls={`local-refs-panel-${value}`}
                disabled={Boolean(busy)}
                onClick={() => { props.onTabChange(value); setMobileDetail(false); }}
              >
                <span>{value === 'branches' ? 'Branches' : 'Worktrees'}</span>
                <small className="plain-count">{counts[value]}</small>
              </button>
            ))}
          </div>
          <div className="search-input local-refs-search">
            <IconSearch aria-hidden="true" />
            <label className="sr-only" htmlFor="local-refs-search-input">Search {tab}</label>
            <input
              id="local-refs-search-input"
              value={query}
              disabled={Boolean(busy)}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={tab === 'branches' ? 'Search branches…' : 'Search worktrees…'}
              autoComplete="off"
              spellCheck={false}
            />
            {query && (
              <Button variant="ghost" size="icon-xs" aria-label="Clear search" disabled={Boolean(busy)} onClick={() => setQuery('')}><IconX /></Button>
            )}
          </div>
          <Tooltip><TooltipTrigger render={<Button variant="ghost" size="sm" onClick={() => tab === 'branches' ? void fetchBranches() : void load()} disabled={loading || Boolean(busy)} />}>
            {loading || busy === 'fetch-branches' ? <Spinner /> : <IconRefresh />} {tab === 'branches' ? 'Fetch' : 'Refresh'}
          </TooltipTrigger><TooltipContent>{tab === 'branches' ? 'Fetch branches from all remotes and remove obsolete remote references' : 'Refresh local worktrees'}</TooltipContent></Tooltip>
        </div>

        {tab === 'branches' && <div className="local-refs-branch-filters">
          <div className="plain-options" role="group" aria-label="Branch scope">
            {(['all', 'local', 'remote'] as const).map(scope => <button key={scope} type="button" className="plain-option" aria-pressed={branchScope === scope} disabled={Boolean(busy)} onClick={() => { setBranchScope(scope); setMobileDetail(false); }}>{scope === 'all' ? 'All' : scope === 'local' ? 'Local' : 'Remote'}</button>)}
          </div>
          {branchScope !== 'local' && <SearchablePicker label="Filter by remote" placeholder="Search remotes…" value={remoteFilter} triggerLabel={remoteFilter || 'All remotes'} triggerClassName="plain-select" onValueChange={(value) => { setRemoteFilter(value); setMobileDetail(false); }} disabled={Boolean(busy)}
            groups={[{ id: 'remotes', label: 'Remotes', items: [{ value: '', label: 'All remotes', pinned: true }, ...(snapshot?.remotes ?? []).map(name => ({ value: name, label: name }))] }]} />}
          <small>Remote refs reflect the last fetch.</small>
        </div>}

        {(error || (actionError && !detailPanelShowsError)) && <div className="local-refs-error" role="alert"><span>{error ?? actionError}</span></div>}
        {removalNotices.length > 0 && <div className="local-refs-removal-notices">{removalNotices.map((removal) => (
          <div className="local-refs-error local-refs-removal-notice" role="alert" key={removal.path}>
            <span className="local-refs-selectable">{removal.message}</span>
            <Button variant="ghost" size="sm" onClick={() => void copyPath(removal.path)}><IconCopy /> Copy path</Button>
            <Button variant="ghost" size="sm" onClick={() => dismissNotice(removal)}>Dismiss</Button>
          </div>
        ))}</div>}

        {mobileDetail && <button type="button" className="local-refs-mobile-back" onClick={() => setMobileDetail(false)}>← Back to {tab}</button>}
        <div
          key={tab}
          className="local-refs-body"
          data-mobile-detail={mobileDetail}
          role="tabpanel"
          id={`local-refs-panel-${tab}`}
          aria-labelledby={`local-refs-tab-${tab}`}
        >
          <div className="local-refs-list" role="listbox" aria-label={tab === 'branches' ? 'Branches' : 'Worktrees'} tabIndex={-1}>
            {loading && !snapshot && <p className="local-refs-placeholder"><Spinner /><ShimmeringText text="Reading the repository…" /></p>}
            {!loading && listEmpty && (
              <p className="local-refs-placeholder">{query || remoteFilter ? 'No matches for these filters.' : `This repository has no ${tab === 'branches' ? `${branchScope === 'all' ? '' : `${branchScope} `}branches` : 'worktrees'}.`}</p>
            )}
            {tab === 'branches' && branchGroups.map(group => <div className="local-refs-branch-group" role="group" aria-label={group.label} key={group.label}>
              <div className="local-refs-group-heading"><span>{group.label}</span><small className="plain-count">{group.branches.length}</small></div>
              {group.branches.map((item) => (
                <button
                  key={branchKey(item)}
                  type="button"
                  role="option"
                  aria-selected={branchKey(item) === selectedBranch}
                  className="local-refs-row"
                  disabled={Boolean(busy)}
                  onClick={() => { setSelectedBranch(branchKey(item)); setMobileDetail(true); }}
                >
                  <span className="local-refs-row-head">
                    <strong>{item.remoteBranchName ?? item.name}</strong>
                    <RefStates states={branchBadges(item)} />
                  </span>
                  <small className="local-refs-row-meta">
                    <code>{item.shortOid}</code>
                    {item.subject && <span>{item.subject}</span>}
                    {item.date && <time dateTime={item.date}>{formatDate(item.date)}</time>}
                  </small>
                </button>
            ))}</div>)}
            {tab === 'worktrees' && worktrees.map((item) => (
                <button
                  key={worktreeKey(item)}
                  type="button"
                  role="option"
                  aria-selected={worktreeKey(item) === selectedWorktree}
                  className="local-refs-row"
                  disabled={Boolean(busy)}
                  onClick={() => { setSelectedWorktree(worktreeKey(item)); setMobileDetail(true); }}
                >
                  <span className="local-refs-row-head">
                    <strong>{worktreeName(item.path)}</strong>
                    <RefStates states={removingPaths.has(item.path) ? removingWorktreeBadges() : worktreeBadges(item)} />
                    <AgentLabel agents={agentsAt(props.worktreeAgents, item.path)} createdBy={creatorOf(props.worktreeAgents, item.path)} compact />
                  </span>
                  <small className="local-refs-row-meta">
                    <span className="local-refs-row-branch">{item.branch ?? detachedHeadLabel(item.oid, snapshot?.branches ?? [])}</span>
                    <span>{item.path}</span>
                  </small>
                </button>
            ))}
          </div>

          <div className="local-refs-detail">
            {detailsError && <div className="local-refs-error" role="alert"><span>{detailsError}</span></div>}
            {detailsLoading && <p className="local-refs-placeholder"><Spinner /><ShimmeringText text="Loading details…" /></p>}
            {!detailsLoading && !detailsError && tab === 'branches' && remoteDetails && branch?.remote && <RemoteBranchDetailPanel
              details={remoteDetails} pullRequest={branchPullRequest} anyBusy={Boolean(busy)} deleting={busy === 'delete-remote-branch'} creating={busy === 'create-tracking-branch'}
              confirming={confirming === 'delete-remote-branch'} onConfirm={() => setConfirming('delete-remote-branch')} onCancel={() => setConfirming(null)}
              onDelete={() => void deleteRemoteBranch(remoteDetails)} onCreate={(name) => void createTrackingBranch(remoteDetails, name)}
              onFetch={() => void fetchBranches()} fetching={busy === 'fetch-branches'}
              onShowLocal={(fullName) => { setQuery(''); setBranchScope('local'); setRemoteFilter(''); setSelectedBranch(fullName); }} />}
            {!detailsLoading && !detailsError && tab === 'branches' && branchDetails && branch && !branch.remote && (
              <BranchDetailPanel
                details={branchDetails}
                pullRequest={branchPullRequest}
                busy={busy === 'delete-branch'}
                anyBusy={Boolean(busy)}
                confirming={confirming === 'delete-branch'}
                actionError={actionError}
                onConfirm={() => setConfirming('delete-branch')}
                onCancel={() => setConfirming(null)}
                onDelete={(force) => void deleteBranch(branchDetails, force)}
              />
            )}
            {!detailsLoading && !detailsError && tab === 'worktrees' && worktreeDetails && worktree && (
              <WorktreeDetailPanel
                details={worktreeDetails}
                shortOid={worktreeDetails.oid ? shortCommitId(worktreeDetails.oid, snapshot?.branches ?? [], worktreeDetails.lastCommit?.shortOid) : null}
                agents={agentsAt(props.worktreeAgents, worktreeDetails.path)}
                createdBy={creatorOf(props.worktreeAgents, worktreeDetails.path)}
                deleteBranchByDefault={Boolean(props.focus?.worktree && samePath(props.focus.worktree, worktreeDetails.path))}
                removing={removingPaths.has(worktreeDetails.path)}
                repairing={repairingPath !== null && samePath(repairingPath, worktreeDetails.path)}
                repaired={repairedPath !== null && samePath(repairedPath, worktreeDetails.path) && worktreeDetails.available && !worktreeDetails.brokenLink && !worktreeDetails.prunable}
                anyBusy={Boolean(busy)}
                focusWanted={repairFocus}
                confirming={confirming === 'remove-worktree'}
                actionError={actionError}
                copied={copied}
                onConfirm={() => setConfirming('remove-worktree')}
                onCancel={() => setConfirming(null)}
                onRemove={(force, deleteBranch, cleanupOnly) => void removeWorktree(worktreeDetails, force, deleteBranch, cleanupOnly)}
                onRepair={() => void repairWorktree(worktreeDetails)}
                onCopyPath={() => void copyPath(worktreeDetails.path)}
                onOpen={() => props.onOpenWorktree(worktreeDetails.path)}
                onShowBranch={() => {
                  if (!worktreeDetails.branch) return;
                  setSelectedBranch(`refs/heads/${worktreeDetails.branch}`);
                  setQuery(''); setBranchScope('local'); setRemoteFilter('');
                  props.onTabChange('branches');
                }}
              />
            )}
            {!detailsLoading && !detailsError && !branch && !worktree && (
              <p className="local-refs-placeholder">Select a {tab === 'branches' ? 'branch' : 'worktree'} to see its details.</p>
            )}
          </div>
        </div>

        <footer className="local-refs-footer">
          <small>Deleting a remote branch keeps local branches and worktrees. Removing a worktree deletes its branch only when explicitly selected.</small>
          <DialogClose render={<Button size="sm" disabled={Boolean(busy)} />}>Done</DialogClose>
        </footer>
      </DialogPopup>
    </Dialog>
  );
}

function BranchDetailPanel({ details, pullRequest, busy, anyBusy, confirming, actionError, onConfirm, onCancel, onDelete }: {
  details: BranchDetails; pullRequest: PullRequestSummary | null; busy: boolean; anyBusy: boolean; confirming: boolean; actionError: string | null;
  onConfirm(): void; onCancel(): void; onDelete(force: boolean): void;
}) {
  const eligibility = branchDeleteEligibility(details, pullRequest);
  const mergedTip = mergedPullRequestTip(details, pullRequest);
  const force = eligibility.forceAllowed === true;
  const deletionAllowed = eligibility.allowed || force;
  return (
    <>
      <div className="local-refs-detail-head">
        <h3><Tooltip><TooltipTrigger render={<span />}>{details.name}</TooltipTrigger><TooltipContent>{details.name}</TooltipContent></Tooltip></h3>
        <RefStates states={branchDetailBadges(details)} />
      </div>
      <dl className="local-refs-facts">
        <Fact label="Full ref"><code className="local-refs-selectable">{details.fullName}</code></Fact>
        <Fact label="Tip"><code>{details.shortOid}</code> {details.subject}</Fact>
        <Fact label="Author">{details.author || '—'}</Fact>
        <Fact label="Last commit">{details.date ? formatDateTime(details.date) : '—'}</Fact>
        <Fact label="Upstream">{details.upstream ? `${details.upstream} · ↑${details.ahead} ↓${details.behind}` : 'Not configured'}</Fact>
        <Fact label="Compared with">{details.comparisonBase ?? 'Not compared'}</Fact>
        {pullRequest && (
          <Fact label="GitHub PR">
            <button type="button" className="local-refs-pr-link" onClick={() => openOnGitHub(pullRequest.url)}>
              #{pullRequest.number} · {pullRequest.state === 'MERGED' ? `Merged into ${pullRequest.baseRefName}` : pullRequest.state === 'OPEN' ? 'Open' : 'Closed'} <IconExternalLink aria-hidden="true" />
            </button>
          </Fact>
        )}
      </dl>
      <DestructiveSection
        reason={eligibility.reason}
        actionError={actionError}
        confirming={confirming}
        busy={busy}
        anyBusy={anyBusy}
        actionLabel={force ? 'Force delete branch' : 'Delete branch'}
        confirmLabel={busy ? 'Deleting…' : force ? 'Permanently delete' : 'Delete branch'}
        allowed={deletionAllowed}
        confirmation={force
          ? <>Force-delete the local branch <strong>{details.name}</strong>? This keeps any remote branch and pull request, but commits found only on this local branch may become inaccessible. {pullRequest?.state === 'MERGED' ? <>GitHub reports PR <strong>#{pullRequest.number}</strong> as merged into <strong>{pullRequest.baseRefName}</strong>{mergedTip === 'same' ? <> with exactly this tip.</> : mergedTip === 'different' ? <>, but this branch’s tip is not the merged head.</> : <>, although local Git cannot verify the ancestry.</>}</> : null}</>
          : <>Delete the local branch <strong>{details.name}</strong>? This removes only the local branch, keeping every worktree and any remote copy. Git confirmed it is fully merged into <strong>{details.comparisonBase}</strong>.</>}
        onConfirm={onConfirm}
        onCancel={onCancel}
        onAct={() => onDelete(force)}
      />
    </>
  );
}

function WorktreeDetailPanel({ details, shortOid, agents, createdBy, deleteBranchByDefault, removing, repairing, repaired, anyBusy, focusWanted, confirming, actionError, copied, onConfirm, onCancel, onRemove, onRepair, onCopyPath, onOpen, onShowBranch }: {
  details: WorktreeDetails;
  /** HEAD's commit, shortened as Git abbreviates it (see `shortCommitId`). */
  shortOid: string | null;
  agents: string[]; createdBy: string | undefined; deleteBranchByDefault: boolean; removing: boolean; repairing: boolean; repaired: boolean; anyBusy: boolean; focusWanted: { current: boolean }; confirming: boolean; actionError: string | null; copied: boolean;
  onConfirm(): void; onCancel(): void; onRemove(force: boolean, deleteBranch: boolean, cleanupOnly: boolean): void; onRepair(): void; onCopyPath(): void; onOpen(): void; onShowBranch(): void;
}) {
  const [deleteBranch, setDeleteBranch] = useState(deleteBranchByDefault);
  const eligibility = worktreeRemoveEligibility(details);
  const changes = localChangeSummary(details);
  const force = eligibility.forceAllowed === true;
  const cleanup = eligibility.cleanupOnly === true;
  const removalAllowed = eligibility.allowed || force;
  const brokenLink = details.brokenLink ?? null;
  // A server older than repairing never reports a broken link; this keeps the button off one that can't repair.
  const canRepair = useServerFeatures().worktreeRepair;
  // A broken worktree's branch keeps its checkout and work in the folder, so its clean-up never deletes it.
  const branchDeletion = deleteBranch && !brokenLink;
  const openRef = useRef<HTMLButtonElement>(null);
  const copyRef = useRef<HTMLButtonElement>(null);
  useEffect(() => setDeleteBranch(deleteBranchByDefault), [details.path, deleteBranchByDefault]);
  // Repair link is gone once it worked, so focus moves to what the worktree now offers. The read that
  // follows a repair redraws this panel and disables its buttons for a moment, and each time the
  // dialog takes the focus its button lost. So focus is given back whenever it falls to the dialog
  // itself, until the user presses a key or the pointer, which is theirs to place.
  useEffect(() => {
    if (!repaired || !focusWanted.current) return;
    const give = () => {
      if (!focusWanted.current) return;
      const target = openRef.current ?? copyRef.current;
      const active = document.activeElement;
      const dropped = active === null || active === document.body || active.getAttribute('role') === 'dialog';
      if (target && !target.disabled && active !== target && dropped) target.focus();
    };
    const onFocusIn = (event: FocusEvent) => {
      if (event.target instanceof Element && event.target.getAttribute('role') === 'dialog') give();
    };
    const release = () => { focusWanted.current = false; };
    give();
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('keydown', release, true);
    document.addEventListener('pointerdown', release, true);
    return () => {
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('keydown', release, true);
      document.removeEventListener('pointerdown', release, true);
    };
  }, [repaired, anyBusy, focusWanted]);
  return (
    <>
      <div className="local-refs-detail-head">
        <h3><Tooltip><TooltipTrigger render={<span />}>{worktreeName(details.path)}</TooltipTrigger><TooltipContent>{worktreeName(details.path)}</TooltipContent></Tooltip></h3>
        <RefStates states={removing ? removingWorktreeBadges() : worktreeBadges(details)} />
      </div>
      <dl className="local-refs-facts">
        <Fact label="Folder"><span className="local-refs-path local-refs-selectable">{details.path}</span></Fact>
        <Fact label="Branch">{details.branch ?? 'Detached HEAD'}</Fact>
        {agents.length > 0 && <Fact label="Agents"><AgentLabel agents={agents} /></Fact>}
        {createdBy && <Fact label="Created by">{createdBy}</Fact>}
        <Fact label="HEAD">
          {details.lastCommit
            ? <><code>{details.lastCommit.shortOid}</code> {details.lastCommit.subject}</>
            : <code>{shortOid ?? '—'}</code>}
        </Fact>
        <Fact label="Committed">{details.lastCommit?.date ? formatDateTime(details.lastCommit.date) : '—'}</Fact>
        {!removing && <Fact label="Local changes">{details.available && !details.unreadable ? (changes ?? 'None') : 'Not readable'}</Fact>}
      </dl>
      <div className="local-refs-detail-actions">
        <Button ref={copyRef} variant="ghost" size="sm" onClick={onCopyPath} disabled={anyBusy}>
          {copied ? <IconCheck /> : <IconCopy />} {copied ? 'Copied' : 'Copy path'}
        </Button>
        {!removing && !details.current && details.available && (
          <Button ref={openRef} variant="ghost" size="sm" onClick={onOpen} disabled={anyBusy}><IconExternalLink /> Open worktree</Button>
        )}
        {details.branch && (
          <Button variant="ghost" size="sm" onClick={onShowBranch} disabled={anyBusy}><IconGitBranch /> Show branch</Button>
        )}
      </div>
      {!removing && details.branch && removalAllowed && !brokenLink && (
        <label htmlFor="remove-worktree-delete-branch" className="local-refs-delete-branch">
          <Checkbox id="remove-worktree-delete-branch" checked={deleteBranch} onCheckedChange={(checked) => setDeleteBranch(checked === true)} disabled={anyBusy} />
          <span>Also delete branch <strong>{details.branch}</strong></span>
        </label>
      )}
      {removing ? (
        <div className="local-refs-danger">
          <p className="local-refs-reason">
            <Spinner />
            <span>Removing this worktree. Large folders can take a few minutes. You can close this dialog: the removal continues as long as OpenTig stays open, and the list updates when it ends.</span>
          </p>
        </div>
      ) : <DestructiveSection
        reason={brokenLink && cleanup ? <BrokenLinkReason details={details} canRepair={canRepair} /> : eligibility.reason}
        notice={repaired ? <p className="local-refs-reason"><IconCheck className="local-refs-ok" aria-hidden="true" /><span>Link repaired.</span></p> : null}
        extraAction={brokenLink?.kind === 'unlinked' && !details.main && canRepair ? (
          <Button variant="ghost" size="sm" className="local-refs-repair" onClick={() => { if (!repairing) onRepair(); }} disabled={anyBusy && !repairing} aria-disabled={repairing || undefined}>
            {repairing ? <Spinner /> : <IconLink />} {repairing ? 'Repairing…' : 'Repair link'}
          </Button>
        ) : null}
        actionError={actionError}
        confirming={confirming}
        busy={false}
        anyBusy={anyBusy}
        actionLabel={cleanup ? 'Clean up entry' : force ? 'Force remove worktree' : 'Remove worktree'}
        confirmLabel={cleanup ? 'Clean up entry' : force ? 'Permanently remove' : 'Remove worktree'}
        allowed={removalAllowed}
        confirmation={<>
          {cleanup && brokenLink
            ? <BrokenLinkCleanup details={details} />
            : cleanup
            ? <>Remove Git's entry for this worktree? {details.leftoverFiles ? <>The files in <strong className="local-refs-path">{details.path}</strong> stay on disk, so delete that folder yourself. </> : null}</>
            : force
            ? <>Permanently remove the worktree at <strong className="local-refs-path">{details.path}</strong>? <strong>{details.unreadable ? 'Any local changes' : changes ?? (details.operation ? `The ${details.operation}` : details.submodules ? 'Its submodules' : 'The current Git operation')}</strong> and every uncommitted file will be lost. The folder is deleted from disk and is <strong>not</strong> moved to system Trash. </>
            : <>Remove the worktree at <strong className="local-refs-path">{details.path}</strong>? The folder is deleted from disk and is <strong>not</strong> moved to system Trash. </>}
          {branchDeletion && details.branch
            ? <>The branch <strong>{details.branch}</strong> will also be force-deleted. Commits found only on that branch may become inaccessible.</>
            : details.branch ? <>The branch <strong>{details.branch}</strong> and its commits stay in the repository.</> : 'No branch is deleted.'}
        </>}
        onConfirm={onConfirm}
        onCancel={onCancel}
        onAct={() => cleanup ? onRemove(false, branchDeletion, true) : onRemove(force, deleteBranch, false)}
      />}
    </>
  );
}

/** Where a broken link points or whose folder it is now, and the ways out, with the path on its own line. */
function BrokenLinkReason({ details, canRepair }: { details: WorktreeDetails; canRepair: boolean }) {
  const explanation = brokenLinkExplanation(details);
  return (
    <p className="local-refs-reason">
      <IconAlertTriangle className="local-refs-warning" aria-hidden="true" />
      <span>
        {explanation.lead}
        {explanation.path ? <span className="local-refs-path local-refs-selectable">{explanation.path}</span> : ' '}
        {explanation.cause && <>{explanation.cause} </>}
        {explanation.notes.map((note) => <span key={note}><b>{note}</b> </span>)}
        {explanation.repairable && canRepair
          ? <><b>Repair link</b> reconnects it to this repository. <b>Clean up entry</b> makes Git forget it and leaves the folder on disk.</>
          : explanation.repairable
          ? <><b>Clean up entry</b> makes Git forget it and leaves the folder on disk.</>
          : <><b>Clean up entry</b>{explanation.actions.slice('Clean up entry'.length)}</>}
      </span>
    </p>
  );
}

/** What cleaning up a broken worktree's entry keeps and what it makes Git forget. */
function BrokenLinkCleanup({ details }: { details: WorktreeDetails }) {
  const unreachable = unreachableHeadNote(details);
  const path = <strong className="local-refs-path">{details.path}</strong>;
  const forgotten = 'what was staged there and the worktree\'s own history, such as its reflog.';
  return (
    <>
      {details.brokenLink?.kind === 'taken'
        ? <>Remove this repository's entry for the worktree at {path}? {details.brokenLink.by === 'other' ? 'The folder stays as it is.' : 'The folder and the other repository stay as they are.'} </>
        : details.onlyGitFile
        ? <>Remove Git's entry for this worktree? The folder {path} stays on disk with only its .git file, so delete it yourself. {details.nothingLost ? null : <>Git also forgets {forgotten} </>}</>
        : <>Remove Git's entry for this worktree? Its files stay in {path}, but Git forgets {forgotten} </>}
      {unreachable && <><strong>{unreachable}</strong> </>}
    </>
  );
}

/**
 * Renders the destructive control only for a backend state Git can act on;
 * every other state gets an explanation and no button at all.
 */
function DestructiveSection({ reason, notice, extraAction, actionError, confirming, busy, anyBusy, allowed, actionLabel, confirmLabel, confirmation, onConfirm, onCancel, onAct }: {
  /** A string becomes a plain paragraph; anything else is rendered as given. */
  reason: ReactNode;
  /** Shown above the reason, such as the outcome of the last action. */
  notice?: ReactNode;
  /** A harmless action offered before the destructive one, on the same row. */
  extraAction?: ReactNode;
  actionError: string | null; confirming: boolean; busy: boolean; anyBusy: boolean;
  allowed: boolean; actionLabel: string; confirmLabel: string; confirmation: ReactNode;
  onConfirm(): void; onCancel(): void; onAct(): void;
}) {
  const destructive = allowed ? <Button variant="ghost" size="sm" className="danger-action" onClick={onConfirm} disabled={anyBusy}>{actionLabel}</Button> : null;
  return (
    <div className="local-refs-danger">
      {actionError && <p className="local-refs-danger-error" role="alert">{actionError}</p>}
      {confirming && allowed ? (
        <div className="local-refs-confirm" role="alert">
          <p>{confirmation}</p>
          <span className="local-refs-confirm-actions">
            <Button variant="destructive" size="sm" onClick={onAct} disabled={busy}>
              {busy && <Spinner />} {busy ? <ShimmeringText text={confirmLabel} /> : confirmLabel}
            </Button>
            <Button variant="ghost" size="sm" onClick={onCancel} disabled={busy}>Cancel</Button>
          </span>
        </div>
      ) : (
        <>
          {notice}
          {typeof reason === 'string' ? <p className="local-refs-reason">{reason}</p> : reason}
          {extraAction ? <span className="local-refs-danger-actions">{extraAction}{destructive}</span> : destructive}
        </>
      )}
    </div>
  );
}

/** Each state is plain text; only what needs attention gets a dot. */
function RefStates({ states }: { states: RefBadge[] }) {
  if (states.length === 0) return null;
  return (
    <span className="local-refs-states">
      {states.map((state) => state.tone === 'warning'
        ? <StatusWord key={state.label} tone="attention">{state.label}</StatusWord>
        : <span key={state.label} className={state.tone === 'current' ? 'current' : undefined}>{state.label}</span>)}
    </span>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="local-refs-fact">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function branchFailure(status: string): string {
  switch (status) {
    case 'stale': return 'The branch moved since this view loaded. It was refreshed; check the new state before deleting.';
    case 'current': return 'This branch is now checked out here, so Git will not delete it.';
    case 'checked-out': return 'Another worktree now has this branch checked out.';
    case 'unmerged': return 'Git found commits that are not in the comparison base, so the branch was kept.';
    case 'unknown': return 'The comparison base is not available locally, so the branch was kept.';
    default: return 'The branch no longer exists.';
  }
}

function remoteBranchFailure(status: string): string {
  switch (status) {
    case 'stale': return 'The branch changed since this view loaded. Fetch and review its new tip before trying again.';
    case 'default': return 'This is now the remote’s default branch. It was kept.';
    case 'destination-changed': return 'The remote destination changed. Review the refreshed details before trying again.';
    default: return 'The remote branch no longer exists. Fetch to update the list.';
  }
}

function worktreeFailure(status: string): string {
  switch (status) {
    case 'stale': return 'The worktree moved since this view loaded. It was refreshed; check the new state before removing.';
    case 'main': return 'Git can never remove the main worktree.';
    case 'current': return 'OpenTig has this worktree open. Switch to another one first.';
    case 'dirty': return 'The worktree has local changes or an operation in progress, so it was kept.';
    case 'locked': return 'The worktree is locked. Unlock it in Git first.';
    case 'submodules': return 'The worktree contains submodules, so it was kept. Force removal deletes them too.';
    case 'prunable': return 'Git can no longer use this worktree. Refresh to see how to clean it up.';
    case 'broken-link': return 'This worktree\'s link to the repository is broken, so Git can\'t remove it. Refresh to repair it or clean up its entry.';
    case 'unreadable': return 'Git can\'t read this worktree\'s local changes, so it was kept. Force removal deletes them too.';
    case 'bare': return 'This entry is a bare repository, not a removable worktree.';
    case 'cancelled': return 'The removal was cancelled before it started, so nothing changed.';
    default: return 'The worktree no longer exists.';
  }
}

function repairFailure(result: Exclude<WorktreeRepairResult, { status: 'repaired' | 'not-broken' }>): string {
  if (result.status === 'missing') return worktreeFailure('missing');
  if (result.status === 'taken') return 'This folder belongs to another repository now, so its link can\'t be repaired from here. Clean up entry removes this repository\'s entry for it.';
  return `Could not repair this link: ${result.message} Clean up entry still works.`;
}

function removalNoticeKey(removal: WorktreeRemovalState): string {
  return `${removal.path}|${removal.finishedAt}`;
}

function actionFailure(reason: unknown): string {
  return isUnconfirmedResult(reason) ? UNCONFIRMED_RESULT_MESSAGE : messageOf(reason);
}

function messageOf(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason);
}
