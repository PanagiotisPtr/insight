import { expect, test, type Insight } from './app.ts';

const RETRY = 'Retry webhook deliveries';
test.beforeEach(({ insight }) => insight.ready());
const drafts = (i: Insight) => i.page.getByRole('article', { name: 'Your draft' });
const news = (i: Insight, text: string | RegExp) => i.page.getByRole('main').getByRole('button').filter({ hasText: text });
/** The code that is at the top of the pane, and where. */
const top = (i: Insight) => i.page.evaluate(() => {
  const pane = document.querySelector('main [role=region]')!.getBoundingClientRect();
  for (const l of [...document.querySelectorAll('diffs-container')].flatMap((h) => [...h.shadowRoot!.querySelectorAll('[data-line]')])) {
    const r = l.getBoundingClientRect();
    if (r.bottom > pane.top + 41) return { text: l.textContent, y: Math.round(r.top) };
  }
  return null;
});

test('unified, split, tree, viewed files, find and open by name', async ({ insight: i }) => {
  await i.openPull(RETRY, 'retry.ts');
  await expect(i.line(14)).toContainText('attempt > MAX_ATTEMPTS');
  await i.view('Split');
  await expect(i.page.locator('[data-deletions]').first()).toBeVisible();
  await i.menu('Unified');
  await expect(i.page.locator('[data-deletions]')).toHaveCount(0);

  const box = () => i.page.getByRole('checkbox', { name: 'Viewed retry.ts', exact: true });
  const seen = box();
  await seen.check();
  await expect(i.page.getByText('1 of 4 viewed')).toBeVisible();
  // The file folds, and the next one comes up.
  await expect(i.file('retry.ts').getByRole('button', { name: 'src/delivery/retry.ts' }).first()).toHaveAttribute('aria-expanded', 'false');
  await expect(i.button('worker.ts', { exact: true })).toHaveAttribute('aria-current', 'true');
  await i.page.getByRole('region', { name: /^Changes in/ }).focus();
  await i.page.keyboard.press('[');
  await i.page.keyboard.press('v');
  await expect(seen).not.toBeChecked();
  await i.page.keyboard.press('v');
  await expect(seen).toBeChecked();

  await i.find('delivery');
  const count = i.page.getByRole('search').getByRole('status');
  const find = i.page.getByRole('textbox', { name: 'Find' });
  const current = (file: string) => expect(i.button(file, { exact: true })).toHaveAttribute('aria-current', 'true');
  await expect(count).toHaveText('21 of 28');
  await i.page.keyboard.press('Shift+Enter');
  await expect(count).toHaveText('20 of 28');
  await expect(i.file('retry.ts').getByRole('button', { name: 'src/delivery/retry.ts' }).first()).toHaveAttribute('aria-expanded', 'true');
  await current('retry.ts');
  await i.page.keyboard.press('Enter');
  await i.menu('Find Previous');
  await i.menu('Find Next');
  await expect(count).toHaveText('21 of 28');
  await expect(i.page.getByTitle('8 matches')).toBeVisible();
  for (let n = 0; n < 8; n++) await i.page.keyboard.press('Enter');
  await expect(count).toHaveText('1 of 28');
  await i.button('Match case').click();
  await expect(count).not.toHaveText(/of 28/);
  await find.fill('zzz');
  await expect(count).toHaveText('No matches');
  await find.press('Escape');
  await expect(i.page.getByRole('search')).toHaveCount(0);

  await i.menu('Open File…');
  await expect(i.page.getByRole('combobox')).toBeFocused();
  await i.page.keyboard.type('ret');
  await expect(i.page.getByRole('option').first()).toContainText('retry.ts');
  await i.page.keyboard.press('ArrowDown');
  await i.page.keyboard.press('Enter');
  await expect(i.button('retry.test.ts', { exact: true })).toHaveAttribute('aria-current', 'true');
  await i.restart();
  await i.ready();
  await i.openPull(RETRY);
  await expect(box()).toBeChecked();
});

test('comment, reply, resolve, accept, suggest, approve and submit', async ({ insight: i }) => {
  await i.openPull(RETRY, 'retry.ts');
  await i.comment(17, 'Should this come after the log line?');
  const thread = i.page.getByRole('article', { name: 'Thread by Tomás Rey' });
  await thread.getByRole('button', { name: 'Reply' }).nth(1).click();
  await i.page.keyboard.type('Good, that covers it.');
  await i.page.keyboard.press('Enter');
  await expect(thread.getByRole('paragraph').filter({ hasText: 'Good, that covers it.' })).toBeVisible();
  await expect(thread.getByRole('textbox')).toHaveCount(0);
  await thread.getByRole('button', { name: 'Resolve' }).click();
  await expect(i.button(/^Resolved, 2 comments.*Draft/)).toBeVisible();
  const note = i.page.getByRole('article', { name: 'ai annotation' });
  await note.getByRole('button', { name: 'Accept' }).click();
  await expect(note).toHaveCount(0);
  await expect(drafts(i)).toHaveCount(2);
  expect((await i.do('look')).received, 'nothing is sent before Submit review').toBeNull();

  await i.openFile('worker.ts');
  await i.more('worker.ts', 'Suggest an edit');
  const edit = i.page.getByLabel('Edit src/delivery/worker.ts');
  const text = await edit.inputValue();
  await edit.fill(text.replace(/\n$/, '\n// The end.\n'));
  await i.button('Add suggestion').click();
  await expect(edit).toHaveCount(0);
  await expect(drafts(i).filter({ hasText: '// The end.' })).toBeInViewport();
  await expect(i.button(/^Submit review/)).toHaveText('Submit review5');

  await i.submit({ approve: true, summary: 'Nice work.' });
  // Finished, so back to the dashboard, where it now waits for its author.
  const toast = i.page.getByRole('region', { name: 'Notifications' });
  await expect(toast.getByText('Review submitted')).toBeVisible();
  await expect(toast.getByText(RETRY)).toBeVisible();
  await expect(i.page.getByRole('table', { name: 'Needs your review' })).toBeVisible();
  await expect(i.row(RETRY)).toHaveCount(0);
  const { received } = await i.do('look');
  expect(received).toMatchObject({ decision: 'approve', summary: 'Nice work.' });
  expect(received!.items.map((x) => x.type).sort()).toEqual(['comment', 'comment', 'comment', 'reply', 'resolve']);
  const fix = received!.items.find((x) => x.type === 'comment' && x.path.endsWith('worker.ts'));
  expect(fix).toMatchObject({ suggestion: { text: expect.stringContaining('// The end.') } });
  await i.menu('Waiting for Author');
  await i.openPull(RETRY, 'retry.ts');
  await expect(drafts(i)).toHaveCount(0);
  await expect(i.button(/^Submit review/)).toHaveText('Submit review');
  await expect(i.page.getByRole('article', { name: /Thread by/ }).filter({ hasText: 'after the log line' })).toBeVisible();
});

test('a rejected review keeps every draft and can be sent again', async ({ insight: i }) => {
  await i.openPull(RETRY, 'retry.ts');
  await i.comment(17, 'First');
  await i.comment(18, 'Second');
  await i.do('failNext', 'reject');
  const panel = await i.submit({ summary: 'Please look.' });
  await expect(panel.getByRole('alert')).toContainText('no longer have access');
  await expect(drafts(i)).toHaveCount(2);
  await panel.getByRole('button', { name: 'Submit again' }).click();
  await expect(panel).toHaveCount(0);
  await i.sent(RETRY, 'retry.ts');
  await expect(drafts(i)).toHaveCount(0);
  expect((await i.do('look')).received).toMatchObject({ summary: 'Please look.' });
  await expect(i.page.getByRole('article', { name: /Thread by/ }).filter({ hasText: 'First' })).toHaveCount(1);
});

test('a partly posted review keeps only what failed', async ({ insight: i }) => {
  await i.openPull(RETRY, 'retry.ts');
  await i.comment(17, 'First');
  await i.comment(18, 'Second');
  await i.do('failNext', 'partial');
  const panel = await i.submit();
  await expect(panel.getByRole('alert')).toContainText('One comment was not posted');
  await expect(drafts(i)).toHaveCount(1);
  await expect(drafts(i)).toContainText('did not accept this comment');
  await panel.getByRole('button', { name: 'Submit again' }).click();
  await i.sent(RETRY, 'retry.ts');
  await expect(drafts(i)).toHaveCount(0);
  for (const t of ['First', 'Second']) await expect(i.page.getByRole('article', { name: /Thread by/ }).filter({ hasText: t })).toHaveCount(1);
});

test('a lost answer is looked up, never posted twice', async ({ insight: i }) => {
  await i.openPull(RETRY, 'retry.ts');
  await i.comment(17, 'Only once');
  await i.do('failNext', 'lose');
  await i.submit();
  await i.sent(RETRY, 'retry.ts', 15_000);
  await expect(drafts(i)).toHaveCount(0);
  await expect(i.page.getByRole('article', { name: /Thread by/ }).filter({ hasText: 'Only once' })).toHaveCount(1);
});

test('signed out: reading, search and drafts work, sending waits', async ({ insight: i }) => {
  await i.openPull(RETRY, 'retry.ts');
  await expect(i.line(14)).toBeVisible();
  await i.do('signOut');
  await expect(i.page.getByRole('textbox', { name: 'Ask about this pull request' })).toBeDisabled();
  await i.comment(17, 'Written offline');
  await i.button(/^Submit review/).click();
  const panel = i.page.getByRole('dialog', { name: 'Submit review' });
  await expect(panel.getByText('when your client is connected again')).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Submit review' })).toBeDisabled();
  await i.search('webhook');
  await expect(i.page.getByRole('option').filter({ hasText: RETRY })).toBeVisible();
  await i.page.keyboard.press('Escape');
  await i.menu('Back');
  await expect(i.button('Signed out')).toBeVisible();
  await i.do('signIn');
  await expect(i.button('Live updates on')).toBeVisible();
  await i.openPull(RETRY);
  await i.openFile('retry.ts');
  await i.submit();
  await expect(drafts(i)).toHaveCount(0);
});

test('a push during a review keeps the place and every draft', async ({ insight: i }) => {
  await i.openPull(RETRY, 'retry.ts');
  await i.comment(27, 'Stays with its line');
  await i.comment(23, 'Its line goes away');
  await i.page.getByRole('region', { name: /^Changes in/ }).evaluate((el) => { el.querySelector('div')!.scrollTop = 330; });
  await i.page.waitForTimeout(200);
  const before = await top(i);
  await i.do('push');
  await expect(news(i, 'Mina Okafor pushed new changes')).toBeVisible();
  expect(await top(i), 'the code did not move by itself').toEqual(before);
  await i.page.getByLabel('Changed files').getByRole('button', { name: 'worker.ts', exact: true }).waitFor();
  await news(i, 'pushed new changes').click();
  await expect(news(i, 'pushed new changes')).toHaveCount(0);
  await i.page.waitForTimeout(300);
  const after = (await top(i))!;
  expect(after.text).toBe(before!.text);
  expect(Math.abs(after.y - before!.y)).toBeLessThanOrEqual(1);
  await expect(drafts(i)).toHaveCount(2);
  await expect(drafts(i).filter({ hasText: 'Its line goes away' })).toContainText(/outdated/i);
  await i.restart();
  await i.ready();
  await i.openPull(RETRY, 'retry.ts');
  await expect(drafts(i)).toHaveCount(2);
});

test('an annotation arrives without moving the page', async ({ insight: i }) => {
  await i.openPull(RETRY, 'retry.ts');
  await expect(i.line(14)).toBeVisible();
  await i.page.waitForTimeout(300);
  const at = await i.line(14).evaluate((l) => l.getBoundingClientRect().top);
  await i.do('annotate');
  await expect(news(i, 'CI just added 1 annotation')).toBeVisible();
  await expect(i.page.getByRole('article', { name: 'ci annotation' })).toHaveCount(0);
  await i.page.waitForTimeout(200);
  const y = await i.line(14).evaluate((l) => l.getBoundingClientRect().top);
  expect(y, 'the code did not move by itself').toBe(at);
  await news(i, 'CI just added').click();
  await expect(i.page.getByRole('article', { name: 'ci annotation' })).toBeInViewport();
});

test('viewed is forgotten only when that file changes', async ({ insight: i }) => {
  await i.openPull(RETRY);
  await i.page.getByRole('checkbox', { name: 'Viewed limits.ts' }).check();
  await i.page.getByRole('checkbox', { name: 'Viewed retry.ts', exact: true }).check();
  await i.do('push');
  await expect(i.page.getByRole('checkbox', { name: 'Viewed retry.ts', exact: true })).not.toBeChecked();
  await expect(i.page.getByRole('checkbox', { name: 'Viewed limits.ts' })).toBeChecked();
});

test('the comments menu, thread list and activity', async ({ insight: i }) => {
  await i.openPull(RETRY, 'retry.ts');
  await expect(i.button(/^Resolved, 2 comments/)).toBeVisible();
  await i.comments('Unresolved');
  await expect(i.button(/^Resolved, 2 comments/)).toHaveCount(0);
  await expect(i.page.getByRole('article', { name: 'Thread by Tomás Rey' })).toBeVisible();
  await i.comments('No comments');
  await expect(i.page.getByRole('article')).toHaveCount(0);
  await i.comments('All comments');
  await i.button('Threads 3').click();
  await i.page.getByRole('button', { name: /Priya Nair.*429/ }).click();
  await expect(i.button('worker.ts', { exact: true })).toHaveAttribute('aria-current', 'true');
  await expect(i.page.getByRole('article', { name: 'Thread by Priya Nair' })).toBeInViewport();
  await i.button(/^Resolved \d/).last().click();
  await i.button('Activity').click();
  await i.page.getByRole('button', { name: /Replied on retry.ts, line 15/ }).click();
  await expect(i.button('retry.ts', { exact: true })).toHaveAttribute('aria-current', 'true');
  await expect(i.line(15)).toBeInViewport();
});

test('a press still counts when the code moves a little during it', async ({ insight: i }) => {
  await i.openPull(RETRY, 'retry.ts');
  await i.number(27).evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await i.page.waitForTimeout(400);
  const box = (await i.number(27).boundingBox())!;
  await i.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await i.page.mouse.down();
  await i.page.getByRole('region', { name: /^Changes in/ }).evaluate((el) => { el.querySelector('div')!.scrollTop += 2; });
  await i.page.waitForTimeout(60);
  await i.page.mouse.up();
  await expect(i.page.getByLabel('Comment on this line').and(i.page.locator('textarea'))).toBeVisible();
});

test('a jump to a comment ends there, also when something moves the code on the way', async ({ insight: i }) => {
  await i.openPull(RETRY, 'limits.ts');
  await i.button('Threads 3').click();
  // Half a second after the click, and before the jump is checked.
  await i.page.evaluate(() => addEventListener('click', () => setTimeout(() => { document.querySelector('[aria-label^="Changes in"] > div')!.scrollTop = 0; document.body.dataset.moved = 'yes'; }, 500), { once: true }));
  await i.page.getByRole('button', { name: /Priya Nair.*429/ }).click();
  await expect(i.page.locator('body[data-moved]')).toHaveCount(1);
  await expect(i.page.getByRole('article', { name: 'Thread by Priya Nair' })).toBeInViewport();
});

test('the diff works by keyboard alone', async ({ insight: i }) => {
  await i.openPull(RETRY, 'retry.ts');
  await i.page.getByRole('region', { name: /^Changes in/ }).focus();
  const k = i.page.keyboard;
  for (let n = 0; n < 4; n++) await k.press('ArrowDown');
  await expect(i.page.locator('[data-selected-line]').first()).toBeVisible();
  await k.press('c');
  await k.type('By keyboard');
  await k.press('Meta+Enter');
  await expect(drafts(i)).toContainText('By keyboard');
  await k.press('Tab');
  await i.page.getByRole('region', { name: /^Changes in/ }).focus();
  await k.press(']');
  await expect(i.button('worker.ts', { exact: true })).toHaveAttribute('aria-current', 'true');
  await k.press('['); await k.press('[');
  await expect(i.button('limits.ts', { exact: true })).toHaveAttribute('aria-current', 'true');
});

test('unfinished text survives leaving and a crash of the client', async ({ insight: i }) => {
  await i.openPull(RETRY, 'retry.ts');
  await i.pressNumber(17);
  await expect(i.page.locator('textarea[aria-label="Comment on this line"]')).toBeFocused();
  await i.page.keyboard.type('Half a thought');
  await i.do('crash').catch(() => {});
  await i.menu('Back');
  await i.openPull(RETRY, 'retry.ts');
  await i.pressNumber(17);
  await expect(i.page.locator('textarea[aria-label="Comment on this line"]')).toHaveValue('Half a thought');
  await i.do('look');
});

test('in a narrow window a refused review can be sent again right away', async ({ insight: i }) => {
  await i.size(400, 800);
  await i.row(RETRY).getByRole('link').click();
  await i.do('failNext', 'reject');
  const panel = await i.submit({ approve: true });
  await expect(panel.getByRole('alert')).toContainText('no longer have access');
  await i.do('merge');
  await expect(i.page.getByText(/merged/i).first()).toBeVisible();
  await panel.getByRole('button', { name: 'Submit again' }).click({ timeout: 1000 });
  await expect(panel).toHaveCount(0);
});

test('new changes do not move the code of a short file either', async ({ insight: i }) => {
  await i.openPull(RETRY, 'limits.ts');
  await i.page.waitForTimeout(300);
  const y = () => i.line(2).evaluate((l) => Math.round(l.getBoundingClientRect().top));
  const before = await y();
  await i.do('push');
  await expect(news(i, 'pushed new changes')).toBeVisible();
  await i.page.waitForTimeout(300);
  expect(await y()).toBe(before);
});

test('typing a long line in Suggest edit does not slide the page sideways', async ({ insight: i }) => {
  await i.size(720, 900);
  await i.row(RETRY).getByRole('link').click();
  await i.button('Files', { exact: true }).click();
  await i.openFile('limits.ts');
  await i.more('limits.ts', 'Suggest an edit');
  await i.page.getByLabel('Edit src/config/limits.ts').click();
  await i.page.keyboard.press('Meta+ArrowUp');
  await i.page.keyboard.press('End');
  await i.page.keyboard.type(' and a good deal more text than fits in this narrow window');
  expect(await i.button('Files', { exact: true }).evaluate((b) => b.getBoundingClientRect().left)).toBeGreaterThan(0);
});

test('every border can be dragged, reset and moved by keyboard, and stays that way', async ({ insight: i }) => {
  await i.openPull('Retry webhook deliveries');
  const width = async (name: string) => Math.round((await i.page.getByLabel(name, { exact: true }).boundingBox())!.width);
  const drag = async (name: string, by: number) => {
    const b = (await i.page.getByRole('separator', { name }).boundingBox())!;
    await i.page.mouse.move(b.x + b.width / 2, b.y + 300);
    await i.page.mouse.down();
    await i.page.mouse.move(b.x + b.width / 2 + by, b.y + 300, { steps: 5 });
    await i.page.mouse.up();
  };
  const [left, right] = [await width('Left panel'), await width('Side panel')];
  await drag('Width of the left panel', 80);
  await drag('Width of the side panel', -60);
  expect([await width('Left panel'), await width('Side panel')]).toEqual([left + 80, right + 60]);
  await i.restart();
  await i.ready();
  await i.openPull('Retry webhook deliveries');
  await expect.poll(() => width('Left panel')).toBe(left + 80);
  await i.page.getByRole('separator', { name: 'Width of the left panel' }).dblclick();
  expect(await width('Left panel')).toBe(left);
  await i.page.getByRole('separator', { name: 'Width of the left panel' }).press('ArrowRight');
  expect(await width('Left panel')).toBe(left + 12);
});

test('the last file reaches the top, and the walkthrough and back leaves the list where it was', async ({ insight: i }) => {
  const p = i.page;
  await i.openPull('Retry webhook deliveries', 'retry.test.ts');
  const box = p.locator('main [role=region] > div').first();
  const head = i.file().locator('[data-file]');
  await expect.poll(async () => Math.round((await head.boundingBox())!.y - (await box.boundingBox())!.y)).toBe(0);
  // In the middle of a file with notes in it.
  await box.evaluate((el) => { el.scrollTop = 700; });
  await p.waitForTimeout(400);
  const first = () => box.evaluate((el) => {
    const y = el.getBoundingClientRect().top + 41;
    for (const c of el.querySelectorAll('diffs-container')) for (const l of c.shadowRoot!.querySelectorAll('[data-line]')) { const r = l.getBoundingClientRect(); if (r.bottom > y) return `${l.textContent} ${Math.round(r.top)}`; }
    return null;
  });
  const before = await first();
  await i.tab('Walkthrough').click();
  await expect(i.tab('Walkthrough')).toHaveAttribute('aria-selected', 'true');
  await i.tab('Review').click();
  await expect.poll(first).toBe(before);
});
