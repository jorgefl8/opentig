import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { cloneOfGitHub, colorPreview, colorSwatches, hoverCenter, openRepository } from './support/app';
import { expect, test, type GitRepository } from './support/fixtures';

/** Opens the repository and shows its Files tree. */
async function openFiles(page: Page, repository: GitRepository): Promise<void> {
  await openRepository(page, repository);
  await page.getByRole('navigation', { name: 'Repository views' }).getByRole('button', { name: 'Files' }).click();
  await expect(page.getByRole('tree', { name: 'Files' }).getByRole('treeitem', { name: 'README.md' })).toBeVisible();
}

function fileTree(page: Page) {
  return page.getByRole('tree', { name: 'Files' });
}

function readText(repository: GitRepository, file: string): Promise<string> {
  return readFile(path.join(repository.path, file), 'utf8');
}

test('the Files tree browses into folders and previews a file', async ({ pairedPage: page, repository }) => {
  await repository.commit('src/lib/util.ts', 'export const answer = 42;\n', 'Add a utility');
  await openFiles(page, repository);

  const tree = fileTree(page);
  await expect(tree.getByRole('treeitem', { name: 'util.ts' })).toBeHidden();
  await tree.getByRole('treeitem', { name: 'src' }).click();
  await expect(tree.getByRole('treeitem', { name: 'src' })).toHaveAttribute('aria-expanded', 'true');
  await tree.getByRole('treeitem', { name: 'lib' }).click();
  await tree.getByRole('treeitem', { name: 'util.ts' }).click();

  const tabs = page.getByRole('tablist', { name: 'Open files' });
  await expect(tabs.getByRole('tab', { name: 'src/lib/util.ts, preview' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('textbox', { name: 'src/lib/util.ts' })).toContainText('export const answer = 42;');
});

test('the Files tree shows what Git reports as changed, and follows it as files change outside OpenTig', async ({ pairedPage: page, repository }) => {
  await repository.commit('src/lib/util.ts', 'export const answer = 42;\n', 'Add a utility');
  await repository.commit('src/lib/old.ts', 'export const old = true;\n', 'Add an old file');
  await openFiles(page, repository);
  const tree = fileTree(page);
  const item = (name: string) => tree.getByRole('treeitem', { name });
  await item('src').click();
  await item('lib').click();
  const mark = (name: string) => item(name).getByRole('img', { name: /./ });
  for (const name of ['src', 'lib', 'util.ts']) await expect(mark(name)).toHaveCount(0);

  // A new file only concerns the folder it is in and those above it.
  await writeFile(path.join(repository.path, 'src/lib/fresh.ts'), 'export {};\n');
  await expect(item('fresh.ts').getByRole('img', { name: 'Untracked' })).toHaveText('U');
  await expect(item('lib').getByRole('img', { name: 'Contains new files' })).toBeVisible();
  await expect(item('src').getByRole('img', { name: 'Contains new files' })).toBeVisible();
  await expect(mark('README.md')).toHaveCount(0);

  await repository.git('add', 'src/lib/fresh.ts');
  await expect(item('fresh.ts').getByRole('img', { name: 'Added' })).toHaveText('A');
  await writeFile(path.join(repository.path, 'src/lib/util.ts'), 'export const answer = 43;\n');
  await expect(item('util.ts').getByRole('img', { name: 'Modified' })).toHaveText('M');
  await expect(item('src').getByRole('img', { name: 'Contains changes' })).toBeVisible();

  // A deleted file has no row, but its folder still says something changed.
  await repository.git('commit', '-qam', 'Keep the rest');
  await expect(mark('src')).toHaveCount(0);
  await rm(path.join(repository.path, 'src/lib/old.ts'));
  await expect(item('old.ts')).toHaveCount(0);
  await expect(item('lib').getByRole('img', { name: 'Contains changes' })).toBeVisible();
});

test('the name of a changed file in Files has the color of its status letter in Changes', async ({ pairedPage: page, repository }) => {
  await repository.commit('before.txt', 'one\ntwo\nthree\n', 'Add a file to rename');
  await repository.git('mv', 'before.txt', 'after.txt');
  await writeFile(path.join(repository.path, 'added.txt'), 'added\n');
  await repository.git('add', 'added.txt');
  await writeFile(path.join(repository.path, 'README.md'), '# Changed\n');
  await writeFile(path.join(repository.path, 'fresh.txt'), 'fresh\n');
  await openFiles(page, repository);

  const color = (element: Locator) => element.evaluate((node) => getComputedStyle(node).color);
  const files = { 'README.md': 'Modified', 'added.txt': 'Added', 'after.txt': 'Renamed', 'fresh.txt': 'Untracked' };
  const names: Record<string, string> = {};
  for (const [file, status] of Object.entries(files)) {
    await expect(fileTree(page).getByRole('treeitem', { name: file }).getByRole('img', { name: status })).toBeVisible();
    names[file] = await color(fileTree(page).getByText(file, { exact: true }));
  }

  await page.getByRole('navigation', { name: 'Repository views' }).getByRole('button', { name: /^Changes/ }).click();
  for (const [file, status] of Object.entries(files)) {
    expect(await color(page.getByRole('treeitem', { name: file }).getByRole('img', { name: status })), file).toBe(names[file]);
  }
});

test('previewing another file replaces the preview tab', async ({ pairedPage: page, repository }) => {
  await repository.commit('notes.txt', 'Some notes\n', 'Add notes');
  await openFiles(page, repository);

  const tree = fileTree(page);
  const tabs = page.getByRole('tablist', { name: 'Open files' });
  await tree.getByRole('treeitem', { name: 'notes.txt' }).click();
  await expect(tabs.getByRole('tab', { name: 'notes.txt, preview' })).toBeVisible();
  await tree.getByRole('treeitem', { name: 'README.md' }).click();

  await expect(tabs.getByRole('tab', { name: 'README.md, preview' })).toBeVisible();
  await expect(tabs.getByRole('tab')).toHaveCount(1);
});

test('an edited file is saved to disk with Ctrl+S', async ({ pairedPage: page, repository }) => {
  await repository.commit('notes.txt', 'First line\n', 'Add notes');
  await openFiles(page, repository);

  await fileTree(page).getByRole('treeitem', { name: 'notes.txt' }).click();
  const editor = page.getByRole('textbox', { name: 'notes.txt' });
  await expect(editor).toContainText('First line');
  await editor.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('Second line\n');

  const tabs = page.getByRole('tablist', { name: 'Open files' });
  await expect(tabs.getByRole('tab', { name: 'notes.txt, unsaved changes' })).toBeVisible();
  const save = page.getByRole('button', { name: 'Save file (Ctrl+S)' });
  await expect(save).toBeVisible();
  // Nothing reaches the disk until the user saves.
  expect(await readText(repository, 'notes.txt')).toBe('First line\n');

  await page.keyboard.press('Control+s');

  await expect(save).toBeHidden();
  await expect(tabs.getByRole('tab', { name: 'notes.txt', exact: true })).toBeVisible();
  await expect.poll(() => readText(repository, 'notes.txt')).toBe('First line\nSecond line\n');
  expect(await repository.git('status', '--porcelain')).toBe('M notes.txt');
});

test('an open file without edits shows changes made outside OpenTig', async ({ pairedPage: page, repository }) => {
  await repository.commit('notes.txt', 'Before\n', 'Add notes');
  await openFiles(page, repository);

  await fileTree(page).getByRole('treeitem', { name: 'notes.txt' }).click();
  const editor = page.getByRole('textbox', { name: 'notes.txt' });
  await expect(editor).toContainText('Before');
  await writeFile(path.join(repository.path, 'notes.txt'), 'Changed on disk\n');

  await expect(editor).toContainText('Changed on disk');
  await expect(editor).not.toContainText('Before');
});

test('a new file is created inside a folder from the Files context menu', async ({ pairedPage: page, repository }) => {
  await repository.commit('docs/index.md', '# Docs\n', 'Add docs');
  await openFiles(page, repository);

  await fileTree(page).getByRole('treeitem', { name: 'docs' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'New File…' }).click();
  const dialog = page.getByRole('dialog', { name: 'New file' });
  await expect(dialog.getByText('docs', { exact: true })).toBeVisible();
  const name = dialog.getByRole('textbox', { name: 'File name' });
  // Names are single path segments; the parent comes from the clicked folder.
  await name.fill('nested/guide.md');
  await expect(dialog.getByRole('button', { name: 'Create' })).toBeDisabled();
  await name.fill('guide.md');
  await dialog.getByRole('button', { name: 'Create' }).click();

  await expect(dialog).toBeHidden();
  await expect(fileTree(page).getByRole('treeitem', { name: 'guide.md' })).toBeVisible();
  await expect.poll(() => existsSync(path.join(repository.path, 'docs', 'guide.md'))).toBe(true);
  expect(await readText(repository, 'docs/guide.md')).toBe('');
});

test('a file is renamed from the Files context menu', async ({ pairedPage: page, repository }) => {
  await repository.commit('notes.txt', 'Keep me\n', 'Add notes');
  await openFiles(page, repository);

  await fileTree(page).getByRole('treeitem', { name: 'notes.txt' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Rename F2' }).click();
  const dialog = page.getByRole('dialog', { name: 'Rename' });
  const name = dialog.getByRole('textbox', { name: 'New name' });
  await expect(name).toHaveValue('notes.txt');
  // A name that's taken is said in the dialog, which keeps what was typed.
  await name.fill('README.md');
  await name.press('Enter');
  await expect(dialog.getByRole('alert')).toContainText('README.md already exists');
  await expect(name).toHaveValue('README.md');
  await name.fill('journal.txt');
  await expect(dialog.getByRole('alert')).toBeHidden();
  await dialog.getByRole('button', { name: 'Rename' }).click();

  await expect(fileTree(page).getByRole('treeitem', { name: 'journal.txt' })).toBeVisible();
  await expect(fileTree(page).getByRole('treeitem', { name: 'notes.txt' })).toBeHidden();
  await expect.poll(() => existsSync(path.join(repository.path, 'notes.txt'))).toBe(false);
  expect(await readText(repository, 'journal.txt')).toBe('Keep me\n');
});

test('a file is deleted after confirmation and the deletion can be undone', async ({ pairedPage: page, repository }) => {
  await repository.commit('notes.txt', 'Recover me\n', 'Add notes');
  await openFiles(page, repository);

  const tree = fileTree(page);
  await tree.getByRole('treeitem', { name: 'notes.txt' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Delete Del' }).click();
  const dialog = page.getByRole('dialog', { name: 'Delete notes.txt?' });
  await dialog.getByRole('button', { name: 'Move to Trash' }).click();

  await expect(tree.getByRole('treeitem', { name: 'notes.txt' })).toBeHidden();
  await expect.poll(() => existsSync(path.join(repository.path, 'notes.txt'))).toBe(false);

  await tree.getByRole('treeitem', { name: 'README.md' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: /^Undo/ }).click();

  await expect(tree.getByRole('treeitem', { name: 'notes.txt' })).toBeVisible();
  expect(await readText(repository, 'notes.txt')).toBe('Recover me\n');
});

test('a JSON syntax error is shown inline and clears once the file is fixed', async ({ pairedPage: page, repository }) => {
  await repository.commit('config/settings.json', '{\n  "name": "demo"\n}\nassa\n', 'Add settings');
  await openFiles(page, repository);

  const tree = fileTree(page);
  await tree.getByRole('treeitem', { name: 'config' }).click();
  await tree.getByRole('treeitem', { name: 'settings.json' }).click();
  const editor = page.getByRole('textbox', { name: 'config/settings.json' });
  await expect(editor).toContainText('assa');

  // The message after the line; its tooltip repeats the text while it is open.
  const problem = page.getByText('End of file expected.', { exact: true }).first();
  await expect(problem).toBeVisible();
  await problem.hover();
  await expect(page.getByText('JSON error · Line 4, column 1')).toBeVisible();

  // Delete the stray last line by typing, then save.
  await editor.click();
  await page.keyboard.press('Control+End');
  for (let index = 0; index < 'assa\n'.length; index += 1) await page.keyboard.press('Backspace');
  await expect(problem).toBeHidden();
  await page.keyboard.press('Control+s');

  await expect(page.getByRole('button', { name: 'Save file (Ctrl+S)' })).toBeHidden();
  await expect.poll(() => readText(repository, 'config/settings.json')).toBe('{\n  "name": "demo"\n}\n');
  expect(JSON.parse(await readText(repository, 'config/settings.json'))).toEqual({ name: 'demo' });
});

test('a long JSON file is checked too, and typing at its end lands there', async ({ pairedPage: page, repository }) => {
  const entries = Array.from({ length: 3000 }, (_, index) => `  "key${index}": ${index}`);
  await repository.commit('long.json', `{\n${entries.join(',\n')}\n}\n`, 'Add a long file');
  await openFiles(page, repository);
  await fileTree(page).getByRole('treeitem', { name: 'long.json' }).click();
  const editor = page.getByRole('textbox', { name: 'long.json' });
  await editor.click();
  await page.keyboard.press('Control+End');
  // Only the lines near the screen are drawn, and the caret brings the last ones.
  await expect(editor).toContainText('"key2999": 2999');
  await expect(editor).not.toContainText('"key0": 0,');

  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.keyboard.type('stray');
  const problem = page.getByText('End of file expected.', { exact: true }).first();
  await expect(problem).toBeVisible();
  await problem.hover();
  await expect(page.getByText('JSON error · Line 3005, column 1')).toBeVisible();

  await editor.press('Control+s');
  await expect.poll(() => readText(repository, 'long.json')).toBe(`{\n${entries.join(',\n')}\n}\n\n\nstray`);
});

test('a YAML file with a duplicate key shows the problem inline', async ({ pairedPage: page, repository }) => {
  await repository.commit('deploy.yml', 'name: build\nsteps: []\nname: again\n', 'Add deploy config');
  await openFiles(page, repository);

  await fileTree(page).getByRole('treeitem', { name: 'deploy.yml' }).click();
  await expect(page.getByRole('textbox', { name: 'deploy.yml' })).toContainText('name: again');

  const problem = page.getByText('Map keys must be unique.', { exact: true });
  await expect(problem).toBeVisible();
  await problem.hover();
  await expect(page.getByText('YAML error · Line 3, column 1')).toBeVisible();
});

test('comments are flagged in strict JSON but accepted in tsconfig.json', async ({ pairedPage: page, repository }) => {
  const withComment = '{\n  // Strict checks\n  "strict": true,\n}\n';
  await repository.commit('data.json', withComment, 'Add data');
  await repository.commit('tsconfig.json', withComment, 'Add tsconfig');
  await openFiles(page, repository);

  const tree = fileTree(page);
  await tree.getByRole('treeitem', { name: 'data.json' }).click();
  await expect(page.getByText('Comments are not permitted in JSON.', { exact: true })).toBeVisible();
  await expect(page.getByText('Trailing comma.', { exact: true })).toBeVisible();

  await tree.getByRole('treeitem', { name: 'tsconfig.json' }).click();
  await expect(page.getByRole('textbox', { name: 'tsconfig.json' })).toContainText('Strict checks');
  await expect(page.getByText('Comments are not permitted in JSON.', { exact: true })).toBeHidden();
  await expect(page.getByText('Trailing comma.', { exact: true })).toBeHidden();
});

test('a stylesheet shows a swatch before each color and previews the hovered color', async ({ pairedPage: page, repository }) => {
  await repository.commit('styles/theme.css', [
    ':root {',
    '  --brand: #3b82f6;',
    '  --ring: oklch(0.7 0.1 195);',
    '  --shadow: rgb(15 23 42 / 45%);',
    '  --accent: rebeccapurple;',
    '  --tight:#fff;',
    '  --gap: 4px;',
    '}',
    '',
  ].join('\n'), 'Add theme');
  await openFiles(page, repository);
  await fileTree(page).getByRole('treeitem', { name: 'styles' }).click();
  await fileTree(page).getByRole('treeitem', { name: 'theme.css' }).click();
  const editor = page.getByRole('textbox', { name: 'styles/theme.css' });
  await expect(editor).toContainText('--brand');

  // One swatch per color with a space before it; `--tight:#fff` has no room for one.
  const swatches = colorSwatches(page);
  await expect(swatches).toHaveCount(4);
  await expect(swatches.nth(0)).toHaveCSS('background-color', 'rgb(59, 130, 246)');
  await expect(swatches.nth(1)).toHaveCSS('background-color', 'oklch(0.7 0.1 195)');
  await expect(swatches.nth(2)).toHaveCSS('background-color', 'rgba(15, 23, 42, 0.45)');
  await expect(swatches.nth(3)).toHaveCSS('background-color', 'rgb(102, 51, 153)');

  // Resting on any part of a value previews the whole value.
  await editor.getByText('oklch', { exact: true }).hover();
  await expect(colorPreview(page, 'oklch(0.7 0.1 195)')).toBeVisible();

  // The swatch on the line above, under the open preview, switches it to its color.
  await hoverCenter(page, swatches.nth(0));
  await expect(colorPreview(page, '#3b82f6')).toBeVisible();
  await expect(colorPreview(page, 'oklch(0.7 0.1 195)')).toBeHidden();

  await fileTree(page).getByRole('treeitem', { name: 'README.md' }).hover();
  await expect(colorPreview(page, '#3b82f6')).toBeHidden();
});

/** Commits `content` to `file` as another author, so blame names someone other than the default tester. */
async function commitAs(repository: GitRepository, author: string, email: string, file: string, content: string, message: string): Promise<void> {
  await writeFile(path.join(repository.path, file), content);
  await repository.git('add', file);
  await repository.git('-c', `user.name=${author}`, '-c', `user.email=${email}`, 'commit', '-q', '-m', message);
}

/** A rendered line of the open editor; Playwright reaches into the editor's shadow root. */
function editorLine(page: Page, line: number) {
  return page.locator(`[data-content] > [data-line="${line}"]`);
}

/** The faint blame text after a line. */
function blameText(page: Page) {
  return page.locator('.line-blame-ghost');
}

/** Rests the pointer on the blame text, which opens its card. The text ignores the pointer, so this goes by its position. */
async function openBlameCard(page: Page) {
  const box = await blameText(page).boundingBox();
  if (!box) throw new Error('The blame text has no position.');
  await page.mouse.move(box.x + 8, box.y + box.height / 2);
  const card = page.getByRole('dialog', { name: 'Line blame' });
  await expect(card).toBeVisible();
  return card;
}

test('line blame shows on the clicked line, not the one under the pointer, and opens its commit in History', async ({ pairedPage: page, repository }) => {
  await repository.commit('notes.txt', 'First line\n', 'Add notes');
  await commitAs(repository, 'Grace Hopper', 'grace@example.com', 'notes.txt', 'First line\nSecond line\n', 'Explain the second step');
  await openFiles(page, repository);

  await fileTree(page).getByRole('treeitem', { name: 'notes.txt' }).click();
  await expect(page.getByRole('textbox', { name: 'notes.txt' })).toContainText('Second line');
  // Moving the pointer over the lines shows nothing.
  await editorLine(page, 1).hover();
  await editorLine(page, 2).hover();
  await page.waitForTimeout(400);
  await expect(blameText(page)).toBeHidden();

  await editorLine(page, 2).click();
  await expect(blameText(page)).toHaveText(/^Grace Hopper, .+ • Explain the second step$/);
  await expect(blameText(page)).toHaveAttribute('data-line-blame', '2');
  // The text stays on the clicked line while the pointer moves over another.
  await editorLine(page, 1).hover();
  await page.waitForTimeout(400);
  await expect(blameText(page)).toHaveAttribute('data-line-blame', '2');
  // So does a click on a line number.
  await page.locator('[data-gutter] > [data-column-number="1"]').click();
  await expect(blameText(page)).toHaveText(/^E2E Tester, .+ • Add notes$/);
  await page.locator('[data-gutter] > [data-column-number="2"]').click();
  await expect(blameText(page)).toHaveText(/^Grace Hopper, .+ • Explain the second step$/);

  // Resting the pointer on the text opens the card.
  const card = await openBlameCard(page);
  await expect(card.getByText('Grace Hopper', { exact: true })).toBeVisible();
  await expect(card.getByText('grace@example.com')).toBeVisible();
  await expect(card.getByText('Explain the second step')).toBeVisible();
  const oid = await repository.git('rev-parse', '--short=7', 'HEAD');
  await expect(card.getByRole('code').filter({ hasText: oid })).toBeVisible();
  await card.getByRole('button', { name: 'Open in History' }).click();

  const list = page.getByRole('list', { name: 'Commit history' });
  await expect(list.getByRole('button', { name: 'Explain the second step', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('main').getByRole('heading', { name: 'Explain the second step', level: 2 })).toBeVisible();
});

test('line blame follows the caret as the arrow keys move it', async ({ pairedPage: page, repository }) => {
  await repository.commit('notes.txt', 'First line\n', 'Add notes');
  await commitAs(repository, 'Grace Hopper', 'grace@example.com', 'notes.txt', 'First line\nSecond line\n', 'Explain the second step');
  await openFiles(page, repository);

  await fileTree(page).getByRole('treeitem', { name: 'notes.txt' }).click();
  await editorLine(page, 1).click();
  await expect(blameText(page)).toHaveText(/^E2E Tester, .+ • Add notes$/);
  await page.keyboard.press('ArrowDown');
  await expect(blameText(page)).toHaveText(/^Grace Hopper, .+ • Explain the second step$/);
  await expect(blameText(page)).toHaveAttribute('data-line-blame', '2');
  await page.keyboard.press('ArrowUp');
  await expect(blameText(page)).toHaveAttribute('data-line-blame', '1');

  // Leaving the editor takes the text away.
  await fileTree(page).click();
  await expect(blameText(page)).toBeHidden();
});

test('an edited line reads "Not committed yet" and line blame can be turned off', async ({ pairedPage: page, repository }) => {
  await repository.commit('notes.txt', 'First line\nSecond line\n', 'Add notes');
  await openFiles(page, repository);

  await fileTree(page).getByRole('treeitem', { name: 'notes.txt' }).click();
  const editor = page.getByRole('textbox', { name: 'notes.txt' });
  await expect(editor).toContainText('Second line');
  await editorLine(page, 1).click();
  await page.keyboard.press('End');
  await expect(blameText(page)).toHaveText(/^E2E Tester, .+ • Add notes$/);
  await page.keyboard.type(' edited');

  await expect(page.getByRole('tablist', { name: 'Open files' }).getByRole('tab', { name: 'notes.txt, unsaved changes' })).toBeVisible();
  await expect(blameText(page)).toHaveText('Not committed yet');
  // A line that isn't in a commit has no author, and so no picture.
  const card = await openBlameCard(page);
  await expect(card.getByText('This line has changes, saved or unsaved, that are not in a commit yet.')).toBeVisible();
  await expect(card.locator('.line-blame-card-avatar')).toHaveCount(0);

  await page.getByRole('button', { name: 'Hide line blame' }).click();
  await expect(blameText(page)).toBeHidden();
  await expect(page.getByRole('button', { name: 'Show line blame' })).toHaveAttribute('aria-pressed', 'false');

  // The choice is saved with the other preferences.
  await page.reload();
  await fileTree(page).getByRole('treeitem', { name: 'notes.txt' }).click();
  await expect(page.getByRole('button', { name: 'Show line blame' })).toHaveAttribute('aria-pressed', 'false');
});

test('line blame is written after a syntax problem on the same line', async ({ pairedPage: page, repository }) => {
  await repository.commit('settings.json', '{\n  "name": "demo",\n}\n', 'Add settings');
  await openFiles(page, repository);

  await fileTree(page).getByRole('treeitem', { name: 'settings.json' }).click();
  await expect(page.getByRole('textbox', { name: 'settings.json' })).toContainText('demo');
  const problem = page.getByText('Trailing comma.', { exact: true });
  await expect(problem).toBeVisible();

  await editorLine(page, 2).click();
  const ghost = blameText(page);
  await expect(ghost).toHaveText(/^E2E Tester, .+ • Add settings$/);
  // Both stay readable: the blame starts where the problem's message ends.
  await expect.poll(async () => {
    const [message, blame] = await Promise.all([problem.boundingBox(), ghost.boundingBox()]);
    return message !== null && blame !== null && blame.x >= message.x + message.width;
  }).toBe(true);
});

test('a read-only file, which has no caret, shows the blame of the line clicked', async ({ pairedPage: page, repository }) => {
  await repository.commit('notes.txt', 'First line\nSecond line\nThird line\n', 'Add notes');
  await repository.git('checkout', '-q', '-b', 'other');
  await commitAs(repository, 'Grace Hopper', 'grace@example.com', 'notes.txt', 'First line\nSecond line\nThird line, theirs\n', 'Change the third line');
  await repository.git('checkout', '-q', 'main');
  await repository.commit('README.md', '# Sample project\n\nNotes.\n', 'Describe the notes');
  await openFiles(page, repository);
  await fileTree(page).getByRole('treeitem', { name: 'notes.txt' }).click();
  await expect(page.getByRole('textbox', { name: 'notes.txt' })).toContainText('Third line');

  // A merge in progress makes the repository, and so the open file, read-only.
  await repository.git('merge', '--no-commit', '--no-ff', 'other');
  await expect(page.getByText('Repository is read-only: merge is in progress.')).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'notes.txt' })).toContainText('Third line, theirs');
  await editorLine(page, 2).hover();
  await page.waitForTimeout(400);
  await expect(blameText(page)).toBeHidden();

  await editorLine(page, 3).click();
  await expect(blameText(page)).toHaveText(/^Grace Hopper, .+ • Change the third line$/);
  await editorLine(page, 1).hover();
  await page.waitForTimeout(400);
  await expect(blameText(page)).toHaveAttribute('data-line-blame', '3');
  await page.locator('[data-gutter] > [data-column-number="1"]').click();
  await expect(blameText(page)).toHaveText(/^E2E Tester, .+ • Add notes$/);
  const card = await openBlameCard(page);
  await expect(card.getByText('E2E Tester', { exact: true })).toBeVisible();

  // A click outside the editor lets the line go.
  await fileTree(page).click();
  await expect(blameText(page)).toBeHidden();

  // The tree still opens files, read-only: its rows cannot be dragged, but they are not disabled.
  const readme = fileTree(page).getByRole('treeitem', { name: 'README.md' });
  await expect(readme).toBeEnabled();
  await expect(readme).not.toHaveAttribute('aria-roledescription', 'draggable');
  await readme.click();
  await expect(page.getByRole('heading', { name: 'Sample project', exact: true })).toBeVisible();
});

test('without GitHub the blame card keeps the placeholder in place of the picture', async ({ pairedPage: page, repository }) => {
  await commitAs(repository, 'Grace Hopper', 'grace@example.com', 'notes.txt', 'First line\n', 'Add notes');
  await openFiles(page, repository);

  await fileTree(page).getByRole('treeitem', { name: 'notes.txt' }).click();
  await editorLine(page, 1).click();
  const card = await openBlameCard(page);
  const avatar = card.locator('.line-blame-card-avatar');
  await expect(avatar.locator('svg')).toBeVisible();
  await page.waitForTimeout(500);
  await expect(avatar.locator('img')).toHaveCount(0);
  await expect(avatar).toHaveCSS('width', '32px');
});

test.describe('with GitHub', () => {
  // GitHub is a stand-in CLI (see support/stand-in-gh.mjs), and its pictures are served by the test.
  test.use({ standInGitHub: true });

  /** A 1×1 PNG. */
  const PICTURE = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

  test('the blame card shows the author\'s GitHub picture, asked for once the card opens and once per author', async ({ pairedPage: page, repository, github, server }) => {
    await cloneOfGitHub(repository);
    await commitAs(repository, 'Grace Hopper', 'grace@example.com', 'notes.txt', 'First line\n', 'Add notes');
    await commitAs(repository, 'Grace Hopper', 'grace@example.com', 'notes.txt', 'First line\nSecond line\n', 'Add a second line');
    const [first, second] = await Promise.all([repository.git('rev-parse', 'HEAD~1'), repository.git('rev-parse', 'HEAD')]);
    await github({ login: 'e2e-tester', nameWithOwner: 'e2e/sample-project', pulls: [], commitAvatars: {
      [first]: 'https://avatars.githubusercontent.com/u/1?v=4', [second]: 'https://avatars.githubusercontent.com/u/1?v=4',
    } });
    const pictures: string[] = [];
    await page.route('https://avatars.githubusercontent.com/**', (route) => {
      pictures.push(route.request().url());
      return route.fulfill({ contentType: 'image/png', body: PICTURE });
    });
    const commitReads = async () => (await readFile(`${server.githubWorld}.log`, 'utf8').catch(() => '')).split('\n').filter((line) => line.includes('/commits/')).length;
    await openFiles(page, repository);

    await fileTree(page).getByRole('treeitem', { name: 'notes.txt' }).click();
    await editorLine(page, 1).click();
    await expect(blameText(page)).toHaveText(/^Grace Hopper, .+ • Add notes$/);
    // The text alone asks GitHub nothing.
    await page.waitForTimeout(500);
    expect(await commitReads()).toBe(0);

    let card = await openBlameCard(page);
    const avatar = card.locator('.line-blame-card-avatar img');
    await expect(avatar).toHaveAttribute('src', 'https://avatars.githubusercontent.com/u/1?v=4&s=64');
    await expect(avatar).toBeVisible();
    expect(await commitReads()).toBe(1);
    expect(pictures[0]).toBe('https://avatars.githubusercontent.com/u/1?v=4&s=64');

    // Another commit by the same author shows the picture without asking GitHub again.
    await page.mouse.move(0, 0);
    await expect(card).toBeHidden();
    await editorLine(page, 2).click();
    await expect(blameText(page)).toHaveText(/^Grace Hopper, .+ • Add a second line$/);
    card = await openBlameCard(page);
    await expect(card.locator('.line-blame-card-avatar img')).toBeVisible();
    await page.waitForTimeout(500);
    expect(await commitReads()).toBe(1);
  });

  test('a commit GitHub does not have keeps the placeholder in the blame card', async ({ pairedPage: page, repository, github }) => {
    await cloneOfGitHub(repository);
    await commitAs(repository, 'Grace Hopper', 'grace@example.com', 'notes.txt', 'First line\n', 'Add notes');
    // Not pushed: GitHub has none of the commits.
    await github({ login: 'e2e-tester', nameWithOwner: 'e2e/sample-project', pulls: [] });
    await openFiles(page, repository);

    await fileTree(page).getByRole('treeitem', { name: 'notes.txt' }).click();
    await editorLine(page, 1).click();
    const card = await openBlameCard(page);
    await expect(card.locator('.line-blame-card-avatar svg')).toBeVisible();
    await page.waitForTimeout(800);
    await expect(card.locator('.line-blame-card-avatar img')).toHaveCount(0);
  });
});

test.describe('files dropped from outside', () => {
  /** Drags files that are really on disk over an element and lets go, as from a file manager. */
  async function dropFiles(page: Page, target: Locator, files: string[]): Promise<void> {
    const box = (await target.boundingBox())!;
    const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    const session = await page.context().newCDPSession(page);
    const data = { items: [], files, dragOperationsMask: 1 };
    for (const type of ['dragEnter', 'dragOver', 'drop'] as const) await session.send('Input.dispatchDragEvent', { type, ...point, data });
    await session.detach();
  }

  test('a file and a folder land in the folder they are dropped on, and can be undone', async ({ pairedPage: page, repository }, testInfo) => {
    const outside = testInfo.outputPath('outside');
    await mkdir(path.join(outside, 'icons', 'empty'), { recursive: true });
    await writeFile(path.join(outside, 'logo.svg'), '<svg/>');
    await writeFile(path.join(outside, 'icons', 'add.svg'), '<svg id="add"/>');
    await repository.commit('assets/readme.txt', 'Assets\n', 'Add assets');
    await openFiles(page, repository);

    await dropFiles(page, fileTree(page).getByRole('treeitem', { name: 'assets' }), [path.join(outside, 'logo.svg'), path.join(outside, 'icons')]);

    await expect(page.getByText('2 items added')).toBeVisible();
    expect(await readText(repository, 'assets/logo.svg')).toBe('<svg/>');
    expect(await readText(repository, 'assets/icons/add.svg')).toBe('<svg id="add"/>');
    expect(existsSync(path.join(repository.path, 'assets/icons/empty'))).toBe(true);
    await fileTree(page).getByRole('treeitem', { name: 'assets' }).click();
    await expect(fileTree(page).getByRole('treeitem', { name: 'logo.svg' })).toBeVisible();

    await fileTree(page).getByRole('treeitem', { name: 'README.md' }).click({ button: 'right' });
    await page.getByRole('menuitem', { name: /^Undo/ }).click();
    await expect(fileTree(page).getByRole('treeitem', { name: 'logo.svg' })).toBeHidden();
    expect(existsSync(path.join(repository.path, 'assets/icons'))).toBe(false);
    expect(await readText(repository, 'assets/readme.txt')).toBe('Assets\n');
  });

  test('a name already taken asks first: keep both, replace or leave it', async ({ pairedPage: page, repository }, testInfo) => {
    const outside = testInfo.outputPath('outside');
    await mkdir(outside, { recursive: true });
    const file = path.join(outside, 'notes.md');
    await writeFile(file, 'new\n');
    await repository.commit('notes.md', 'mine\n', 'Add notes');
    await openFiles(page, repository);
    const readme = fileTree(page).getByRole('treeitem', { name: 'README.md' });
    const dialog = page.getByRole('dialog', { name: 'notes.md already exists in sample-project' });

    await dropFiles(page, readme, [file]);
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toBeHidden();
    expect(await repository.git('status', '--porcelain')).toBe('');

    await dropFiles(page, readme, [file]);
    await dialog.getByRole('button', { name: 'Keep both' }).click();
    // While it closes, it still covers the tree and would take the next drop.
    await expect(dialog).toBeHidden();
    await expect(fileTree(page).getByRole('treeitem', { name: 'notes copy.md' })).toBeVisible();
    expect(await readText(repository, 'notes.md')).toBe('mine\n');
    expect(await readText(repository, 'notes copy.md')).toBe('new\n');

    await dropFiles(page, readme, [file]);
    await dialog.getByRole('button', { name: 'Replace' }).click();
    await expect.poll(() => readText(repository, 'notes.md')).toBe('new\n');
  });

  test('a file dropped outside Files is ignored instead of leaving the app', async ({ pairedPage: page, repository }, testInfo) => {
    const file = testInfo.outputPath('page.html');
    await writeFile(file, '<h1>Elsewhere</h1>');
    await openFiles(page, repository);
    const address = page.url();

    await dropFiles(page, page.locator('.viewer-pane'), [file]);

    await expect(fileTree(page)).toBeVisible();
    expect(page.url()).toBe(address);
    expect(await repository.git('status', '--porcelain')).toBe('');
  });
});
