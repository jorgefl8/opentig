import { execFile } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import type { Locator, Page } from '@playwright/test';
import { chartStylesheet, expectHighlightedInContext, openRepository } from './support/app';
import { expect, test, type GitRepository } from './support/fixtures';

const execFileAsync = promisify(execFile);

/** Opens the repository and switches the sidebar to History. */
async function openHistory(page: Page, repository: GitRepository) {
  await openRepository(page, repository);
  await page.getByRole('navigation', { name: 'Repository views' }).getByRole('button', { name: 'History' }).click();
  const list = page.getByRole('list', { name: 'Commit history' });
  await expect(list).toBeVisible();
  return list;
}

function commitRow(list: Locator, subject: string) {
  return list.getByRole('listitem').filter({ has: list.page().getByRole('button', { name: subject, exact: true }) });
}

/** Appends `count` empty commits to main in one `git fast-import` run. */
async function appendEmptyCommits(repository: GitRepository, count: number, subject: (index: number) => string) {
  const now = Math.floor(Date.now() / 1000);
  let stream = '';
  for (let index = 1; index <= count; index++) {
    const message = `${subject(index)}\n`;
    stream += `commit refs/heads/main\ncommitter E2E Tester <e2e@example.com> ${now} +0000\ndata ${Buffer.byteLength(message)}\n${message}`;
    stream += index === 1 ? 'from refs/heads/main^0\n\n' : '\n';
  }
  const child = execFileAsync('git', ['fast-import', '--quiet'], { cwd: repository.path });
  child.child.stdin!.end(stream);
  await child;
}

test('history lists commits newest first with their branch and tag names', async ({ pairedPage: page, repository }) => {
  await repository.commit('src/app.js', 'const a = 1;\n', 'Add the app entry point');
  await repository.git('tag', 'v0.1.0');
  await repository.commit('docs/guide.md', '# Guide\n', 'Write the user guide');

  const list = await openHistory(page, repository);

  const subjects = list.getByRole('listitem').getByRole('button', { name: /^(Write the user guide|Add the app entry point|Initial commit)$/ });
  await expect(subjects).toHaveText(['Write the user guide', 'Add the app entry point', 'Initial commit']);

  const head = await repository.git('rev-parse', '--short=7', 'HEAD');
  const latest = commitRow(list, 'Write the user guide');
  await expect(latest.getByRole('button', { name: `Copy hash ${head}` })).toBeVisible();
  await expect(latest).toContainText('main');
  await expect(latest).toContainText('E2E Tester');
  await expect(commitRow(list, 'Add the app entry point')).toContainText('v0.1.0');
});

test('opening a commit shows its message, changed files, and diff', async ({ pairedPage: page, repository }) => {
  await repository.commit('src/app.js', 'const a = 1;\n', 'Add the app entry point');
  await repository.commit('src/app.js', 'const a = 2;\nconst b = 3;\n', 'Tune the app constants\n\nFirst body line.\nSecond body line.\nThird body line.\nFourth body line.\nFifth body line.');
  await repository.commit('docs/guide.md', '# Guide\n', 'Write the user guide');
  const oid = await repository.git('rev-parse', '--short=7', 'HEAD~1');

  const list = await openHistory(page, repository);
  await list.getByRole('button', { name: 'Tune the app constants', exact: true }).click();
  await expect(list.getByRole('button', { name: 'Tune the app constants', exact: true })).toHaveAttribute('aria-pressed', 'true');

  const viewer = page.getByRole('main');
  await expect(viewer.getByRole('heading', { name: 'Tune the app constants', level: 2 })).toBeVisible();
  await expect(viewer.getByRole('code').filter({ hasText: new RegExp(`^${oid}$`) })).toBeVisible();
  await expect(viewer.getByText(/First body line\./)).toBeVisible();
  // A long message starts folded and opens on request.
  await viewer.getByRole('button', { name: 'Show full description' }).click();
  await expect(viewer.getByText(/Fifth body line\./)).toBeVisible();

  // The commit's only file starts folded; its header unfolds the diff.
  const file = viewer.getByRole('button', { name: /^src\/\s*app\.js$/ });
  await expect(file).toBeVisible();
  await expect(viewer.getByText(/^\+2−1$/)).toBeVisible();
  if (await file.getAttribute('aria-expanded') !== 'true') await file.click();
  await expect(file).toHaveAttribute('aria-expanded', 'true');
  await expect(viewer.getByRole('code').filter({ hasText: 'const b = 3;' })).toBeVisible();
  await file.click();
  await expect(file).toHaveAttribute('aria-expanded', 'false');
  await expect(viewer.getByRole('code').filter({ hasText: 'const b = 3;' })).toBeHidden();
});

test('a commit shows what happened to each file with a status letter, in the list and in the viewer', async ({ pairedPage: page, repository }) => {
  await repository.commit('keep.txt', 'one\ntwo\nthree\nfour\nfive\n', 'Add a file to keep');
  await repository.commit('gone.txt', 'gone\n', 'Add a file to remove');
  await writeFile(path.join(repository.path, 'keep.txt'), 'one\ntwo\nthree\nfour\nsix\n');
  await writeFile(path.join(repository.path, 'fresh.txt'), 'fresh\n');
  await repository.git('rm', '-q', 'gone.txt');
  await repository.git('mv', 'README.md', 'GUIDE.md');
  await repository.git('add', '-A');
  await repository.git('commit', '-q', '-m', 'Four kinds of change');

  const list = await openHistory(page, repository);
  const row = commitRow(list, 'Four kinds of change');
  await row.hover();
  await row.getByRole('button', { name: 'Expand commit' }).click();
  for (const status of ['Added', 'Deleted', 'Modified', 'Renamed']) await expect(row.getByRole('img', { name: status, exact: true })).toHaveCount(1);

  await row.getByRole('button', { name: 'Four kinds of change', exact: true }).click();
  const viewer = page.getByRole('main');
  const header = (file: RegExp) => viewer.locator('.diff-file-header').filter({ has: page.getByRole('button', { name: file }) });
  await expect(header(/^fresh\.txt$/).getByRole('img', { name: 'Added', exact: true })).toHaveText('A');
  await expect(header(/^gone\.txt$/).getByRole('img', { name: 'Deleted', exact: true })).toHaveText('D');
  await expect(header(/^keep\.txt$/).getByRole('img', { name: 'Modified', exact: true })).toHaveText('M');
  await expect(header(/^GUIDE\.md$/).getByRole('img', { name: 'Renamed', exact: true })).toHaveText('R');
  // Only the side that has lines is counted, so a deletion does not read "+0 −1".
  await expect(header(/^gone\.txt$/)).toContainText('−1');
  await expect(header(/^gone\.txt$/)).not.toContainText('+0');
  await expect(header(/^fresh\.txt$/)).not.toContainText('−0');
});

test('a long file name stays in its row, with what changed in view and the whole path in a tooltip beside it', async ({ pairedPage: page, repository }) => {
  const folder = 'src/orchestration/connection-presentation-projection/integration';
  const long = `${folder}/EnvironmentConnectionPresentationProjectionLayer.integration.test.ts`;
  await repository.commit('notes.txt', 'short\n', 'Start notes');
  await mkdir(path.join(repository.path, folder), { recursive: true });
  await writeFile(path.join(repository.path, long), 'one\ntwo\n');
  await repository.commit('notes.txt', 'short\nlonger\n', 'Add a file with a long name');
  await repository.git('add', '-A');
  await repository.git('commit', '-q', '--amend', '--no-edit');
  const list = await openHistory(page, repository);
  const row = commitRow(list, 'Add a file with a long name');
  await row.hover();
  await row.getByRole('button', { name: 'Expand commit' }).click();
  await expect(row).toContainText('2 files');

  const right = async (locator: Locator) => { const box = (await locator.boundingBox())!; return box.x + box.width; };
  const panelRight = await right(list);
  // One long name used to widen every row, so the short one lost its counts and status too.
  for (const status of ['Added', 'Modified']) expect(await right(row.getByRole('img', { name: status, exact: true }))).toBeLessThanOrEqual(panelRight);

  await row.getByRole('button', { name: `Open the diff of ${long}` }).hover();
  const tooltip = page.locator('[data-slot="tooltip-content"]').filter({ hasText: long });
  await expect(tooltip).toBeVisible();
  // Beside the sidebar, once it has slid into place, and with its text inside.
  await expect.poll(async () => (await tooltip.boundingBox())!.x - panelRight).toBeLessThan(24);
  expect(await tooltip.evaluate((element) => {
    const text = document.createRange();
    text.selectNodeContents(element.firstChild!);
    return text.getBoundingClientRect().right <= element.getBoundingClientRect().right;
  })).toBe(true);
});

test('a commit with hundreds of files draws the ones in view and reaches the last one and the commits after it', async ({ pairedPage: page, repository }) => {
  const files = 600;
  const name = (index: number) => `file-${String(index).padStart(3, '0')}.txt`;
  await mkdir(path.join(repository.path, 'many'));
  await Promise.all(Array.from({ length: files }, (_, index) => writeFile(path.join(repository.path, 'many', name(index)), `line ${index}\n`)));
  await repository.git('add', '-A');
  await repository.git('commit', '-q', '-m', 'Squash a large branch');
  const list = await openHistory(page, repository);
  const row = commitRow(list, 'Squash a large branch');
  const open = (index: number) => row.getByRole('button', { name: `Open the diff of many/${name(index)}` });
  await row.hover();
  await row.getByRole('button', { name: 'Expand commit' }).click();
  await expect(row).toContainText(`${files} files`);
  await expect(open(0)).toBeVisible();
  expect(await row.getByRole('button', { name: /^Open the diff of/ }).count()).toBeLessThan(100);

  // Scrolled by hand to the end: the last file is there, then the commit that comes after this one.
  await list.evaluate((element) => { element.scrollTop = element.scrollHeight; });
  await expect(open(files - 1)).toBeInViewport();
  await expect(open(0)).toHaveCount(0);
  const next = commitRow(list, 'Initial commit');
  await expect(next).toBeInViewport();
  const bottom = (box: { y: number; height: number } | null) => box!.y + box!.height;
  expect((await next.boundingBox())!.y).toBeGreaterThanOrEqual(bottom(await open(files - 1).boundingBox()));

  await open(files - 1).click();
  await expect(page.getByRole('main').getByRole('code').filter({ hasText: `line ${files - 1}` })).toBeVisible();
  await row.getByRole('button', { name: 'Collapse commit' }).click();
  await expect(open(files - 1)).toHaveCount(0);
  await expect(next).toBeInViewport();
});

test('a single file picked from an expanded commit opens alone, including a rename', async ({ pairedPage: page, repository }) => {
  await repository.git('mv', 'README.md', 'README.txt');
  await repository.commit('docs/guide.md', '# Guide\n', 'Rename the readme and add a guide');

  const list = await openHistory(page, repository);
  const row = commitRow(list, 'Rename the readme and add a guide');
  // The chevron appears when the row is hovered or focused.
  await row.hover();
  await row.getByRole('button', { name: 'Expand commit' }).click();
  await expect(row.getByRole('button', { name: 'Collapse commit' })).toHaveAttribute('aria-expanded', 'true');
  await expect(row).toContainText('2 files');

  await row.getByRole('button', { name: 'Open the diff of docs/guide.md' }).click();
  const viewer = page.getByRole('main');
  await expect(viewer.getByRole('heading', { name: 'Rename the readme and add a guide', level: 2 })).toBeVisible();
  await expect(viewer.getByRole('button', { name: /^docs\/\s*guide\.md$/ })).toHaveAttribute('aria-expanded', 'true');
  await expect(viewer.getByRole('code').filter({ hasText: '# Guide' })).toBeVisible();
  await expect(viewer.getByRole('button', { name: 'README.txt', exact: true })).toBeHidden();

  await row.getByRole('button', { name: 'Open the diff of README.txt' }).click();
  await expect(viewer.getByRole('button', { name: 'README.txt', exact: true })).toBeVisible();
  await expect(viewer.getByText('from README.md')).toBeVisible();

  // The whole commit has "Expand all files" and "Collapse all files", so only the exact name is this button.
  await viewer.getByRole('button', { name: 'All files', exact: true }).click();
  await expect(viewer.getByRole('button', { name: 'All files', exact: true })).toBeHidden();
  await expect(viewer.getByRole('button', { name: 'README.txt', exact: true })).toBeVisible();
  await expect(viewer.getByRole('button', { name: /^docs\/\s*guide\.md$/ })).toBeVisible();
});

test('a commit’s diff is highlighted in the context of its whole file, and the unmodified lines above its hunk unfold', async ({ pairedPage: page, repository }) => {
  await repository.commit('styles/chart.css', chartStylesheet(), 'Add chart colors');
  await repository.commit('styles/chart.css', chartStylesheet(['  --color-extra-1: var(--extra-1);\n', '  --color-extra-2: var(--extra-2);\n']), 'Add extra chart colors');

  const list = await openHistory(page, repository);
  await list.getByRole('button', { name: 'Add extra chart colors', exact: true }).click();
  const viewer = page.getByRole('main');
  const file = viewer.getByRole('button', { name: /^styles\/\s*chart\.css$/ });
  if (await file.getAttribute('aria-expanded') !== 'true') await file.click();
  const code = viewer.getByRole('code').filter({ hasText: '--color-extra-1' });
  // The hunk starts 59 lines into the `:root` block; read with them, its properties are colored as such.
  await expectHighlightedInContext(code, '--color-chart-62');
  await expectHighlightedInContext(code, '--color-extra-1');

  const firstLine = code.locator('[data-line]').filter({ hasText: /^\s*--color-chart-1: / });
  await expect(firstLine).toHaveCount(0);
  // The row of unmodified lines spans the gutter and the code; its button is in the first.
  await code.locator('[data-separator]').filter({ hasText: '59 unmodified lines' }).locator('[data-expand-button]').first().click();
  await expect(firstLine).toBeVisible();
  await expect(code.getByText('59 unmodified lines')).toBeHidden();
  await expectHighlightedInContext(code, '--color-chart-1');

  // The same file opened alone, from the commit's row, is highlighted the same way.
  const row = commitRow(list, 'Add extra chart colors');
  await row.hover();
  await row.getByRole('button', { name: 'Expand commit' }).click();
  await row.getByRole('button', { name: 'Open the diff of styles/chart.css' }).click();
  await expect(viewer.getByRole('button', { name: 'All files', exact: true })).toBeVisible();
  await expectHighlightedInContext(viewer.getByRole('code').filter({ hasText: '--color-extra-1' }), '--color-chart-62');
});

test('searching history counts matches and moves between them', async ({ pairedPage: page, repository }) => {
  await repository.commit('src/app.js', 'const a = 1;\n', 'Add the app entry point');
  await repository.commit('docs/guide.md', '# Guide\n', 'Write the user guide');
  await repository.commit('src/app.js', 'const a = 2;\n', 'Tune the app constants');

  await openHistory(page, repository);
  const search = page.getByRole('searchbox', { name: 'Search loaded commits' });
  const count = page.getByRole('status').filter({ hasText: /match|of/ });

  await search.fill('app');
  await expect(count).toHaveText('2 matches');
  await search.press('Enter');
  await expect(count).toHaveText('1 of 2');
  await page.getByRole('button', { name: 'Next matching commit' }).click();
  await expect(count).toHaveText('2 of 2');
  await search.press('Enter');
  await expect(count).toHaveText('1 of 2');

  // Hashes are searchable too.
  await search.fill(await repository.git('rev-parse', '--short=7', 'HEAD~1'));
  await expect(count).toHaveText('1 match');

  await search.fill('no commit says this');
  await expect(count).toHaveText('0 matches');
  await expect(page.getByRole('button', { name: 'Next matching commit' })).toBeDisabled();
});

test('load more adds older commits to the history that search covers', async ({ pairedPage: page, repository }) => {
  // One page holds 100 commits; these push the initial commit onto the second.
  await appendEmptyCommits(repository, 101, (index) => `Routine change ${index}`);

  const list = await openHistory(page, repository);
  await expect(list.getByRole('button', { name: 'Routine change 101', exact: true })).toBeVisible();
  const search = page.getByRole('searchbox', { name: 'Search loaded commits' });
  const count = page.getByRole('status').filter({ hasText: /match|of/ });
  await search.fill('Initial commit');
  await expect(count).toHaveText('0 matches');

  await page.getByRole('button', { name: 'Load more' }).click();
  await expect(count).toHaveText('1 match');
  await search.press('Enter');
  await expect(list.getByRole('button', { name: 'Initial commit', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Load more' })).toBeHidden();
});

test('group merges folds a merged side branch under its merge commit', async ({ pairedPage: page, repository }) => {
  await repository.git('checkout', '-q', '-b', 'feature');
  await repository.commit('feature.txt', 'feature\n', 'Build the feature');
  await repository.git('checkout', '-q', 'main');
  await repository.commit('main.txt', 'main\n', 'Keep main moving');
  await repository.git('merge', '-q', '--no-ff', '-m', 'Merge the feature branch', 'feature');

  const list = await openHistory(page, repository);
  await expect(list.getByRole('img', { name: /^Merge commit/ })).toBeVisible();
  await expect(list.getByRole('button', { name: 'Build the feature', exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'History options' }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Group merges' }).click();
  await page.keyboard.press('Escape');
  await expect(list.getByRole('button', { name: 'Build the feature', exact: true })).toBeHidden();
  await expect(list.getByRole('button', { name: 'Keep main moving', exact: true })).toBeVisible();

  await commitRow(list, 'Merge the feature branch').getByRole('button', { name: '1 grouped' }).click();
  await expect(list.getByRole('button', { name: 'Build the feature', exact: true })).toBeVisible();

  // The merge commit has no changes of its own and says so.
  await list.getByRole('button', { name: 'Merge the feature branch', exact: true }).click();
  await expect(page.getByText('This merge commit has no changes of its own.')).toBeVisible();
});

test('rows above a busy stretch of the graph start their text right after their own lane', async ({ pairedPage: page, repository }) => {
  // Two branches open at once below, then plain commits on top: the top rows carry one lane.
  for (const branch of ['left', 'right']) {
    await repository.git('switch', '-q', '-c', branch, 'main');
    await repository.commit(`${branch}.txt`, `${branch}\n`, `Work on ${branch}`);
  }
  await repository.git('switch', '-q', 'main');
  await repository.commit('main.txt', 'main\n', 'Keep main moving');
  await repository.git('merge', '-q', '--no-ff', '-m', 'Merge left', 'left');
  await repository.git('merge', '-q', '--no-ff', '-m', 'Merge right', 'right');
  await repository.commit('after.txt', 'after\n', 'Polish after the merges');

  const list = await openHistory(page, repository);
  const textStart = async (subject: string) => {
    const row = await commitRow(list, subject).boundingBox();
    const text = await list.getByRole('button', { name: subject, exact: true }).boundingBox();
    return text!.x - row!.x;
  };
  const top = await textStart('Polish after the merges');
  const starts = await Promise.all(['Merge right', 'Merge left', 'Work on left', 'Work on right', 'Keep main moving'].map(textStart));
  // One 14px lane between the row's padding and the gap before its text.
  expect(top).toBeCloseTo(28, 0);
  expect(Math.max(...starts)).toBeGreaterThanOrEqual(top + 28);
});

test('the latest local commit can be undone, leaving its changes staged', async ({ pairedPage: page, repository }) => {
  await repository.addRemote();
  await repository.commit('src/app.js', 'const a = 1;\n', 'Add the app entry point');
  const initial = await repository.git('rev-parse', 'HEAD~1');

  const list = await openHistory(page, repository);
  const local = commitRow(list, 'Add the app entry point');
  await expect(local.getByRole('img', { name: 'Not published' })).toBeVisible();
  // Published commits cannot be undone.
  await expect(commitRow(list, 'Initial commit').getByRole('button', { name: /^Undo commit/ })).toHaveCount(0);

  await local.hover();
  await local.getByRole('button', { name: /^Undo commit/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Undo the last local commit?' });
  await expect(dialog).toContainText('Add the app entry point');
  await dialog.getByRole('button', { name: 'Undo and stage changes' }).click();
  await expect(dialog).toBeHidden();

  // OpenTig moves to Changes with the file staged and the message restored.
  await expect(page.getByRole('tree', { name: 'Staged' }).getByRole('treeitem', { name: /src\/app\.js/ })).toBeVisible();
  await expect(page.getByRole('group', { name: 'Create commit' }).getByRole('textbox', { name: 'Commit message' })).toHaveValue('Add the app entry point');
  await expect.poll(() => repository.git('rev-parse', 'HEAD')).toBe(initial);
  expect(await repository.git('diff', '--cached', '--name-status')).toBe('A\tsrc/app.js');
});

test('copying a commit hash from its menu puts the full hash on the clipboard', async ({ pairedPage: page, repository, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await repository.commit('src/app.js', 'const a = 1;\n', 'Add the app entry point');
  const oid = await repository.git('rev-parse', 'HEAD');

  const list = await openHistory(page, repository);
  await list.getByRole('button', { name: 'Add the app entry point', exact: true }).click();
  await page.getByRole('button', { name: 'More commit actions' }).click();
  await page.getByRole('menuitem', { name: 'Copy full hash' }).click();

  await expect(page.getByText('Hash copied')).toBeVisible();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(oid);
});

test('a branch checked out in a terminal shows its own history, and the previous branch’s comes back when it is checked out again', async ({ pairedPage: page, repository }) => {
  await repository.commit('src/main.js', 'main\n', 'Work on main');
  await repository.git('switch', '-q', '-c', 'feature', 'HEAD~1');
  await repository.commit('src/feature.js', 'feature\n', 'Work on the feature');
  await repository.git('switch', '-q', 'main');

  const list = await openHistory(page, repository);
  const subject = (name: string) => list.getByRole('button', { name, exact: true });
  await expect(subject('Work on main')).toBeVisible();

  await repository.git('switch', '-q', 'feature');
  await expect(subject('Work on the feature')).toBeVisible();
  await expect(subject('Work on main')).toBeHidden();

  await repository.git('switch', '-q', 'main');
  await expect(subject('Work on main')).toBeVisible();
  await expect(subject('Work on the feature')).toBeHidden();
});

test("a file's history follows its rename, opens each commit on the file's diff, and goes back to the file", async ({ pairedPage: page, repository }) => {
  await repository.commit('src/tasks.js', 'one\n', 'Add tasks');
  await repository.commit('src/tasks.js', 'one\ntwo\n', 'Extend tasks');
  await repository.commit('other.txt', 'unrelated\n', 'Touch another file');
  await repository.git('mv', 'src/tasks.js', 'src/filter-tasks.js');
  await repository.git('commit', '-q', '-m', 'Rename tasks');
  await repository.commit('src/filter-tasks.js', 'one\ntwo\nthree\n', 'Filter tasks');

  await openRepository(page, repository);
  await page.getByRole('navigation', { name: 'Repository views' }).getByRole('button', { name: 'Files' }).click();
  const tree = page.getByRole('tree', { name: 'Files' });
  await tree.getByRole('treeitem', { name: 'src' }).click();
  await tree.getByRole('treeitem', { name: 'filter-tasks.js' }).click();
  await expect(page.getByRole('textbox', { name: 'src/filter-tasks.js' })).toContainText('three');
  await page.getByRole('button', { name: 'History of filter-tasks.js' }).click();

  // Only the commits that changed the file, under the name it had in each.
  const list = page.getByRole('list', { name: 'Commits that changed src/filter-tasks.js' });
  await expect(list.getByRole('listitem').getByRole('button', { name: /tasks$/ })).toHaveText(['Filter tasks', 'Rename tasks', 'Extend tasks', 'Add tasks']);
  await expect(list.getByRole('button', { name: 'Touch another file' })).toBeHidden();
  await expect(commitRow(list, 'Rename tasks')).toContainText('from src/tasks.js');
  await expect(commitRow(list, 'Extend tasks')).toContainText('as src/tasks.js');

  // The newest change of the file shows at once; another commit opens on its diff of this file only.
  const viewer = page.getByRole('main');
  await expect(viewer.getByRole('heading', { name: 'Filter tasks', level: 2 })).toBeVisible();
  await list.getByRole('button', { name: 'Extend tasks', exact: true }).click();
  await expect(viewer.getByRole('heading', { name: 'Extend tasks', level: 2 })).toBeVisible();
  await expect(viewer.getByRole('code').filter({ hasText: 'two' })).toBeVisible();
  await expect(viewer.getByText('other.txt')).toBeHidden();
  await expect(viewer.getByRole('button', { name: 'All files' })).toBeVisible();

  // One step back returns to the file, and History lists every commit again.
  await page.getByRole('button', { name: 'Back to filter-tasks.js' }).click();
  await expect(page.getByRole('textbox', { name: 'src/filter-tasks.js' })).toContainText('three');
  await page.getByRole('navigation', { name: 'Repository views' }).getByRole('button', { name: 'History' }).click();
  await expect(page.getByRole('list', { name: 'Commit history' }).getByRole('button', { name: 'Touch another file', exact: true })).toBeVisible();
});

test("a file's history opens from the Files context menu and clears to every commit", async ({ pairedPage: page, repository }) => {
  await repository.commit('notes.txt', 'Some notes\n', 'Add notes');
  await repository.commit('docs/guide.md', '# Guide\n', 'Write the guide');

  await openRepository(page, repository);
  await page.getByRole('navigation', { name: 'Repository views' }).getByRole('button', { name: 'Files' }).click();
  await page.getByRole('tree', { name: 'Files' }).getByRole('treeitem', { name: 'notes.txt' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Show History' }).click();

  const list = page.getByRole('list', { name: 'Commits that changed notes.txt' });
  await expect(list.getByRole('listitem')).toHaveCount(1);
  await expect(list.getByRole('button', { name: 'Add notes', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Show every commit' }).click();
  await expect(page.getByRole('list', { name: 'Commit history' }).getByRole('button', { name: 'Write the guide', exact: true })).toBeVisible();
});

test("a file's history opened from a commit keeps that commit on screen, on the file", async ({ pairedPage: page, repository }) => {
  await repository.commit('notes.txt', 'one\n', 'Add notes');
  await repository.commit('notes.txt', 'one\ntwo\n', 'Extend notes');
  await repository.commit('notes.txt', 'one\ntwo\nthree\n', 'Finish notes');

  const list = await openHistory(page, repository);
  await list.getByRole('button', { name: 'Extend notes', exact: true }).click();
  const viewer = page.getByRole('main');
  await expect(viewer.getByRole('heading', { name: 'Extend notes', level: 2 })).toBeVisible();
  await viewer.getByRole('button', { name: 'File history' }).click();

  const fileList = page.getByRole('list', { name: 'Commits that changed notes.txt' });
  await expect(fileList.getByRole('listitem')).toHaveCount(3);
  // Not replaced by the file's newest commit once the list arrives.
  await expect(fileList.getByRole('button', { name: 'Extend notes', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(viewer.getByRole('heading', { name: 'Extend notes', level: 2 })).toBeVisible();
  await expect(viewer.getByRole('button', { name: 'All files' })).toBeVisible();
});
