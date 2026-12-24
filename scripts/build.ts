// Builds everything the app needs into dist/app, which Electron runs as it is.
import { cp, mkdir, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { rolldown } from 'rolldown';
import { build as vite } from 'vite';
import { fetchMeilisearch } from './fetch-meilisearch.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const out = join(root, 'dist/app');

async function bundle(input: string, file: string, format: 'esm' | 'cjs' = 'esm') {
  const b = await rolldown({ input: join(root, input), platform: 'node', external: ['electron', 'better-sqlite3'], logLevel: 'warn' });
  await b.write({ file: join(out, file), format, codeSplitting: false, minify: false });
  await b.close();
}

export async function build() {
  await rm(out, { recursive: true, force: true });
  await mkdir(out, { recursive: true });
  // The database driver is a native file, so it is copied and not bundled.
  const sqlite = dirname(createRequire(join(root, 'packages/engine/package.json')).resolve('better-sqlite3/package.json'));
  const target = join(out, 'node_modules/better-sqlite3');
  await Promise.all([
    fetchMeilisearch(),
    bundle('packages/mac/src/main.ts', 'main.js'), bundle('packages/mac/src/preload.ts', 'preload.cjs', 'cjs'),
    bundle('packages/mac/src/engine-process.ts', 'engine.js'), bundle('packages/mock-client/src/main.ts', 'mock.js'),
    vite({ root: join(root, 'packages/ui'), logLevel: 'warn', build: { outDir: join(out, 'ui'), emptyOutDir: true } }),
    writeFile(join(out, 'package.json'), JSON.stringify({ name: 'insight', productName: 'Insight', version: '0.1.0', type: 'module', main: 'main.js' })),
    cp(join(sqlite, 'lib'), join(target, 'lib'), { recursive: true }), cp(join(sqlite, 'package.json'), join(target, 'package.json')),
    cp(join(sqlite, 'LICENSE'), join(target, 'LICENSE')),
    cp(join(sqlite, `prebuilds/${process.platform}-${process.arch}.node`), join(target, `prebuilds/${process.platform}-${process.arch}.node`)),
  ]);
  return out;
}

if (import.meta.main) {
  const start = performance.now();
  await build();
  console.log(`Built in ${((performance.now() - start) / 1000).toFixed(1)} s`);
}
