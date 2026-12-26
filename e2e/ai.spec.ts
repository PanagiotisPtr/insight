import { expect, test, type Insight } from './app.ts';

const RETRY = 'Retry webhook deliveries';
test.beforeEach(({ insight }) => insight.ready());
const ask = async (i: Insight, text: string) => {
  await i.page.getByRole('textbox', { name: 'Ask about this pull request' }).fill(text);
  await i.page.keyboard.press('Enter');
};

test('the side chat streams, links to code and survives a restart', async ({ insight: i }) => {
  await i.openPull(RETRY);
  await ask(i, 'Can this ever wait longer than MAX_DELAY?');
  await expect(i.page.getByText('Moving').first()).toBeVisible({ timeout: 10_000 });
  const chip = i.button('retry.ts:23');
  await expect(chip).toBeVisible();
  await chip.click();
  await expect(i.button('retry.ts', { exact: true })).toHaveAttribute('aria-current', 'true');
  await expect(i.line(23)).toBeInViewport();
  await i.restart();
  await i.ready();
  await i.openPull(RETRY);
  await expect(i.page.getByText('Yes, by up to 250 ms.')).toBeVisible();
});

test.describe('slow answers', () => {
  test.use({ env: { MOCK_SPEED: '3' } });
  test('can be stopped and asked again', async ({ insight: i }) => {
    await i.openPull(RETRY);
    await ask(i, 'Can this ever wait longer than MAX_DELAY?');
    await i.button('Stop', { exact: true }).click();
    await expect(i.button('Try again')).toBeVisible();
    await i.button('Try again').click();
    await expect(i.page.getByText('Yes, by').first()).toBeVisible({ timeout: 10_000 });
    await i.button('Stop', { exact: true }).click();
  });
});

test('ask about a note, use the answer as a comment, and nothing is sent', async ({ insight: i }) => {
  await i.openPull(RETRY, 'retry.ts');
  const note = i.page.getByRole('article', { name: 'ai annotation' });
  await note.getByRole('button', { name: 'Ask about this' }).click();
  await i.page.keyboard.type('What should I ask Mina to change?');
  await i.page.keyboard.press('Enter');
  await note.getByRole('button', { name: 'Use as comment' }).click({ timeout: 10_000 });
  const draft = i.page.getByRole('article', { name: 'Your draft' });
  await expect(draft).toContainText('from AI review');
  await draft.getByRole('button', { name: 'Edit' }).first().click();
  await i.page.getByLabel('Edit draft comment').fill('Please move jitter inside the limit.');
  await i.button('Done', { exact: true }).click();
  await expect(draft).toContainText('Please move jitter inside the limit.');
  expect((await i.do('look')).received).toBeNull();
  await draft.getByRole('button', { name: 'Remove from review' }).click();
  await expect(note).toBeVisible();
  await note.getByRole('button', { name: 'Dismiss' }).click();
  await expect(note).toHaveCount(0);
});

test('a hover card stays clear of its word and goes when the pointer leaves', async ({ insight: i }) => {
  await i.openPull(RETRY, 'retry.ts');
  for (const [line, word, text] of [[23, 'jitter', 'Returns a random number'], [14, 'MAX_ATTEMPTS', 'Attempts allowed']] as const) {
    await i.page.waitForTimeout(300); // Colors arrive a moment after the code.
    await i.line(line).evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await i.page.waitForTimeout(150);
    let y = NaN;
    await expect.poll(async () => { const was = y; y = (await i.word(line, word)).y; return y === was; }).toBe(true);
    const w = await i.word(line, word);
    await i.page.mouse.move(w.x - 3, w.y);
    await i.page.mouse.move(w.x, w.y);
    const card = i.page.getByRole('tooltip');
    await expect(card).toContainText(text);
    const b = (await card.boundingBox())!;
    expect(b.y >= w.bottom - 1 || b.y + b.height <= w.top + 1, 'the card does not cover the word').toBe(true);
    await i.page.mouse.move(700, 20);
    await expect(card).toHaveCount(0);
  }
  // Passing over a word quickly asks for nothing.
  const w = await i.word(14, 'attempt');
  await i.page.mouse.move(w.x, w.y);
  await i.page.mouse.move(700, 20);
  await i.page.waitForTimeout(500);
  await expect(i.page.getByRole('tooltip')).toHaveCount(0);
});

test('walkthrough links show and mark the right lines, also outside the change', async ({ insight: i }) => {
  await i.openPull(RETRY);
  await i.tab('Walkthrough').click();
  await expect(i.page.getByRole('main', { name: 'Walkthrough' }).getByRole('heading', { level: 1, name: RETRY })).toBeVisible();
  const lit = () => i.page.evaluate(() => [...document.querySelectorAll('diffs-container')].flatMap((h) => [...h.shadowRoot!.querySelectorAll('[data-line][data-lit]')].map((l) => `${h.querySelector('[data-path]')!.getAttribute('data-path')}:${l.getAttribute('data-line')}`)));
  await expect.poll(lit).toEqual(['src/config/limits.ts:2', 'src/config/limits.ts:3']);
  for (const [name, path, from, to] of [['retry.ts:21-24', 'src/delivery/retry.ts', 21, 24], ['retry.test.ts:39-44', 'test/retry.test.ts', 39, 44], ['worker.ts:33', 'src/delivery/worker.ts', 33, 33]] as const) {
    await i.page.getByRole('link', { name, exact: true }).click();
    await expect.poll(lit).toEqual(Array.from({ length: to - from + 1 }, (_, n) => `${path}:${from + n}`));
    await expect.poll(() => i.page.evaluate(() => {
      const l = [...document.querySelectorAll('diffs-container')].flatMap((h) => [...h.shadowRoot!.querySelectorAll('[data-line][data-lit]')])[0];
      const r = l?.getBoundingClientRect();
      return !!r && r.top > 90 && r.bottom < innerHeight;
    })).toBe(true);
  }
  await i.button('Open in review').first().click();
  await expect(i.page.getByRole('navigation', { name: 'Changed files' })).toBeVisible();
  await i.tab('Walkthrough').click();
  await expect(i.page.getByRole('link', { name: 'retry.ts:21-24' })).toBeVisible();
});
