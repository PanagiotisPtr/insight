// Draws packages/mac/assets/icon.icns: node_modules/.bin/electron scripts/icon.ts (needs macOS)
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { app, BrowserWindow } from 'electron';

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024">
<defs><linearGradient id="b" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#26262B"/><stop offset="1" stop-color="#0E0E11"/></linearGradient>
<filter id="s" x="-10%" y="-10%" width="120%" height="125%"><feDropShadow dx="0" dy="10" stdDeviation="12" flood-opacity=".35"/></filter></defs>
<rect x="100" y="100" width="824" height="824" rx="186" fill="url(#b)" filter="url(#s)"/>
<rect x="102" y="102" width="820" height="820" rx="184" fill="none" stroke="#fff" stroke-opacity=".12" stroke-width="4"/>
<g stroke-linecap="round" stroke-width="52" fill="none">
<path d="M306 372H560" stroke="#7DB3FF"/><path d="M306 512H718" stroke="#EDEDEF"/><path d="M306 652H718" stroke="#EDEDEF"/><path d="M668 372H718" stroke="#6FD6B0"/></g></svg>`;

// Not awaited: Electron is only ready after this file has finished loading.
void app.whenReady().then(async () => {
app.dock?.hide();
const w = new BrowserWindow({ width: 1024, height: 1024, show: false, frame: false, transparent: true, webPreferences: { offscreen: true } });
await w.loadURL(`data:text/html,${encodeURIComponent(`<style>*{margin:0}body{background:transparent}</style>${svg}`)}`);
await new Promise((r) => setTimeout(r, 400));
const png = (await w.webContents.capturePage()).resize({ width: 1024, height: 1024, quality: 'best' });
const set = join(mkdtempSync(join(tmpdir(), 'icon-')), 'icon.iconset');
mkdirSync(set);
for (const n of [16, 32, 128, 256, 512]) for (const x of [1, 2]) writeFileSync(join(set, `icon_${n}x${n}${x === 2 ? '@2x' : ''}.png`), png.resize({ width: n * x, height: n * x, quality: 'best' }).toPNG());
const out = join(import.meta.dirname, '../packages/mac/assets/icon');
writeFileSync(`${out}.png`, png.resize({ width: 512, height: 512, quality: 'best' }).toPNG());
execFileSync('iconutil', ['-c', 'icns', set, '-o', `${out}.icns`]);
app.quit();
});
