// Draws packages/mac/assets/icon.icns and icon.png from the SVGs beside them: node_modules/.bin/electron scripts/icon.ts (needs macOS)
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { app, BrowserWindow } from 'electron';

const assets = join(import.meta.dirname, '../packages/mac/assets');
const full = readFileSync(join(assets, 'icon.svg'), 'utf8');
/** Bigger panes on whole pixels at 32 px, for 16 and 32 px. */
const small = readFileSync(join(assets, 'icon-small.svg'), 'utf8');

// Not awaited: Electron is only ready after this file has finished loading.
void app.whenReady().then(async () => {
  app.dock?.hide();
  const w = new BrowserWindow({ show: false });
  await w.loadURL('data:text/html,<title>Icon</title>');
  // Every size is drawn from the vectors, so none is a scaled down picture.
  const png = async (px: number) => {
    const url: string = await w.webContents.executeJavaScript(`(async () => {
      const image = new Image();
      image.src = ${JSON.stringify(`data:image/svg+xml,${encodeURIComponent(px <= 32 ? small : full)}`)};
      await image.decode();
      const canvas = Object.assign(document.createElement('canvas'), { width: ${px}, height: ${px} });
      canvas.getContext('2d').drawImage(image, 0, 0, ${px}, ${px});
      return canvas.toDataURL('image/png');
    })()`);
    return Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');
  };
  const set = join(mkdtempSync(join(tmpdir(), 'icon-')), 'icon.iconset');
  mkdirSync(set);
  for (const n of [16, 32, 128, 256, 512]) for (const x of [1, 2]) writeFileSync(join(set, `icon_${n}x${n}${x === 2 ? '@2x' : ''}.png`), await png(n * x));
  writeFileSync(join(assets, 'icon.png'), await png(512));
  execFileSync('iconutil', ['-c', 'icns', set, '-o', join(assets, 'icon.icns')]);
  app.quit();
});
