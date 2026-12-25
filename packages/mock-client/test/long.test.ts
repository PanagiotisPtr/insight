import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { Director } from '../src/director.ts';
import { World } from '../src/world.ts';

test('a demo that runs for hours keeps its data small and can still start again', () => {
  const dir = mkdtempSync(join(tmpdir(), 'insight-long-'));
  try {
    const file = join(dir, 'world.ndjson');
    const world = new World(file, 40), director = new Director(world);
    // As many of each as eight hours of the long run send.
    const grew: number[] = [];
    for (let half = 0; half < 2; half++) {
      const from = world.seq && statSync(file).size;
      for (let n = 0; n < 1250; n++) { director.push(); director.reply(); }
      grew.push(statSync(file).size - from);
    }
    // The second half may not cost more than the first.
    expect(grew[1]).toBeLessThan(grew[0]! * 1.2);
    expect(statSync(file).size).toBeLessThan(100e6);
    const again = new World(file, 40);
    expect(again.cursor).toBe(world.cursor);
    expect(again.threads).toEqual(world.threads);
    const relay = again.pulls.get('acme/relay#482')!;
    const code = again.files(relay.id, relay.revision);
    if (!code || code === 'huge') throw new Error('No code');
    expect(code.find((f) => f.path.endsWith('retry.ts'))!.new!.match(/Reworded in/g)).toHaveLength(1);
    for (const t of again.threads.values()) for (const c of t.comments) if (c.parentId) expect(t.comments.some((x) => x.id === c.parentId)).toBe(true);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
