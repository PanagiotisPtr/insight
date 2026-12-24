import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { MIGRATIONS, openDb } from '../src/db.ts';
import { cleanUp, fakeClient, kit, pull, tempDir } from './helpers.ts';

afterEach(cleanUp);
const v1 = 'CREATE TABLE notes (id INTEGER PRIMARY KEY, text TEXT)';
const v2 = `ALTER TABLE notes ADD COLUMN stars INTEGER NOT NULL DEFAULT 3`;

test('an upgrade keeps what was there', () => {
  const file = join(tempDir(), 'a.db');
  const old = openDb(file, [v1]);
  old.run('INSERT INTO notes (text) VALUES (?)', 'kept');
  old.close();
  const next = openDb(file, [v1, v2]);
  expect(next.get('SELECT text, stars FROM notes')).toEqual({ text: 'kept', stars: 3 });
  next.close();
  const again = openDb(file, [v1, v2]);
  expect(again.all('SELECT * FROM notes')).toHaveLength(1);
  again.close();
});

test('an upgrade that fails halfway changes nothing', () => {
  const file = join(tempDir(), 'a.db');
  openDb(file, [v1]).close();
  expect(() => openDb(file, [v1, `INSERT INTO notes (text) VALUES ('half'); SELECT broken(`])).toThrow();
  const db = openDb(file, [v1]);
  expect(db.all('SELECT * FROM notes')).toEqual([]);
  db.close();
});

test('a database from a newer Insight is refused, not damaged', () => {
  const file = join(tempDir(), 'a.db');
  openDb(file, [v1, v2]).close();
  expect(() => openDb(file, [v1])).toThrow(/newer version/);
  openDb(file, [v1, v2]).close();
});

test('the real migrations open', () => {
  const file = join(tempDir(), 'a.db');
  openDb(file).close();
  openDb(file).close();
});

test('an upgrade of a real database keeps drafts and saved views', async () => {
  const k = kit();
  const c = await fakeClient(k).ready;
  await c.push({ cursor: 'a', snapshotComplete: true, changes: [pull('p')] });
  await k.call('addDraft', { id: 'p', draft: { type: 'comment', path: 'a.ts', side: 'new', line: 1, body: 'Keep me' } });
  await k.call('addView', { name: 'Mine', filter: { chips: [{ key: 'author', value: 'Mina Okafor' }], text: '' } });
  await k.close();
  const file = join(k.dir, 'insight.db');
  // There is only one version so far, so this stands in for the next one.
  const next = openDb(file, [...MIGRATIONS, 'ALTER TABLE drafts ADD COLUMN later TEXT']);
  expect(next.all('SELECT data FROM drafts')).toMatchObject([{ data: expect.stringContaining('Keep me') }]);
  expect(next.all('SELECT name FROM views')).toEqual([{ name: 'Mine' }]);
  next.close();
});
