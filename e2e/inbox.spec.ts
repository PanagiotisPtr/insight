import type { Locator } from '@playwright/test';
import { expect, test } from './app.ts';

test.beforeEach(({ insight }) => insight.ready());

test('lists, counts, rows and the preview show live data', async ({ insight: i }) => {
  await expect(i.button(/^Needs your review ?5/)).toHaveAttribute('aria-pressed', 'true');
  await expect(i.rows()).toHaveCount(5);
  const peek = i.page.getByRole('complementary', { name: 'Preview' });
  await expect(peek.getByRole('heading', { name: 'Retry webhook deliveries with backoff' })).toBeVisible();
  await expect(peek.getByText('41 of 42 checks passed')).toBeVisible();
  await expect(peek.getByText('src/delivery/retry.ts')).toBeVisible();
  await expect(i.row('Document retry limits')).toContainText('Mentioned you');
  for (const [name, count] of [['Waiting for author', 2], ['Merged', 1]] as const) {
    await i.button(new RegExp(`^${name}`)).click();
    await expect(i.list(name)).toBeVisible();
    await expect(i.rows()).toHaveCount(count);
  }
  await i.button(/^Delivery team ?\d/).click();
  await expect(i.list('Delivery team')).toBeVisible();
  await expect(i.page.getByText('@team:')).toBeVisible();
  await expect(i.page.getByRole('columnheader', { name: 'Status' })).toBeVisible();
});

test('the dashboard works by keyboard', async ({ insight: i }) => {
  const k = i.page.keyboard;
  await k.press('j'); await k.press('j');
  await expect(i.selected()).toHaveText('Rotate signing keys without a restart');
  await k.press('k');
  await expect(i.selected()).toHaveText('Stop duplicate sends when two workers wake together');
  await k.press('End');
  await expect(i.selected()).toHaveText('Document retry limits and the dead letter queue');
  await k.press('Home');
  await k.press('Enter');
  await expect(i.page.getByRole('navigation', { name: 'Changed files' })).toBeVisible();
  await k.press('Meta+ArrowLeft');
  await expect(i.list('Needs your review')).toBeVisible();
  for (const [item, name] of [['Waiting for Author', 'Waiting for author'], ['Merged', 'Merged'], ['Needs Your Review', 'Needs your review']] as const) { await i.menu(item); await expect(i.list(name)).toBeVisible(); }
});

test('back always goes one level up, and never through where you were before', async ({ insight: i }) => {
  const where = i.page.getByRole('navigation', { name: 'Path' });
  const back = i.button('Back', { exact: true });
  const home = () => expect(i.page.getByRole('table')).toBeVisible();
  await expect(back).toBeDisabled();
  await i.openPull('Retry webhook');
  await expect(where).toContainText('Dashboard');
  await expect(where.getByRole('heading', { level: 1 })).toHaveText('Retry webhook deliveries with backoff');
  // The two tabs are one place, so changing between them is not a step.
  await i.tab('Walkthrough').click();
  await i.tab('Review').click();
  await i.tab('Walkthrough').click();
  await expect(i.tab('Walkthrough')).toHaveAttribute('aria-selected', 'true');
  await back.click();
  await home();
  // From one pull request to another through search, back is still the dashboard.
  await i.openPull('Retry webhook');
  await i.search('rotate signing');
  await i.page.getByRole('option').first().click();
  await expect(where.getByRole('heading')).toHaveText('Rotate signing keys without a restart');
  await i.menu('Back');
  await home();
  // Settings opened from a pull request are inside it.
  await i.openPull('Retry webhook');
  await i.menu('Settings…');
  await expect(where).toContainText('Retry webhook deliveries with backoff');
  await i.page.keyboard.press('Meta+ArrowLeft');
  await expect(i.tab('Review')).toHaveAttribute('aria-selected', 'true');
  await where.getByRole('button', { name: 'Dashboard' }).click();
  await home();
  // In a text field the same keys move the cursor.
  await i.openPull('Retry webhook');
  await i.page.getByRole('textbox', { name: 'Ask about this pull request' }).fill('some words');
  await i.page.keyboard.press('Meta+ArrowLeft');
  await expect(i.tab('Review')).toBeVisible();
});

test('every column sorts both ways, and each list remembers its own', async ({ insight: i }) => {
  const first = () => i.rows().first();
  const head = (name: string) => i.page.getByRole('columnheader', { name, exact: true });
  const by = (name: string) => head(name).getByRole('button').click();
  await expect(head('Updated')).toHaveAttribute('aria-sort', 'descending');
  await by('Pull request');
  await expect(head('Pull request')).toHaveAttribute('aria-sort', 'ascending');
  await expect(first()).toContainText('Document retry limits');
  await by('Pull request');
  await expect(first()).toContainText('Stop duplicate sends');
  await by('Checks');
  await expect(first()).toContainText('Retry webhook deliveries');
  await by('Author');
  await expect(first()).toContainText('Aiko Mori');
  await i.button(/^Waiting for author/).click();
  await expect(head('Updated')).toHaveAttribute('aria-sort', 'descending');
  await i.button(/^Needs your review/).click();
  await expect(head('Author')).toHaveAttribute('aria-sort', 'ascending');
  await i.restart();
  await i.ready();
  await expect(head('Author')).toHaveAttribute('aria-sort', 'ascending');
});

test('every border can be dragged, and stays where it was put', async ({ insight: i }) => {
  const wide = async (of: Locator) => Math.round((await of.boundingBox())!.width);
  const drag = async (grip: Locator, by: number) => {
    const b = (await grip.boundingBox())!;
    const [x, y] = [b.x + b.width / 2, b.y + 14];
    await i.page.mouse.move(x, y); await i.page.mouse.down(); await i.page.mouse.move(x + by, y, { steps: 5 }); await i.page.mouse.up();
  };
  const side = () => i.page.getByRole('navigation', { name: 'Views' });
  const preview = () => i.page.getByRole('complementary', { name: 'Preview' });
  const head = (name: string) => i.page.getByRole('columnheader', { name, exact: true });
  await i.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setIgnoreMouseEvents(false));
  // The border stays under the pointer: one side grows by what the other gives.
  const [reason, author, title] = [await wide(head('Reason')), await wide(head('Author')), await wide(head('Pull request'))];
  await drag(head('Reason').getByRole('separator'), 30);
  expect([await wide(head('Reason')), await wide(head('Author')), await wide(head('Pull request'))]).toEqual([reason + 30, author - 30, title]);
  // It did not sort anything.
  await expect(head('Updated')).toHaveAttribute('aria-sort', 'descending');
  // The cells follow their column.
  expect(await i.rows().first().getByRole('cell').nth(1).evaluate((e) => Math.round(e.getBoundingClientRect().width))).toBe(reason + 30);
  await drag(side().getByRole('separator'), 60);
  expect(await wide(side())).toBe(280);
  await drag(preview().getByRole('separator'), -50);
  expect(await wide(preview())).toBe(410);
  await i.restart();
  await i.ready();
  expect([await wide(side()), await wide(preview()), await wide(head('Reason'))]).toEqual([280, 410, reason + 30]);
  await side().getByRole('separator').dblclick();
  expect(await wide(side())).toBe(220);
});

test('columns can be hidden and shown, and the preview too', async ({ insight: i }) => {
  const head = (name: string) => i.page.getByRole('columnheader', { name, exact: true });
  await i.button('Columns').click();
  await i.page.getByRole('menuitemcheckbox', { name: 'Checks' }).click();
  await i.page.getByRole('menuitemcheckbox', { name: 'Walkthrough' }).click();
  await i.page.keyboard.press('Escape');
  await expect(head('Checks')).toHaveCount(0);
  await expect(head('Walkthrough')).toBeVisible();
  await i.button('Preview').click();
  await expect(i.page.getByRole('complementary', { name: 'Preview' })).toHaveCount(0);
  await expect(head('Repository')).toBeVisible();
  await i.restart();
  await i.ready();
  await expect(head('Checks')).toHaveCount(0);
  await expect(i.page.getByRole('complementary', { name: 'Preview' })).toHaveCount(0);
});

test('a live update never changes the selected row', async ({ insight: i }) => {
  await i.page.keyboard.press('j');
  const title = (await i.selected().textContent())!;
  for (const what of ['create', 'mention', 'failChecks', 'push', 'create']) {
    await i.do(what);
    await i.page.waitForTimeout(150);
    await expect(i.selected()).toHaveText(title);
  }
  await expect(i.rows()).toHaveCount(7);
  // The row under the selection is gone, so its neighbor takes over.
  await i.approve(title);
  await expect(i.row(title)).toHaveCount(0);
  await expect(i.selected()).not.toHaveText(title);
});

test('a review moves it to Waiting for author, a new revision brings it back, and a merge ends it', async ({ insight: i }) => {
  await i.approve('Retry webhook');
  await expect(i.row('Retry webhook')).toHaveCount(0);
  await i.button(/^Waiting for author ?3/).click();
  await expect(i.row('Retry webhook')).toContainText('You approved');
  await i.do('push');
  await expect(i.row('Retry webhook')).toHaveCount(0);
  await i.button(/^Needs your review ?5/).click();
  await expect(i.row('Retry webhook')).toContainText('New revision');
  await i.do('merge');
  await expect(i.rows()).toHaveCount(4);
  await expect(i.page.getByRole('region', { name: 'Notifications' }).getByText('Merged')).toBeVisible();
  await expect(i.button(/^Merged ?2/)).toBeVisible();
});

test('walkthroughs are generated, or say that they are not supported', async ({ insight: i }) => {
  await i.button('Preview').click(); // Makes room for the column.
  await i.row('Stop duplicate sends').getByRole('button', { name: 'Generate walkthrough' }).click();
  await expect(i.page.getByText('Walkthrough ready')).toBeVisible();
  await expect(i.row('Stop duplicate sends').getByRole('button', { name: 'Ready' })).toBeVisible();
  await i.row('Document retry limits').getByRole('button', { name: 'Generate walkthrough' }).click();
  await expect(i.page.getByText('Not supported')).toBeVisible();
});

test('new code is a notification, except in the review that says so itself', async ({ insight: i }) => {
  const box = i.page.getByRole('region', { name: 'Notifications' });
  await i.size(720, 900);
  await i.approve('Retry webhook');
  await i.page.waitForTimeout(1600); // News right after connecting is summed up.
  await i.do('push');
  await expect(box.getByText('Changes pushed')).toBeVisible();
  await i.openPull('Retry webhook');
  await expect(box.getByText('Changes pushed')).toHaveCount(0);
  await i.do('push');
  await i.button('Show what changed').click(); // Nothing lies on top of it.
  await expect(box.getByText('Changes pushed')).toHaveCount(0);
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

test('an empty list is the same table without rows, and fills again', async ({ insight: i }) => {
  for (const title of ['Retry webhook', 'Stop duplicate', 'Rotate signing', 'Show delivery', 'Document retry']) await i.approve(title);
  await expect(i.rows()).toHaveCount(0);
  await expect(i.page.getByRole('columnheader', { name: 'Pull request' })).toBeVisible();
  await expect(i.page.getByText('Nothing needs your review.')).toBeVisible();
  await expect(i.button(/^Waiting for author ?7/)).toBeVisible();
  await i.do('create');
  await expect(i.rows()).toHaveCount(1);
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
