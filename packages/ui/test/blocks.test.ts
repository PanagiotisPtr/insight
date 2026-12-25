import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import Markdown from 'react-markdown';
import gfm from 'remark-gfm';
import { expect, test } from 'vitest';
import { blocksOf, closeOpen } from '../src/blocks.ts';

const html = (text: string) => renderToStaticMarkup(h(Markdown, { remarkPlugins: [gfm] }, text)).replace(/\n+(?=<|$)/g, '');
const apart = (text: string) => blocksOf(text).map(html).join('');

const RICH = `# Title

First **bold** and *soft* words with \`code\` and [a link](src/a.ts#L3).
A second line.

- one

- two
  - deeper

  still two

    code in it

1. first

   \`\`\`ts
   const a = 1;

   const b = '- no list';
   \`\`\`
2. second

Text after.

\`\`\`
# not a title

| not | a table |
\`\`\`

| A | B |
| --- | :-: |
| 1 | \`x\` |

    indented

    code

> quote
> - in it

~~~~md
\`\`\`
~~~
~~~~

Setext
---

***

The end & more.`;

test('parts of a text mean the same alone as together', () => {
  expect(blocksOf(RICH).length).toBeGreaterThan(8);
  expect(blocksOf(RICH).join('')).toBe(RICH);
  for (const text of [RICH, '', '\n\n', 'a', '- a\n\n- b\n\nc', '```\nopen\n\nmore', 'See [this][1].\n\nMore.\n\n[1]: https://a.example', '1. a\n\n2. b\n\n# c', '\n\n  a\n\nb', 'a\r\n\r\nb'])
    expect(apart(text), JSON.stringify(text)).toBe(html(text));
});

test('only the last part changes while a text grows', () => {
  let before: string[] = [];
  for (let n = 1; n <= RICH.length; n++) {
    const now = blocksOf(RICH.slice(0, n));
    // A blank line may turn out to lie inside a list, so the last part may still take what follows it.
    expect(now.slice(0, before.length - 1)).toEqual(before.slice(0, -1));
    before = now;
  }
});

test('Markdown that has only just begun never shows its marks', () => {
  const plain = (text: string) => html(text).replace(/<pre>.*?<\/pre>/gs, '').replace(/<[^>]*>/g, '');
  const prose = RICH.replace(/ {4}indented[\s\S]*?code\n/, '').replace(' & more', '');
  for (let n = 1; n <= prose.length; n++) {
    const blocks = blocksOf(prose.slice(0, n));
    const shown = blocks.map((b, i) => plain(i === blocks.length - 1 ? closeOpen(b) : b)).join('\n');
    expect(shown, JSON.stringify(prose.slice(Math.max(0, n - 40), n))).not.toMatch(/[*`|[\]#~]|\]\(|src\/a|-{2,}|&/);
  }
});

test.each([
  ['a **bo', 'a **bo**'], ['a **', 'a'], ['see [the li', 'see the li'], ['see [the link](src/a', 'see the link'], ['a `co', 'a `co`'],
  ['Text\n-', 'Text'], ['Text\n--', 'Text'], ['| a | b |', ''], ['Text\n| a | b |\n| -', 'Text'], ['| a |\n| --- |\n| 1', '| a |\n| --- |\n| 1'],
  ['```ts', ''], ['```ts\nconst a', '```ts\nconst a'], ['```\na\n``', '```\na'], ['5 * 3 = 15', '5 * 3 = 15'], ['snake_case_name', 'snake_case_name'], ['costs $5 and', 'costs $5 and'],
])('%j is drawn as %j', (text, shown) => { expect(closeOpen(text).trim()).toBe(shown); });
