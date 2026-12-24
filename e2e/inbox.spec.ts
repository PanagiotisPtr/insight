import { expect, test } from './app.ts';

test.beforeEach(({ insight }) => insight.ready());

test('views, counts, rows and the preview pane show live data', async ({ insight: i }) => {
  await expect(i.button(/^Needs your review ?5/)).toHaveAttribute('aria-pressed', 'true');
  await expect(i.page.getByRole('listitem')).toHaveCount(5);
  const peek = i.page.getByRole('complementary', { name: 'Preview' });
  await expect(peek.getByRole('heading', { name: 'Retry webhook deliveries with backoff' })).toBeVisible();
  await expect(peek.getByText('41 of 42 checks passed')).toBeVisible();
  await expect(peek.getByText('src/delivery/retry.ts')).toBeVisible();
  for (const [name, count, title] of [['Mentions and replies', 2, 'Document retry limits'], ['Waiting on author', 2, ''], ['Done', 1, '']] as const) {
    await i.button(new RegExp(`^${name}`)).click();
    await expect(i.page.getByRole('heading', { level: 1, name })).toBeVisible();
    await expect(i.page.getByRole('listitem')).toHaveCount(count);
    if (title) await expect(i.row(title)).toBeVisible();
  }
  await i.button(/^Delivery team ?\d/).click();
  await expect(i.page.getByRole('heading', { level: 1, name: 'Delivery team' })).toBeVisible();
  await expect(i.page.getByText('@team:')).toBeVisible();
});

test('the whole inbox works by keyboard', async ({ insight: i }) => {
  const k = i.page.keyboard;
  await k.press('j'); await k.press('j');
  await expect(i.selected()).toHaveText('Rotate signing keys without a restart');
  await k.press('k');
  await expect(i.selected()).toHaveText('Stop duplicate sends when two workers wake together');
  await k.press('e');
  await expect(i.row('Stop duplicate sends')).toHaveCount(0);
  await expect(i.selected()).toHaveText('Rotate signing keys without a restart');
  await i.menu('Done');
  await expect(i.row('Stop duplicate sends')).toBeVisible();
  while (!(await i.selected().textContent())!.startsWith('Stop duplicate')) await k.press('j');
  await k.press('e');
  await expect(i.row('Stop duplicate sends')).toHaveCount(0);
  await i.menu('Needs Your Review');
  await expect(i.row('Stop duplicate sends')).toBeVisible();
  await k.press('Home');
  await k.press('Enter');
  await expect(i.page.getByRole('navigation', { name: 'Changed files' })).toBeVisible();
  await i.menu('Back');
  await expect(i.page.getByRole('heading', { level: 1, name: 'Needs your review' })).toBeVisible();
});

test('a live update never changes the selected row', async ({ insight: i }) => {
  await i.page.keyboard.press('j');
  const title = (await i.selected().textContent())!;
  for (const what of ['create', 'mention', 'failChecks', 'push', 'create']) {
    await i.do(what);
    await i.page.waitForTimeout(150);
    await expect(i.selected()).toHaveText(title);
  }
  await expect(i.page.getByRole('listitem')).toHaveCount(7);
  // The row under the selection is gone, so its neighbor takes over.
  await i.page.keyboard.press('e');
  await expect(i.selected()).not.toHaveText(title);
});

test('done comes back after a new push, and merging moves it to Done', async ({ insight: i }) => {
  await i.page.keyboard.press('e');
  await expect(i.row('Retry webhook')).toHaveCount(0);
  await i.do('push');
  await expect(i.row('Retry webhook')).toBeVisible();
  await i.do('merge');
  await expect(i.page.getByRole('listitem')).toHaveCount(4);
  await expect(i.page.getByRole('region', { name: 'Notifications' }).getByText('Merged')).toBeVisible();
});

test('walkthroughs are generated, or say that they are not supported', async ({ insight: i }) => {
  await i.row('Stop duplicate sends').getByRole('button', { name: 'Generate walkthrough' }).click();
  await expect(i.page.getByText('Walkthrough ready')).toBeVisible();
  await expect(i.row('Stop duplicate sends').getByRole('button', { name: 'Ready' })).toBeVisible();
  await i.row('Document retry limits').getByRole('button', { name: 'Generate walkthrough' }).click();
  await expect(i.page.getByText('Not supported')).toBeVisible();
});

test('notifications stack, open, close one by one and all together', async ({ insight: i }) => {
  const box = i.page.getByRole('region', { name: 'Notifications' });
  await i.page.waitForTimeout(1600); // News right after connecting is summed up.
  await i.do('mention'); await i.do('create'); await i.do('merge');
  await expect(box.getByRole('button', { name: 'Show 2 more' })).toBeVisible();
  await box.getByRole('button', { name: 'Show 2 more' }).click();
  await expect(box.getByText('3 notifications')).toBeVisible();
  await box.getByRole('button', { name: /^Close (?!all)/ }).first().click();
  await expect(box.getByText('2 notifications')).toBeVisible();
  await box.getByRole('button', { name: 'Close all' }).click();
  await expect(box).toBeHidden();
  await i.do('mention');
  await box.getByRole('button').filter({ hasText: 'mentioned you' }).first().click();
  await expect(i.page.getByRole('heading', { name: 'Rotate signing keys without a restart' })).toBeVisible();
});

test('an empty inbox celebrates, and fills again', async ({ insight: i }) => {
  for (let n = 5; n > 0; n--) { await expect(i.page.getByRole('listitem')).toHaveCount(n); await i.page.keyboard.press('e'); }
  await expect(i.page.getByText('You’re all caught up')).toBeVisible();
  await i.do('create');
  await expect(i.page.getByRole('listitem')).toHaveCount(1);
});

test('saved views can be added, renamed and removed', async ({ insight: i }) => {
  await i.search('@author:priya');
  await i.page.keyboard.press('Enter');
  await i.page.keyboard.press('Meta+Enter');
  await i.button('Save as view').click();
  await i.page.getByLabel('View name').fill('From Priya');
  await i.page.keyboard.press('Enter');
  await expect(i.button(/^From Priya ?\d/)).toHaveAttribute('aria-pressed', 'true');
  await i.button('Change From Priya').click();
  await i.page.getByRole('menuitem', { name: 'Rename' }).click();
  await i.page.getByLabel('View name').fill('Priya');
  await i.page.keyboard.press('Enter');
  await expect(i.button(/^Priya ?\d/)).toBeVisible();
  await i.restart();
  await i.ready();
  await i.button('Change Priya').click();
  await i.page.getByRole('menuitem', { name: 'Remove' }).click();
  await expect(i.button(/^Priya ?\d/)).toHaveCount(0);
});
