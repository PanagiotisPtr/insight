import { expect, test } from 'vitest';
import { countIn, findInLine, hasSpot, linesOf, Matches, spotOf } from '../src/review/lines.ts';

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
