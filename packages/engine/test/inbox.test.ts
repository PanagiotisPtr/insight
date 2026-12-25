import { afterEach, expect, test } from 'vitest';
import type { ChangeInput } from '@insight/protocol';
import { at, cleanUp, fakeClient, kit, mina, pull, sam, thread } from './helpers.ts';

afterEach(cleanUp);

async function inbox(...changes: ChangeInput[]) {
  const k = kit();
  const c = fakeClient(k);
  const s = await c.ready;
  let n = 0;
  await s.push({ cursor: `c${++n}`, changes, snapshotComplete: true });
  const views = async () => {
    const out: Record<string, string[]> = {};
    for (const view of ['review', 'mentions', 'waiting', 'done'] as const) out[view] = (await k.call('inbox', { view, limit: 100 })).rows.map((r) => r.id);
    return out;
  };
  const row = (id: string) => k.engine.store.rows([id])[0]!;
  return { k, views, row, push: (...cs: ChangeInput[]) => s.push({ cursor: `c${++n}`, changes: cs }) };
}
const review = (decision: 'approve' | 'requestChanges' | 'comment', minute: number, revision = 'r1', summary = '') => ({ person: sam, decision, revision, summary, at: at(minute) });

test('a request to me or my team needs my review, and nothing else does', async () => {
  const i = await inbox(
    pull('me', { reviewRequests: [{ person: 'sam', label: 'Security owner', reason: 'Touches auth' }] }),
    pull('team', { reviewRequests: [{ team: 'Delivery' }] }),
    pull('other', { reviewRequests: [{ person: 'jonas' }, { team: 'Docs' }] }),
    pull('nobody'),
  );
  expect(await i.views()).toEqual({ review: ['me', 'team'], mentions: [], waiting: [], done: [] });
  expect(i.row('me')).toMatchObject({ reason: 'Security owner', snippet: 'Touches auth', unread: true });
  expect(i.row('team')).toMatchObject({ reason: 'Review requested' });
});

test.each([['approve', 'approved'], ['requestChanges', 'asked for changes'], ['comment', 'commented']] as const)('after I %s it waits, and new code brings it back', async (decision, verb) => {
  const i = await inbox(pull('p', { reviews: [review(decision, 5, 'r1', 'My summary')] }));
  expect((await i.views()).waiting).toEqual(['p']);
  expect(i.row('p')).toMatchObject({ reason: 'Waiting on author', snippet: 'My summary', unread: false });
  await i.push(pull('p', { revision: 'r2', reviews: [review(decision, 5)] }));
  expect((await i.views()).review).toEqual(['p']);
  expect(i.row('p')).toMatchObject({ reason: decision === 'approve' ? 'Changed since you approved' : 'Changed since review', snippet: `New changes since you ${verb}`, unread: true });
});

test('my newest review counts, whatever order the client sends them in', async () => {
  const i = await inbox(pull('p', { revision: 'r2', reviews: [review('approve', 9, 'r2'), review('comment', 1, 'r1')] }));
  expect((await i.views()).waiting).toEqual(['p']);
});

test('mentions and replies show until I answer', async () => {
  const i = await inbox(pull('p'), thread('t', 'p', [[mina, 3, 'What do **you** think, @Sam Rivera?']]));
  expect(await i.views()).toMatchObject({ mentions: ['p'], review: [] });
  expect(i.row('p')).toMatchObject({ reason: 'Mentioned', snippet: '“What do you think, @Sam Rivera?”', unread: true });
  await i.push(thread('t', 'p', [[mina, 3, '@sam?'], [sam, 4, 'Fine.', 0]]));
  expect((await i.views()).mentions).toEqual([]);
  await i.push(thread('t', 'p', [[mina, 3, '@sam?'], [sam, 4, 'Fine.', 0], [mina, 5, 'Thanks', 1]]));
  expect((await i.views()).mentions).toEqual(['p']);
  expect(i.row('p').reason).toBe('Replied to you');
});

test('a name inside another name is not a mention', async () => {
  const i = await inbox(pull('p'), thread('t', 'p', [[mina, 3, 'Ask @samantha or mail x@sam.example']]));
  expect((await i.views()).mentions).toEqual([]);
});

test('my own comments never notify me', async () => {
  const i = await inbox(pull('p'), thread('t', 'p', [[sam, 3, 'Note to self, @sam'], [sam, 4, 'And again', 0]]));
  expect((await i.views()).mentions).toEqual([]);
});

test('done stays done until something new asks for me', async () => {
  const asked = { reviewRequests: [{ person: 'sam' }] };
  const i = await inbox(pull('p', asked));
  await i.k.call('setDone', { id: 'p', done: true });
  expect(await i.views()).toMatchObject({ review: [], done: ['p'] });
  await i.push(pull('p', { ...asked, title: 'Better title', checks: { passed: 0, failed: 1, total: 1 }, updatedAt: at(9) }));
  expect((await i.views()).done).toEqual(['p']);
  await i.push(pull('p', { ...asked, revision: 'r2' }));
  expect(await i.views()).toMatchObject({ review: ['p'], done: [] });
  expect(i.row('p').unread).toBe(true);
  await i.k.call('setDone', { id: 'p', done: true });
  await i.push(thread('t', 'p', [[mina, 20, '@sam ping']]));
  expect(await i.views()).toMatchObject({ review: ['p'], mentions: ['p'], done: [] });
  await i.k.call('setDone', { id: 'p', done: true });
  await i.k.call('setDone', { id: 'p', done: false });
  expect((await i.views()).review).toEqual(['p']);
});

test('closed pull requests go to Done only when I was involved', async () => {
  const closed = { state: 'merged', closedBy: mina } as const;
  const i = await inbox(
    pull('mine', { ...closed, reviews: [review('approve', 1)] }), pull('asked', { state: 'closed', reviewRequests: [{ person: 'sam' }] }),
    pull('stranger', closed), pull('talked', closed), thread('t', 'talked', [[mina, 3, '@sam?']]),
  );
  const v = await i.views();
  expect(v.done!.sort()).toEqual(['asked', 'mine', 'talked']);
  expect(v.mentions).toEqual([]);
  expect(i.row('mine')).toMatchObject({ reason: 'Approved', snippet: 'Merged by Mina Okafor' });
  expect(i.row('asked')).toMatchObject({ reason: 'Closed', snippet: 'Closed' });
});

test('opening marks as read, and only news makes it unread', async () => {
  const asked = { reviewRequests: [{ person: 'sam' }] };
  const i = await inbox(pull('p', asked));
  await i.k.call('seen', { id: 'p' });
  expect(i.row('p').unread).toBe(false);
  await i.push(pull('p', { ...asked, title: 'Other' }));
  expect(i.row('p').unread).toBe(false);
  await i.push(pull('p', { ...asked, revision: 'r2' }));
  expect(i.row('p').unread).toBe(true);
  expect((await i.k.call('boot')).views[0]).toEqual({ id: 'review', count: 1, unread: 1 });
});

test('newest first, and the limit does not change the total', async () => {
  const asked = { reviewRequests: [{ person: 'sam' }] };
  const i = await inbox(pull('old', { ...asked, updatedAt: at(1) }), pull('new', { ...asked, updatedAt: at(3) }), pull('mid', { ...asked, updatedAt: at(2) }));
  const page = await i.k.call('inbox', { view: 'review', limit: 2 });
  expect(page.rows.map((r) => r.id)).toEqual(['new', 'mid']);
  expect(page.total).toBe(3);
});

test('filters match any value of one key and every key', async () => {
  const i = await inbox(
    pull('a', { packages: ['x', 'y'], repo: 'r1' }), pull('b', { packages: ['y'], repo: 'r2' }), pull('c', { packages: ['z'], repo: 'r1' }),
  );
  const ids = async (...chips: [string, string][]) => (await i.k.call('inbox', { filter: { chips: chips.map(([key, value]) => ({ key, value })), text: '' }, limit: 10 })).rows.map((r) => r.id).sort();
  expect(await ids(['package', 'x'], ['package', 'z'])).toEqual(['a', 'c']);
  expect(await ids(['package', 'y'], ['repo', 'r2'])).toEqual(['b']);
  expect(await ids(['package', "' OR 1=1 --"])).toEqual([]);
});
