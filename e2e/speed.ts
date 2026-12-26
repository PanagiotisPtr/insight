// Measures the budgets in docs/plan.md on the packaged app: pnpm package && pnpm speed
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { Insight } from './app.ts';

const RETRY = 'Retry webhook deliveries';
const HUGE = 'Add a region to every row';
type Row = { what: string; budget: number; slow: number; n: number; p50: number; p95: number; max: number };
const rows: Row[] = [];
const at = (list: number[], q: number) => [...list].sort((a, b) => a - b)[Math.min(list.length - 1, Math.ceil(list.length * q) - 1)]!;

/** Lives in the page. Times from the moment the event happened to the moment its result is painted. */
function install() {
  const w = window as unknown as { timed(type: string, done: string): void; took: Promise<number>; code(): Element | null };
  w.code = () => { for (const h of document.querySelectorAll('diffs-container')) { const l = h.shadowRoot?.querySelector('[data-line]'); if (l && l.getBoundingClientRect().height > 0) return l; } return null; };
  w.timed = (type, done) => {
    const is = new Function(`return ${done}`) as () => boolean;
    w.took = new Promise((resolve, reject) => {
      const begin = (e: Event) => {
        const look = () => {
          if (is()) { const c = new MessageChannel(); c.port1.onmessage = () => resolve(performance.now() - e.timeStamp); c.port2.postMessage(0); }
          else if (performance.now() - e.timeStamp > 3000) reject(new Error(`Never saw: ${done}`)); else requestAnimationFrame(look);
        };
        requestAnimationFrame(look);
      };
      window.addEventListener(type, begin, { capture: true, once: true });
    });
    w.took.catch(() => {});
  };
}

test('every budget', async () => {
  test.setTimeout(600_000);
  const data = await realpath(await mkdtemp(join(tmpdir(), 'insight-speed-')));
  // 5,000 arrive in about a second, so the key presses during an import are measured with more.
  const many = await realpath(await mkdtemp(join(tmpdir(), 'insight-speed-')));
  let i = new Insight(many, { MOCK_SCALE: '40000' }, ['--demo']);
  let slow = 1;
  const page = () => i.page;
  const add = (what: string, budget: number, list: number[]) => {
    const r = { what, budget, slow, n: list.length, p50: Math.round(at(list, .5)), p95: Math.round(at(list, .95)), max: Math.round(Math.max(...list)) };
    rows.push(r);
    console.log(`${r.p95 <= budget ? 'ok  ' : 'OVER'} ${String(slow)}x  ${what.padEnd(46)} p50 ${r.p50}  p95 ${r.p95}  max ${r.max}  of ${budget} ms (${r.n})`);
  };
  /** Does one thing with real input and returns how long it took to show. */
  const timed = async (type: 'keydown' | 'pointerdown' | 'pointerup' | 'click', done: string, act: () => Promise<unknown>) => {
    await page().evaluate(([t, d]) => (window as unknown as { timed(t: string, d: string): void }).timed(t!, d!), [type, done]);
    await act();
    return page().evaluate(() => (window as unknown as { took: Promise<number> }).took).catch((e: Error) => { console.log(`MISSED ${e.message.slice(0, 300)}`); return 8000; });
  };
  const key = (k: string, done: string) => timed('keydown', done, () => page().keyboard.press(k));
  const click = async (sel: string, done: string) => {
    const b = (await page().locator(sel).first().boundingBox())!;
    return timed('click', done, () => page().mouse.click(b.x + Math.min(b.width / 2, 60), b.y + b.height / 2));
  };
  const setup = async () => {
    await i.app.evaluate(({ BrowserWindow }) => { for (const w of BrowserWindow.getAllWindows()) { w.setAlwaysOnTop(true); w.moveTop(); } });
    await page().evaluate(install);
    const cdp = await page().context().newCDPSession(page());
    return async (rate: number) => { slow = rate; await cdp.send('Emulation.setCPUThrottlingRate', { rate }); };
  };
  const inbox = async () => { await i.menu('Needs Your Review'); await expect(i.row(RETRY)).toBeVisible(); };

  try {
    // ---- While pull requests come in ----
    const began = Date.now();
    await i.start();
    await setup();
    const during: number[] = [];
    let early = false;
    await expect(page().getByRole('listitem').first()).toBeVisible({ timeout: 20_000 });
    early = await i.button('Live updates on').count() === 0;
    for (let n = 0; n < 24; n++) during.push(await key(n % 6 < 3 ? 'j' : 'k', '!!document.querySelector("[data-row][data-on=true]")'));
    const syncing = await i.button('Live updates on').count() === 0;
    await expect(i.button('Live updates on')).toBeVisible({ timeout: 60_000 });
    console.log(`     Import finished after ${Date.now() - began} ms from launch. Still importing at the first key: ${early}, and at the last: ${syncing}`);
    expect(early && syncing, 'the import was still running').toBe(true);
    add('Key press during the first import', 100, during);
    await i.stop();
    await rm(many, { recursive: true, force: true });
    i = new Insight(data, { MOCK_SCALE: '5000' }, ['--demo']);
    await i.start();
    await setup();
    await expect(i.button('Live updates on')).toBeVisible({ timeout: 60_000 });
    await i.do('huge');
    // Let the search index catch up, so that search has everything to look through.
    await expect(async () => { await i.search('idempotency'); await expect(page().getByRole('option').first()).toBeVisible({ timeout: 500 }); await page().keyboard.press('Escape'); }).toPass({ timeout: 60_000 });
    await page().waitForTimeout(8000);

    // ---- Opening the app ----
    const opens: number[] = [];
    for (let n = 0; n < 7; n++) {
      await i.stop();
      const from = Date.now();
      await i.start();
      await page().waitForFunction(() => document.querySelector('[data-row]') !== null, undefined, { polling: 'raf' });
      opens.push(Date.now() - from);
    }
    add('Open the app to a usable inbox', 1500, opens);
    const throttle = await setup();
    await expect(i.row(HUGE)).toBeVisible();
    await page().waitForTimeout(2500);

    for (const rate of [4, 1]) {
      await throttle(rate);
      const t: number[] = [];
      const take = (what: string, budget: number) => add(what, budget, t.splice(0));

      // ---- Inbox ----
      await inbox();
      await page().keyboard.press('Home');
      for (let n = 0; n < 24; n++) {
        const now = await page().evaluate(() => document.querySelector('[data-row][data-on=true]')?.textContent);
        t.push(await key(n % 8 < 4 ? 'j' : 'k', `(document.querySelector('[data-row][data-on=true]')?.textContent) !== ${JSON.stringify(now)}`));
      }
      take('Move through the inbox', 100);
      for (let n = 0; n < 10; n++) for (const v of ['Delivery team', 'Waiting for author']) t.push(await click(`button:has-text("${v}")`, `document.querySelector('h1,h2')&&[...document.querySelectorAll('h2')].some(h=>h.textContent===${JSON.stringify(v)})&&document.querySelectorAll('[data-row]').length>0`));
      take('Switch views, one with 3,000 or so', 100);

      // ---- Search ----
      for (let n = 0; n < 8; n++) { t.push(await click('button:has-text("Search, or type")', `!!document.querySelector('[role=combobox]')`)); await page().keyboard.press('Escape'); await expect(page().getByRole('dialog')).toHaveCount(0); }
      take('Open search', 100);
      for (const q of ['webhook', 'nextDelay', 'Batch', 'token checks', 'limit']) {
        await i.search();
        let typed = '';
        for (const c of q) { typed += c; t.push(await key(c, `document.querySelector('[role=combobox]').value===${JSON.stringify(typed)}&&document.querySelector('#search-list').getAttribute('aria-busy')==='false'`)); }
        expect(await page().getByRole('option').count(), q).toBeGreaterThan(0);
        await page().keyboard.press('Escape');
      }
      take('Search key press to results', 100);

      // ---- A typical review ----
      await click('button:has-text("Delivery team")', 'true');
      for (let n = 0; n < 20; n++) {
        const row = page().locator('[data-row]').nth(n % 8);
        await row.waitFor();
        t.push(await (async () => { const b = (await row.locator('a, b').first().boundingBox())!; return timed('click', '!!window.code()', () => page().mouse.click(b.x + 20, b.y + b.height / 2)); })());
        await i.menu('Back');
        await page().waitForFunction(() => document.querySelector('[data-row]') !== null);
        await page().waitForTimeout(60);
      }
      take('Open a synced pull request to readable code', 150);
      await inbox();
      await i.openPull(RETRY, 'retry.ts');
      for (let n = 0; n < 20; n++) t.push(await key('v', `document.querySelector('input[aria-label="Viewed retry.ts"]').checked===${n % 2 === 0}`));
      take('Mark a file viewed', 100);
      for (let n = 0; n < 20; n++) t.push(await key(n % 2 ? '[' : ']', `document.querySelector('main [role=region]').getAttribute('aria-label').includes(${JSON.stringify(n % 2 ? 'delivery/retry.ts' : 'delivery/worker.ts')})&&!!window.code()&&[...document.querySelectorAll('diffs-container')].some(h=>h.shadowRoot.textContent.includes(${JSON.stringify(n % 2 ? 'nextDelay' : 'isPermanent')}))`));
      take('Go to the next file', 100);
      for (let n = 0; n < 12; n++) {
        const to = n % 2 ? 'Unified' : 'Split';
        t.push(await click('button[aria-label^="View: "]', `!!document.querySelector('[role=menuitemradio]')`));
        t.push(await click(`[role=menuitemradio]:has-text("${to}")`, `[...document.querySelectorAll('diffs-container')].some(h=>!!h.shadowRoot.querySelector('[data-deletions]'))===${n % 2 === 0}`));
        await page().waitForTimeout(250);
      }
      take('Open the view menu, and Unified or Split', 100);
      for (let n = 0; n < 12; n++) { const [name, has] = n % 2 ? ['Ask AI', 'textarea,input'] : ['Threads', 'article,button']; t.push(await click(`[role=tab]:has-text("${name}"), aside button:has-text("${name}")`, `[...document.querySelectorAll('[role=tab],aside button')].some(b=>b.textContent.startsWith(${JSON.stringify(name)})&&(b.getAttribute('aria-selected')??b.getAttribute('aria-pressed'))==='true')&&!!document.querySelector(${JSON.stringify(has)})`)); }
      take('Switch side panels', 100);
      // Both comparisons are on this Mac after the first look.
      const code = `document.querySelector('[aria-label=Comparison]')!==null&&!!window.code()`;
      for (let n = 0; n < 13; n++) {
        await click('button[aria-label^="Changes: "]', `!!document.querySelector('[role=menuitemradio]')`);
        const took = await click('[role=menuitemradio]:has-text("Two revisions")', code);
        if (n) t.push(took);
        await expect(page().locator('diffs-container').first()).toBeVisible();
        await page().waitForTimeout(250);
        await page().getByRole('region', { name: 'Comparison' }).getByRole('button', { name: 'All changes' }).click();
        await expect(page().getByRole('region', { name: 'Comparison' })).toHaveCount(0);
        await page().waitForTimeout(250);
      }
      take('Compare two revisions that are loaded', 150);
      await i.openFile('retry.ts');
      for (let n = 0; n < 8; n++) {
        await i.number(17).evaluate((el) => el.scrollIntoView({ block: 'center' }));
        await page().waitForTimeout(250);
        const b = (await i.number(17).boundingBox())!;
        t.push(await timed('click', `!!document.querySelector('textarea[aria-label="Comment on this line"]')`, () => page().mouse.click(b.x + b.width / 2, b.y + b.height / 2)));
        await page().keyboard.press('Escape');
        await expect(page().locator('textarea[aria-label="Comment on this line"]')).toHaveCount(0);
      }
      take('Open a comment box', 100);
      await i.find('');
      for (const q of ['delivery', 'attempt', 'const']) { await page().getByRole('textbox', { name: 'Find' }).fill(''); let typed = ''; for (const c of q) { typed += c; t.push(await key(c, `document.querySelector('input[aria-label=Find]').value===${JSON.stringify(typed)}&&/ of |No match/.test(document.querySelector('[role=search] [role=status]').textContent)`)); } }
      take('Find in a file while typing', 100);
      await page().keyboard.press('Escape');

      // ---- Changes from the client ----
      await inbox();
      for (let n = 0; n < 12; n++) {
        await page().evaluate(() => { const w = window as unknown as { seen: Promise<number> }; w.seen = new Promise((r) => { const o = new MutationObserver(() => { o.disconnect(); requestAnimationFrame(() => { const c = new MessageChannel(); c.port1.onmessage = () => r(Date.now()); c.port2.postMessage(0); }); }); o.observe(document.querySelector('[data-row]')!.parentElement!.parentElement!, { subtree: true, childList: true, characterData: true, attributes: true }); }); });
        const from = Date.now();
        await i.do(n % 2 ? 'passChecks' : 'failChecks');
        t.push(await page().evaluate(() => (window as unknown as { seen: Promise<number> }).seen) - from);
        await page().waitForTimeout(150);
      }
      take('Change at the client to visible', 250);

      // ---- Words of an AI answer, late in a long one ----
      await i.openPull(RETRY);
      await page().getByRole('textbox', { name: 'Ask about this pull request' }).fill('Explain it in detail');
      // From the moment the engine got the words to the moment they are painted, once 6,000 characters are there.
      await page().getByLabel('Conversation').evaluate((talk) => {
        const w = window as unknown as { words: Promise<number[]> };
        w.words = new Promise((done) => {
          const got: number[] = [];
          const o = new MutationObserver(() => {
            const sign = talk.querySelector('[data-testid=ai-sign]'), long = (talk.querySelector('[data-growing]')?.textContent?.length ?? 0) > 6_000;
            if (long && !sign || got.length >= 60) { o.disconnect(); done(got); return; }
            if (!long) return;
            // This is the newest of the words that came together. The first of them waited up to 25 ms longer.
            const heard = Number(sign!.getAttribute('data-heard')) - 25;
            requestAnimationFrame(() => { const c = new MessageChannel(); c.port1.onmessage = () => got.push(Date.now() - heard); c.port2.postMessage(0); });
          });
          o.observe(talk, { subtree: true, childList: true, characterData: true });
          setTimeout(() => { o.disconnect(); done(got); }, 40_000);
        });
      });
      await page().keyboard.press('Enter');
      t.push(...await page().evaluate(() => (window as unknown as { words: Promise<number[]> }).words));
      expect(t.length).toBeGreaterThan(30);
      take('Words of a long AI answer to visible', 100);
      await expect(i.button('Stop', { exact: true })).toHaveCount(0, { timeout: 30_000 });
      await inbox();

      // ---- 3,000 files, 100,000 lines ----
      for (let n = 0; n < 10; n++) {
        const b = (await i.row(HUGE).locator('a, b').first().boundingBox())!;
        t.push(await timed('click', '!!window.code()', () => page().mouse.click(b.x + 20, b.y + b.height / 2)));
        await page().waitForTimeout(300);
        if (n < 9) { await i.menu('Back'); await expect(i.row(HUGE)).toBeVisible(); await page().waitForTimeout(100); }
      }
      take('Open the 100,000-line pull request', 500);
      for (let n = 0; n < 40; n++) { const now = await page().evaluate(() => document.querySelector('main [role=region]')!.getAttribute('aria-label')); t.push(await key(n % 2 ? '[' : ']', `document.querySelector('main [role=region]').getAttribute('aria-label')!==${JSON.stringify(now)}&&!!window.code()`)); await page().waitForTimeout(80); }
      take('Large: go to the next file', 100);
      for (let n = 0; n < 40; n++) t.push(await key('v', `/${n % 2 ? '0' : '1'} of 3,?000 viewed/.test(document.body.textContent)`));
      take('Large: mark a file viewed', 100);
      await i.find('');
      for (const all of [false, true]) {
        if (all) await i.button('All files').click();
        for (const q of ['region', 'row 12', 'table', 'export const', 'string', 'eu-west']) { await page().getByRole('textbox', { name: 'Find' }).fill(''); await page().waitForTimeout(200); let typed = ''; for (const c of q) { typed += c; t.push(await key(c, `document.querySelector('input[aria-label=Find]').value===${JSON.stringify(typed)}&&/ of |No match|in other/.test(document.querySelector('[role=search] [role=status]').textContent)`)); } }
        take(all ? 'Large: find in all files while typing' : 'Large: find in the long file while typing', 100);
      }
      await i.button('This file').click();
      await page().keyboard.press('Escape');
      await inbox();
    }

    // ---- Scrolling, at normal speed ----
    const scroll = async (what: string, sel: string, rest?: { x: number; y: number }) => {
      const b = (await page().locator(sel).first().boundingBox())!;
      if (!rest) await page().mouse.move(b.x + b.width / 2, b.y + Math.min(b.height / 2, 300));
      await page().evaluate(() => { const w = window as unknown as { frames: number[]; run: boolean }; w.frames = []; w.run = true; let last = 0; const f = (t: number) => { if (last) w.frames.push(t - last); last = t; if (w.run) requestAnimationFrame(f); }; requestAnimationFrame(f); });
      const until = Date.now() + 5000;
      let n = 0;
      while (Date.now() < until) { await page().mouse.wheel(0, n++ % 120 < 80 ? 240 : -200); await page().waitForTimeout(8); }
      const frames = await page().evaluate(() => { const w = window as unknown as { frames: number[]; run: boolean }; w.run = false; return w.frames; });
      // Frame times jitter by a fraction of a millisecond.
      const good = frames.filter((f) => f <= 17.2).length / frames.length * 100;
      rows.push({ what: `Scroll: ${what}, % of frames in time`, budget: 99, slow: 1, n: frames.length, p50: Math.round(at(frames, .5) * 10) / 10, p95: Math.round(good * 100) / 100, max: Math.round(Math.max(...frames)) });
      console.log(`${good >= 99 ? 'ok  ' : 'OVER'} 1x  Scroll ${what.padEnd(39)} ${good.toFixed(2)}% of ${frames.length} frames in time, usual frame ${at(frames, .5).toFixed(1)} ms, longest ${Math.max(...frames).toFixed(0)} ms`);
    };
    await click('button:has-text("Delivery team")', 'true');
    await page().waitForTimeout(300);
    await scroll('a long inbox', '[data-row]');
    await inbox();
    await i.openPull(RETRY, 'retry.ts');
    await scroll('a diff with threads', 'main [role=region]');
    await i.menu('Back');
    await i.openPull(HUGE);
    await page().waitForTimeout(500);
    // With an open thread, a hover card and highlights from Find on screen when it starts.
    await i.number(4).click();
    await page().keyboard.type('Is this one still used?');
    await page().keyboard.press('Meta+Enter');
    await i.find('region');
    await page().waitForTimeout(400);
    const w = await i.word(3, 'region').catch(() => i.word(5, 'region'));
    // The diff ignores the pointer until the jump to the match has ended, so keep moving a little, as a hand does.
    await expect(async () => {
      await page().mouse.move(w.x - 2, w.y); await page().mouse.move(w.x, w.y);
      await expect(page().getByRole('tooltip')).toBeVisible({ timeout: 400 });
    }).toPass({ timeout: 5000 });
    await expect(page().getByRole('article', { name: 'Your draft' })).toBeInViewport();
    await page().screenshot({ path: 'dist/speed-scroll.png', scale: 'css' });
    await scroll('the 100,000-line diff: thread, hover card, find', 'main [role=region]', w);
    await scroll('3,000 files in the tree', 'nav[aria-label="Changed files"]');
    expect(i.complaints).toEqual([]);
  } finally {
    const machine = await i.app.evaluate(async ({ app, screen }) => ({ gpu: app.getGPUFeatureStatus(), display: screen.getPrimaryDisplay().displayFrequency, packed: app.isPackaged })).catch(() => null);
    console.log(JSON.stringify(machine));
    await mkdir('dist', { recursive: true });
    await writeFile('dist/speed.json', JSON.stringify({ machine, rows }, null, 2));
    await i.stop().catch(() => {});
    await rm(data, { recursive: true, force: true });
  }
  expect(rows.filter((r) => (r.what.startsWith('Scroll') ? r.p95 < r.budget : r.p95 > r.budget)).map((r) => `${r.slow}x ${r.what}: ${r.p95}`)).toEqual([]);
});
