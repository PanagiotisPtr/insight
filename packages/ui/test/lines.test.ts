import { expect, test } from 'vitest';
import { countIn, findInLine, linesOf, Matches, spotOf } from '../src/review/lines.ts';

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
