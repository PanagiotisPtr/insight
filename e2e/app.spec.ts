import { fileURLToPath } from 'node:url';
import { mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Insight } from './app.ts';

const RETRY = 'Retry webhook deliveries';

/** Every process that belongs to this copy of the app. */
function family(i: Insight) {
  const all = execFileSync('ps', ['-axo', 'pid=,ppid=,command='], { encoding: 'utf8' }).trim().split('\n').map((l) => l.trim().split(/\s+/));
  const ids = [String(i.app.process().pid)];
  for (let n = 0; n < ids.length; n++) for (const [pid, parent] of all) if (parent === ids[n]) ids.push(pid!);
  return ids;
}

test('settings apply at once and survive a restart', async ({ insight: i }) => {
  await i.ready();
  await i.menu('Settings…');
  const root = { get page() { return i.page.locator('html'); } };
  await i.page.getByRole('button', { name: 'Large', exact: true }).click();
  await expect(root.page).toHaveAttribute('data-code', 'large');
  await i.page.getByRole('button', { name: 'Relaxed', exact: true }).click();
  await i.page.getByRole('button', { name: 'Blue and orange' }).click();
  await i.page.getByRole('button', { name: 'Mint' }).click();
  await i.button('Panels', { exact: true }).click();
  for (const [panel, place] of [['Ask AI', 'Bottom'], ['Activity', 'Hidden']] as const) { await i.button(new RegExp(`^${panel}:`)).click(); await i.page.getByRole('menuitemradio', { name: place }).click(); }
  await i.button('Extensions', { exact: true }).click();
  await i.page.getByRole('switch', { name: /AI review/ }).click();
  await i.restart();
  await i.ready();
  await expect(root.page).toHaveAttribute('data-code', 'large');
  await expect(root.page).toHaveAttribute('data-density', 'relaxed');
  await expect(root.page).toHaveAttribute('data-diff', 'blue-orange');
  await expect(root.page).toHaveAttribute('data-accent', 'mint');
  await i.openPull(RETRY, 'retry.ts');
  await expect(i.page.getByRole('complementary', { name: 'Bottom panel' }).getByRole('textbox', { name: 'Ask about this pull request' })).toBeVisible();
  await expect(i.button('Activity')).toHaveCount(0);
  await expect(i.page.getByRole('article', { name: 'ai annotation' })).toHaveCount(0);
  await i.menu('Settings…');
  await i.button('Reset', { exact: true }).click();
  await expect(root.page).toHaveAttribute('data-code', 'medium');
});

for (const w of [1440, 720, 400]) test(`no serious accessibility problem on any screen, ${w} wide`, async ({ insight: i }) => {
  const check = async (what: string) => {
  await i.page.waitForTimeout(350);
    const { violations } = await new AxeBuilder({ page: i.page }).setLegacyMode(true).analyze();
    const bad = violations.filter((v) => v.impact === 'critical' || v.impact === 'serious').map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => `${n.target.join(' ')} ${n.any[0]?.message ?? ''}`).join(' | ')}`);
    expect.soft(bad, what).toEqual([]);
  };
  await i.ready();
  await i.size(w, 900);
  await check(`dashboard ${w}`);
  await i.search();
  await check(`search ${w}`);
  await i.page.keyboard.type('retry');
  await check(`results ${w}`);
  await i.page.keyboard.press('Escape');
  await i.openPull(RETRY);
  await i.menu('Open File…');
  await expect(i.page.getByRole('combobox')).toBeFocused();
  await i.page.keyboard.type('retry.ts');
  await check(`open file ${w}`);
  await i.page.keyboard.press('Enter');
  await expect(i.page.getByRole('article').first()).toBeVisible();
  await check(`review ${w}`);
  await i.menu('Split');
  await i.find('delivery');
  await check(`split and find ${w}`);
  await i.page.keyboard.press('Escape');
  await i.menu('Unified');
  await i.button(/^Submit review/).click();
  await check(`submit ${w}`);
  await i.page.keyboard.press('Escape');
  if (w < 1100) await i.button('Ask AI, threads and activity').click();
  await i.button(/^Threads/).click();
  await check(`threads ${w}`);
  if (w < 1100) await i.page.keyboard.press('Escape');
  await i.tab('Walkthrough').click();
  await expect(i.page.getByRole('link', { name: 'retry.ts:21-24' })).toBeVisible();
  await check(`walkthrough ${w}`);
  await i.menu('Settings…');
  for (const page of ['Appearance', 'Panels', 'Extensions', 'Shortcuts', 'Client']) { await i.button(page, { exact: true }).click(); await check(`settings, ${page} ${w}`); }
});

test('reduced motion is respected', async ({ insight: i }) => {
  await i.ready();
  await i.page.emulateMedia({ reducedMotion: 'reduce' });
  await i.openPull(RETRY);
  await i.button(/^Submit review/).click();
  await i.page.keyboard.press('Escape');
  await i.menu('Back');
  const moving = await i.page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running' && Number(a.effect?.getComputedTiming().duration) > 20).length);
  expect(moving).toBe(0);
});

test('Dock badge and notifications outside the window', async ({ insight: i }) => {
  await i.ready();
  await expect.poll(async () => (await i.shown()).badge).toBe(5);
  await i.openPull(RETRY);
  await expect.poll(async () => (await i.shown()).badge).toBe(4);
  await i.do('mention');
  await expect.poll(async () => (await i.shown()).notifications.length).toBe(1);
  expect((await i.shown()).notifications[0]!.body).toContain('@sam is ten minutes');
});

test('the window returns where it was, and stays usable after closing', async ({ insight: i }) => {
  await i.ready();
  const bounds = () => i.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.getNormalBounds());
  await i.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setBounds({ x: 120, y: 90, width: 900, height: 700 }));
  await i.page.waitForTimeout(600);
  const before = await bounds();
  const size = i.size;
  i.size = async () => {};
  await i.restart();
  i.size = size;
  expect(await bounds()).toEqual(before);
});

test('links open in the browser, and the window itself goes nowhere', async ({ insight: i }) => {
  await i.ready();
  const r = await i.page.evaluate(async () => {
    const outside = await fetch('https://example.com').then(() => 'reached', () => 'blocked');
    const code = await import('data:text/javascript,export default 1' as string).then(() => 'ran', () => 'blocked');
    return { outside, code, node: typeof (globalThis as { require?: unknown }).require, opened: window.open('https://example.com') };
  });
  expect(r).toEqual({ outside: 'blocked', code: 'blocked', node: 'undefined', opened: null });
  i.complaints = i.complaints.filter((c) => !/example\.com|data:text/.test(c));
});

test('no process of the app talks to anything but this Mac', async ({ insight: i }) => {
  await i.ready();
  await i.openPull(RETRY, 'retry.ts');
  await i.search('retry');
  const outside = new Set<string>();
  for (let n = 0; n < 12; n++) {
    let out = '';
    try { out = execFileSync('lsof', ['-nP', '-a', '-i', '-p', family(i).join(',')], { encoding: 'utf8' }); } catch (e) { out = (e as { stdout?: string }).stdout ?? ''; }
    for (const l of out.split('\n').slice(1).filter(Boolean)) {
      const name = l.split(/\s+/).slice(8).join(' ');
      if (!name.split('->').every((x) => /^(127\.0\.0\.1|\[::1\]):/.test(x))) outside.add(l);
    }
    await i.page.waitForTimeout(250);
  }
  expect([...outside]).toEqual([]);
});

test('closing the app leaves no process behind', async ({ insight: i }) => {
  await i.ready();
  const ids = family(i);
  expect(ids.length).toBeGreaterThan(4);
  await i.stop();
  const left = () => ids.filter((p) => { try { process.kill(Number(p), 0); return true; } catch { return false; } });
  await expect.poll(left).toEqual([]);
  await i.start();
});

test('closing the app also ends a client that hangs', async ({ insight: i }) => {
  await i.ready();
  const children = (pid: string) => { try { return execFileSync('pgrep', ['-P', pid], { encoding: 'utf8' }).trim().split('\n'); } catch { return []; } };
  const client = children(String(i.app.process().pid)).flatMap(children).find((pid) => /mock/.test(execFileSync('ps', ['-o', 'command=', '-p', pid], { encoding: 'utf8' })))!;
  expect(client).toBeTruthy();
  process.kill(Number(client), 'SIGSTOP');
  try {
    await i.stop();
    await expect.poll(() => { try { process.kill(Number(client), 0); return 'running'; } catch { return 'gone'; } }).toBe('gone');
  } finally {
    try { process.kill(Number(client), 'SIGKILL'); } catch { /* It is gone, as it should be. */ }
    await i.start();
  }
});

test('Demo Controls shows what the client received', async ({ insight: i }) => {
  await i.ready();
  const [w] = await Promise.all([i.app.waitForEvent('window'), i.menu('Demo Controls')]);
  await expect(w.getByText('Submit a review, and it shows up here')).toBeVisible();
  await i.openPull(RETRY, 'retry.ts');
  await i.comment(17, 'Seen by the client');
  await i.submit({ approve: true });
  await expect(w.getByText('Seen by the client').first()).toBeVisible();
  await i.sent(RETRY);
  await w.getByRole('button', { name: 'Disconnect' }).click();
  await expect(i.page.getByRole('textbox', { name: 'Ask about this pull request' })).toBeDisabled();
});

test('starting the demo again brings everything back', async ({ insight: i }) => {
  await i.ready();
  await i.approve(RETRY);
  await expect(i.rows()).toHaveCount(4);
  await i.menu('Start the Demo Again');
  await expect(i.rows()).toHaveCount(5, { timeout: 15_000 });
});

test.describe('the first start', () => {
  test.use({ args: [] });
  test('offers the demo or a client, and explains a client that does not work', async ({ insight: i }) => {
    await expect(i.page.getByRole('heading', { name: 'Welcome to Insight' })).toBeVisible();
    await i.button('Choose a client').click();
    await i.page.getByRole('textbox').fill('/nowhere/client --flag');
    await i.page.keyboard.press('Enter');
    await expect(i.button('Client offline')).toBeVisible({ timeout: 15_000 });
    await expect(i.page.getByText('The client is not running')).toBeVisible();
    await i.button('Client settings').click();
    await i.page.getByRole('button', { name: 'Use the demo' }).click();
    await i.ready();
  });
});

test.describe('a client in trouble', () => {
  test.use({ args: [] });
  for (const w of [1440, 720, 400]) test(`waiting, empty, error and offline screens, ${w} wide`, async ({ insight: i }) => {
    const p = i.page;
    mkdirSync('dist/states', { recursive: true });
    const shows = async (name: string, text: string | RegExp) => {
      const it = p.getByText(text).first();
      await expect(it).toBeVisible();
      await expect(it).toBeInViewport({ ratio: 1 });
      await p.screenshot({ path: `dist/states/${name}-${w}.png`, scale: 'css' });
      expect(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name} fits`).toBe(true);
    };
    const open = (title: string) => i.row(title).getByRole('link').click();
    await i.size(w, 900);
    await i.button('Choose a client').click();
    await p.getByRole('textbox').fill(`${process.execPath} ${fileURLToPath(new URL('../packages/conformance/test/stuck.ts', import.meta.url))}`);
    await p.keyboard.press('Enter');
    await expect(p.getByRole('status').filter({ hasText: /^Loading$/ })).toHaveCount(1);
    await p.screenshot({ path: `dist/states/inbox-loading-${w}.png`, scale: 'css' });
    await expect(i.row('Never arrives')).toBeVisible({ timeout: 10_000 });

    await open('Never arrives');
    await expect(p.locator('main [data-bones]').filter({ visible: true }).first()).toBeVisible();
    await p.screenshot({ path: `dist/states/review-loading-${w}.png`, scale: 'css' });
    await i.menu('Back');
    await open('Cannot be read');
    await shows('review-error', 'The changes could not be read');
    await expect(p.getByText('The code host is having trouble.')).toBeVisible();
    await expect(i.button('Try again')).toBeVisible();
    await i.menu('Back');

    await open('Small and quiet');
    await expect(p.locator('diffs-container').first()).toBeVisible();
    await i.menu('Open File…');
    await p.keyboard.type('zzzz');
    await shows('file-none', 'No file in this pull request has that name.');
    await p.keyboard.press('Escape');
    await expect(p.getByRole('dialog')).toHaveCount(0);
    await expect(w < 1000 ? i.button('Ask AI, threads and activity') : i.button('Threads', { exact: true })).toBeVisible();
    for (const [tab, text] of [['Threads', 'No threads here.'], ['Activity', 'Nothing has happened yet.']] as const) {
      const t = i.button(tab, { exact: true });
      if (!(await t.isVisible())) await i.button('Ask AI, threads and activity').click();
      await t.click();
      await shows(tab.toLowerCase(), text);
    }
    if (w < 1000) await p.keyboard.press('Escape');
    await i.menu('Back');

    await i.search('zzzzqqq');
    await shows('search-none', /No pull requests match/i);
    await p.keyboard.press('Escape');
    await expect(p.getByRole('dialog')).toHaveCount(0);
    await i.button(/^Waiting/).first().click();
    await shows('inbox-none', 'Nothing is waiting for its author.');
    await i.button(/^(Needs your r|R)eview/).first().click();
    await open('Small and quiet');
    await i.tab('Walkthrough').click();
    await i.button('Generate walkthrough').click();
    await i.menu('Back');
    await expect(i.button('Signed out')).toBeVisible();
    await open('Never arrives');
    await shows('review-offline', 'The code is not on this Mac yet');
  });
});
