/** Colors parts of the code without changing it, so the diff never has to be drawn again. */
export type Mark = { start: number; end: number; name: MarkName };
export type MarkName = 'note' | 'known' | 'word' | 'match' | 'current';
/** What to color in one line. Asked only for the lines on screen. */
export type LineMarks = ((spot: { side: 'old' | 'new'; line: number }, text: string) => Mark[]) | null;
export type Marks = ((path: string) => LineMarks) | null;
const ORDER: MarkName[] = ['known', 'note', 'word', 'match', 'current'];

/** Styles inside the diff's own shadow root. */
export const markStyles = `
::highlight(insight-note){background-color:var(--hl);color:var(--hlink)}
::highlight(insight-known){text-decoration:underline dotted var(--mid)}
::highlight(insight-word){background-color:var(--bluesoft)}
::highlight(insight-match){background-color:var(--match);color:var(--ink)}
::highlight(insight-current){background-color:var(--accent);color:var(--onink)}`;

function rangeIn(line: Element, start: number, end: number): Range | null {
  const walk = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  let at = 0;
  let begun = false;
  for (let n = walk.nextNode() as Text | null; n; n = walk.nextNode() as Text | null) {
    const next = at + n.length;
    if (!begun && start < next) { range.setStart(n, start - at); begun = true; }
    if (begun && end <= next) { range.setEnd(n, end - at); return range; }
    at = next;
  }
  return null;
}

export const shadows = (box: Element) => [...box.querySelectorAll('*')].flatMap((e) => (e.shadowRoot ? [e.shadowRoot] : []));
export function spotOfLine(line: Element): { side: 'old' | 'new'; line: number } {
  const type = line.getAttribute('data-line-type');
  const old = type === 'change-deletion' || (type !== 'change-addition' && line.closest('[data-deletions]') !== null);
  return { side: old ? 'old' : 'new', line: Number(line.getAttribute('data-line')) };
}

/** Call after every draw. Only lines on screen exist, so this stays small. */
export function paint(files: [Element, LineMarks][]) {
  const sets = new Map<MarkName, Range[]>(ORDER.map((n) => [n, []]));
  for (const [host, marks] of files) {
    if (!marks || !host.shadowRoot) continue;
    for (const line of host.shadowRoot.querySelectorAll('[data-line]')) {
      for (const m of marks(spotOfLine(line), (line.textContent ?? '').replace(/\n$/, ''))) {
        const r = rangeIn(line, m.start, m.end);
        if (r) sets.get(m.name)!.push(r);
      }
    }
  }
  for (const [i, name] of ORDER.entries()) {
    const key = `insight-${name}`;
    const list = sets.get(name)!;
    if (!list.length) { CSS.highlights.delete(key); continue; }
    const h = new Highlight(...list);
    h.priority = i;
    CSS.highlights.set(key, h);
  }
}
export const unpaint = () => { for (const n of ORDER) CSS.highlights.delete(`insight-${n}`); };
