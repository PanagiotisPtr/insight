// Makes dist/Insight.app. It is signed for this Mac only ("ad hoc"), so another Mac would warn about it.
import { execFileSync } from 'node:child_process';
import { cp, mkdir, rename, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { packager } from '@electron/packager';
import { build } from './build.ts';
import { fetchMeilisearch } from './fetch-meilisearch.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const run = (cmd: string, ...args: string[]) => execFileSync(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8' });

const app = await build();
const work = join(root, 'dist/packager');
await rm(work, { recursive: true, force: true });
await mkdir(work, { recursive: true });
const search = join(work, 'meilisearch');
await cp(await fetchMeilisearch(), search);
const icon = join(root, 'packages/mac/assets/icon.icns');
const [folder] = await packager({
  dir: app, out: work, name: 'Insight', platform: 'darwin', arch: process.arch as 'arm64', appBundleId: 'dev.insight.app', appVersion: '0.1.0',
  appCategoryType: 'public.app-category.developer-tools', darwinDarkModeSupport: true, prune: false, quiet: true,
  asar: { unpackDir: 'node_modules/better-sqlite3' }, extraResource: [search], ...(existsSync(icon) ? { icon } : {}),
});
const built = join(folder!, 'Insight.app');
// Electron asks for these by default. Insight uses none of them.
for (const what of ['AudioCapture', 'BluetoothAlways', 'BluetoothPeripheral', 'Camera', 'Microphone']) run('plutil', '-remove', `NS${what}UsageDescription`, join(built, 'Contents/Info.plist'));
const sign = (path: string) => run('codesign', '--force', '--sign', '-', '--timestamp=none', path);
// From the inside out: a signature covers what it contains.
sign(join(built, 'Contents/Resources/meilisearch'));
sign(join(built, 'Contents/Resources/app.asar.unpacked/node_modules/better-sqlite3/prebuilds', `${process.platform}-${process.arch}.node`));
run('codesign', '--force', '--deep', '--sign', '-', '--timestamp=none', built);
run('codesign', '--verify', '--deep', '--strict', built);
const target = join(root, 'dist/Insight.app');
await rm(target, { recursive: true, force: true });
await rename(built, target);
await rm(work, { recursive: true, force: true });
console.log(`${target}  ${run('du', '-sh', target).split('\t')[0]}`);
