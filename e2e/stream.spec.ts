import { expect, test, type Insight } from './app.ts';
import AxeBuilder from '@axe-core/playwright';
import type { Locator } from '@playwright/test';

const RETRY = 'Retry webhook deliveries';
test.beforeEach(({ insight }) => insight.ready());
const shot = (i: Insight, name: string) => i.page.screenshot({ path: `dist/stream/${name}.png`, scale: 'css' });
const ask = async (i: Insight, text: string) => {
  await i.page.getByRole('textbox', { name: 'Ask about this pull request' }).fill(text);
  await i.page.keyboard.press('Enter');
};
const fair = async (i: Insight) => { const { violations } = await new AxeBuilder({ page: i.page }).setLegacyMode(true).analyze(); expect(violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes[0]!.html}`)).toEqual([]); };
const sign = (at: Locator) => at.getByTestId('ai-sign');

/** The four places where text from the AI arrives. */
const PLACES: Record<string, { open(i: Insight): Promise<Locator>; start(i: Insight): Promise<unknown>; words: RegExp; what: string }> = {
  chat: {
    open: async (i) => { await i.openPull(RETRY); return i.page.getByLabel('Conversation'); },
    start: (i) => ask(i, 'Can this ever wait longer than MAX_DELAY?'), words: /Yes, by up to/, what: 'answer',
  },
  note: {
    open: async (i) => { await i.openPull(RETRY, 'retry.ts'); await i.page.getByRole('article', { name: 'ai annotation' }).getByRole('button', { name: 'Ask about this' }).click(); return i.page.getByRole('article', { name: 'ai annotation' }); },
    start: async (i) => { await i.page.getByRole('textbox', { name: 'Ask about this comment' }).fill('Can this ever wait longer than MAX_DELAY?'); await i.page.keyboard.press('Enter'); }, words: /Yes, by up to/, what: 'answer',
  },
  walkthrough: {
    open: async (i) => i.page.getByRole('main', { name: 'Walkthrough' }),
    start: async (i) => { await i.openPull('Stop duplicate sends'); await i.tab('Walkthrough').click(); await i.button('Generate walkthrough').click(); }, words: /Two workers could/, what: 'walkthrough',
  },
  summary: {
    open: async (i) => { await i.openPull(RETRY); await i.button(/^Revision: /).click(); await i.page.getByRole('menuitemradio', { name: 'Compare with revision 2' }).click(); return i.page.getByRole('region', { name: 'Summary' }); },
    start: (i) => i.button('Summarize').click(), words: /2 files changed/, what: 'summary',
  },
};

for (const [name, place] of Object.entries(PLACES)) {
  test(`${name}: waiting, thinking, writing, paused, stopped and failed all look different`, async ({ insight: i }) => {
    const at = await place.open(i);
    await i.do('slow', 'on'); await i.do('think'); await i.do('pause');
    await place.start(i);
    await expect(sign(at)).toHaveAttribute('data-mode', 'waiting');
    await expect(sign(at)).toContainText(`Waiting for the ${place.what}`);
    await shot(i, `${name}-1-waiting`);
    await i.do('slow', 'off');
    await expect(sign(at)).toContainText(name === 'walkthrough' ? 'Finding the best order' : 'Reading', { timeout: 8000 });
    await expect(sign(at)).toHaveAttribute('data-mode', 'thinking');
    await shot(i, `${name}-2-thinking`);
    await fair(i);
    await i.do('think');
    await expect(at).toContainText(place.words);
    await expect(sign(at)).toHaveAttribute('data-mode', 'paused');
    await expect(sign(at)).toContainText('Waiting for more');
    await shot(i, `${name}-4-paused`);
    await fair(i);
    const half = (await at.locator('[data-growing]').textContent())!.replace(/\s+/g, ' ');
    await i.button('Stop', { exact: true }).click();
    await expect(at).toContainText('Stopped.');
    await expect(sign(at)).toHaveCount(0);
    expect((await at.textContent())!.replace(/\s+/g, ' ')).toContain(half.slice(0, 20));
    await shot(i, `${name}-5-stopped`);

    await i.do('fail');
    await i.do('pause');
    await at.getByRole('button', { name: 'Try again' }).click();
    await expect(at).toContainText(`The ${place.what} broke off here.`, { timeout: 8000 });
    await expect(at).toContainText(place.words);
    await shot(i, `${name}-6-failed`);
    await fair(i);
    await i.do('fail');
    // A short answer is quick, so every state is written down as it passes.
    await i.page.evaluate(() => {
      const w = window as unknown as { modes: string[] };
      w.modes = [];
      const look = () => { const m = document.querySelector('[data-testid=ai-sign]')?.getAttribute('data-mode'); if (m && w.modes.at(-1) !== m) w.modes.push(m); requestAnimationFrame(look); };
      look();
    });
    await at.getByRole('button', { name: 'Try again' }).click();
    // The client may begin before the first frame is drawn, and then there was nothing to wait for. Waiting itself is checked above.
    await expect.poll(() => i.page.evaluate(() => (window as unknown as { modes: string[] }).modes.join(' '))).toMatch(/^(waiting )?thinking writing$/);
    await expect(sign(at)).toHaveCount(0, { timeout: 15_000 });
    await expect(at).not.toContainText('broke off');
    await expect(at).toContainText(place.words);
    await shot(i, `${name}-7-done`);
  });
}

test('after ten quiet seconds it says for how long, and can still be stopped', async ({ insight: i }) => {
  test.setTimeout(40_000);
  await i.openPull(RETRY);
  await i.do('think');
  await ask(i, 'Can this ever wait longer than MAX_DELAY?');
  const at = i.page.getByLabel('Conversation');
  await expect(sign(at)).toContainText('Reading');
  await expect(sign(at).locator('time')).toHaveCount(0);
  await expect(sign(at).locator('time')).toHaveText(/^1\d s$/, { timeout: 13_000 });
  await shot(i, 'chat-3-long');
  await i.button('Stop', { exact: true }).click();
  await expect(at).toContainText('Stopped.');
});

test.describe('a long answer', () => {
  test.use({ env: { MOCK_SPEED: '0.5' } });
  test('follows only at the bottom, keeps a selection, and never shows half-finished Markdown', async ({ insight: i }) => {
    const p = i.page, at = p.getByLabel('Conversation');
    await i.openPull(RETRY);
    await ask(i, 'Explain it in detail');
    await expect(at.getByRole('heading', { name: /^1\. / })).toBeVisible({ timeout: 10_000 });
    // Everything that is ever on screen, apart from code.
    await at.evaluate((el) => {
      const w = window as unknown as { odd: string[]; frames: number };
      w.odd = []; w.frames = 0;
      const look = () => {
        const now = el.querySelector('[data-growing]');
        if (now) {
          w.frames++;
          const copy = now.lastElementChild?.cloneNode(true) as HTMLElement | undefined;
          copy?.querySelectorAll('code').forEach((c) => c.remove());
          const text = copy?.textContent ?? '';
          if (/[*`|[\]#]|\]\(|-{2,}/.test(text)) w.odd.push(text.slice(-60));
        }
        requestAnimationFrame(look);
      };
      look();
    });
    // As painted: a new observer hears of the size after Insight's own, right before the frame is drawn.
    const end = () => at.evaluate((el) => new Promise<number>((done) => {
      const o = new ResizeObserver(() => { o.disconnect(); done(el.scrollHeight - el.scrollTop - el.clientHeight); });
      o.observe(el);
    }));
    const height = () => at.evaluate((el) => el.scrollHeight);
    const grows = async () => { const was = await height(); await expect.poll(height, { timeout: 8000 }).toBeGreaterThan(was + 100); };
    await grows();
    expect(await end()).toBeLessThan(30);

    // Select words of the paragraph that is being written.
    const picked = await at.evaluate(async (el) => {
      for (;;) {
        const last = el.querySelector('[data-growing]')?.lastElementChild;
        const words = last?.tagName === 'P' ? [...last.childNodes].filter((n) => n.nodeType === 3) : [];
        if (words.length > 3) { const r = document.createRange(); r.setStart(words[0]!, 0); r.setEnd(words[2]!, words[2]!.textContent!.length); getSelection()!.removeAllRanges(); getSelection()!.addRange(r); return getSelection()!.toString(); }
        await new Promise((r) => requestAnimationFrame(r));
      }
    });
    expect(picked.length).toBeGreaterThan(5);
    await grows();
    expect(await p.evaluate(() => getSelection()!.toString())).toBe(picked);

    // Scrolled up a little: the text stays where it is.
    const box = (await at.boundingBox())!;
    await i.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setIgnoreMouseEvents(false));
    await p.mouse.move(box.x + 100, box.y + 200);
    await p.mouse.wheel(0, -300);
    await expect.poll(end).toBeGreaterThan(200);
    const top = await at.evaluate((el) => el.scrollTop);
    await grows();
    expect(await at.evaluate((el) => el.scrollTop)).toBe(top);
    // Back at the bottom it follows again.
    await at.evaluate((el) => { el.scrollTop = el.scrollHeight; });
    await grows();
    expect(await end()).toBeLessThan(30);
    // Also when words arrive right after the reader got there, before the window hears of the scrolling.
    await p.mouse.wheel(0, -300);
    await expect.poll(end).toBeGreaterThan(200);
    const late = await at.evaluate((el) => new Promise<number>((done) => {
      // This listener is asked before Insight's own, so the new words are there when Insight hears of the scrolling.
      document.addEventListener('scroll', () => {
        const more = document.createElement('div');
        more.style.height = '150px';
        el.querySelector('[data-growing]')!.append(more);
        done(el.scrollHeight - el.scrollTop - el.clientHeight);
      }, { capture: true, once: true });
      el.scrollTop = el.scrollHeight;
    }));
    expect(late).toBeGreaterThan(100);
    await grows();
    expect(await end()).toBeLessThan(30);

    // It goes on while the review is closed, and is there on return.
    const before = (await at.textContent())!.length;
    await i.menu('Back');
    await p.waitForTimeout(700);
    await i.openPull(RETRY);
    expect((await at.textContent())!.length).toBeGreaterThan(before);
    await grows();
    const seen = await p.evaluate(() => { const w = window as unknown as { odd: string[]; frames: number }; return [w.odd, w.frames] as const; });
    expect(seen[1]).toBeGreaterThan(30);
    expect(seen[0]).toEqual([]);
    await i.button('Stop', { exact: true }).click();
  });
});

test('when the client or the engine dies halfway, the words stay and it says so', async ({ insight: i }) => {
  const at = i.page.getByLabel('Conversation');
  await i.openPull(RETRY);
  await i.do('pause');
  await ask(i, 'Can this ever wait longer than MAX_DELAY?');
  await expect(sign(at)).toHaveAttribute('data-mode', 'paused');
  await i.do('crash');
  await expect(at).toContainText('The answer broke off here.');
  await expect(at).toContainText('Yes, by up to');
  await expect(at.getByRole('button', { name: 'Try again' })).toBeEnabled({ timeout: 15_000 });

  await i.do('pause');
  await at.getByRole('button', { name: 'Try again' }).click();
  await expect(sign(at)).toHaveAttribute('data-mode', 'paused');
  await i.page.waitForTimeout(1100); // It is stored about once a second.
  const pid = await i.app.evaluate(({ app }) => app.getAppMetrics().find((m) => m.name === 'Insight Engine')!.pid);
  process.kill(pid, 'SIGKILL');
  await expect(at).toContainText('The answer broke off here.', { timeout: 15_000 });
  await expect(at).toContainText('Yes, by up to');
  i.complaints.length = 0;
});

test('screen readers hear that it began and that it is finished, and not the words', async ({ insight: i }) => {
  await i.openPull(RETRY);
  await i.page.evaluate(() => {
    const w = window as unknown as { heard: string[] };
    w.heard = [];
    for (const r of document.querySelectorAll('[role=status]')) new MutationObserver(() => { const t = r.textContent!; if (t && w.heard.at(-1) !== t) w.heard.push(t); }).observe(r, { childList: true, characterData: true, subtree: true });
  });
  await ask(i, 'Can this ever wait longer than MAX_DELAY?');
  await expect(i.button('retry.ts:23')).toBeVisible({ timeout: 10_000 });
  expect(await i.page.evaluate(() => (window as unknown as { heard: string[] }).heard)).toEqual(['The AI is working on the answer', 'The answer is finished']);
});

test('a new walkthrough that stops never takes the finished one away', async ({ insight: i }) => {
  const doc = i.page.getByRole('main', { name: 'Walkthrough' });
  await i.do('push');
  await i.openPull(RETRY);
  await i.tab('Walkthrough').click();
  const title = doc.getByRole('heading', { level: 1 });
  await expect(title).toBeVisible();
  const before = await doc.locator('h2').count();
  await i.do('pause');
  await i.button('Write it again').click();
  await expect(sign(doc)).toHaveAttribute('data-mode', 'paused');
  await i.button('Stop', { exact: true }).click();
  await shot(i, 'walkthrough-before');
  expect(await doc.textContent()).not.toMatch(/\]\(|\[/);
  await i.button('Show the one from before').click();
  await expect(doc.locator('h2')).toHaveCount(before);
  await expect(doc).toContainText('The code changed after this was written.');
});
