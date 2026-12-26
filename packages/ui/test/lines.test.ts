import { expect, test } from 'vitest';
import { countIn, findInLine, hasSpot, linesOf, Matches, oldText, sameRemoved, spotOf, wholePatch } from '../src/review/lines.ts';

const patch = '@@ -1,4 +1,5 @@ function header()\n const a = 1;\n-+plus and - minus\n+İstanbul aa AAA\n+\n const b = a;\n tail a\n\\ No newline at end of file\n';
const lines = linesOf(patch);

test('finds the same places in a file, in a line and in a raw patch', () => {
  for (const [q, exact] of [['a', false], ['A', true], ['aa', false], ['const', false], ['+', false], ['-', true], ['function', false], [' ', false], ['zz', false], ['newline', false]] as const) {
    const slow = lines.flatMap((l) => findInLine(l.text, q, exact).map(([start, end]) => ({ path: 'x', ...spotOf(l), start, end })));
    const m = new Matches('x', lines, q, exact);
    expect(Array.from({ length: m.length }, (_, i) => m.get(i)), q).toEqual(slow);
    expect(countIn(patch, q, exact), q).toBe(slow.length);
  }
  expect(new Matches('x', lines, 'a', false).get(-1)).toBeUndefined();
  expect(new Matches('x', [], 'a', false).length).toBe(0);
});

test('knows which lines are there', () => {
  expect([1, 2, 5, 6, 0, 99].map((line) => hasSpot(lines, { side: 'new', line }))).toEqual([true, true, true, false, false, false]);
  expect([1, 2, 4, 5].map((line) => hasSpot(lines, { side: 'old', line }))).toEqual([true, true, true, false]);
  expect(hasSpot([], { side: 'new', line: 1 })).toBe(false);
});

// ---- Comparisons ----

const BASE = 'a\nb\n}\nc\nd\n}\ne\n';
/** From the target branch to the newest code: b is gone, d became D. */
const WHOLE = '@@ -1,7 +1,6 @@\n a\n-b\n }\n c\n-d\n+D\n }\n e\n';
/** From an earlier revision to the same newest code: that one still had b, and an extra line "x" with its own bracket. */
const PART = '@@ -1,9 +1,6 @@\n a\n-b\n }\n c\n D\n-x\n-}\n }\n e\n';
const NEW = 'a\n}\nc\nD\n}\ne\n';

test('the old text comes back from the new text and the patch', () => {
  expect(oldText(WHOLE, NEW)).toBe(BASE);
  expect(oldText(PART, NEW)).toBe('a\nb\n}\nc\nD\nx\n}\n}\ne\n');
  expect(oldText('@@ -2 +2 @@\n-two\n+2\n', 'one\n2\nthree\n')).toBe('one\ntwo\nthree\n');
  expect(oldText('@@ -1,2 +1,2 @@\n one\n-two\n\\ No newline at end of file\n+2\n', 'one\n2\n')).toBe('one\ntwo');
  expect(oldText('@@ -1,2 +1,2 @@\n one\n-two\n+2\n\\ No newline at end of file\n', 'one\n2')).toBe('one\ntwo\n');
  expect(oldText('@@ -1,2 +1 @@\n one\r\n-two\n', 'one\r\n')).toBe('one\r\ntwo\n');
});

test('a removed line is found in another change by its place, never by a lucky match', () => {
  const [part, whole] = [linesOf(PART), linesOf(WHOLE)];
  expect(sameRemoved(part, whole, 2)).toBe(2);
  expect(sameRemoved(whole, part, 2)).toBe(2);
  expect(sameRemoved(part, whole, 6), 'x was never in the target branch').toBeNull();
  expect(sameRemoved(part, whole, 7), 'neither was its bracket').toBeNull();
  expect(sameRemoved(whole, part, 5), 'd was gone already').toBeNull();
  expect(sameRemoved(part, whole, 1), 'an unchanged line').toBeNull();
  // The same text removed far apart.
  const near = linesOf('@@ -1,3 +1,2 @@\n a\n-}\n b\n@@ -90,3 +89,2 @@\n y\n-}\n z\n');
  const far = linesOf('@@ -190,3 +89,2 @@\n y\n-}\n z\n');
  expect(sameRemoved(near, far, 2)).toBeNull();
  expect(sameRemoved(near, far, 91)).toBe(191);
  // The second one of a block stays the second one.
  const two = linesOf('@@ -5,4 +5,2 @@\n a\n-}\n-}\n b\n');
  expect(sameRemoved(two, two, 7)).toBe(7);
});

test('a whole file is the same change with every line around it', () => {
  const part = '@@ -3,3 +3,4 @@\n c\n-d\n+D\n+D2\n e\n';
  const after = 'a\nb\nc\nD\nD2\ne\nf\n';
  const all = linesOf(wholePatch(part, after));
  expect(all.map((l) => `${l.kind}${l.text}`)).toEqual([' a', ' b', ' c', '-d', '+D', '+D2', ' e', ' f']);
  expect(wholePatch(part, after)).toMatch(/^@@ -1,6 \+1,7 @@\n/);
  // Every place that was there is still the same place.
  for (const l of linesOf(part)) expect(all.some((x) => x.old === l.old && x.new === l.new && x.text === l.text)).toBe(true);
});

test('finds the first match from a line on', () => {
  const m = new Matches('x', lines, 'a', false);
  const all = Array.from({ length: m.length }, (_, i) => m.get(i)!);
  const at = (n: number) => lines.findIndex((l) => { const s = spotOf(l); return s.side === all[n]!.side && s.line === all[n]!.line; });
  for (let line = 0; line < lines.length; line++) {
    const want = all.findIndex((_, i) => at(i) >= line);
    expect(m.from(line)).toBe(want < 0 ? m.length : want);
  }
});
