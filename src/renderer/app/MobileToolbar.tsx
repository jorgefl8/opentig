import { useEffect, useRef, useState, type ReactNode } from 'react';
import { IconArrowDown, IconArrowUp, IconBrandGithub, IconChevronLeft, IconCloudUpload, IconHierarchy2, IconPlus, IconRefresh, IconSettings } from '@tabler/icons-react';
import { Button } from '@/components/ui/button';
import { isDevProfile } from '@/lib/app-identity';
import { MobileSheet } from '@/components/MobileSheet';
import { DesktopUpdateIndicator } from '@/features/settings/UpdateSettings';
import { openOnGitHub, prStateLabel, pullRequestStateTone } from '@/features/pulls/gh-utils';
import type { MergedBranchCleanUp } from '@/features/pulls/merged-branch';
import { mobileSyncPill } from '@/features/repositories/project-sync';
import type { ToolbarProps } from './Toolbar';
import { RemoteAccessIndicator } from './RemoteAccessIndicator';
import { BranchPullRequestMenu } from './BranchPullRequestMenu';
import { Spinner } from '@/components/ui/spinner';
import { checkoutLabel } from '@/features/refs/detached-head';
import { TrailBackArrow, type TrailListItem } from './TrailMenu';

export interface MobileViewerBarProps {
  onBack(): void;
  /** The steps behind this one, which holding the arrow lists, and a jump to one of them. */
  listBackSteps?: (() => TrailListItem[]) | undefined;
  onGo?: ((offset: number) => void) | undefined;
  /** Where the viewer's title and actions go. */
  setTitleHost(element: HTMLElement | null): void;
  setActionsHost(element: HTMLElement | null): void;
}

/** Focus lands on the arrow when a viewer opens, so a keyboard or screen reader starts from the way out. */
function MobileViewerBar({ onBack, listBackSteps, onGo, setTitleHost, setActionsHost, indicators, loadIndicator }: MobileViewerBarProps & { indicators: ReactNode; loadIndicator: ReactNode }) {
  const backRef = useRef<HTMLButtonElement>(null);
  useEffect(() => { backRef.current?.focus(); }, []);
  return (
    <header className="mobile-toolbar in-viewer">
      {/* Holding the arrow lists the steps behind, to go back several at once. */}
      <TrailBackArrow buttonRef={backRef} onBack={onBack} listBackSteps={listBackSteps} onGo={onGo} />
      <div ref={setTitleHost} className="mobile-viewer-title-slot" />
      <div className="mobile-toolbar-actions">
        <div ref={setActionsHost} className="contents" />
        {indicators}
      </div>
      {loadIndicator}
    </header>
  );
}

const commitCount = (count: number) => `${count} ${count === 1 ? 'commit' : 'commits'}`;

/** Which of the bar's two lists is open. */
export type MobileContext = 'repository' | 'branch';

interface SheetAction {
  /** What the button shows, short enough for several in a row. */
  text: string;
  /** Its accessible name, when the text alone doesn't say enough. */
  label?: string;
  icon: ReactNode;
  disabled?: boolean;
  tone?: 'push';
  onClick(): void;
}

/** What else can be done from a list, as one row of buttons so the list keeps the height. */
function SheetActions({ actions }: { actions: SheetAction[] }) {
  return <div className="mobile-switch-actions">
    {actions.map((action) => (
      <button key={action.text} type="button" aria-label={action.label} data-sync={action.tone} disabled={action.disabled} onClick={action.onClick}>
        {action.icon}<span>{action.text}</span>
      </button>
    ))}
  </div>;
}

/**
 * On a list, where you are and what to sync: the repository and the branch each open their own list,
 * so switching either is two taps. Inside a viewer, a back arrow plus what that viewer puts in the bar's two slots.
 */
export function MobileToolbar({ props, branchCleanUp, onBranchCleanUp, repositoryControl, repositoryIcon, worktreeControl, branchControl, pendingRepositoryName, loadIndicator, context, onContext, onManageProjects, onManageRefs, syncBusy }: {
  props: ToolbarProps;
  /** Where to go before deleting the branch of a merged pull request, when there is such a place. */
  branchCleanUp?: MergedBranchCleanUp | null | undefined;
  onBranchCleanUp?: ((cleanUp: MergedBranchCleanUp) => void) | undefined;
  repositoryControl: ReactNode;
  repositoryIcon: ReactNode;
  worktreeControl: ReactNode;
  branchControl: ReactNode;
  pendingRepositoryName: string | null;
  loadIndicator: ReactNode;
  context: MobileContext | null;
  onContext(context: MobileContext | null): void;
  onManageProjects(): void;
  onManageRefs(tab: 'branches' | 'worktrees'): void;
  syncBusy: boolean;
}) {
  const viewer = props.mobileViewer;
  const status = props.status;
  // The worktrees are a step inside the branch sheet, which goes back to the branches once it has closed.
  const [showWorktrees, setShowWorktrees] = useState(false);
  const pill = mobileSyncPill(status);
  const runPill = pill && (pill.action === 'pull' ? props.onPull : props.onPush);
  const pillRunning = pill && props.busy === (pill.action === 'pull' ? 'pull' : 'push');
  const syncDisabled = Boolean(props.busy) || syncBusy;
  const andClose = (action: () => void) => () => { onContext(null); action(); };
  const pullRequest = props.branchPullRequest;
  const newCommits = pullRequest?.state === 'MERGED' ? props.branchPullRequestNewCommits ?? 0 : 0;
  const pullRequestState = pullRequest && pullRequest.state !== 'OPEN' ? ` ${prStateLabel(pullRequest)}` : '';
  const repositoryName = pendingRepositoryName ? `Opening ${pendingRepositoryName}…` : props.repository.repositoryName;
  const branchName = status ? checkoutLabel(status, props.branches) : 'Loading…';
  const nameWithOwner = props.githubInfo?.isGitHub ? props.githubInfo.nameWithOwner : null;
  const indicators = <>
    {props.remoteProblem && <RemoteAccessIndicator compact problem={props.remoteProblem.access} message={props.remoteProblem.message} onAction={props.onRemoteAccessAction} />}
    <DesktopUpdateIndicator />
  </>;
  return <>
    {viewer ? <MobileViewerBar {...viewer} indicators={indicators} loadIndicator={loadIndicator} /> : (
      <header className="mobile-toolbar">
        <div className="mobile-context">
          <button type="button" className="mobile-context-repository" aria-label={`Repository: ${repositoryName}`} aria-haspopup="dialog" aria-expanded={context === 'repository'} onClick={() => onContext('repository')}>
            {props.repositoryLoadPhase ? <Spinner /> : repositoryIcon}
            <strong>{repositoryName}</strong>
          </button>
          <button type="button" className="mobile-context-branch" aria-haspopup="dialog" aria-expanded={context === 'branch'} onClick={() => onContext('branch')}
            aria-label={`Branch: ${branchName}${pullRequest ? `, pull request #${pullRequest.number}${pullRequestState}${newCommits > 0 ? `, ${newCommits} new` : ''}` : ''}`}>
            <span>{branchName}</span>
            {pullRequest && <small><span className={`mobile-pr-number pr-state-${pullRequestStateTone(pullRequest)}`}>#{pullRequest.number}{pullRequestState}</span>{newCommits > 0 && ` +${newCommits} new`}</small>}
          </button>
        </div>
        <div className="mobile-toolbar-actions">
          {isDevProfile && <span className="app-name app-name-dev">Dev</span>}
          {indicators}
          {pill && runPill && (
            <button type="button" className="mobile-sync-pill" data-sync={pill.action} disabled={syncDisabled} aria-label={pill.action === 'publish' ? 'Publish branch' : `${pill.action === 'pull' ? 'Pull' : 'Push'} ${commitCount(pill.count)}`} onClick={runPill}>
              {pillRunning ? <Spinner /> : pill.action === 'pull' ? <IconArrowDown aria-hidden="true" /> : pill.action === 'publish' ? <IconCloudUpload aria-hidden="true" /> : <IconArrowUp aria-hidden="true" />}
              {pill.action !== 'publish' && <span>{pill.count}</span>}
            </button>
          )}
          <Button variant="ghost" size="icon" className="mobile-bar-button" aria-label="Settings" onClick={() => { props.onSettingsSection('home'); props.onSettingsOpen(true); }}><IconSettings /></Button>
        </div>
        {loadIndicator}
      </header>
    )}
    <MobileSheet open={context === 'repository'} onOpenChange={(open) => { if (!open) onContext(null); }} title="Repositories">
      {repositoryControl}
      <SheetActions actions={[
        { text: 'Open', label: 'Open another repository', icon: <IconPlus />, onClick: andClose(props.onOpen) },
        ...(nameWithOwner ? [{ text: 'GitHub', label: 'Open on GitHub', icon: <IconBrandGithub />, onClick: andClose(() => openOnGitHub(`https://github.com/${nameWithOwner}`)) }] : []),
        { text: 'Refresh', icon: <IconRefresh />, disabled: syncDisabled, onClick: andClose(props.onRefresh) },
        { text: 'Projects', label: 'Manage projects', icon: <IconSettings />, onClick: andClose(onManageProjects) },
      ]} />
    </MobileSheet>
    <MobileSheet open={context === 'branch'} onOpenChange={(open) => { if (!open) onContext(null); }} onClosed={() => setShowWorktrees(false)} title={showWorktrees ? 'Worktrees' : 'Branches'}
      leading={showWorktrees && <Button variant="ghost" size="icon" className="mobile-bar-button" aria-label="Back to branches" onClick={() => setShowWorktrees(false)}><IconChevronLeft /></Button>}>
      {showWorktrees ? <>
        {worktreeControl}
        <SheetActions actions={[{ text: 'Manage worktrees', icon: <IconSettings />, onClick: andClose(() => onManageRefs('worktrees')) }]} />
      </> : <>
        {branchControl}
        {pullRequest && <BranchPullRequestMenu repositoryId={props.repository.id} key={pullRequest.url} pullRequest={pullRequest} onOpenPullRequest={props.onOpenPullRequest} mobile onNavigate={() => onContext(null)}
          newCommits={props.branchPullRequestNewCommits} cleanUp={branchCleanUp} onCleanUp={onBranchCleanUp} onCreatePullRequest={props.onCreatePullRequest} />}
        <SheetActions actions={[
          // The bar offers one direction, and pulling goes first; pushing anyway stays here.
          ...(pill?.action === 'pull' && status?.ahead ? [{ text: `Push ${status.ahead}`, label: `Push ${commitCount(status.ahead)}`, icon: <IconArrowUp />, tone: 'push' as const, disabled: syncDisabled, onClick: andClose(props.onPush) }] : []),
          ...(newCommits > 0 && props.onCreatePullRequest ? [{ text: 'Create PR', label: 'Create pull request', icon: <IconPlus />, onClick: andClose(props.onCreatePullRequest) }] : []),
          { text: 'Worktrees', icon: <IconHierarchy2 />, onClick: props.worktrees.length > 1 ? () => setShowWorktrees(true) : andClose(() => onManageRefs('worktrees')) },
          { text: 'Manage', label: 'Manage branches', icon: <IconSettings />, onClick: andClose(() => onManageRefs('branches')) },
        ]} />
      </>}
    </MobileSheet>
  </>;
}
