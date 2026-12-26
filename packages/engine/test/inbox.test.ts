import { afterEach, expect, test } from 'vitest';
import type { ChangeInput } from '@insight/protocol';
import type { SortKey } from '../src/api-types.ts';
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
    for (const view of ['review', 'waiting', 'merged'] as const) out[view] = (await k.call('inbox', { view, limit: 100 })).rows.map((r) => r.id);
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
  expect(await i.views()).toEqual({ review: ['me', 'team'], waiting: [], merged: [] });
  expect(i.row('me')).toMatchObject({ reason: 'Security owner', snippet: 'Touches auth', unread: true });
  expect(i.row('team')).toMatchObject({ reason: 'Review requested' });
});

test.each([['approve', 'You approved', 'approved'], ['requestChanges', 'Changes requested', 'asked for changes'], ['comment', 'You commented', 'commented']] as const)('after I %s it waits, and new code brings it back', async (decision, did, since) => {
  const i = await inbox(pull('p', { reviews: [review(decision, 5, 'r1', 'My summary')] }));
  expect((await i.views()).waiting).toEqual(['p']);
  expect(i.row('p')).toMatchObject({ reason: did, snippet: 'My summary', unread: false });
  await i.push(pull('p', { revision: 'r2', reviews: [review(decision, 5)] }));
  expect((await i.views()).review).toEqual(['p']);
  expect(i.row('p')).toMatchObject({ reason: 'New revision', snippet: `New changes since you ${since}`, unread: true });
});

test('my newest review counts, whatever order the client sends them in', async () => {
  const i = await inbox(pull('p', { revision: 'r2', reviews: [review('approve', 9, 'r2'), review('comment', 1, 'r1')] }));
  expect((await i.views()).waiting).toEqual(['p']);
});

test('a mention or a reply brings it to me until I answer, and says so', async () => {
  const i = await inbox(pull('p'), thread('t', 'p', [[mina, 3, 'What do **you** think, @Sam Rivera?']]));
  expect(await i.views()).toEqual({ review: ['p'], waiting: [], merged: [] });
  expect(i.row('p')).toMatchObject({ reason: 'Mentioned you', snippet: '“What do you think, @Sam Rivera?”', unread: true });
  await i.push(thread('t', 'p', [[mina, 3, '@sam?'], [sam, 4, 'Fine.', 0]]));
  expect(await i.views()).toEqual({ review: [], waiting: [], merged: [] });
  await i.push(thread('t', 'p', [[mina, 3, '@sam?'], [sam, 4, 'Fine.', 0], [mina, 5, 'Thanks', 1]]));
  expect((await i.views()).review).toEqual(['p']);
  expect(i.row('p').reason).toBe('Replied to you');
});

test('a reply to me after my review is new, and it keeps waiting for the author', async () => {
  const i = await inbox(pull('p', { reviews: [review('comment', 5)] }), thread('t', 'p', [[sam, 5, 'Why?']]));
  expect(i.row('p')).toMatchObject({ reason: 'You commented', unread: false });
  await i.push(thread('t', 'p', [[sam, 5, 'Why?'], [mina, 7, 'Because.', 0]]));
  expect(await i.views()).toEqual({ review: [], waiting: ['p'], merged: [] });
  expect(i.row('p')).toMatchObject({ reason: 'Replied to you', status: 'waiting', unread: true });
});

test('a name inside another name is not a mention', async () => {
  const i = await inbox(pull('p'), thread('t', 'p', [[mina, 3, 'Ask @samantha or mail x@sam.example']]));
  expect((await i.views()).review).toEqual([]);
});

test('my own comments never notify me', async () => {
  const i = await inbox(pull('p'), thread('t', 'p', [[sam, 3, 'Note to self, @sam'], [sam, 4, 'And again', 0]]));
  expect((await i.views()).review).toEqual([]);
});

test('a review on the newest revision waits for the author, also while the request is still there', async () => {
  const asked = { reviewRequests: [{ person: 'sam' }] };
  const i = await inbox(pull('p', { ...asked, reviews: [review('comment', 5)] }));
  expect(await i.views()).toEqual({ review: [], waiting: ['p'], merged: [] });
  await i.push(pull('p', { ...asked, revision: 'r2', reviews: [review('comment', 5)] }));
  expect(await i.views()).toEqual({ review: ['p'], waiting: [], merged: [] });
  await i.push(pull('p', { ...asked, revision: 'r2', reviews: [review('comment', 5), review('approve', 9, 'r2')] }));
  expect(await i.views()).toEqual({ review: [], waiting: ['p'], merged: [] });
  await i.push(pull('p', { ...asked, revision: 'r2', state: 'merged', closedBy: mina, reviews: [review('approve', 9, 'r2')] }));
  expect(await i.views()).toEqual({ review: [], waiting: [], merged: ['p'] });
});

test('merged ones show only when I was part of them, and closed ones not at all', async () => {
  const merged = { state: 'merged', closedBy: mina } as const;
  const i = await inbox(
    pull('mine', { ...merged, reviews: [review('approve', 1)] }), pull('asked', { ...merged, reviewRequests: [{ person: 'sam' }] }),
    pull('closed', { state: 'closed', reviewRequests: [{ person: 'sam' }] }),
    pull('stranger', merged), pull('talked', merged), thread('t', 'talked', [[mina, 3, '@sam?']]),
  );
  const v = await i.views();
  expect(v.merged!.sort()).toEqual(['asked', 'mine', 'talked']);
  expect([v.review, v.waiting]).toEqual([[], []]);
  expect(i.row('mine')).toMatchObject({ reason: 'You approved', snippet: 'Merged by Mina Okafor', unread: false });
  expect(i.row('asked')).toMatchObject({ reason: 'You did not review' });
  expect(i.row('closed')).toMatchObject({ status: 'closed' });
  expect(i.row('talked').reason).toBe('');
  const found = await i.k.call('inbox', { filter: { chips: [{ key: 'status', value: 'Closed' }], text: '' }, limit: 10 });
  expect(found.rows.map((r) => r.id)).toEqual(['closed']);
});

test('every column sorts both ways, and equal rows go by time', async () => {
  const asked = { reviewRequests: [{ person: 'sam' }] };
  const n = (login: string, name: string) => ({ id: login, name });
  const i = await inbox(
    pull('a', { ...asked, title: 'beta', author: n('z', 'zoe'), additions: 5, deletions: 5, checks: { passed: 3, failed: 0, total: 3 }, approvals: { needed: 2 }, reviews: [{ ...review('approve', 1), person: mina }], updatedAt: at(1) }),
    pull('b', { ...asked, title: 'Alpha', author: n('a', 'Adam'), additions: 100, deletions: 0, checks: { passed: 1, failed: 1, total: 3 }, approvals: { needed: 1 }, updatedAt: at(2) }),
    pull('c', { ...asked, title: 'gamma', author: n('a', 'Adam'), additions: 0, deletions: 1, checks: { passed: 1, failed: 0, total: 3 }, approvals: { needed: 2 }, updatedAt: at(3) }),
  );
  const by = async (key: SortKey, down = false) => (await i.k.call('inbox', { view: 'review', limit: 10, sort: { by: key, down } })).rows.map((r) => r.id).join('');
  expect([await by('title'), await by('title', true)]).toEqual(['bac', 'cab']);
  expect([await by('author'), await by('author', true)]).toEqual(['cba', 'acb']);
  expect([await by('changes'), await by('changes', true)]).toEqual(['cab', 'bac']);
  expect([await by('checks'), await by('checks', true)]).toEqual(['bca', 'acb']);
  expect([await by('approvals'), await by('approvals', true)]).toEqual(['cba', 'acb']);
  expect([await by('updated'), await by('updated', true)]).toEqual(['abc', 'cba']);
  expect((await i.k.call('inbox', { view: 'review', limit: 1, sort: { by: 'title', down: false } })).rows.map((r) => r.id)).toEqual(['b']);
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
