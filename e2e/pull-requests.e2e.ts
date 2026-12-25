import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { chartStylesheet, cloneOfGitHub, expectHighlightedInContext, openRepository, pullRequestBranch } from './support/app';
import { expect, test } from './support/fixtures';

// Pull requests come from a stand-in GitHub CLI (see support/stand-in-gh.mjs); their code comes from Git in the clone.
test.use({ standInGitHub: true });

const section = (page: Page, name: string) => page.getByRole('navigation', { name: 'Repository views' }).getByRole('button', { name, exact: true });
const back = (page: Page) => page.getByRole('banner').getByRole('button', { name: 'Back', exact: true });

test('Back returns to a pull request with bots still hidden and its code still grouped by the commit chosen', async ({ pairedPage: page, repository, github }) => {
  await cloneOfGitHub(repository);
  const branch = await pullRequestBranch(repository, 'feature/status-filter', [
    { message: 'Split the store', files: { 'src/store/read.js': 'export const read = () => [];\n' } },
    { message: 'Filter tasks by status', files: { 'src/filter-tasks.js': 'export const filterTasks = (list) => list;\n' } },
  ]);
  await github({
    login: 'e2e-tester', nameWithOwner: 'e2e/sample-project', pulls: [{
      number: 24, title: 'Filter tasks by status', headRefName: 'feature/status-filter', baseRefName: 'main', ...branch, changedFiles: 2,
      conversation: [{ author: 'sam', body: 'Reloading keeps the filter now.' }, { author: 'github-actions', body: 'CI passed on the latest commit.', bot: true }],
    }],
  });
  await openRepository(page, repository);
  await section(page, 'GitHub').click();
  await page.getByRole('list', { name: /pull requests$/ }).getByRole('button', { name: /Filter tasks by status/ }).click();
  const viewer = page.getByRole('main');
  const tabs = viewer.getByRole('tablist', { name: 'Pull request view' });

  await tabs.getByRole('tab', { name: 'Comments' }).click();
  await expect(viewer.getByText('CI passed on the latest commit.')).toBeVisible();
  await viewer.getByRole('checkbox', { name: 'Hide bots' }).click();
  await expect(viewer.getByText('CI passed on the latest commit.')).toBeHidden();
  await expect(viewer.getByText('Reloading keeps the filter now.')).toBeVisible();

  await tabs.getByRole('tab', { name: 'Code' }).click();
  await viewer.getByRole('button', { name: 'By commit' }).click();
  // The commit picker moves from the loading view to the files' toolbar once the files arrive.
  await expect(viewer.getByRole('button', { name: /read\.js/ })).toBeVisible();
  await viewer.getByRole('combobox', { name: 'Commit' }).click();
  await page.getByRole('option', { name: /Split the store/ }).click();
  await expect(viewer.getByRole('combobox', { name: 'Commit' })).toContainText('Split the store');
  await expect(viewer.getByRole('button', { name: /read\.js/ })).toBeVisible();

  // Somewhere else, and back.
  await section(page, 'History').click();
  await expect(viewer.getByRole('tablist', { name: 'Pull request view' })).toBeHidden();
  await back(page).click();

  await expect(tabs.getByRole('tab', { name: 'Code', selected: true })).toBeVisible();
  await expect(viewer.getByRole('button', { name: 'By commit' })).toHaveAttribute('aria-pressed', 'true');
  await expect(viewer.getByRole('combobox', { name: 'Commit' })).toContainText('Split the store');
  await tabs.getByRole('tab', { name: 'Comments' }).click();
  await expect(viewer.getByRole('checkbox', { name: 'Hide bots' })).toBeChecked();
  await expect(viewer.getByText('Reloading keeps the filter now.')).toBeVisible();
  await expect(viewer.getByText('CI passed on the latest commit.')).toBeHidden();
});

test('files marked as viewed fold, are counted, and stay marked until a push changes them', async ({ pairedPage: page, repository, github }) => {
  await cloneOfGitHub(repository);
  const branch = await pullRequestBranch(repository, 'feature/status-filter', [
    { message: 'Filter tasks', files: { 'src/filter.js': 'export const filter = 1;\n', 'src/store.js': 'export const store = 1;\n' } },
  ]);
  const publish = (headRefOid: string) => github({
    login: 'e2e-tester', nameWithOwner: 'e2e/sample-project',
    pulls: [{ number: 24, title: 'Filter tasks by status', headRefName: 'feature/status-filter', baseRefName: 'main', ...branch, headRefOid, changedFiles: 2 }],
  });
  await publish(branch.headRefOid);
  await openRepository(page, repository);
  const viewer = page.getByRole('main');
  const viewed = (file: string) => viewer.getByRole('checkbox', { name: `Viewed src/${file}` });
  await section(page, 'GitHub').click();
  await page.getByRole('list', { name: /pull requests$/ }).getByRole('button', { name: /Filter tasks by status/ }).click();
  await viewer.getByRole('tab', { name: 'Code' }).click();
  await viewer.getByRole('button', { name: /filter\.js/ }).click();
  await expect(viewer).toContainText('export const filter = 1;');
  await viewed('filter.js').click();
  await expect(viewer.getByRole('button', { name: /filter\.js/ })).toHaveAttribute('aria-expanded', 'false');
  await expect(viewer).toContainText('1 of 2 viewed');
  await viewed('store.js').click();
  await expect(viewer).toContainText('2 of 2 viewed');

  await repository.git('switch', '-q', 'feature/status-filter');
  await repository.commit('src/filter.js', 'export const filter = 2;\n', 'Filter better');
  await publish(await repository.git('rev-parse', 'HEAD'));
  await repository.git('switch', '-q', 'main');
  await page.reload();
  await viewer.getByRole('tab', { name: 'Code' }).click();
  await expect(viewer).toContainText('1 of 2 viewed');
  await expect(viewed('store.js')).toBeChecked();
  await expect(viewed('filter.js')).not.toBeChecked();
});

test('a pull request’s code lists its files at once, reads each one as it unfolds, and leaves a large one for when it is asked for', async ({ pairedPage: page, repository, github }) => {
  await cloneOfGitHub(repository);
  const files: Record<string, string> = {};
  for (let index = 0; index < 24; index++) files[`src/board/card-${String(index).padStart(2, '0')}.ts`] = `export const card${index} = ${index};\n`;
  files['package-lock.json'] = Array.from({ length: 12_000 }, (_, index) => `  "dependency-${index}": "1.0.${index}",`).join('\n') + '\n';
  const branch = await pullRequestBranch(repository, 'feature/new-store', [{ message: 'Move the board to the new store', files }]);
  await github({
    login: 'e2e-tester', nameWithOwner: 'e2e/sample-project',
    pulls: [{ number: 31, title: 'Move the board to the new store', headRefName: 'feature/new-store', baseRefName: 'main', ...branch, changedFiles: 25 }],
  });
  // The commands the page sends, from a connection made after this listener.
  const commands: string[] = [];
  page.on('websocket', (socket) => socket.on('framesent', (frame) => {
    try {
      const message = JSON.parse(typeof frame.payload === 'string' ? frame.payload : frame.payload.toString('utf8')) as { type?: string; command?: string };
      if (message.type === 'request' && message.command) commands.push(message.command);
    } catch { /* not a request */ }
  }));
  await page.reload();
  await openRepository(page, repository);
  await section(page, 'GitHub').click();
  await page.getByRole('list', { name: /pull requests$/ }).getByRole('button', { name: /Move the board to the new store/ }).click();
  const viewer = page.getByRole('main');
  await viewer.getByRole('tablist', { name: 'Pull request view' }).getByRole('tab', { name: 'Code' }).click();

  // The list shows with every file folded, the large one saying so.
  const lock = viewer.getByRole('button', { name: 'package-lock.json', exact: true });
  await expect(viewer.getByText('25 files', { exact: true })).toBeVisible();
  await expect(lock).toHaveAttribute('aria-expanded', 'false');
  await expect(viewer.getByText(/^Large file · \d+ KB$/)).toBeVisible();
  expect(commands.filter((command) => command === 'github:pr-file-diff')).toEqual([]);

  const filter = viewer.getByRole('searchbox', { name: 'Filter files' });
  await filter.fill('card-1');
  await expect(viewer.getByText('10 of 25 files', { exact: true })).toBeVisible();
  await expect(viewer.getByRole('button', { name: /card-09\.ts$/ })).toBeHidden();
  await filter.fill('');

  // Expand all reads every file but the large one, which stays folded.
  await viewer.getByRole('button', { name: 'Expand all files' }).click();
  await expect(viewer.getByText('export const card0 = 0;', { exact: true })).toBeVisible();
  await expect(viewer.getByRole('button', { name: /card-23\.ts$/ })).toHaveAttribute('aria-expanded', 'true');
  await expect(lock).toHaveAttribute('aria-expanded', 'false');
  await expect.poll(() => commands.filter((command) => command === 'github:pr-file-diff').length).toBe(24);

  // Unfolded on its own, the large file is read.
  await lock.click();
  await expect(viewer.getByText('"dependency-0": "1.0.0",', { exact: false }).first()).toBeVisible({ timeout: 15_000 });
  expect(commands).toContain('github:pr-files');
  expect(commands).not.toContain('github:pr-diff');
});

test('a pull request’s code is highlighted in the context of its whole files, for all changes and by commit', async ({ pairedPage: page, repository, github }) => {
  await cloneOfGitHub(repository);
  await repository.commit('styles/chart.css', chartStylesheet(), 'Add chart colors');
  const branch = await pullRequestBranch(repository, 'feature/extra-colors', [
    { message: 'Add an extra chart color', files: { 'styles/chart.css': chartStylesheet(['  --color-extra-1: var(--extra-1);\n']) } },
  ]);
  await github({
    login: 'e2e-tester', nameWithOwner: 'e2e/sample-project',
    pulls: [{ number: 41, title: 'Add an extra chart color', headRefName: 'feature/extra-colors', baseRefName: 'main', ...branch, changedFiles: 1 }],
  });
  await page.reload();
  await openRepository(page, repository);
  await section(page, 'GitHub').click();
  await page.getByRole('list', { name: /pull requests$/ }).getByRole('button', { name: /Add an extra chart color/ }).click();
  const viewer = page.getByRole('main');
  await viewer.getByRole('tablist', { name: 'Pull request view' }).getByRole('tab', { name: 'Code' }).click();

  const file = viewer.getByRole('button', { name: /^styles\/\s*chart\.css$/ });
  if (await file.getAttribute('aria-expanded') !== 'true') await file.click();
  await expectHighlightedInContext(viewer.getByRole('code').filter({ hasText: '--color-extra-1' }), '--color-chart-62');

  await viewer.getByRole('button', { name: 'By commit', exact: true }).click();
  if (await file.getAttribute('aria-expanded') !== 'true') await file.click();
  await expectHighlightedInContext(viewer.getByRole('code').filter({ hasText: '--color-extra-1' }), '--color-chart-62');
});

test('the pull request list shows placeholder rows while GitHub answers, and its rows take their place without moving', async ({ pairedPage: page, repository, github }) => {
  await cloneOfGitHub(repository);
  const branch = await pullRequestBranch(repository, 'feature/status-filter', [
    { message: 'Filter tasks by status', files: { 'src/filter-tasks.js': 'export const filterTasks = (list) => list;\n' } },
  ]);
  await github({
    login: 'e2e-tester', nameWithOwner: 'e2e/sample-project', pullListDelayMs: 2_500,
    pulls: [{ number: 24, title: 'Filter tasks by status', headRefName: 'feature/status-filter', baseRefName: 'main', ...branch }],
  });
  await openRepository(page, repository);
  await section(page, 'GitHub').click();

  const loading = page.getByRole('status', { name: 'Loading pull requests' });
  await expect(loading).toBeVisible();
  const placeholder = await loading.locator('.pull-item').first().boundingBox();
  const list = page.getByRole('list', { name: /pull requests$/ });
  const row = list.getByRole('listitem').filter({ hasText: 'Filter tasks by status' });
  await expect(row).toBeVisible();
  await expect(loading).toBeHidden();
  const arrived = await row.boundingBox();
  expect(Math.abs(arrived!.y - placeholder!.y)).toBeLessThanOrEqual(1);
  expect(Math.abs(arrived!.height - placeholder!.height)).toBeLessThanOrEqual(1);
});

test('Refresh on the GitHub section reads the pull request list from GitHub again, without holding the app for it', async ({ pairedPage: page, repository, github, server }) => {
  await cloneOfGitHub(repository);
  const first = await pullRequestBranch(repository, 'feature/status-filter', [
    { message: 'Filter tasks by status', files: { 'src/filter-tasks.js': 'export const filterTasks = (list) => list;\n' } },
  ]);
  const pull = (number: number, title: string, headRefName: string, branch: typeof first) => ({ number, title, headRefName, baseRefName: 'main', ...branch });
  const world = { login: 'e2e-tester', nameWithOwner: 'e2e/sample-project', pulls: [pull(24, 'Filter tasks by status', 'feature/status-filter', first)] };
  await github(world);
  // The list reads the stand-in GitHub has answered, with when each began; a branch's own pull request is another read.
  const listReads = async () => (await readFile(`${server.githubWorld}.log`, 'utf8')).trim().split('\n')
    .map((line) => JSON.parse(line) as { at: number; args: string[] })
    .filter(({ args }) => args[0] === 'pr' && args[1] === 'list' && !args.includes('--head'));
  await openRepository(page, repository);
  await section(page, 'GitHub').click();
  const list = page.getByRole('list', { name: /pull requests$/ });
  await expect(list.getByRole('listitem')).toHaveText([/Filter tasks by status/]);

  // Opened on GitHub meanwhile: the list read moments ago doesn't know it, and nothing polls it.
  const second = await pullRequestBranch(repository, 'feature/due-dates', [
    { message: 'Sort tasks by due date', files: { 'src/sort-tasks.js': 'export const sortTasks = (list) => list;\n' } },
  ]);
  // GitHub is slow to answer this time, far slower than the Git part of a refresh.
  await github({ ...world, pullListDelayMs: 8_000, pulls: [...world.pulls, pull(25, 'Sort tasks by due date', 'feature/due-dates', second)] });
  // Refresh asks GitHub again only for what it answered more than five seconds ago.
  await expect.poll(async () => Date.now() - Math.max(...(await listReads()).map(({ at }) => at)), { timeout: 20_000 }).toBeGreaterThan(5_000);
  const readsBefore = (await listReads()).length;
  const refresh = page.getByRole('button', { name: 'Refresh', exact: true });
  const turning = refresh.locator('g.refresh-icon-turn');
  await refresh.click();

  // The Git part is done long before GitHub answers: the app is usable again while the icon still turns.
  await expect(refresh).toBeEnabled({ timeout: 5_000 });
  await expect(turning).toHaveCount(1);
  // Pressed again meanwhile, it refreshes Git and leaves GitHub's reads to finish, without reading the list again.
  await refresh.click();
  await expect(list.getByRole('button', { name: /Sort tasks by due date/ })).toBeVisible({ timeout: 30_000 });
  await expect(turning).toHaveCount(0, { timeout: 10_000 });
  expect((await listReads()).length).toBe(readsBefore + 1);
});

test('a repository follows the account its address names, then its organization’s, and GitHub is read as that account', async ({ pairedPage: page, repository, github, server }) => {
  await cloneOfGitHub(repository);
  // Checking access reads the destination by its address, past the proxy of `origin`: nothing may reach the network.
  await repository.git('config', 'http.proxy', 'http://127.0.0.1:9');
  // The rule people add to Git to choose an account by organization.
  await repository.git('config', 'url.https://work@github.com/e2e/.insteadOf', 'https://github.com/e2e/');
  const branch = await pullRequestBranch(repository, 'feature/one', [{ message: 'One', files: { 'one.txt': 'one\n' } }]);
  await github({ login: 'personal', otherLogins: ['work'], nameWithOwner: 'e2e/sample-project',
    pulls: [{ number: 1, title: 'One', headRefName: 'feature/one', baseRefName: 'main', ...branch }] });
  await openRepository(page, repository);

  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const settings = page.getByRole('dialog').filter({ has: page.getByRole('button', { name: 'Close settings' }) });
  const tab = (name: string) => settings.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name, exact: true }).click();
  const own = settings.getByRole('combobox', { name: 'GitHub account for this repository' });
  await tab('GitHub accounts');
  await settings.getByRole('button', { name: 'Refresh accounts' }).click();
  await expect(settings.getByRole('combobox', { name: 'Default account' })).toContainText('@personal');
  await tab(repository.name);
  await expect(own).toContainText('From the address · @work');

  await own.click();
  await page.getByRole('option', { name: /^@personal/ }).click();
  await settings.getByRole('button', { name: 'Use @personal for all of e2e' }).click();
  await expect(own).toContainText('Organization · @personal');
  await page.keyboard.press('Escape');
  await expect(settings).toBeHidden();

  await page.getByRole('navigation', { name: 'Repository views' }).getByRole('button', { name: /^GitHub/ }).click();
  await expect(page.getByRole('list', { name: /pull requests$/ }).getByRole('button', { name: /One/ })).toBeVisible();
  const listedAs = async () => (await readFile(`${server.githubWorld}.log`, 'utf8')).trim().split('\n')
    .map((line) => JSON.parse(line) as { args: string[]; login: string }).filter(({ args }) => args[0] === 'pr' && args[1] === 'list').map(({ login }) => login);
  await expect.poll(async () => (await listedAs()).at(-1)).toBe('personal');
  expect(await listedAs()).toContain('work');
});
