// Builds the app and opens it. "--demo" skips the first screen.
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import electron from 'electron';
import { build } from './build.ts';

const out = await build();
const child = spawn(electron as unknown as string, [out, ...process.argv.slice(2)], {
  stdio: 'inherit',
  // Working on Insight must not touch the data of the Insight you use.
  env: { INSIGHT_DATA: join(out, '../../.data/dev'), INSIGHT_LOG: '1', ...process.env },
});
child.on('exit', (code) => process.exit(code ?? 0));
