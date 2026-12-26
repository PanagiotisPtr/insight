import AxeBuilder from '@axe-core/playwright';
import { mkdirSync } from 'node:fs';
import { expect, test, type Insight } from './app.ts';

const RETRY = 'Retry webhook deliveries';
test.beforeEach(async ({ insight }, info) => { if (!info.title.startsWith('slow')) await insight.ready(); mkdirSync('dist/revisions', { recursive: true }); });
const drafts = (i: Insight) => i.page.getByRole('article', { name: 'Your draft' });
const compare = (i: Insight) => i.page.getByRole('region', { name: 'Comparison' });
const files = (i: Insight) => i.page.getByLabel('Changed files');
const shot = (i: Insight, name: string) => i.page.screenshot({ path: `dist/revisions/${name}.png`, scale: 'css' });
const shown = (i: Insight, text: string) => expect(i.button(`Revision: ${text}`, { exact: true })).toBeVisible();
/** Picks from the revision menu: "Revision 1", "Compare with revision 1" or "Changes since your last review". */
async function revision(i: Insight, name: string) { await i.button(/^Revision: /).click(); await i.page.getByRole('menuitemradio', { name: new RegExp(`^${name}`) }).click(); }
const offline = async (i: Insight) => { await i.do('signOut'); };

test('an earlier revision is shown as it was then, and only to read', async ({ insight: i }) => {
  const p = i.page;
  await i.openPull(RETRY);
  await shown(i, 'Revision 3');
  await i.button(/^Revision: /).click();
  const items = p.getByRole('group', { name: 'Revisions' }).getByRole('menuitemradio');
  await expect(items).toHaveText([/^Revision 3Latest/, /^Revision 2Keep failed deliveries/, /^Revision 1Double the wait/]);
  await shot(i, 'menu');
  await items.nth(1).click();
  await shown(i, 'Revision 2');
  const line = p.getByRole('region', { name: 'Earlier revision' });
  await expect(line).toContainText('You are looking at revision 2 of 3, from');
  await i.openFile('limits.ts');
  await expect(i.line(2)).toHaveText('export const MAX_ATTEMPTS = 3;');
  // The comments of that time are there, and nothing from later.
  await i.openFile('retry.ts');
  const dead = p.getByRole('article', { name: 'Thread by Tomás Rey' }).filter({ hasText: 'dead letter queue?' });
  await expect(dead).toBeVisible();
  await expect(p.getByRole('button', { name: 'Reply', exact: true })).toHaveCount(0);
  await expect(p.getByRole('article', { name: /annotation$/ })).toHaveCount(0);
  await shot(i, 'then');
  // Nothing can be written here, and it says why.
  await i.pressNumber(12);
  await expect(p.locator('textarea[aria-label="Comment on this line"]')).toHaveCount(0);
  await expect(i.button('Approve', { exact: true })).toBeDisabled();
  await expect(i.button('Submit review')).toHaveAttribute('title', /Go to the latest revision/);
  await expect(i.file().getByRole('checkbox')).toHaveCount(0);
  const axe = await new AxeBuilder({ page: p }).setLegacyMode().analyze();
  expect(axe.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(', ')}`)).toEqual([]);

  await revision(i, 'Revision 1');
  await expect(line).toContainText('revision 1 of 3');
  await expect(files(i)).toContainText('2 files');
  await expect(i.button('worker.ts', { exact: true })).toHaveCount(0);
  await line.getByRole('button', { name: 'Go to the latest' }).click();
  await expect(line).toHaveCount(0);
  await shown(i, 'Revision 3');
  await expect(i.button('Approve', { exact: true })).toBeEnabled();

  // What was opened once is there offline too.
  await offline(i);
  await revision(i, 'Revision 1');
  await expect(line).toContainText('revision 1 of 3');
  await expect(p.locator('diffs-container').first()).toBeVisible();
});

test('approvals of an earlier revision are the ones of that time', async ({ insight: i }) => {
  await i.openPull('Stop duplicate sends');
  await revision(i, 'Revision 1');
  await expect(i.page.getByRole('region', { name: 'Earlier revision' })).toContainText('Approved then by Jonas');
});

test('any two revisions, with tree, find, open by name, split and the way back', async ({ insight: i }) => {
  const p = i.page;
  await i.openPull('Show delivery history');
  await i.button(/^Revision: /).click();
  await expect(p.getByRole('menuitemradio', { name: 'Changes since your last review' })).toBeVisible();
  await expect(p.getByRole('menuitemradio', { name: /^Revision 1/ })).toContainText('You reviewed this');
  await p.getByRole('menuitemradio', { name: 'Compare with revision 2' }).click();
  await expect(compare(i)).toContainText('Revision 2 → Revision 3');
  await shown(i, 'Revision 2 → 3');
  await expect(files(i).getByRole('checkbox')).toHaveCount(2);
  await expect(p.locator('diffs-container').first()).toBeVisible();
  await i.view('Split');
  await expect(i.button('View: Split')).toBeVisible();
  await expect(p.locator('[data-deletions]').first()).toBeAttached();
  await shot(i, 'split');
  await i.view('Unified');

  await i.menu('Open File…');
  await expect(p.getByRole('dialog', { name: 'Open a file' }).getByRole('option')).toHaveCount(2);
  await p.keyboard.press('Escape');
  // The other way round is the same comparison: from the older one to the newer one.
  await revision(i, 'Revision 1');
  await revision(i, 'Compare with revision 2');
  await expect(p.getByText('Nothing changed between these revisions')).toBeVisible();
  await expect(compare(i)).toContainText('Read only');
  await expect(i.button('Submit review')).toBeDisabled();
  await shot(i, 'nothing');
  await i.button('With the latest').click();
  await shown(i, 'Revision 1 → 3');
  await expect(p.locator('diffs-container').first()).toBeVisible();
  await compare(i).getByRole('button', { name: 'Stop comparing' }).click();
  await expect(compare(i)).toHaveCount(0);
  await shown(i, 'Revision 3');
});

test('one revision has nothing to compare', async ({ insight: i }) => {
  await i.do('create');
  await i.row(/Limit how often|Show the last error|Keep request ids|Warm the key cache/).getByRole('link').click();
  await i.button(/^Revision: /).click();
  await expect(i.page.getByRole('menuitemradio')).toHaveCount(1);
  await expect(i.page.getByRole('menuitemradio')).toContainText('Latest');
});

test('an approval ends with the next push, in every place, and the push can be read offline', async ({ insight: i }) => {
  const p = i.page;
  await i.openPull(RETRY, 'retry.ts');
  await i.submit({ approve: true });
  await i.sent(RETRY, 'retry.ts');
  await expect(i.button('Approved', { exact: true })).toBeVisible();
  await i.do('push');
  await expect(i.button('Approve again')).toBeVisible();
  await expect(p.getByRole('region', { name: 'Pull request' })).toContainText('You approved an earlier revision');
  await expect(i.button('Show what changed')).toBeVisible();
  await shot(i, 'pushed');
  // New changes need another look, whoever approved the old ones.
  await i.menu('Needs Your Review');
  await expect(i.row(RETRY)).toBeVisible();
  await i.row(RETRY).hover();
  await expect(p.getByRole('region', { name: 'Approvals' })).toContainText('YouApproved an earlier revision');
  await shot(i, 'inbox');
  await i.search('@approval ');
  await expect(p.getByRole('option', { name: /Pending/ })).toBeVisible();
  await p.keyboard.press('Escape');
  await p.keyboard.press('Escape');

  await i.page.waitForTimeout(600);
  await offline(i);
  await i.openPull(RETRY);
  await revision(i, 'Changes since your last review');
  await shown(i, 'Revision 3 → 4');
  await expect(p.locator('diffs-container').first()).toBeVisible();
  await expect(files(i).getByRole('checkbox')).toHaveCount(2);
  await expect(p.getByText(/^Saved /)).toBeVisible();
  await i.button('Submit review').click();
  await expect(p.getByRole('dialog', { name: 'Submit review' })).toContainText('You approved an earlier revision and have to look again.');
});

test('a push during a review: an approval that was not sent is taken back, and what changed is one click away', async ({ insight: i }) => {
  const p = i.page;
  await i.openPull(RETRY, 'retry.ts');
  await i.comment(27, 'Stays with its line');
  await i.button('Approve', { exact: true }).click();
  await expect(i.button('Approve', { exact: true })).toHaveAttribute('aria-pressed', 'true');
  await i.do('push');
  await expect(i.button('Approve again')).toHaveAttribute('aria-pressed', 'false');
  await expect(p.getByRole('region', { name: 'Notifications' })).toContainText('Your approval was taken back');
  // Not for code that is not on screen yet.
  await i.button('Approve again').click();
  await expect(p.getByText('There are new changes. Show them before you approve.')).toBeVisible();
  await i.button('Show what changed').click();
  await shown(i, 'Revision 3 → 4');
  await i.openFile('retry.ts');
  await i.button('Approve again').click();
  await expect(i.button('Approve', { exact: true })).toHaveAttribute('aria-pressed', 'true');

  // Another push while comparing. The comparison stays until you ask.
  await i.do('push');
  await shown(i, 'Revision 3 → 4');
  await p.getByRole('main').getByRole('button').filter({ hasText: 'pushed new changes' }).click();
  await shown(i, 'Revision 3 → 5');
});

test('a comment written in a comparison lands on its line of the newest revision', async ({ insight: i }) => {
  const p = i.page;
  await i.openPull(RETRY, 'retry.ts');
  await i.do('push');
  await i.button('Show what changed').click();
  await i.openFile('retry.ts');
  const added = i.file().locator('[data-line][data-line-type="change-addition"]').first();
  const [line, text] = [Number(await added.getAttribute('data-line')), await added.textContent()];
  await i.comment(line, 'On an added line');
  // Only the first revisions had this line, and main never did.
  const removed = i.file().locator('[data-line][data-line-type="change-deletion"]').first();
  await i.file().locator(`[data-column-number="${await removed.getAttribute('data-line')}"][data-line-type="change-deletion"]`).first().click();
  await expect(p.getByText('You cannot comment on this line')).toBeVisible();
  await expect(p.getByLabel('Comment on this line').and(p.locator('textarea'))).toHaveCount(0);
  await shot(i, 'comment');
  await compare(i).getByRole('button', { name: 'Stop comparing' }).click();
  await expect(drafts(i).filter({ hasText: 'On an added line' })).toBeVisible();
  expect(await i.line(line).textContent()).toBe(text);
  await i.submit();
  await i.sent(RETRY, 'retry.ts');
  await expect(p.getByRole('article', { name: 'Thread by Sam Reyes' }).or(p.getByRole('article', { name: /^Thread by/ })).filter({ hasText: 'On an added line' })).toBeVisible();
});

test('more lines, hover cards and links work in a comparison', async ({ insight: i }) => {
  const p = i.page;
  await i.openPull(RETRY, 'retry.ts');
  await revision(i, 'Compare with revision 1');
  await i.openFile('retry.test.ts');
  const before = await p.locator('[data-line]').count();
  await i.file().getByRole('button', { name: /^Show (more lines|lines)/ }).first().click();
  await expect.poll(() => p.locator('[data-line]').count()).toBeGreaterThan(before);
  await i.openFile('limits.ts');
  await p.waitForTimeout(400); // Colors arrive a moment after the code.
  const w = await i.word(2, 'MAX_ATTEMPTS');
  await p.mouse.move(w.x - 3, w.y); await p.mouse.move(w.x, w.y);
  await expect(p.getByRole('tooltip')).toContainText('Attempts allowed');
  await p.mouse.move(700, 20);
  await expect(p.getByRole('tooltip')).toHaveCount(0);
  await revision(i, 'Compare with revision 2');
  // A thread that is not in the comparison opens in the whole change.
  await i.button(/^Threads/).click();
  await p.getByLabel('Side panel').getByRole('button').filter({ hasText: 'count as permanent' }).click();
  await expect(compare(i)).toHaveCount(0);
  await expect(i.button('worker.ts', { exact: true })).toHaveAttribute('aria-current', 'true');
});

test('a summary streams, stops, starts again, links to the code and is kept', async ({ insight: i }) => {
  const p = i.page;
  await i.openPull(RETRY);
  await revision(i, 'Compare with revision 1');
  const summary = p.getByRole('region', { name: 'Summary' });
  await i.button('Summarize').click();
  await i.button('Stop', { exact: true }).click();
  await expect(summary).toContainText('Stopped.');
  await i.button('Try again').click();
  await expect(i.button('Write it again')).toBeVisible({ timeout: 15_000 });
  await shot(i, 'summary');
  const axe = await new AxeBuilder({ page: p }).setLegacyMode().analyze();
  expect(axe.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(', ')}`)).toEqual([]);
  const link = summary.getByRole('link').last();
  const path = (await link.getAttribute('href'))!.split('#')[0]!.split('/').pop()!;
  await link.click();
  await expect(i.button(path, { exact: true })).toHaveAttribute('aria-current', 'true');
  await expect(compare(i)).toBeVisible();
  await i.restart();
  await i.ready();
  await i.openPull(RETRY);
  await revision(i, 'Compare with revision 1');
  await expect(i.button('Write it again')).toBeVisible();
  for (const [w, h] of [[720, 800], [400, 800]] as const) {
    await i.size(w, h);
    await shot(i, `summary-${w}`);
    expect(await i.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${w} wide`).toBe(true);
  }
});

test('opening refreshes, says when that failed, and tries again', async ({ insight: i }) => {
  const p = i.page;
  await i.openPull(RETRY);
  await expect(p.locator('diffs-container').first()).toBeVisible();
  await expect(p.getByText('Could not refresh')).toHaveCount(0);
  await i.do('failRefresh');
  await i.menu('Back');
  await i.openPull('Show delivery history');
  await expect(p.getByText(/Could not refresh\./)).toBeVisible();
  await expect(p.locator('diffs-container').first()).toBeVisible();
  await shot(i, 'not-refreshed');
  await i.do('failRefresh');
  await i.button('Try again').click();
  await expect(p.getByText(/Could not refresh\./)).toHaveCount(0);
});

/** Where the parts of a screen are. */
const places = (i: Insight, parts: string[]) => i.page.evaluate((parts) => parts.map((s) => { const r = document.querySelector(s)?.getBoundingClientRect(); return r && [r.x, r.y, r.width, r.height].map(Math.round); }), parts);

test.describe('with a slow client', () => {
  test.use({ env: { MOCK_SLOW: '1' } });
  test('slow: every screen shows its shape first, and nothing jumps', async ({ insight: i }) => {
    const p = i.page;
    const bones = p.locator('[data-bones]').first();
    await expect(bones).toBeVisible({ timeout: 10_000 });
    await expect(p.getByRole('status').filter({ hasText: /^Loading$/ })).toHaveCount(1);
    await shot(i, 'slow-inbox');
    await expect(i.row(RETRY)).toBeVisible({ timeout: 20_000 });
    await expect(p.getByRole('status').filter({ hasText: /^Loading$/ })).toHaveCount(0);
    await shot(i, 'slow-inbox-done');
    await i.openPull(RETRY);
    await expect(p.locator('main [data-bones]:visible').first()).toBeVisible();
    await shot(i, 'slow-review');
    const parts = ['header', 'aside:first-of-type', 'main', 'aside:last-of-type'];
    const before = await places(i, parts);
    await expect(p.locator('diffs-container').first()).toBeVisible({ timeout: 20_000 });
    expect(await places(i, parts)).toEqual(before);
    await shot(i, 'slow-review-done');
    await revision(i, 'Compare with revision 1');
    await expect(p.locator('main [data-bones]:visible').first()).toBeVisible();
    await shot(i, 'slow-compare');
    await expect(p.locator('diffs-container').first()).toBeVisible({ timeout: 20_000 });
    await i.tab('Walkthrough').click();
    await expect(p.locator('[data-bones]:visible').first()).toBeVisible();
    await shot(i, 'slow-walkthrough');
    await expect(p.locator('diffs-container').first()).toBeVisible({ timeout: 20_000 });
  });
});

test('a renamed file is compared with its old name', async ({ insight: i }) => {
  const p = i.page;
  await i.search('payload');
  await p.getByRole('option').filter({ hasText: '#471' }).click();
  await revision(i, 'Compare with revision 1');
  await expect(i.button('limit.ts', { exact: true })).toBeVisible();
  await i.openFile('limit.ts');
  await expect(p.locator('[data-line][data-line-type="change-addition"]').first()).toBeVisible();
  await shot(i, 'renamed');
});
