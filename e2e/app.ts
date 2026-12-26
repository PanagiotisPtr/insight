import { createHash } from 'node:crypto';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron, expect, test as base, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { Control } from '../packages/mock-client/src/control.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const require = createRequire(import.meta.url);
type Shown = { badge: number; notifications: { title: string; body: string }[]; links: string[] };

/** One running copy of Insight, and the things a person would do with it. */
export class Insight {
  app!: ElectronApplication;
  page!: Page;
  control!: Control;
  /** Everything the window complained about. A test fails when this is not empty. */
  complaints: string[] = [];
  readonly data: string;
  private env: Record<string, string>;
  private args: string[];
  constructor(data: string, env: Record<string, string>, args: string[]) { this.data = data; this.env = env; this.args = args; }

  async start() {
    const packed = process.env.INSIGHT_APP;
    this.app = await _electron.launch({
      executablePath: process.env.INSIGHT_EXEC ?? (packed ? join(packed, 'Contents/MacOS/Insight') : require('electron') as unknown as string),
      args: [...(process.getuid?.() === 0 ? ['--no-sandbox'] : []), ...(packed || process.env.INSIGHT_EXEC ? [] : [join(root, 'dist/app')]), ...this.args],
      env: { ...process.env as Record<string, string>, INSIGHT_DATA: this.data, INSIGHT_TEST: '1', MOCK_SPEED: '0.15', ...this.env },
    });
    this.page = await this.app.firstWindow();
    this.page.setDefaultTimeout(5000);
    this.page.on('pageerror', (e) => this.complaints.push(e.stack ?? e.message));
    this.page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') this.complaints.push(m.text()); });
    // The real pointer of this Mac may rest on the window.
    await this.app.evaluate(({ BrowserWindow }) => { for (const w of BrowserWindow.getAllWindows()) w.setIgnoreMouseEvents(true); });
    await this.size(1440, 900);
    this.control = new Control(join(tmpdir(), `insight-${createHash('sha1').update(this.data).digest('hex').slice(0, 12)}.sock`));
  }
  async stop() { this.control.close(); await this.app.close(); }
  async restart() { await this.stop(); await this.start(); }

  size(w: number, h: number) {
    return this.app.evaluate(({ BrowserWindow }, [w, h]) => { BrowserWindow.getAllWindows()[0]!.setContentSize(w!, h!); }, [w, h]);
  }
  /** Presses a button in Demo Controls. */
  async do(action: string, value?: string) {
    await expect.poll(() => this.control.connected, { timeout: 10_000 }).toBe(true);
    return this.control.do(action, value);
  }
  /** Picks a menu item, as its shortcut would. */
  menu(label: string) {
    return this.app.evaluate(({ Menu }, label) => {
      for (const top of Menu.getApplicationMenu()!.items) for (const i of top.submenu?.items ?? []) if (i.label === label) return void i.click();
      throw new Error(`No menu item ${label}`);
    }, label);
  }
  shown(): Promise<Shown> { return this.app.evaluate(() => (globalThis as unknown as { shown: Shown }).shown); }

  button(name: string | RegExp, o: { exact?: boolean } = {}) { return this.page.getByRole('button', { name, ...o }); }
  /** The rows of the dashboard, without the names of the columns. */
  rows() { return this.page.getByRole('row').and(this.page.locator('[data-row]')); }
  row(title: string | RegExp) { return this.rows().filter({ hasText: title }); }
  /** The name of the list on the dashboard. */
  list(name: string) { return this.page.getByRole('main').getByRole('heading', { level: 2, name, exact: true }); }
  tab(name: 'Review' | 'Walkthrough') { return this.page.getByRole('tab', { name }); }
  selected() { return this.page.locator('[data-row][data-on="true"] a'); }
  async ready() {
    await expect(this.button('Live updates on')).toBeVisible({ timeout: 15_000 });
    await expect(this.row('Retry webhook deliveries')).toBeVisible();
  }
  /** Cmd J, and then typing. */
  async search(text = '') {
    await this.menu('Search…');
    await expect(this.page.getByRole('combobox')).toBeFocused();
    if (text) await this.page.keyboard.type(text);
  }
  async find(text: string) {
    await this.menu('Find in the Diff…');
    await expect(this.page.getByRole('textbox', { name: 'Find' })).toBeFocused();
    await this.page.keyboard.type(text);
  }
  async openPull(title: string, file?: string) {
    await this.row(title).getByRole('link').click();
    if (file) await this.openFile(file);
  }
  async openFile(name: string) {
    await this.button(name, { exact: true }).click();
    await expect(this.button(name, { exact: true })).toHaveAttribute('aria-current', 'true');
    this.at = name;
    await expect(this.file()).toBeVisible();
  }
  /** The file that lines are looked for in: the one opened last. */
  at = '';
  file(name = this.at): Locator { return this.page.locator('diffs-container').filter({ has: this.page.locator(name ? `[data-file$="/${name}"], [data-file="${name}"]` : '[data-file]') }).first(); }
  /** One line of code. */
  line(n: number, side: 'new' | 'old' = 'new'): Locator {
    return this.file().locator(side === 'new' ? `[data-line="${n}"]:not([data-line-type="change-deletion"])` : `[data-line="${n}"][data-line-type="change-deletion"]`).first();
  }
  number(n: number): Locator { return this.file().locator(`[data-column-number="${n}"]:not([data-line-type="change-deletion"])`).first(); }
  /** Clear of the header that sticks above it, where a person would have it too. */
  async pressNumber(n: number) {
    await this.number(n).evaluate((el) => el.scrollIntoView({ block: 'center' }));
    // The code does not listen to the pointer while it scrolls, and just after.
    await this.page.waitForTimeout(250);
    await this.number(n).click();
  }
  async comment(n: number, text: string) {
    await this.pressNumber(n);
    await this.page.getByLabel('Comment on this line').and(this.page.locator('textarea')).fill(text);
    await this.page.keyboard.press('Meta+Enter');
    await expect(this.page.getByRole('article', { name: 'Your draft' }).filter({ hasText: text })).toBeVisible();
  }
  /** Where a word is on screen. */
  async word(n: number, word: string) {
    return this.line(n).evaluate((el, word) => {
      const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let t = walk.nextNode() as Text | null; t; t = walk.nextNode() as Text | null) {
        const i = t.data.indexOf(word);
        if (i < 0) continue;
        const r = document.createRange();
        r.setStart(t, i); r.setEnd(t, i + word.length);
        const b = r.getBoundingClientRect();
        return { x: b.x + b.width / 2, y: b.y + b.height / 2, top: b.top, bottom: b.bottom, left: b.left, right: b.right };
      }
      throw new Error(`No ${word} on that line`);
    }, word);
  }
  async view(name: 'Unified' | 'Split') { await this.button(/^View: /).click(); await this.page.getByRole('menuitemradio', { name }).click(); }
  /** Picks from the menu in the header of a file. */
  async more(name: string, what: string) { await this.file(name).getByRole('button', { name: /^More for/ }).click(); await this.page.getByRole('menuitem', { name: what }).click(); }
  async comments(name: 'All comments' | 'Unresolved' | 'No comments') { await this.button(/^Comments: /).click(); await this.page.getByRole('menuitemradio', { name }).click(); }
  /** An accepted review goes back to the dashboard. This opens the pull request again, and maybe a file in it. */
  async sent(title: string, file?: string, timeout = 5000) {
    await expect(this.page.getByRole('table')).toBeVisible({ timeout });
    await this.menu('Waiting for Author');
    await this.openPull(title, file);
  }
  async submit(o: { approve?: boolean; summary?: string } = {}) {
    if (o.approve) await this.button('Approve', { exact: true }).click();
    await this.button(/^Submit review/).click();
    const panel = this.page.getByRole('dialog', { name: 'Submit review' });
    if (o.summary) await panel.getByLabel('Review summary').fill(o.summary);
    await panel.getByRole('button', { name: /^Submit/ }).click();
    return panel;
  }
  /** Reviews one from the dashboard, and is back there. */
  async approve(title: string) {
    await this.openPull(title);
    await this.submit({ approve: true });
    await expect(this.page.getByRole('table')).toBeVisible();
  }
}

export const test = base.extend<{ env: Record<string, string>; args: string[]; insight: Insight }>({
  env: [{}, { option: true }],
  args: [['--demo'], { option: true }],
  insight: async ({ env, args }, use, info) => {
    const data = await realpath(await mkdtemp(join(tmpdir(), 'insight-e2e-')));
    const insight = new Insight(data, env, args);
    await insight.start();
    await use(insight);
    if (info.status !== info.expectedStatus) await insight.page.screenshot({ path: info.outputPath('failed.png'), scale: 'css' }).catch(() => {});
    await insight.stop();
    await rm(data, { recursive: true, force: true });
    expect(insight.complaints, 'Errors in the window').toEqual([]);
  },
});
export { expect };
