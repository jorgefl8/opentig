import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { openRepository } from './support/app';
import { expect, test } from './support/fixtures';

const PHONE = { width: 390, height: 844 };

/** Opens Settings on `section`; Settings otherwise reopens on the last section shown. */
async function openSettings(page: Page, section = 'General') {
  await page.getByRole('button', { name: 'Settings' }).click();
  const settings = page.getByRole('dialog').filter({ has: page.getByRole('button', { name: 'Close settings' }) });
  await settings.getByRole('button', { name: section, exact: true }).click();
  const opened = page.getByRole('dialog', { name: section });
  await expect(opened.getByRole('heading', { name: section, level: 2 })).toBeVisible();
  return opened;
}

/** What each sidebar section shows first, so a test can tell which one is open. */
function sectionContent(page: Page) {
  const sidebar = page.getByRole('complementary');
  return {
    changes: sidebar.getByText('No changes'),
    files: sidebar.getByRole('tree', { name: 'Files' }),
    history: sidebar.getByRole('list', { name: 'Commit history' }),
    github: sidebar.getByText(/pull requests are unavailable here/),
    search: sidebar.getByRole('textbox', { name: 'Search in repository' }),
  };
}

/** The text a drag or double-click left selected on the page. */
function selectedText(page: Page) {
  return page.evaluate(() => window.getSelection()?.toString() ?? '');
}

test('dragging or double-clicking app chrome selects nothing, while diff text stays selectable', async ({ pairedPage: page, repository }) => {
  await repository.commit('src/app.js', 'const a = 1;\nconst total = 2;\n', 'Add app');
  await writeFile(path.join(repository.path, 'src/app.js'), 'const a = 1;\nconst total = 3;\n');
  await openRepository(page, repository);
  const sidebar = page.getByRole('complementary');
  await page.getByRole('navigation', { name: 'Repository views' }).getByRole('button', { name: 'Changes 1' }).click();
  const row = sidebar.getByRole('treeitem', { name: /^View changes for src\/app\.js / });
  await row.getByRole('button', { name: 'View changes for src/app.js' }).click();
  const code = page.getByRole('code');
  await expect(code).toContainText('const total = 3;');

  // A drag from the summary above the list of changes across the list.
  const summary = sidebar.getByText('1 change', { exact: true });
  const from = (await summary.boundingBox())!;
  const to = (await row.boundingBox())!;
  await page.mouse.move(from.x + 4, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width - 4, to.y + to.height / 2, { steps: 10 });
  await page.mouse.up();
  expect(await selectedText(page)).toBe('');
  await summary.dblclick();
  expect(await selectedText(page)).toBe('');

  // The diff is content to read and copy.
  await code.getByText('total', { exact: true }).last().dblclick();
  expect(await selectedText(page)).toBe('total');
});

test('the theme chosen in Settings applies at once and is kept after a reload', async ({ pairedPage: page, repository }) => {
  await openRepository(page, repository);
  const html = page.locator('html');
  await expect(html).toHaveClass(/\blight\b/);

  const settings = await openSettings(page, 'Appearance');
  const theme = settings.getByRole('radiogroup', { name: 'Theme' });
  await expect(theme.getByRole('radio', { name: 'System' })).toBeChecked();
  await theme.getByRole('radio', { name: 'Dark' }).click();
  await expect(html).toHaveClass(/\bdark\b/);

  await page.reload();
  await expect(page.getByRole('combobox', { name: 'Select project or repository' })).toContainText(repository.name);
  await expect(html).toHaveClass(/\bdark\b/);
  const reopened = await openSettings(page, 'Appearance');
  await expect(reopened.getByRole('radiogroup', { name: 'Theme' }).getByRole('radio', { name: 'Dark' })).toBeChecked();

  await reopened.getByRole('radiogroup', { name: 'Theme' }).getByRole('radio', { name: 'Light' }).click();
  await expect(html).toHaveClass(/\blight\b/);
  await expect(html).not.toHaveClass(/\bdark\b/);
});

test('the System theme follows the device color scheme', async ({ pairedPage: page, repository }) => {
  await openRepository(page, repository);
  const html = page.locator('html');

  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(html).toHaveClass(/\bdark\b/);
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(html).toHaveClass(/\blight\b/);
  await expect(html).not.toHaveClass(/\bdark\b/);
});

test('the sidebar collapses to a rail with its button and Ctrl+B, and stays collapsed after a reload', async ({ pairedPage: page, repository }) => {
  await openRepository(page, repository);
  const views = page.getByRole('navigation', { name: 'Repository views' });
  await page.keyboard.press('Control+3');
  await expect(sectionContent(page).history).toBeVisible();

  await views.getByRole('button', { name: 'Collapse sidebar' }).click();
  await expect(views.getByRole('button', { name: 'Expand sidebar' })).toBeVisible();
  await expect(sectionContent(page).history).toBeHidden();

  await page.keyboard.press('Control+b');
  await expect(views.getByRole('button', { name: 'Collapse sidebar' })).toBeVisible();
  await expect(sectionContent(page).history).toBeVisible();

  await page.keyboard.press('Control+b');
  await expect(views.getByRole('button', { name: 'Expand sidebar' })).toBeVisible();
  await page.reload();
  await expect(views.getByRole('button', { name: 'Expand sidebar' })).toBeVisible();

  // A rail icon opens the sidebar on that section.
  await views.getByRole('button', { name: 'Search' }).click();
  await expect(views.getByRole('button', { name: 'Collapse sidebar' })).toBeVisible();
  await expect(sectionContent(page).search).toBeVisible();
});

test('dragging the edge of the sidebar resizes it as it moves, and the width is kept', async ({ pairedPage: page, repository }) => {
  await openRepository(page, repository);
  const sidebar = page.getByRole('complementary');
  const edge = page.getByRole('separator', { name: 'Resize sidebar' });
  const width = async () => Math.round((await sidebar.boundingBox())!.width);
  const start = await width();
  const grip = (await edge.boundingBox())!;
  const x = grip.x + grip.width / 2;
  const y = grip.y + grip.height / 2;

  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 60, y, { steps: 6 });
  // The sidebar follows the pointer before the button is released.
  await expect.poll(width).toBe(start + 60);
  await page.mouse.move(x + 90, y, { steps: 3 });
  await page.mouse.up();
  await expect.poll(width).toBe(start + 90);
  await expect(edge).toHaveAttribute('aria-valuenow', String(start + 90));

  await page.reload();
  await expect.poll(width).toBe(start + 90);
  // A drag that is called off puts the sidebar back where it was.
  await edge.dblclick();
  await expect.poll(width).toBe(start);
});

test('holding Ctrl shows the number that opens each section, and letting go hides them', async ({ pairedPage: page, repository }) => {
  await openRepository(page, repository);
  // Decorative and hidden from assistive technology, so only their class finds them.
  const digits = page.getByRole('navigation', { name: 'Repository views' }).locator('.sidebar-tab-shortcut');
  await expect(digits).toHaveCount(5);
  await expect(digits.first()).toBeHidden();

  await page.keyboard.down('Control');
  for (let index = 0; index < 5; index += 1) await expect(digits.nth(index)).toBeVisible();
  expect(await digits.evaluateAll((items) => items.map((item) => getComputedStyle(item, '::after').content))).toEqual(['"1"', '"2"', '"3"', '"4"', '"5"']);
  // The hint follows the sidebar into its rail.
  await page.keyboard.press('b');
  await expect(page.getByRole('navigation', { name: 'Repository views' }).getByRole('button', { name: 'Expand sidebar' })).toBeVisible();
  await expect(digits.first()).toBeVisible();
  await page.keyboard.up('Control');
  await expect(digits.first()).toBeHidden();
});

test('Ctrl+1 to Ctrl+5 open each sidebar section, and the last one is reopened after a reload', async ({ pairedPage: page, repository }) => {
  await openRepository(page, repository);
  const sections = sectionContent(page);

  await page.keyboard.press('Control+1');
  await expect(sections.changes).toBeVisible();
  await page.keyboard.press('Control+2');
  await expect(sections.files).toBeVisible();
  await page.keyboard.press('Control+3');
  await expect(sections.history).toBeVisible();
  await page.keyboard.press('Control+4');
  await expect(sections.github).toBeVisible();
  await page.keyboard.press('Control+5');
  await expect(sections.search).toBeVisible();

  await page.keyboard.press('Control+3');
  await expect(sections.history).toBeVisible();
  await page.reload();
  await expect(sections.history).toBeVisible();
});

test('the settings search opens a setting that is folded away, with the keyboard on it', async ({ pairedPage: page, repository }) => {
  await openRepository(page, repository);
  await openSettings(page);
  // The dialog is named after the page it shows, which the search changes.
  const settings = page.getByRole('dialog').filter({ has: page.getByRole('button', { name: 'Close settings' }) });
  const search = settings.getByRole('textbox', { name: 'Search settings' });
  await search.fill('nothing like this');
  await expect(settings.getByText('No settings match')).toBeVisible();
  await search.fill('lan');
  await search.press('Enter');
  const lan = settings.getByRole('switch', { name: 'LAN access' });
  await expect(lan).toBeInViewport();
  await expect(lan).toBeFocused();

  // Escape takes the search back first, and only then closes Settings.
  await search.fill('theme');
  await search.press('Escape');
  await expect(search).toHaveValue('');
  await expect(settings).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(settings).toBeHidden();
});

test('a shortcut rebound in Settings replaces the default one', async ({ pairedPage: page, repository }) => {
  await openRepository(page, repository);
  const settings = await openSettings(page, 'Shortcuts');
  const general = settings.getByRole('region', { name: 'General' }).first();

  await general.getByRole('button', { name: 'Ctrl B' }).click();
  await expect(general.getByRole('button', { name: 'Press a key…' })).toBeVisible();
  await page.keyboard.press('Control+Shift+K');
  await expect(general.getByRole('button', { name: 'Ctrl Shift K' })).toBeVisible();

  await settings.getByRole('button', { name: 'Close settings' }).click();
  await expect(settings).toBeHidden();
  const views = page.getByRole('navigation', { name: 'Repository views' });

  await page.keyboard.press('Control+b');
  await expect(views.getByRole('button', { name: 'Collapse sidebar' })).toBeVisible();
  await page.keyboard.press('Control+Shift+K');
  await expect(views.getByRole('button', { name: 'Expand sidebar' })).toBeVisible();

  // Resetting restores the default.
  const reopened = await openSettings(page, 'Shortcuts');
  await reopened.getByRole('region', { name: 'General' }).first().getByRole('button', { name: 'Reset to default' }).click();
  await expect(reopened.getByRole('region', { name: 'General' }).first().getByRole('button', { name: 'Ctrl B' })).toBeVisible();
  await reopened.getByRole('button', { name: 'Close settings' }).click();
  await page.keyboard.press('Control+b');
  await expect(views.getByRole('button', { name: 'Collapse sidebar' })).toBeVisible();
});

test('a phone shows one pane at a time with bottom tabs and a back arrow in viewers', async ({ pairedPage: page, repository }) => {
  await repository.commit('src/app.js', 'const a = 1;\n', 'Add the app entry point');
  await openRepository(page, repository);
  await page.setViewportSize(PHONE);

  const tabs = page.getByRole('navigation', { name: 'Repository views' });
  await expect(page.getByRole('button', { name: `Repository: ${repository.name}` })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Collapse sidebar' })).toBeHidden();

  await tabs.getByRole('button', { name: 'History' }).click();
  const list = page.getByRole('list', { name: 'Commit history' });
  await list.getByRole('button', { name: 'Add the app entry point', exact: true }).click();

  // The viewer replaces the list, and focus moves to its back arrow.
  const back = page.getByRole('button', { name: 'Back' });
  await expect(back).toBeFocused();
  await expect(page.getByRole('heading', { name: 'Add the app entry point', level: 2 })).toBeVisible();
  await expect(list).toBeHidden();

  await back.click();
  await expect(list).toBeVisible();
  await expect(page.getByRole('button', { name: 'Branch: main' })).toBeVisible();

  await tabs.getByRole('button', { name: 'Search' }).click();
  await expect(page.getByRole('textbox', { name: 'Search in repository' })).toBeVisible();
});

test('on a phone, sliding along the bottom bar opens the section it is let go on', async ({ pairedPage: page, repository }) => {
  await openRepository(page, repository);
  await page.setViewportSize(PHONE);
  const tabs = page.getByRole('navigation', { name: 'Repository views' });
  await tabs.getByRole('button', { name: 'Files' }).click();
  await expect(tabs.locator('canvas').first()).toBeAttached();
  const from = (await tabs.getByRole('button', { name: 'Files' }).boundingBox())!, to = (await tabs.getByRole('button', { name: 'GitHub' }).boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 12 });
  await page.mouse.up();
  await expect(tabs.getByRole('button', { name: 'GitHub' })).toHaveAttribute('aria-current', 'page');
});

test('on a phone the bar switches repository, branch or worktree from its two lists', async ({ pairedPage: page, repository }) => {
  await repository.git('branch', 'fix/login');
  await repository.git('worktree', 'add', '-q', '-b', 'agent/export', `${repository.path}-export`);
  await openRepository(page, repository);
  await page.setViewportSize(PHONE);

  // Two taps: the branch in the bar, then the one wanted.
  await page.getByRole('button', { name: 'Branch: main' }).click();
  const branches = page.getByRole('dialog', { name: 'Branches' });
  await branches.getByRole('combobox', { name: 'Search branches…' }).fill('login');
  await expect(branches.getByRole('option')).toHaveCount(1);
  await branches.getByRole('option', { name: 'fix/login' }).click();
  await expect(branches).toBeHidden();
  await expect(page.getByRole('button', { name: 'Branch: fix/login' })).toBeVisible();
  expect(await repository.git('branch', '--show-current')).toBe('fix/login');

  // The search starts empty again, and the worktrees are a step inside with a way back.
  await page.getByRole('button', { name: 'Branch: fix/login' }).click();
  await expect(branches.getByRole('combobox', { name: 'Search branches…' })).toHaveValue('');
  await expect(branches.getByRole('option', { name: 'fix/login' })).toHaveAttribute('aria-selected', 'true');
  await branches.getByRole('button', { name: 'Worktrees' }).click();
  const worktrees = page.getByRole('dialog', { name: 'Worktrees' });
  await worktrees.getByRole('button', { name: 'Back to branches' }).click();
  await branches.getByRole('button', { name: 'Worktrees' }).click();
  await worktrees.getByRole('option', { name: /-export/ }).click();
  await expect(page.getByRole('button', { name: 'Branch: agent/export' })).toBeVisible();

  await page.getByRole('button', { name: /^Repository: / }).click();
  const repositories = page.getByRole('dialog', { name: 'Repositories' });
  await expect(repositories.getByRole('option', { name: repository.name })).toBeVisible();
  await expect(repositories.getByRole('button', { name: 'Open another repository' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(repositories).toBeHidden();
});

test('on a phone a dialog is a sheet that drags down to close and keeps its buttons at the bottom', async ({ pairedPage: page, repository }) => {
  await openRepository(page, repository);
  await page.setViewportSize(PHONE);
  await page.getByRole('button', { name: /^Repository: / }).click();
  await page.getByRole('dialog', { name: 'Repositories' }).getByRole('button', { name: 'Open another repository' }).click();
  const dialog = page.getByRole('dialog', { name: 'Open a repository' });
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeInViewport({ ratio: 1 });
  await expect.poll(async () => { const box = (await dialog.boundingBox())!; return Math.round(box.y + box.height); }).toBe(PHONE.height);

  const box = (await dialog.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + 10);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + 420, { steps: 8 });
  await page.mouse.up();
  await expect(dialog).toBeHidden();
});

test('on a phone Settings opens as a sheet that drills into sections and hides Shortcuts', async ({ pairedPage: page, repository }) => {
  await openRepository(page, repository);
  await page.setViewportSize(PHONE);

  await page.getByRole('button', { name: 'Settings' }).click();
  const sheet = page.getByRole('dialog', { name: 'Settings' });
  const sections = sheet.getByRole('navigation', { name: 'Settings sections' });
  await expect(sections.getByRole('button', { name: 'Web access' })).toBeVisible();
  await expect(sections.getByRole('button', { name: 'Shortcuts' })).toHaveCount(0);

  await sections.getByRole('button', { name: 'Web access' }).click();
  const webAccess = page.getByRole('dialog', { name: 'Web access' });
  await expect(webAccess.getByRole('switch', { name: 'Web access' })).toBeChecked();
  await webAccess.getByRole('button', { name: 'Back to Settings' }).click();

  // The search is on the list of pages and opens a setting on its own.
  await sheet.getByRole('textbox', { name: 'Search settings' }).fill('code font');
  await sheet.getByRole('button', { name: /^Code font/ }).click();
  await expect(page.getByRole('dialog', { name: 'Appearance' }).getByRole('combobox', { name: 'Code font' })).toBeInViewport();
  await page.getByRole('button', { name: 'Back to Settings' }).click();
  await expect(sheet.getByRole('textbox', { name: 'Search settings' })).toHaveValue('');

  // Sheets close with Escape, a downward drag, or a press outside.
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
});

test('the loading screen stays until the app can show something, with no blank frame in between', async ({ pairedPage: page }) => {
  // Routing turns the browser cache off, so the app's code is downloaded again, slowly.
  let held = 0;
  await page.route(/\/assets\/app-parts-[^/]+\.js$/, async (route) => {
    held++;
    await new Promise((resolve) => setTimeout(resolve, 2_000));
    await route.continue();
  });
  await page.reload();
  await expect.poll(() => held).toBeGreaterThan(0);
  // Once React has replaced the loading screen index.html drew, its own takes the same place, not an empty root.
  await expect(page.locator('#boot-shell')).toHaveCount(0);
  await expect(page.locator('.splash')).toBeVisible();
  await expect(page.locator('.splash')).toContainText('Starting…');
  await expect(page.getByRole('combobox', { name: 'Select project or repository' }).or(page.getByRole('button', { name: /Open a folder/ }))).toBeVisible({ timeout: 15_000 });
});

test('Settings say what keeps the server running, and only to paired browsers', async ({ pairedPage: page, repository, server }) => {
  await openRepository(page, repository);
  const general = await openSettings(page);
  // The tests start the server without a terminal, so nothing may promise that closing one stops it.
  const running = general.getByRole('region', { name: 'How OpenTig runs' });
  await expect(running).toContainText('Started by another program');
  await expect(running.getByRole('button')).toHaveCount(0);
  const ready = await (await fetch(`${server.origin}/readyz`)).json() as object;
  expect(ready).toMatchObject({ status: 'ready' });
  expect(ready).not.toHaveProperty('runsAs');
});
