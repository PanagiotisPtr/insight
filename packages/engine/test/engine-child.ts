// Insight without its window, in a process of its own, so that a test can kill it.
import { join } from 'node:path';
import { createEngine } from '../src/engine.ts';

process.stdout.on('error', () => process.exit());
const [dir, client] = process.argv.slice(2) as [string, string];
const engine = createEngine({ dbFile: join(dir, 'insight.db') });
engine.host.launch({ file: process.execPath, args: [client] });
setInterval(() => {
  if (engine.host.connection.state === 'ok' && !engine.host.connection.syncing) process.stdout.write(`${engine.store.cursor()}\n`);
}, 20);
