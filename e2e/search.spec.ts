import { execFileSync } from 'node:child_process';
import { expect, test } from './app.ts';

test.beforeEach(({ insight }) => insight.ready());

test('the @ flow by keyboard, then Apply View and save', async ({ insight: i }) => {
  const k = i.page.keyboard;
  await i.search('@pack');
  await k.press('Enter');
  await k.type('deliv');
  await expect(i.page.getByRole('option').first()).toContainText('@acme/delivery');
  await k.press('Enter');
  await expect(i.page.getByRole('dialog').getByText('@package:')).toBeVisible();
  await k.type('@author:mina');
  await expect(i.page.getByRole('option', { name: /Mina Okafor/ })).toHaveAttribute('aria-selected', 'true');
  await k.press('Enter');
  await k.type('retry');
  await expect(i.page.getByRole('option').first()).toContainText('Retry webhook deliveries');
  await k.press('Backspace');
  for (let n = 0; n < 4; n++) await k.press('Backspace');
  await k.press('Backspace');
  await expect(i.page.getByRole('dialog').getByText('@author:')).toHaveCount(0);
  await k.type('retry');
  await k.press('Meta+Enter');
  await expect(i.page.getByRole('dialog')).toHaveCount(0);
  await expect(i.page.getByRole('heading', { level: 1, name: 'Filtered' })).toBeVisible();
  await expect(i.row('Retry webhook deliveries')).toBeVisible();
  await i.button('Save as view').click();
  await k.type('Delivery retries');
  await k.press('Enter');
  await expect(i.page.getByRole('heading', { level: 1, name: 'Delivery retries' })).toBeVisible();
  await i.button('Clear').click();
  await expect(i.page.getByRole('heading', { level: 1, name: 'Needs your review' })).toBeVisible();
});

test('the @ flow by mouse', async ({ insight: i }) => {
  await i.button(/^Search/).first().click();
  await i.page.getByRole('option', { name: /@author/ }).click();
  await i.page.getByRole('option', { name: /Priya Nair/ }).click();
  await i.page.getByRole('option', { name: /Rotate signing keys/ }).click();
  await expect(i.page.getByRole('heading', { name: 'Rotate signing keys without a restart' })).toBeVisible();
});

test('a result in code or a comment opens that exact line', async ({ insight: i }) => {
  await i.search('attempts_exhausted');
  await i.page.getByRole('option', { name: /attempts_exhausted/ }).first().click();
  await expect(i.button('retry.ts', { exact: true })).toHaveAttribute('aria-current', 'true');
  await expect(i.line(15)).toBeInViewport();
  await expect(i.line(15)).toHaveAttribute('data-selected-line', /.*/);
  await i.search('count as permanent');
  await i.page.getByRole('option').first().click();
  await expect(i.page.getByRole('article', { name: 'Thread by Priya Nair' })).toBeInViewport();
});

test('part of a code name, a wrong turn and nothing found', async ({ insight: i }) => {
  await i.search('Delay');
  await expect(i.page.getByRole('option').filter({ hasText: 'Retry webhook' }).first()).toBeVisible();
  await i.page.getByRole('combobox').fill('qqqqzzzz');
  await expect(i.page.getByRole('dialog').getByText(/No |Nothing/).first()).toBeVisible();
  await i.page.keyboard.press('Escape');
  await expect(i.page.getByRole('dialog')).toHaveCount(0);
});

test('a new pull request can be found by its text within 2 seconds', async ({ insight: i }) => {
  await i.search();
  const box = i.page.getByRole('combobox');
  await i.do('create');
  const start = Date.now();
  // Every made-up pull request has this in its description.
  await expect(async () => {
    await box.fill('');
    await box.fill('readable when many');
    await expect(i.page.getByRole('option').filter({ hasText: /acme\/relay #5\d\d/ })).toHaveCount(1, { timeout: 150 });
  }).toPass({ timeout: 5000, intervals: [50] });
  expect(Date.now() - start).toBeLessThan(2000);
});

test('typing on without waiting for results loses nothing', async ({ insight: i }) => {
  const k = i.page.keyboard;
  await i.search('@pack');
  await k.press('Enter'); await k.type('deliv'); await k.press('Enter');
  await k.type('@auth'); await k.press('Enter'); await k.type('mina'); await k.press('Enter');
  await k.type('retry');
  await expect(i.page.getByRole('dialog').getByText('@author:')).toBeVisible();
  await expect(i.page.getByRole('option').first()).toContainText('Retry webhook deliveries');
});

test('typing goes on while text search is down', async ({ insight: i }) => {
  const kill = setInterval(() => { try { execFileSync('pkill', ['-9', '-f', `${i.data}/.*search/data`]); } catch { /* None is running right now. */ } }, 60);
  try {
    await i.page.waitForTimeout(300);
    await i.search('runbook');
    await expect(i.page.getByText('Text search is catching up. Nothing found so far.')).toBeVisible();
    await i.page.keyboard.press('Meta+Enter');
    await i.page.keyboard.type(' for');
    await i.page.keyboard.press('Backspace');
    await expect(i.page.getByRole('combobox')).toHaveValue('runbook fo');
    await i.page.getByRole('combobox').fill('backoff');
    await expect(i.page.getByRole('option').first()).toContainText('Retry webhook deliveries');
  } finally { clearInterval(kill); }
});
