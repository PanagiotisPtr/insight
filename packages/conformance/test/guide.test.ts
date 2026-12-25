import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { ClientNotifications, ClientRequests, HostNotifications, HostRequests } from '@insight/protocol';
import { readPatch } from '../src/index.ts';

const guide = readFileSync(new URL('../../../docs/client-guide.md', import.meta.url), 'utf8');
const requests: Record<string, { params: { parse(x: unknown): unknown }; result: { parse(x: unknown): unknown } }> = { ...HostRequests, ...ClientRequests };
const notifications: Record<string, { parse(x: unknown): unknown }> = { ...HostNotifications, ...ClientNotifications };
/** The part of the guide about one message. */
const section = (name: string) => guide.split(/^(?=#{2,3} )/m).find((s) => s.startsWith(`### ${name}\n`)) ?? '';
const examples = (text: string, kind: string) => [...text.matchAll(new RegExp('```json ' + kind + '[^\\n]*\\n([\\s\\S]*?)```', 'g'))].map((m) => JSON.parse(m[1]!) as never);

for (const [name, s] of Object.entries(requests)) test(`${name} is explained, with an example that is right`, () => {
  const asked = examples(section(name), 'request') as { method: string; params: unknown }[];
  const results = examples(section(name), 'result');
  expect(asked.length).toBeGreaterThan(0);
  expect(results.length).toBeGreaterThan(0);
  for (const a of asked) { expect(a.method).toBe(name); s.params.parse(a.params); }
  for (const r of results) s.result.parse(r);
});
for (const [name, s] of Object.entries(notifications)) test(`${name} is explained, with an example that is right`, () => {
  const sent = examples(section(name), 'notification') as { method: string; params: unknown }[];
  expect(sent.length).toBeGreaterThan(0);
  for (const a of sent) { expect(a.method).toBe(name); s.parse(a.params); }
});
test('every kind of change has an example, and the patch in the guide adds up', () => {
  for (const type of ['pullRequest.set', 'pullRequest.update', 'pullRequest.remove', 'thread.set', 'thread.remove', 'annotations.set', 'walkthrough.set', 'activity.add']) expect(section('sync/push')).toContain(`"type": "${type}"`);
  const [r] = examples(section('revision/files'), 'result') as { files: never[] }[];
  for (const f of r!.files) expect(readPatch(f).error).toBeNull();
});
test('the schema file is up to date', async () => {
  const before = readFileSync(new URL('../../../docs/protocol.schema.json', import.meta.url), 'utf8');
  await import('../../protocol/src/export-schema.ts');
  expect(readFileSync(new URL('../../../docs/protocol.schema.json', import.meta.url), 'utf8')).toBe(before);
});
test('links inside the guide work', () => {
  const ids = new Set([...guide.matchAll(/^#+ (.+)$/gm)].map((m) => m[1]!.toLowerCase().replace(/[^\w\- ]/g, '').replace(/ /g, '-')));
  for (const m of guide.matchAll(/\]\(#([^)]+)\)/g)) expect(ids).toContain(m[1]);
});
