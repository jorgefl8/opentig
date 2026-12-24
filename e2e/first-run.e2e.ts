import { rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { cloneOfGitHub, openRepository } from './support/app';
import { expect, test } from './support/fixtures';

const section = (page: Page, name: string | RegExp) => page.getByRole('navigation', { name: 'Repository views' }).getByRole('button', { name });

test('the first commit asks who signs it, and is made once that is saved for every repository', async ({ pairedPage: page, repository }) => {
  await repository.git('config', '--unset', 'user.name');
  await repository.git('config', '--unset', 'user.email');
  await openRepository(page, repository);
  await writeFile(path.join(repository.path, 'notes.md'), 'Notes\n');
  await section(page, /^Changes/).click();
  await page.getByRole('button', { name: 'Stage all', exact: true }).click();
  const commitBox = page.getByRole('group', { name: 'Create commit' });
  await commitBox.getByRole('textbox', { name: 'Commit message' }).fill('Add notes');
  const commit = commitBox.getByRole('button', { name: /^Commit 1 file/ });
  await commit.click();

  // Leaving without an answer commits nothing and keeps the message.
  const dialog = page.getByRole('dialog', { name: 'Who signs your commits?' });
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  await expect(commitBox.getByRole('textbox', { name: 'Commit message' })).toHaveValue('Add notes');
  expect(await repository.git('log', '--format=%s')).toBe('Initial commit');

  await commit.click();
  await dialog.getByRole('textbox', { name: 'Name' }).fill('Ana Ruiz');
  await dialog.getByRole('textbox', { name: 'Email' }).fill('ana@example.com');
  await dialog.getByRole('button', { name: 'Save and commit' }).click();
  await expect(dialog).toBeHidden();
  await expect.poll(() => repository.git('log', '-1', '--format=%s %an <%ae>')).toBe('Add notes Ana Ruiz <ana@example.com>');
  expect(await repository.git('config', '--local', '--default', '', 'user.name')).toBe('');
});

test.describe('with an AI assistant that is signed out', () => {
  test.use({ aiAnswer: { subject: 'docs: add notes', body: '' } });
  test.beforeEach(({ server }) => rm(path.join(server.home, '.codex', 'auth.json')));

  test('the start screen signs in to it and leaves it chosen', async ({ pairedPage: page, server }) => {
    const codex = page.getByRole('region', { name: 'Draft commit messages with AI' }).getByRole('button', { name: /^Codex/ });
    await expect(codex).toContainText('Sign in');
    await codex.click();
    const dialog = page.getByRole('dialog', { name: 'Sign in to Codex' });
    await expect(dialog.getByText('ABCD-12345')).toBeVisible();
    await writeFile(path.join(server.home, 'approve-sign-in'), '');
    await expect(dialog).toBeHidden({ timeout: 15_000 });
    await expect(codex).toContainText('Ready');
    await expect(codex).toHaveAttribute('aria-pressed', 'true');
  });
});

test.describe('with GitHub CLI and no account', () => {
  test.use({ standInGitHub: true });

  test('GitHub is connected from its section, which then lists the pull requests', async ({ pairedPage: page, repository, github, server }) => {
    await cloneOfGitHub(repository);
    const oid = await repository.git('rev-parse', 'HEAD');
    await github({
      login: 'e2e-tester', signedOut: true, nameWithOwner: 'e2e/sample-project',
      pulls: [{ number: 7, title: 'Export to CSV', headRefName: 'feature/csv', headRefOid: oid, baseRefName: 'main', baseRefOid: oid, commits: [] }],
    });
    await openRepository(page, repository);
    await section(page, 'GitHub').click();
    await page.getByRole('button', { name: 'Connect GitHub' }).click();
    const dialog = page.getByRole('dialog', { name: 'Connect GitHub' });
    await expect(dialog.getByText('AB12-CD34')).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Open sign-in page' })).toHaveAttribute('href', 'https://github.com/login/device');
    await writeFile(path.join(server.home, 'approve-sign-in'), '');
    await expect(dialog).toBeHidden({ timeout: 15_000 });
    await expect(page.getByRole('list', { name: /pull requests$/ }).getByRole('button', { name: /Export to CSV/ })).toBeVisible();
  });
});
