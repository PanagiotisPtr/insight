// Constant live updates while someone keeps reviewing: INSIGHT_APP=dist/Insight.app node e2e/soak.ts [hours]
// Writes one line per minute to dist/soak.ndjson, and the outcome to dist/soak.json.
import { appendFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { mkdtemp, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Insight } from './app.ts';

const hours = Number(process.argv[2] ?? 8);
mkdirSync('dist', { recursive: true });
rmSync('dist/soak.ndjson', { force: true });
const i = new Insight(await realpath(await mkdtemp(join(tmpdir(), 'insight-soak-'))), { MOCK_SPEED: '0.3', INSIGHT_LOG: '1' }, ['--demo']);
await i.start();
const engineLog: string[] = [];
i.app.process().stderr?.setEncoding('utf8').on('data', (s: string) => { if (/error|refused|stopped|failed/i.test(s)) engineLog.push(s.slice(0, 300)); });
await i.ready();
const p = i.page, k = p.keyboard;
const cdp = await p.context().newCDPSession(p);
await cdp.send('Performance.enable');
await i.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.showInactive());

const start = Date.now();
const end = start + hours * 3_600_000;
const problems: string[] = [];
let updates = 0, rounds = 0, crashes = 0;
const EVENTS = ['reply', 'mention', 'failChecks', 'passChecks', 'push', 'annotate', 'reply', 'passChecks', 'mention', 'push'];
const news = setInterval(() => {
  if (!i.control.connected) return;
  const what = updates % 40 === 39 ? 'create' : updates % 200 === 111 ? 'merge' : EVENTS[updates % EVENTS.length]!;
  i.control.do(what).then(() => { updates++; }, (e: Error) => { updates++; if (!/not possible|already fixed|nothing|no open|merged|stopped|closed/i.test(e.message)) problems.push(`${what}: ${e.message}`); });
}, 2000);

const pids = () => {
  const all = execFileSync('ps', ['-axo', 'pid=,ppid=,rss=,command='], { encoding: 'utf8' }).split('\n').map((l) => /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/.exec(l)).filter((m) => m !== null);
  const mine = new Set([String(i.app.process().pid)]);
  for (let grew = true; grew;) { grew = false; for (const m of all) if (mine.has(m[2]!) && !mine.has(m[1]!)) { mine.add(m[1]!); grew = true; } }
  const out: Record<string, number> = {};
  for (const m of all) {
    if (!mine.has(m[1]!)) continue;
    const kind = /meilisearch/.test(m[4]!) ? 'search' : /type=renderer/.test(m[4]!) ? 'window' : /type=gpu/.test(m[4]!) ? 'gpu' : /node\.mojom|NodeService/.test(m[4]!) ? 'engine' : /type=/.test(m[4]!) ? 'other' : m[1] === String(i.app.process().pid) ? 'main' : 'client';
    out[kind] = (out[kind] ?? 0) + Math.round(Number(m[3]) / 1024);
  }
  return out;
};
const sample = async () => {
  await cdp.send('HeapProfiler.collectGarbage');
  const { metrics } = await cdp.send('Performance.getMetrics');
  const of = (n: string) => metrics.find((m) => m.name === n)!.value;
  const line = { minute: Math.round((Date.now() - start) / 6000) / 10, updates, rounds, crashes, heapMB: Math.round(of('JSHeapUsedSize') / 104857.6) / 10, nodes: of('Nodes'), listeners: of('JSEventListeners'), rssMB: pids(), problems: problems.length + i.complaints.length + engineLog.length };
  appendFileSync('dist/soak.ndjson', JSON.stringify(line) + '\n');
  return line;
};

const wait = (ms: number) => p.waitForTimeout(ms);
const round = async () => {
  const rows = p.getByRole('listitem').getByRole('link');
  const n = await rows.count();
  if (n) {
    await rows.nth(rounds % Math.min(n, 5)).click();
    await p.locator('diffs-container').waitFor();
    for (let f = 0; f < 3; f++) { await wait(500); await p.mouse.move(500, 500); await p.mouse.wheel(0, 900); await k.press(']'); }
    const bar = p.getByRole('main').getByRole('button').filter({ hasText: /Show (it|them)$/ });
    if (await bar.count()) await bar.first().click({ timeout: 2000 }).catch(() => {});
    await i.find(['delay', 'const', 'return'][rounds % 3]!);
    await wait(300); await k.press('Escape');
    await i.view(rounds % 2 ? 'Split' : 'Unified');
    await wait(1500);
    await i.menu('Back');
  }
  await i.search(['retry', 'signing keys', 'limit'][rounds % 3]);
  await wait(600); await k.press('Escape');
  if (await p.getByRole('dialog').count()) await k.press('Escape');
  await p.getByRole('button', { name: ['Mentions and replies', 'Waiting on author', 'Needs your review'][rounds % 3] }).first().click();
  await wait(700);
  await p.getByRole('button', { name: /^Needs your review/ }).first().click();
  // Now and then the client dies, as it would when a network goes away for good.
  if (rounds % 150 === 149) { crashes++; await i.control.do('crash').catch(() => {}); await wait(5000); }
  rounds++;
};

let next = start;
while (Date.now() < end) {
  if (Date.now() >= next) { await sample(); next += 60_000; }
  try { await round(); } catch (e) {
    problems.push(`${new Date().toISOString()} round ${rounds}: ${(e as Error).message.slice(0, 400)}`);
    rounds++;
    await p.screenshot({ path: `dist/soak-${problems.length}.png`, scale: 'css' }).catch(() => {});
    if (problems.length > 20) break;
    for (let n = 0; n < 4; n++) { await k.press('Escape').catch(() => {}); await wait(200); }
    if (!(await p.getByRole('list', { name: 'Pull requests' }).count())) await i.menu('Back').catch(() => {});
  }
}
clearInterval(news);
const last = await sample();
await i.stop();
const result = { hours: (Date.now() - start) / 3_600_000, last, problems, complaints: i.complaints, engineLog };
writeFileSync('dist/soak.json', JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
process.exit(problems.length + i.complaints.length + engineLog.length ? 1 : 0);
