import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { openRepository } from './support/app';
import { expect, test } from './support/fixtures';

// No AI CLI is contacted: a stand-in Codex keeps its accounts in the server's private home.
test.use({ aiAnswer: { subject: 'docs: add notes', body: '' } });

async function openAiSettings(page: Page) {
  await page.getByRole('button', { name: 'Settings' }).click();
  const settings = page.getByRole('dialog').filter({ has: page.getByRole('button', { name: 'Close settings' }) });
  await settings.getByRole('button', { name: 'AI assistance', exact: true }).click();
  return { settings, accounts: settings.getByRole('radiogroup', { name: 'Codex account' }) };
}

test('a message is generated with the account chosen in Settings', async ({ pairedPage: page, repository, server }) => {
  await mkdir(path.join(server.home, '.codex-work'));
  await writeFile(path.join(server.home, '.codex-work', 'auth.json'), '{"account":"work"}');
  await openRepository(page, repository);

  const { settings, accounts } = await openAiSettings(page);
  await expect(accounts.getByRole('radio', { name: /^~\/\.codex ?ChatGPT · Default/ })).toBeChecked();
  await accounts.getByRole('radio', { name: /^~\/\.codex-work/ }).click();
  await expect(accounts.getByRole('radio', { name: /^~\/\.codex-work/ })).toBeChecked();
  await settings.getByRole('button', { name: 'Close settings' }).click();

  await writeFile(path.join(repository.path, 'notes.md'), 'Notes\n');
  await page.getByRole('navigation', { name: 'Repository views' }).getByRole('button', { name: /^Changes/ }).click();
  await page.getByRole('button', { name: 'Stage all', exact: true }).click();
  const commitBox = page.getByRole('group', { name: 'Create commit' });
  await commitBox.getByRole('button', { name: /^Generate with Codex/ }).click();
  await expect(commitBox.getByRole('textbox', { name: 'Commit message' })).toHaveValue('docs: add notes');
  expect(await readFile(path.join(server.home, 'generated-with'), 'utf8')).toBe('{"account":"work"}');
});

test('signing in to an account shows its link and code, and can be cancelled', async ({ pairedPage: page, repository, server }) => {
  const work = path.join(server.home, '.codex-work');
  await mkdir(work);
  await writeFile(path.join(work, 'config.toml'), '');
  await openRepository(page, repository);
  const { accounts } = await openAiSettings(page);
  const account = accounts.getByRole('radio', { name: /^~\/\.codex-work/ });
  await expect(account).toContainText('Signed out');

  await accounts.getByRole('button', { name: 'Sign in to ~/.codex-work' }).click();
  const dialog = page.getByRole('dialog', { name: 'Sign in to Codex' });
  await expect(dialog.getByText('ABCD-12345')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Open sign-in page' })).toHaveAttribute('href', 'https://auth.openai.com/codex/device');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  // A cancelled sign-in is over: finishing it on the page no longer counts.
  await writeFile(path.join(server.home, 'approve-sign-in'), '');
  await expect(account).toContainText('Signed out');
  expect(existsSync(path.join(work, 'auth.json'))).toBe(false);

  await accounts.getByRole('button', { name: 'Sign in to ~/.codex-work' }).click();
  await expect(dialog).toBeHidden({ timeout: 15_000 });
  await expect(account).toContainText('Signed in');
  expect(existsSync(path.join(work, 'auth.json'))).toBe(true);
});

test('generations and problems are kept in histories that can be cleared', async ({ pairedPage: page, repository, server }) => {
  const hook = path.join(repository.path, '.git', 'hooks', 'pre-commit');
  await mkdir(path.dirname(hook), { recursive: true });
  await writeFile(hook, '#!/bin/sh\necho "Run the linter first" >&2\nexit 1\n', { mode: 0o755 });
  await openRepository(page, repository);
  await writeFile(path.join(repository.path, 'notes.md'), 'Notes\n');
  await page.getByRole('navigation', { name: 'Repository views' }).getByRole('button', { name: /^Changes/ }).click();
  await page.getByRole('button', { name: 'Stage all', exact: true }).click();
  const commitBox = page.getByRole('group', { name: 'Create commit' });
  const message = commitBox.getByRole('textbox', { name: 'Commit message' });
  await commitBox.getByRole('button', { name: /^Generate with Codex/ }).click();
  await expect(message).toHaveValue('docs: add notes');
  await message.press('Control+Enter');
  await expect(page.getByText(/Run the linter first/).first()).toBeVisible();

  page.on('dialog', (dialog) => void dialog.accept());
  const { settings } = await openAiSettings(page);
  await settings.getByRole('button', { name: 'View history' }).click();
  const generations = page.getByRole('dialog', { name: 'AI history' });
  await expect(generations.getByRole('row').nth(1)).toContainText(/success.*codex.*commit message/);
  await generations.getByRole('button', { name: 'Clear', exact: true }).click();
  await expect(generations.getByText('No generations recorded yet.')).toBeVisible();
  expect((await readFile(path.join(server.home, 'ai-log.jsonl'), 'utf8')).trim()).toBe('');
  await generations.getByRole('button', { name: 'Close AI history' }).click();

  await settings.getByRole('button', { name: 'About', exact: true }).click();
  await settings.getByRole('button', { name: 'View problems' }).click();
  const problems = page.getByRole('dialog', { name: 'Problem history' });
  await expect(problems.getByRole('row').nth(1)).toContainText(/error.*commit.*Run the linter first/);
  await problems.getByRole('button', { name: 'Clear', exact: true }).click();
  await expect(problems.getByText('No local problems recorded yet.')).toBeVisible();
  expect((await readFile(path.join(server.home, 'problems.jsonl'), 'utf8')).trim()).toBe('');
});
