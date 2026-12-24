import { afterEach, expect, test } from 'vitest';
import type { HostParams } from '@insight/protocol';
import { cleanUp, fakeClient, kit, pull, until } from './helpers.ts';

afterEach(cleanUp);
type Send = HostParams<'ai/send'>;

async function chat(answer: (p: Send, say: (t: string) => void, signal: AbortSignal) => Promise<string>) {
  const k = kit();
  const seen: Send[] = [];
  const c = fakeClient(k, {
    'ai/send': async (p, signal) => { seen.push(p); return { text: await answer(p, (t) => session.progress(p.progressToken, t), signal), references: [{ path: 'a.ts', line: 3 }] }; },
  });
  const session = await c.ready;
  await session.push({ cursor: 'a', snapshotComplete: true, changes: [pull('p')] });
  return { k, c, seen, messages: async () => (await k.call('pull', { id: 'p' })).messages };
}
const forever = (signal: AbortSignal) => new Promise<never>((_, no) => signal.addEventListener('abort', () => no(new Error('stopped'))));

test('answers stream, finish and carry the conversation', async () => {
  let go = () => {};
  const t = await chat(async (_, say) => { say('Hel'); say('lo'); await new Promise<void>((r) => (go = r)); return 'Hello there'; });
  await t.k.call('ask', { id: 'p', text: 'Hi', context: { path: 'a.ts', line: 3, quote: 'why' } });
  await until('the stream', async () => (await t.messages())[1]?.text === 'Hello');
  expect((await t.messages())[1]!.state).toBe('streaming');
  await until('the event', () => t.k.events.some((e) => e.type === 'chat' && e.text === 'Hello'));
  go();
  await until('the end', async () => (await t.messages())[1]!.state === 'done');
  expect((await t.messages())[1]).toMatchObject({ text: 'Hello there', references: [{ path: 'a.ts', line: 3 }] });
  await t.k.call('ask', { id: 'p', text: 'More' });
  await until('the second question', () => t.seen.length === 2);
  expect(t.seen[0]!.context).toMatchObject({ pullRequest: 'p', revision: 'r1', quote: 'why' });
  expect(t.seen[1]!.messages.map((m) => m.text)).toEqual(['Hi', 'Hello there', 'More']);
  go();
});

test('threads under a note are separate conversations', async () => {
  const t = await chat(async () => 'ok');
  await t.k.call('ask', { id: 'p', text: 'A' });
  await t.k.call('ask', { id: 'p', conversation: 'note ai x', text: 'B' });
  await until('both', () => t.seen.length === 2);
  expect(t.seen[1]!.messages.map((m) => m.text)).toEqual(['B']);
});

test('stop cancels at the client and keeps what arrived, and asking again starts over', async () => {
  let cancelled = false, block = true;
  const t = await chat(async (_, say, signal) => { say('Part'); if (!block) return 'Whole'; signal.addEventListener('abort', () => { cancelled = true; }); return forever(signal); });
  await t.k.call('ask', { id: 'p', text: 'Hi' });
  const m = await until('the stream', async () => (await t.messages()).find((x) => x.text === 'Part'));
  await t.k.call('stopAnswer', { messageId: m.id });
  await until('stopped', async () => (await t.messages())[1]!.state === 'stopped');
  expect((await t.messages())[1]!.text).toBe('Part');
  await until('the client heard', () => cancelled);
  block = false;
  await t.k.call('askAgain', { id: 'p', messageId: m.id });
  await until('the answer', async () => (await t.messages())[1]!.state === 'done');
  expect(await t.messages()).toMatchObject([{ text: 'Hi' }, { text: 'Whole' }]);
});

test('a lost client marks the answer failed, and a crash marks it stopped', async () => {
  const t = await chat(async (_, say, signal) => { say('Part'); return forever(signal); });
  await t.k.call('ask', { id: 'p', text: 'Hi' });
  await until('the stream', async () => (await t.messages())[1]?.text === 'Part');
  t.c.drop();
  await until('failed', async () => (await t.messages())[1]!.state === 'failed');
  t.k.engine.store.saveMessage('p', { ...(await t.messages())[1]!, id: 'z', state: 'streaming' });
  await t.k.close();
  const again = kit({ dir: t.k.dir });
  expect((await again.call('pull', { id: 'p' })).messages.at(-1)!.state).toBe('stopped');
});

test('a walkthrough generates, shows as busy, and says when it cannot', async () => {
  const k = kit();
  let go = () => {};
  const c = fakeClient(k, { 'walkthrough/generate': async () => { await new Promise<void>((r) => (go = r)); return { markdown: '# Hi' }; } });
  await (await c.ready).push({ cursor: 'a', snapshotComplete: true, changes: [pull('p'), pull('no', { walkthroughs: false, repo: 'acme/docs' })] });
  await k.call('generateWalkthrough', { id: 'no' });
  await until('the notice', () => k.notices.some((n) => n.title === 'Not supported' && n.text === 'Walkthroughs aren’t available for acme/docs.'));
  await k.call('generateWalkthrough', { id: 'p' });
  expect((await k.call('pull', { id: 'p' })).row.walkthrough).toBe('busy');
  await until('the request', () => { go(); return k.notices.some((n) => n.title === 'Walkthrough ready'); });
  expect(await k.call('pull', { id: 'p' })).toMatchObject({ row: { walkthrough: 'ready' }, walkthrough: { markdown: '# Hi', stale: false } });
});

test('hover is cancelled when the pointer moves on', async () => {
  const k = kit();
  let cancelled = false;
  const c = fakeClient(k, { 'hover/get': (_, signal) => { signal.addEventListener('abort', () => { cancelled = true; }); return forever(signal); } });
  await (await c.ready).push({ cursor: 'a', snapshotComplete: true, changes: [pull('p')] });
  const stop = new AbortController();
  const asked = k.engine.call('hover', { id: 'p', path: 'a', side: 'new', line: 1, column: 1, text: 'x' }, stop.signal);
  setTimeout(() => stop.abort(), 20);
  await expect(asked).rejects.toThrow(/Cancelled/);
  await until('the client heard', () => cancelled);
});

test('the window can only ask for what is on the list, with input that fits', async () => {
  const k = kit();
  await expect(k.engine.call('constructor', {})).rejects.toThrow('Unknown action.');
  await expect(k.engine.call('setSettings', { accent: 'pink' })).rejects.toThrow();
  await expect(k.engine.call('pull', { id: 'nope' })).rejects.toThrow(/not here any more/);
  await k.call('setSettings', { accent: 'mint', panels: { files: 'right', ai: 'hidden', threads: 'right', activity: 'bottom' } });
  await k.close();
  const again = kit({ dir: k.dir });
  expect((await again.call('boot')).settings).toMatchObject({ accent: 'mint', codeSize: 'medium', panels: { files: 'right' } });
  await again.call('resetSettings');
  expect((await again.call('boot')).settings.accent).toBe('blue');
});
