import { afterEach, expect, test } from 'vitest';
import type { HostParams } from '@insight/protocol';
import { cleanUp, fakeClient, kit, pull, until } from './helpers.ts';

afterEach(cleanUp);
type Send = HostParams<'ai/send'>;

async function chat(answer: (p: Send, say: (t: string) => void, signal: AbortSignal, think: (t?: string) => void) => Promise<string>, options: Parameters<typeof kit>[0] = {}) {
  const k = kit(options);
  const seen: Send[] = [];
  const c = fakeClient(k, {
    'ai/send': async (p, signal) => { seen.push(p); return { text: await answer(p, (t) => session.write(p.progressToken, t), signal, (t) => session.think(p.progressToken, t)), references: [{ path: 'a.ts', line: 3 }] }; },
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
  await until('the event', () => t.k.events.some((e) => e.type === 'answer' && e.from === 0 && e.add === 'Hello' && e.live.phase === 'writing'));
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

test('a lost client and a crash both mark the answer failed, and keep its words', async () => {
  const t = await chat(async (_, say, signal) => { say('Part'); return forever(signal); });
  await t.k.call('ask', { id: 'p', text: 'Hi' });
  await until('the stream', async () => (await t.messages())[1]?.text === 'Part');
  t.c.drop();
  await until('failed', async () => (await t.messages())[1]!.state === 'failed');
  t.k.engine.store.saveMessage('p', { ...(await t.messages())[1]!, id: 'z', state: 'streaming' });
  await t.k.close();
  const again = kit({ dir: t.k.dir });
  expect((await again.call('pull', { id: 'p' })).messages.at(-1)).toMatchObject({ state: 'failed', text: 'Part' });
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

test('it says whether it waits, thinks or writes, and only new words travel', async () => {
  const steps: (() => void)[] = [];
  const step = () => new Promise<void>((r) => steps.push(r));
  const t = await chat(async (_, say, __, think) => { await step(); think(); await step(); think('Reading a.ts'); await step(); say('One '); await step(); say('two'); think('Looking'); await step(); return 'One two three'; });
  const live = async () => (await t.messages())[1]!;
  const next = async (n: number) => { await until(`step ${n}`, () => steps.length === n); steps[n - 1]!(); };
  await t.k.call('ask', { id: 'p', text: 'Hi' });
  expect((await live()).live).toMatchObject({ phase: 'waiting', status: '' });
  await next(1); await until('thinking', async () => (await live()).live?.phase === 'thinking');
  await next(2); await until('a status', async () => (await live()).live?.status === 'Reading a.ts');
  await next(3); await until('words', async () => (await live()).text === 'One ');
  expect((await live()).live).toMatchObject({ phase: 'writing', status: '' });
  await new Promise((r) => setTimeout(r, 40));
  await next(4); await until('a status between the words', async () => (await live()).live?.status === 'Looking');
  expect((await live()).text).toBe('One two');
  await until('the events', () => t.k.events.flatMap((e) => (e.type === 'answer' && e.add ? [[e.from, e.add]] : [])).length === 2);
  expect(t.k.events.flatMap((e) => (e.type === 'answer' && e.add ? [[e.from, e.add]] : []))).toEqual([[0, 'One '], [4, 'two']]);
  await next(5); await until('the end', async () => (await live()).state === 'done');
  expect(await live()).toMatchObject({ text: 'One two three' });
  expect((await live()).live).toBeUndefined();
});

test('only silence ends an answer, however long it takes', async () => {
  const t = await chat(async (p, say, signal, think) => {
    if (p.messages.at(-1)!.text === 'Silent') { say('Half'); return forever(signal); }
    for (let i = 0; i < 12; i++) { await new Promise((r) => setTimeout(r, 40)); think('Still here'); }
    return 'Done';
  }, { silence: 200 });
  await t.k.call('ask', { id: 'p', text: 'Slow' });
  await until('the slow answer', async () => (await t.messages())[1]!.state === 'done');
  await t.k.call('ask', { id: 'p', text: 'Silent' });
  await until('the end', async () => (await t.messages())[3]!.state === 'failed');
  expect((await t.messages())[3]!.text).toBe('Half');
});

test('late pieces of a stopped answer do not get into the next one', async () => {
  let late = () => {}, n = 0;
  const t = await chat(async (_, say, signal) => { if (++n === 1) { late = () => say('LATE'); say('Old'); return forever(signal); } say('New'); return forever(signal); });
  await t.k.call('ask', { id: 'p', text: 'Hi' });
  const m = await until('the stream', async () => (await t.messages()).find((x) => x.text === 'Old'));
  await t.k.call('stopAnswer', { messageId: m.id });
  await until('stopped', async () => (await t.messages())[1]!.state === 'stopped');
  await t.k.call('askAgain', { id: 'p', messageId: m.id });
  await until('the next one', async () => (await t.messages())[1]!.text === 'New');
  late();
  await new Promise((r) => setTimeout(r, 50));
  expect((await t.messages())[1]!.text).toBe('New');
});

test('words that arrived are stored while the answer is still being written', async () => {
  const t = await chat(async (_, say, signal) => { say('Kept'); return forever(signal); });
  await t.k.call('ask', { id: 'p', text: 'Hi' });
  await until('the database', () => t.k.engine.store.messages('p')[1]?.text === 'Kept', 3000);
  expect(t.k.engine.store.messages('p')[1]!.state).toBe('streaming');
});

test('a walkthrough streams, stops, and never replaces a finished one with half of one', async () => {
  const k = kit();
  let how: 'whole' | 'half' | 'fail' = 'half';
  const c = fakeClient(k, { 'walkthrough/generate': async ({ progressToken }, signal) => {
    session.think(progressToken, 'Reading');
    session.write(progressToken, '# Ha');
    if (how === 'fail') throw new Error('No luck');
    return how === 'whole' ? { markdown: '# Hall' } : forever(signal);
  } });
  const session = await c.ready;
  await session.push({ cursor: 'a', snapshotComplete: true, changes: [pull('p')] });
  const now = () => k.call('pull', { id: 'p' });
  await k.call('generateWalkthrough', { id: 'p' });
  await until('words', async () => (await now()).attempt?.markdown === '# Ha');
  expect((await now()).attempt).toMatchObject({ state: 'streaming', live: { phase: 'writing' } });
  await k.call('stopWalkthrough', { id: 'p' });
  await until('the stop', async () => (await now()).attempt?.state === 'stopped');
  expect(await now()).toMatchObject({ walkthrough: null, attempt: { markdown: '# Ha' }, row: { walkthrough: 'none' } });
  how = 'whole';
  await k.call('generateWalkthrough', { id: 'p' });
  await until('all of it', async () => (await now()).walkthrough?.markdown === '# Hall');
  expect((await now()).attempt).toBeNull();
  how = 'fail';
  await k.call('generateWalkthrough', { id: 'p' });
  await until('the failure', async () => (await now()).attempt?.state === 'failed');
  expect(await now()).toMatchObject({ walkthrough: { markdown: '# Hall' }, attempt: { markdown: '# Ha' } });
  await until('the notice', () => k.notices.some((n) => n.title === 'No walkthrough' && n.text.includes('No luck')));
  await k.call('dropAttempt', { id: 'p' });
  expect((await now()).attempt).toBeNull();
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
