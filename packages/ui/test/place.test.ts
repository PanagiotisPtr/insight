import { expect, test } from 'vitest';
import type { PullDetail } from '@insight/engine';
import { linesOf } from '../src/review/lines.ts';
import { placeNotes } from '../src/review/place.ts';

const patches: Record<string, string> = { a: '@@ -1,2 +1,2 @@\n one\n-two\n+TWO\n', b: '@@ -9,1 +9,2 @@\n nine\n+ten\n' };
const linesFor = (p: string) => linesOf(patches[p] ?? '');
const thread = (id: string, path: string, line: number | null, side = 'new') => ({ id, path, side, line, resolved: false, comments: [] });
const detail = (over: object) => ({ threads: [], annotations: [], drafts: [], ...over }) as unknown as PullDetail;
const place = (d: PullDetail, over: object = {}) => placeNotes({ detail: d, unresolved: false, unfolded: new Set(), hidden: [], linesFor, whole: null, compared: false, stale: false, ...over });

test('puts notes at their lines in every file, and keeps the rest above the code', () => {
  const out = place(detail({
    threads: [thread('t1', 'a', 2), thread('t2', 'a', 2, 'old'), thread('t3', 'b', 40), thread('t4', 'b', null)],
    annotations: [{ id: 'x', source: 's', path: 'b', side: 'new', startLine: 9, endLine: 10 }, { id: 'y', source: 'off', path: 'a', side: 'new', startLine: 1, endLine: 1 }],
  }), { hidden: ['off'] });
  expect(out.get('a')!.spots).toEqual([{ side: 'new', line: 2 }, { side: 'old', line: 2 }]);
  expect(out.get('b')!.spots).toEqual([{ side: 'new', line: 10 }]);
  expect(out.get('b')!.outside.map((e) => e.spot.line)).toEqual([0, 40]);
});

test('a comparison leaves out what is not in it', () => {
  const out = place(detail({ threads: [thread('t1', 'b', 40)] }), { compared: true });
  expect(out.get('b')).toMatchObject({ outside: [], spots: [] });
});

test('a draft that moved ahead stays at the old code until that is replaced', () => {
  const draft = { id: 'd', type: 'comment', path: 'a', side: 'new', line: 7, lineText: 'TWO', body: 'x' };
  expect(place(detail({ drafts: [draft] }), { stale: true }).get('a')!.spots).toEqual([{ side: 'new', line: 2 }]);
  expect(place(detail({ drafts: [draft] })).get('a')!.outside).toHaveLength(1);
});
