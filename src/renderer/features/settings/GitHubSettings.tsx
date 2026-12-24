import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { IconBrandGithub, IconCopy, IconKey, IconPlus, IconRefresh, IconUsers } from '@tabler/icons-react';
import { sileo } from 'sileo';
import type { RepositoryInfo } from '@shared/contracts';
import type { GitHubAccountSelection, GitHubAccountsStatus, GitHubRepositoryAccount, ResolvedGitHubAccount } from '@shared/github-accounts';
import { formatDateTime } from '@shared/date-format';
import { StatusWord, type StatusTone } from '@/components/StatusWord';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogDescription, DialogFooter, DialogHeader, DialogPopup, DialogTitle } from '@/components/ui/dialog';
import { SearchablePicker } from '@/components/SearchablePicker';
import { ShimmeringText } from '@/components/ui/shimmering-text';
import { opentig } from '@/lib/opentig-api';
import { queryKeys } from '@/lib/query-client';
import { writeClipboardText } from '@/lib/browser-capabilities';
import { RepositoryAccessStatus, CopyAccessDiagnostics } from './RepositoryAccessStatus';
import { SettingGroup, SettingRow } from './SettingRows';
import { CommitAuthorshipDialog } from './CommitAuthorshipDialog';
import { authorshipSourceLabel } from './commit-authorship-copy';
import { GitHubSignInDialog } from '@/features/pulls/GitHubSignInDialog';
import { useServerFeatures } from '@/lib/server-features';
import { externalDestinationReason, gitCredentialsLocation, gitHttpsModeLabel } from './github-access-copy';
import { publicationDestination } from '@/features/refs/publication-context';
import { Spinner } from '@/components/ui/spinner';

/** `repository` is what only the open one uses, and `accounts` what every repository shares. */
export function GitHubSettings({ repository, scope, onManageAccounts }: { repository: RepositoryInfo | null; scope: 'repository' | 'accounts'; onManageAccounts?(): void }) {
  const client = useQueryClient();
  const inventory = useQuery({ queryKey: queryKeys.githubAccounts, queryFn: () => opentig.github.accountsStatus(false), staleTime: Infinity });
  const context = useQuery({ queryKey: queryKeys.githubAccount(repository?.id ?? ''),
    queryFn: () => opentig.github.repositoryAccount(repository!.id, false), enabled: repository !== null && scope === 'repository', staleTime: Infinity });
  const authorship = useQuery({ queryKey: queryKeys.commitAuthorship(repository?.id ?? ''),
    queryFn: () => opentig.commits.authorship(repository!.id), enabled: repository !== null && scope === 'repository' });
  const generations = useRef(new Map<string, number>());
  const [checking, setChecking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const canSignIn = useServerFeatures().githubSignIn;
  const [signingIn, setSigningIn] = useState(false);
  const [reconnectLogin, setReconnectLogin] = useState<string | null>(null);
  const [authorOpen, setAuthorOpen] = useState(false);
  useEffect(() => { setAuthorOpen(false); }, [repository?.id]);
  useEffect(() => opentig.events.onRepositoryChanged((id, change) => {
    if (id === repository?.id && (change === 'unknown' || change === 'refs')) {
      void client.invalidateQueries({ queryKey: queryKeys.commitAuthorship(id) });
      void client.invalidateQueries({ queryKey: queryKeys.githubAccount(id) });
    }
  }), [client, repository?.id]);
  const status = inventory.data;
  const account = context.data;
  const author = authorship.data;
  const defaultLogin = status?.defaultLogin ?? null;
  const owner = account?.nameWithOwner?.split('/')[0] ?? null;
  // What the repository uses without an account of its own; servers that don't say only have the default.
  const inherited = account?.inherited?.source === 'organization' || account?.inherited?.source === 'address' ? account.inherited : null;
  // An account OpenTig found gives way to the organization's and to the one the address names.
  const own = account?.selection.mode === 'account' && !(account.selection.detected && inherited) ? account.selection : null;
  const selection = own ? own.login : account?.selection.mode === 'git' ? 'git' : 'default';
  const accounts = status?.accounts ?? [];
  // Another account would become GitHub CLI's active one, so those are added step by step.
  const signsInHere = canSignIn && Boolean(status?.checkedAt) && !accounts.length && status?.installationStatus === 'available' && !status.message;
  const accountItems = accounts.map((item) => ({ value: item.login, label: `@${item.login}`,
    description: item.state === 'authenticated' ? item.login === defaultLogin ? 'Default account' : 'Connected account' : item.state === 'invalid' ? 'Reconnect this account' : 'Not checked',
    icon: <IconBrandGithub /> }));
  if (own && !accountItems.some((item) => item.value === selection)) {
    accountItems.push({ value: selection, label: `@${selection}`, description: 'Not in the last checked accounts', icon: <IconBrandGithub /> });
  }
  const repositoryChoices = [
    inherited ? { id: 'default', label: 'Automatic', items: [{ value: 'default', label: inheritedLabel(inherited), icon: <IconUsers />,
      description: inherited.source === 'organization' ? `Follows the account chosen for ${owner}` : 'Follows the account its address names' }] }
    : { id: 'default', label: 'Default', items: [{ value: 'default', label: defaultLogin ? `Default · @${defaultLogin}` : 'Default account', description: defaultLogin ? 'Follows the default if you change it' : 'No default account yet · uses Git’s own credentials', icon: <IconUsers /> }] },
    { id: 'accounts', label: 'Connected accounts', items: accountItems },
    { id: 'git', label: 'Advanced', items: [{ value: 'git', label: 'Git’s own credentials', description: `Credential helper or SSH key on ${gitCredentialsLocation()}`, icon: <IconKey /> }] },
  ];
  const storeContext = (id: string, value: GitHubRepositoryAccount) => client.setQueryData<GitHubRepositoryAccount>(queryKeys.githubAccount(id), previous => previous && previous.revision > value.revision ? previous : value);
  const check = async (includeRepository = false): Promise<GitHubAccountsStatus | null> => {
    const target = includeRepository ? repository : null;
    const id = target?.id ?? '';
    const generation = (generations.current.get(id) ?? 0) + 1; generations.current.set(id, generation);
    setChecking(true);
    try {
      const next = await opentig.github.accountsStatus(true);
      client.setQueryData(queryKeys.githubAccounts, next);
      if (next.message || next.installationStatus !== 'available') throw new Error(next.message || 'GitHub CLI is unavailable.');
      if (target) {
        const value = await opentig.github.repositoryAccount(target.id, true);
        if (generations.current.get(id) === generation) storeContext(target.id, value);
        await client.invalidateQueries({ queryKey: queryKeys.commitAuthorship(target.id) });
      }
      return next;
    } catch (error) { sileo.error({ title: 'Could not check GitHub', description: messageOf(error) }); return null; }
    finally { setChecking(false); }
  };
  const choose = async (value: string) => {
    if (!repository || saving || value === selection) return;
    const generation = (generations.current.get(repository.id) ?? 0) + 1; generations.current.set(repository.id, generation);
    setSaving(true);
    const next: GitHubAccountSelection = value === 'default' ? { mode: 'default' } : value === 'git' ? { mode: 'git' } : { mode: 'account', host: 'github.com', login: value };
    try {
      const saved = await opentig.github.setRepositoryAccount(repository.id, next, account?.revision);
      if (generations.current.get(repository.id) === generation) storeContext(repository.id, saved);
      const checked = await opentig.github.repositoryAccount(repository.id, true);
      if (generations.current.get(repository.id) === generation) storeContext(repository.id, checked);
    } catch (error) { sileo.error({ title: 'Could not save GitHub account', description: messageOf(error) }); }
    finally { setSaving(false); }
  };
  const makeDefault = async (login: string) => {
    if (saving || login === defaultLogin) return;
    setSaving(true);
    try { client.setQueryData(queryKeys.githubAccounts, await opentig.github.setDefaultAccount(login)); }
    catch (error) { sileo.error({ title: 'Could not save the default account', description: messageOf(error) }); }
    finally { setSaving(false); }
  };
  const setOrganization = async (organization: string, login: string | null): Promise<boolean> => {
    if (saving) return false;
    setSaving(true);
    try { client.setQueryData(queryKeys.githubAccounts, await opentig.github.setOrganizationAccount(organization, login)); return true; }
    catch (error) { sileo.error({ title: `Could not save the account for ${organization}`, description: messageOf(error) }); return false; }
    finally { setSaving(false); }
  };
  // The repository then follows its organization, so one place decides from here on.
  const shareWithOrganization = async (organization: string, login: string) => {
    if (await setOrganization(organization, login)) await choose('default');
  };
  const organizations = status?.organizations;
  const connected = accounts.filter((item) => item.state === 'authenticated');
  const shareable = own && !own.detected && owner && organizations && connected.length > 1
    && organizations.find((item) => item.owner.toLowerCase() === owner.toLowerCase())?.login !== own.login ? own.login : null;
  const showOrganizations = Boolean(organizations?.length && (connected.length > 1 || organizations.some((item) => item.login)));
  const effectiveLogin = account?.selection.mode === 'git' ? null : own ? own.login : inherited ? inherited.login : defaultLogin;
  const triggerLabel = own
    ? `@${own.login}${own.detected ? ' · chosen automatically' : ''}`
    : account?.selection.mode === 'git' ? 'Git’s own credentials' : inherited ? inheritedLabel(inherited) : defaultLogin ? `Default · @${defaultLogin}` : 'Default account';
  const help = own
    ? own.detected ? `Chosen automatically because ${defaultLogin ? `the default account @${defaultLogin}` : 'the default account'} has no access to this repository.` : inherited?.source === 'organization' ? `Kept for this repository when the account for ${owner} changes.` : 'Kept for this repository when the default account changes.'
    : account?.selection.mode === 'git' ? `Git uses its own credentials on ${gitCredentialsLocation()}. ${account.login ? `Pull requests use @${account.login}, ${account.source === 'ssh' ? 'identified by your SSH key' : account.source === 'environment' ? 'from the backend environment' : 'active in GitHub CLI'}.` : 'Pull requests use the active GitHub CLI account.'}`
      : inherited?.source === 'organization' ? `Follows the account chosen for ${owner}. Change it in GitHub accounts.`
      : inherited ? 'The repository’s address names this account.'
      : defaultLogin ? 'Follows the default account. Change the default in GitHub accounts.' : `There is no default account yet, so Git uses its own credentials on ${gitCredentialsLocation()}. Add an account in GitHub accounts.`;
  const busy = checking || saving || inventory.isFetching;
  const checkButton = <Button variant="ghost" size="sm" onClick={() => void check(true)} disabled={busy}>
    {checking || saving ? <Spinner /> : <IconRefresh />}
    {checking || saving ? <ShimmeringText text="Checking…" /> : 'Check access'}
  </Button>;
  const repoName = account?.nameWithOwner?.replace(/\.git$/, '') || '';
  const publication = account?.access?.publication;
  const destination = publication ? publicationDestination(publication) : 'Not read yet';
  const targetBranch = publication?.targetRef?.replace(/^refs\/heads\//, '');
  const branchLabel = publication?.branch && targetBranch && publication.branch !== targetBranch
    ? `${publication.branch} → ${targetBranch}` : targetBranch || publication?.branch || 'No branch';
  const separatePrDestination = repoName && destination.split(' · ')[0] !== repoName;

  return <div>
    {scope === 'repository' && repository && <>
    {context.isPending ? <p role="status" className="settings-note"><ShimmeringText text="Reading repository configuration…" /></p>
      : !account ? <p role="alert" className="settings-notice">{messageOf(context.error)}</p> : <>
    <div className="github-access-card">
    <SettingGroup title="GitHub">
      <SettingRow label="GitHub account" description="For pull requests, and for fetch, pull and push over HTTPS. SSH remotes keep using your SSH key.">
        <label className="sr-only" htmlFor="github-account-choice">Account for GitHub operations</label>
        <SearchablePicker groups={repositoryChoices}
          value={selection} onValueChange={(value) => void choose(value)} label="GitHub account for this repository" triggerId="github-account-choice"
          triggerLabel={triggerLabel} placeholder="Search accounts…" size="sm" align="end"
          triggerClassName="plain-select" disabled={saving} />
      </SettingRow>
      <p className="settings-note">{help} <button type="button" className="settings-link" onClick={onManageAccounts}>Manage accounts</button></p>
      {shareable && <p className="settings-note"><button type="button" className="settings-link" disabled={saving} onClick={() => void shareWithOrganization(owner!, shareable)}>Use @{shareable} for all of {owner}</button></p>}
      {publication?.embeddedCredentials && <p className="settings-notice" role="status">This repository’s address carries a password or token, which Git uses instead of any account here. Remove it from the address, for example with <code>git remote set-url</code>.</p>}
      {account.state === 'error' && <p className="settings-notice" role="status">{account.message || 'This account is unavailable. Check access or choose another account.'}</p>}
    </SettingGroup>
    <SettingGroup title="Commit author" setting="Commit author">
      <div className="settings-row">
        <div className="settings-field-label github-authorship-card">
          <strong>{author?.author?.name || (authorship.isPending ? <ShimmeringText text="Reading Git identity…" /> : 'Not configured')}</strong>
          <span>{author?.author?.email || 'Set a name and email before creating commits.'}</span>
          {author && <span>{authorshipSourceLabel(author.source)} · separate from your access account</span>}
          {author?.committer && (author.committer.name !== author.author?.name || author.committer.email !== author.author?.email) && <span>Committer: {author.committer.name} &lt;{author.committer.email}&gt;</span>}
        </div>
        <div className="settings-row-control">
          <Button variant="ghost" size="sm" onClick={() => setAuthorOpen(true)} disabled={authorship.isPending || !author}>Edit authorship</Button>
        </div>
      </div>
      {author?.blockers.map((blocker) => <p className="settings-notice" key={blocker}>{blocker}</p>)}
      {authorship.error && <p className="settings-notice" role="alert">{messageOf(authorship.error)}</p>}
    </SettingGroup>
    <SettingGroup title="Access" setting="Access" className="github-access-checks">
      {account.access ? <RepositoryAccessStatus access={account.access} action={checkButton} checking={checking || saving} />
        : <SettingRow label="Access not checked">{checkButton}</SettingRow>}
      {account.access?.identity.state === 'expired' && <div className="settings-actions"><Button variant="ghost" size="sm" onClick={() => { setReconnectLogin(account.login ?? effectiveLogin); setAddOpen(true); }}>Reconnect account</Button></div>}
      {context.error && <p className="settings-notice" role="alert">{messageOf(context.error)}</p>}
    </SettingGroup>
    <SettingGroup><details className="settings-disclosure github-authentication-details"><summary>Git details</summary>
    <div className="settings-disclosure-content">
      <dl className="github-repository-destination">
        <div><dt>Push destination</dt><dd>{destination}<small>{branchLabel}{publication?.remote && ` · ${publication.remote}`}</small></dd></div>
        {separatePrDestination && <div><dt>Pull requests</dt><dd>{repoName}</dd></div>}
        <div><dt>Fetch and push</dt><dd>{publication ? gitHttpsModeLabel(publication.mode, publication.login) : effectiveLogin ? `@${effectiveLogin}` : 'Git’s own credentials'}
          <small>{publication?.mode === 'external' && effectiveLogin ? externalDestinationReason(publication) : publication?.mode === 'managed' ? 'Uses the account’s GitHub CLI credentials, independently of the active CLI account.' : `Credentials configured on ${gitCredentialsLocation()}; OpenTig doesn’t verify their account.`}</small></dd></div>
      </dl>
      {account.access && <div className="github-diagnostics-action"><CopyAccessDiagnostics access={account.access} accountLogin={account.login ?? effectiveLogin} /></div>}
    </div>
    </details></SettingGroup>
    </div>
    </>}
    </>}
    {scope === 'accounts' && <>
    <p className="settings-lead">Shared by all clients connected to this instance.</p>
    <SettingGroup>
      <SettingRow label="Default account" description="Used by repositories without another account. The active account in GitHub CLI doesn’t affect it.">
        <SearchablePicker groups={[{ id: 'accounts', label: 'Connected accounts', items: accountItems.filter(item => accounts.some(account => account.login === item.value && account.state === 'authenticated')) }]}
          value={defaultLogin ?? ''} triggerLabel={defaultLogin ? `@${defaultLogin}` : 'Choose a default account'}
          label="Default account" placeholder="Search accounts…" size="sm" disabled={saving} align="end" triggerClassName="plain-select"
          onValueChange={login => void makeDefault(login)} />
      </SettingRow>
    </SettingGroup>
    {showOrganizations && <SettingGroup title="Accounts by organization" setting="Accounts by organization">
      <p className="settings-note">For its repositories without their own account. Comes before the account an address names and the default.</p>
      {organizations!.map((item) => <SettingRow key={item.owner} label={item.owner} description={item.repositories ? `${item.repositories} ${item.repositories === 1 ? 'repository' : 'repositories'}` : 'No repositories here'}>
        <SearchablePicker groups={[
          { id: 'none', label: 'Automatic', items: [{ value: '', label: 'Not set', description: 'Follow the address or the default account', icon: <IconUsers /> }] },
          { id: 'accounts', label: 'Connected accounts', items: accountItems.filter((choice) => choice.value === item.login || connected.some((candidate) => candidate.login === choice.value)) },
        ]} value={item.login ?? ''} triggerLabel={item.login ? `@${item.login}` : 'Not set'} label={`Account for ${item.owner}`} placeholder="Search accounts…"
          size="sm" disabled={saving} align="end" triggerClassName="plain-select" onValueChange={(login) => void setOrganization(item.owner, login || null)} />
      </SettingRow>)}
    </SettingGroup>}
    <SettingGroup title="Connected accounts">
      <SettingRow label="Saved accounts" description={`Saved in GitHub CLI on ${gitCredentialsLocation()}. Git's own credentials are managed separately.`}>
        <Button variant="ghost" size="sm" onClick={() => void check()} disabled={busy}>
          {checking ? <Spinner /> : <IconRefresh />}{checking ? <ShimmeringText text="Checking…" /> : 'Refresh accounts'}
        </Button>
        <Button variant="ghost" size="sm" onClick={() => { if (signsInHere) setSigningIn(true); else { setReconnectLogin(null); setAddOpen(true); } }}><IconPlus />Add account</Button>
      </SettingRow>
      {status?.message && <p className="settings-notice" role="status">{status.message}</p>}
      {inventory.error && <p className="settings-notice" role="alert">{messageOf(inventory.error)}</p>}
      <div className="github-accounts-list">{accounts.map((item) => {
        const repositoryCount = status?.repositoryAccounts?.filter(repo => repo.login === item.login).length ?? 0;
        return <div className="settings-row github-account-row" key={item.login}>
        <div className="settings-field-label"><strong>@{item.login}{defaultLogin === item.login && <small className="github-account-default">Default</small>}</strong><span>{repositoryCount ? `Used by ${repositoryCount} ${repositoryCount === 1 ? 'repository' : 'repositories'}` : 'No repositories use it'}</span></div>
        <div className="settings-row-control">
          {item.state === 'authenticated' && defaultLogin !== item.login && <Button variant="ghost" size="xs" className="github-account-action" disabled={saving} onClick={() => void makeDefault(item.login)}>Make default</Button>}
          {item.state === 'invalid' && <Button variant="ghost" size="xs" onClick={() => { setReconnectLogin(item.login); setAddOpen(true); }}>Reconnect account</Button>}
          <StatusWord tone={item.state === 'authenticated' ? 'ready' : item.state === 'invalid' ? 'danger' : 'neutral'}>{item.state === 'authenticated' ? 'Connected' : item.state === 'invalid' ? 'Reconnect' : 'Not checked'}</StatusWord>
        </div>
      </div>; })}</div>
      {!accounts.length && <p className="settings-note">{status?.checkedAt ? 'No saved accounts found. Add an account and check again.' : 'Refresh accounts to list saved accounts.'}</p>}
      <section className="github-cli-section" aria-label="GitHub CLI">
        <div className="settings-row" data-setting="GitHub CLI">
          <div className="settings-field-label github-cli-version"><strong>GitHub CLI</strong>{status?.version && <span>{status.version.replace(/^gh version\s+/i, '').split(' (')[0]}</span>}</div>
          <StatusWord tone={installationTone(status)}>{installationLabel(status)}</StatusWord>
        </div>
        {status?.environment.present && <p className="settings-note">Environment credentials: {status.environment.login ? `@${status.environment.login}` : 'identity not verified'}. Used only by repositories that keep Git’s own credentials.</p>}
      </section>
    </SettingGroup>
    </>}
    <p className="settings-note github-checked-note">{status?.checkedAt ? `Last checked ${formatDateTime(status.checkedAt, { seconds: true })}` : 'Uses saved results until you refresh'}</p>
    {repository && <CommitAuthorshipDialog key={repository.id} repository={repository} open={authorOpen} onOpenChange={setAuthorOpen} />}
    {signingIn && <GitHubSignInDialog onClose={() => setSigningIn(false)} onSignedIn={() => void check()} />}
    <AddGitHubAccountDialog reconnectLogin={reconnectLogin} open={addOpen} onOpenChange={setAddOpen} status={status} onCheck={() => check()} checking={checking} />
  </div>;
}

const inheritedLabel = (inherited: ResolvedGitHubAccount) => `${inherited.source === 'organization' ? 'Organization' : 'From the address'} · @${inherited.login}`;

function AddGitHubAccountDialog({ open, onOpenChange, status, onCheck, checking, reconnectLogin }: {
  reconnectLogin: string | null;
  open: boolean; onOpenChange(open: boolean): void; status: GitHubAccountsStatus | undefined; onCheck(): Promise<GitHubAccountsStatus | null>; checking: boolean;
}) {
  const [step, setStep] = useState(0);
  const [previous, setPrevious] = useState<string | null>(null);
  const [known, setKnown] = useState<string[]>([]);
  const added = status?.accounts.filter((account) => !known.includes(account.login)) ?? [];
  const copy = async (command: string) => {
    try { await writeClipboardText(command); sileo.success({ title: 'Command copied' }); }
    catch (error) { sileo.error({ title: 'Could not copy command', description: messageOf(error) }); }
  };
  const close = (value: boolean) => { if (!value) setStep(0); onOpenChange(value); };
  return <Dialog open={open} onOpenChange={close}><DialogPopup size="form" className="github-add-dialog">
    <DialogHeader>
    <DialogTitle>{step === 2 ? 'Check the updated accounts' : reconnectLogin ? `Reconnect @${reconnectLogin}` : 'Add a GitHub account'}</DialogTitle>
    <DialogDescription>Connect with GitHub CLI on {gitCredentialsLocation()}. Return here after authorizing your account.</DialogDescription>
    </DialogHeader>
    <DialogBody>
    <p className="settings-note">Step {step + 1} of 3</p>
    {step === 0 ? <>
      <p>Your saved accounts are kept. There is no need to log out first.</p>
      <p className="settings-notice"><strong>GitHub CLI activates the account you connect.</strong> Repositories in OpenTig keep their account; only other terminals and repositories that keep Git’s own credentials can be affected.</p>
      <p>Keep Git credential setup and SSH key management unchanged during login. Your account selection in OpenTig is saved separately.</p>
    </> : step === 1 ? <>
      <div className="github-login-command"><code>gh auth login --hostname github.com --web --skip-ssh-key</code><Button variant="ghost" size="icon-sm" aria-label="Copy GitHub login command" onClick={() => void copy('gh auth login --hostname github.com --web --skip-ssh-key')}><IconCopy /></Button></div>
      <ol><li>Run the command in a terminal on {gitCredentialsLocation()}, where OpenTig runs.</li><li>Keep your existing Git protocol. If gh offers to authenticate Git, answer <strong>No</strong>. Skip creating or uploading SSH keys.</li><li>Verify the intended account in your browser before authorising GitHub CLI.</li><li>Return here and check the accounts. If backend token environment variables prevent login, manage them in that terminal; OpenTig does not edit them.</li></ol>
      {previous && <p className="settings-note">Previously checked active account: @{previous}.</p>}
    </> : <>
      <p>{added.length ? `Connected accounts: ${added.map((account) => `@${account.login}`).join(', ')}.` : 'No new saved account was detected. You can check again after finishing the login.'}</p>
      <p className="settings-notice">Last checked active account: {status?.activeLogin ? `@${status.activeLogin}` : 'not available'}. Existing accounts and explicit repository selections are preserved.</p>
      {previous && previous !== status?.activeLogin && <><p>To restore the previous global account, run this command voluntarily in your terminal:</p>
        <div className="github-login-command"><code>gh auth switch --hostname github.com --user {previous}</code><Button variant="ghost" size="icon-sm" aria-label="Copy restore global account command" onClick={() => void copy(`gh auth switch --hostname github.com --user ${previous}`)}><IconCopy /></Button></div></>}
      <p className="settings-note">These commands are only copied. OpenTig never logs an account out or switches GitHub CLI’s active one by itself.</p>
    </>}
    </DialogBody>
    <DialogFooter><Button variant="ghost" onClick={() => close(false)}>{step === 2 ? 'Done' : 'Cancel'}</Button>
      {step === 0 ? <Button onClick={() => { setPrevious(status?.activeLogin ?? null); setKnown(status?.accounts.filter(account => account.state === 'authenticated' && account.login !== reconnectLogin).map(account => account.login) ?? []); setStep(1); }}>View instructions</Button>
        : <Button onClick={() => void onCheck().then((next) => { if (next?.accounts.some(item => item.state === 'authenticated' && !known.includes(item.login))) setStep(2); else if (next) sileo.error({ title: 'Account not connected yet', description: 'Finish the login or reconnect the account, then check again. Your repository choice is unchanged.' }); })} disabled={checking}>{checking && <Spinner />}{checking ? <ShimmeringText text={step === 1 ? 'I have finished · check accounts' : 'Check again'} /> : step === 1 ? 'I have finished · check accounts' : 'Check again'}</Button>}
    </DialogFooter>
  </DialogPopup></Dialog>;
}

function installationLabel(status: GitHubAccountsStatus | undefined): string {
  switch (status?.installationStatus) {
    case 'available': return 'Available';
    case 'not-found': return 'Not installed';
    case 'not-executable': return 'Cannot run';
    case 'incompatible': return 'Update required';
    case 'inspection-failed': return 'Check failed';
    default: return 'Not checked';
  }
}
function installationTone(status: GitHubAccountsStatus | undefined): StatusTone {
  if (status?.installationStatus === 'available') return 'ready';
  return status?.installationStatus ? 'danger' : 'neutral';
}
function messageOf(error: unknown): string { return error instanceof Error ? error.message : 'The request could not be completed.'; }
