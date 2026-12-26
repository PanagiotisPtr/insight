// The ten steps of docs/plan.md, "The demo you will test", with mouse and keyboard only, at three widths.
// `pnpm demo:check` runs them in dist/Insight.app. A picture of every step lands in dist/demo.
import { mkdirSync } from 'node:fs';
import { expect, test } from './app.ts';
import type { Page } from '@playwright/test';

const RETRY = 'Retry webhook deliveries';
test.use({ args: [], env: { MOCK_SPEED: '0.4' } });
for (const [name, width, height] of [['full', 1440, 900], ['half', 720, 900], ['narrow', 400, 800]] as const) {
  test(`ten demo steps, ${name}`, async ({ insight: i }) => {
    test.setTimeout(120_000);
    const dir = `dist/demo/${name}`;
    mkdirSync(dir, { recursive: true });
    const p = i.page, k = p.keyboard;
    const shot = async (step: string) => { await p.waitForTimeout(350); expect(await p.evaluate(() => [...document.querySelectorAll('*')].filter((e) => e.scrollLeft > 0 && !(e instanceof HTMLTextAreaElement || e instanceof HTMLInputElement)).length), `${step} is not slid sideways`).toBe(0); await p.screenshot({ path: `${dir}/${step}.png`, scale: 'css' }); };
    const dialog = p.getByRole('dialog');
    const drafts = p.getByRole('article', { name: 'Your draft' });
    /** Files and side panels are drawers when the window is small. */
    const files = async () => { const b = i.button('Files', { exact: true }); if (width < 1000 && await b.isVisible() && !(await i.button('worker.ts', { exact: true }).isVisible())) await b.click(); };
    const open = async (file: string) => { await files(); await i.button(file, { exact: true }).click(); i.at = file; await expect(i.file()).toBeVisible(); };
    await i.size(width, height);

    // 1. Start the demo and see the dashboard fill.
    await shot('01-welcome');
    await i.button('Start the demo').click();
    await expect(i.row(RETRY)).toBeVisible({ timeout: 15_000 });
    await expect(i.button('Live updates on')).toBeVisible({ timeout: 15_000 });
    await shot('01-dashboard');
    const [w] = await Promise.all([i.app.waitForEvent('window'), i.menu('Demo Controls')]) as [Page, void];
    await i.app.evaluate(({ BrowserWindow }) => { for (const b of BrowserWindow.getAllWindows()) b.setIgnoreMouseEvents(true); });
    const control = (label: string) => w.getByRole('button', { name: label, exact: true }).click();
    const next = (label: string) => w.getByText(label, { exact: true }).click();

    // 2. Search, two filters, open a result, apply and save.
    await i.search('@pack');
    await shot('02-keys');
    await k.press('Enter'); await k.type('deliv'); await k.press('Enter');
    await k.type('@auth'); await k.press('Enter'); await k.type('mina');
    await expect(p.getByRole('option', { name: /Mina Okafor/ })).toBeVisible();
    await k.press('Enter');
    await expect(p.getByRole('option').first()).toContainText(RETRY);
    await shot('02-results');
    await k.press('Enter');
    await expect(p.getByRole('region', { name: /^Changes in/ })).toBeVisible();
    await i.menu('Back');
    await i.search('@pack');
    await k.press('Enter'); await k.type('deliv'); await k.press('Enter');
    await k.type('@auth'); await k.press('Enter'); await k.type('mina'); await k.press('Enter');
    await k.press('Meta+Enter');
    await expect(i.list('Filtered')).toBeVisible();
    await i.button('Save as view').click();
    await k.type('Mina, delivery'); await k.press('Enter');
    await expect(i.list('Mina, delivery')).toBeVisible();
    await shot('02-saved');
    await i.menu('Needs Your Review');

    // 3. Unified and Split, find, open by name, mark viewed.
    await i.row(RETRY).getByRole('link').click();
    await open('retry.ts');
    await i.view('Split');
    await expect(i.file().locator('[data-deletions]')).toBeVisible();
    await shot('03-split');
    await i.view('Unified');
    await i.find('delay');
    await expect(p.getByRole('search').getByRole('status')).toHaveText(/^\d+ of \d+/);
    await shot('03-find');
    await k.press('Escape');
    await i.menu('Open File…'); await k.type('work'); await shot('03-open'); await k.press('Enter');
    await expect(i.file('worker.ts')).toBeInViewport();
    await k.press('v');
    await files();
    await expect(p.getByText('1 of 4 viewed')).toBeVisible();
    await shot('03-viewed');
    await open('retry.ts');

    // 4. Hover, a CI note, ask AI about it, accept a comment as a draft.
    await p.waitForTimeout(500);
    await i.line(14).evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await p.waitForTimeout(300);
    const word = await i.word(14, 'MAX_ATTEMPTS');
    await p.mouse.move(word.x - 3, word.y); await p.mouse.move(word.x, word.y);
    await expect(p.getByRole('tooltip')).toContainText('Attempts allowed');
    await shot('04-hover');
    await p.mouse.move(width / 2, 12);
    const ci = p.getByRole('article', { name: 'ci annotation' }), ai = p.getByRole('article', { name: 'ai annotation' });
    await control('Fail a test on a line');
    await expect(p.getByRole('main').getByRole('button').filter({ hasText: 'Show it' })).toBeVisible();
    await shot('04-arrived');
    await p.getByRole('main').getByRole('button').filter({ hasText: 'Show it' }).click();
    await expect(ci).toContainText('60118');
    await ci.getByRole('button', { name: 'Ask about this' }).click();
    await k.type('Why does this fail?'); await k.press('Enter');
    await expect(ci.getByRole('button', { name: 'Use as comment' })).toBeVisible({ timeout: 15_000 });
    await shot('04-asked');
    await ai.getByRole('button', { name: 'Accept' }).click();
    await expect(drafts).toHaveCount(1);
    await shot('04-accepted');

    // 5. Generate a walkthrough and follow its links.
    await i.menu('Back');
    await i.row('Stop duplicate sends').getByRole('link').click();
    await i.tab('Walkthrough').click();
    await i.button('Generate walkthrough').click();
    await expect(i.button('Stop', { exact: true })).toBeVisible();
    await expect(i.button('Stop', { exact: true })).toHaveCount(0, { timeout: 20_000 });
    await p.getByRole('main').getByRole('link').last().click();
    await expect.poll(() => p.evaluate(() => [...document.querySelectorAll('diffs-container')].some((h) => h.shadowRoot!.querySelector('[data-line][data-lit]')))).toBe(true);
    await shot('05-walkthrough');
    await i.menu('Back');

    // 6. Comment, reply, suggest an edit, approve. 7. Refused first, then sent.
    await i.row(RETRY).getByRole('link').click();
    await open('retry.ts');
    await i.comment(17, 'Should this come after the log line?');
    const thread = p.getByRole('article', { name: 'Thread by Tomás Rey' });
    await thread.getByRole('button', { name: 'Reply' }).first().click();
    await k.type('Good, that covers it.'); await k.press('Enter');
    await expect(thread).toContainText('Good, that covers it.');
    await shot('06-drafts');
    await open('limits.ts');
    await i.more('limits.ts', 'Suggest an edit');
    await p.getByLabel('Edit src/config/limits.ts').click();
    await k.press('Meta+ArrowUp'); await k.press('End'); await k.type(' Ask before raising it.');
    await shot('06-suggest');
    await i.button('Add suggestion').click();
    await expect(p.getByLabel('Edit src/config/limits.ts')).toHaveCount(0);
    await next('Is refused');
    const panel = await i.submit({ approve: true, summary: 'Nice work.' });
    await expect(panel.getByRole('alert')).toBeVisible();
    await shot('07-refused');
    await expect(p.getByText(/You approved just now/)).toHaveCount(0);
    await panel.getByRole('button', { name: 'Submit again' }).click();
    await expect(panel).toHaveCount(0);
    await expect(w.getByText('Ask before raising it').first()).toBeVisible();
    await w.waitForTimeout(200);
    await w.screenshot({ path: `${dir}/06-controls.png`, scale: 'css' });
    await shot('07-sent');
    await i.sent(RETRY);
    await expect(drafts).toHaveCount(0);

    // 8. A commit takes the approval back. Compare the two revisions, summarize, then a failed check and a merge.
    await expect(i.button('Approved', { exact: true })).toBeVisible();
    await control('Push a commit');
    await expect(i.button('Approve again')).toBeVisible();
    await shot('08-review');
    await i.button('Show what changed').click();
    const bar = p.getByRole('region', { name: 'Comparison' });
    await expect(bar.getByText('Revision 3 → Revision 4')).toBeVisible();
    await expect(p.locator('diffs-container').first()).toBeVisible();
    await bar.getByRole('button', { name: 'Summarize' }).click();
    await expect(bar.getByRole('button', { name: 'Write it again' })).toBeVisible({ timeout: 15_000 });
    await shot('08-compare');
    await control('Merge main into it');
    await p.getByRole('main').getByRole('button').filter({ hasText: 'pushed new changes' }).click();
    await i.button(/^Revision: /).click();
    await p.getByRole('menuitemradio', { name: 'Compare with revision 4' }).click();
    await expect(p.getByText('Nothing changed between these revisions')).toBeVisible();
    await shot('08-merged-main');
    await i.menu('Back');
    await i.menu('Needs Your Review');
    await expect(i.row('Stop duplicate sends')).toBeVisible();
    await control('Fail a check');
    await control('Merge one');
    await expect(i.row('Stop duplicate sends')).toHaveCount(0);
    await shot('08-dashboard');

    // 9. Disconnect, keep reading and searching, reconnect.
    await control('Disconnect');
    await expect(i.button('Live updates on')).toHaveCount(0);
    await i.search('signing keys');
    await expect(p.getByRole('option').first()).toContainText('Rotate signing keys');
    await shot('09-search');
    await k.press('Enter');
    await expect(p.locator('diffs-container').first()).toBeVisible();
    await shot('09-reading');
    await i.menu('Back');
    await control('Connect again');
    await expect(i.button('Live updates on')).toBeVisible({ timeout: 15_000 });

    // 10. Review everything that is left. The list is empty, and still a list.
    await i.menu('Needs Your Review');
    const title = i.rows().first().getByRole('link');
    for (let n = await i.rows().count(); n; n--) { await i.approve((await title.innerText()).trim()); await expect(i.rows()).toHaveCount(n - 1); }
    await expect(p.getByText('Nothing needs your review.')).toBeVisible();
    await shot('10-empty');
    await expect(dialog).toHaveCount(0);
  });
}
