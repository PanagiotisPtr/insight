import remend from 'remend';

const MARKER = /^\s*(?:[-*+]|\d{1,9}[.)])(?:\s|$)/;
const FENCE = /^(\s*)(`{3,}|~{3,})(.*)$/;
/** These reach across blank lines, so such a text stays in one piece. */
const WHOLE = /^ {0,3}(?:\[[^\]]+\]:|<(?:!--|\?|pre\b|script\b|style\b|textarea\b))/im;

/**
 * Cuts Markdown into parts that mean the same alone as together. While an answer grows, only its last part changes,
 * so only that part has to be read and drawn again.
 */
export function blocksOf(text: string): string[] {
  if (WHOLE.test(text)) return [text];
  const blocks: string[] = [];
  let fence: { mark: string; size: number } | null = null;
  let start = 0, at = 0, list = false, gap = false, filled = false;
  while (at < text.length) {
    const end = text.indexOf('\n', at);
    const next = end < 0 ? text.length : end + 1;
    const line = text.slice(at, end < 0 ? text.length : end);
    if (fence) {
      const m = FENCE.exec(line);
      if (m && m[2]![0] === fence.mark && m[2]!.length >= fence.size && !m[3]!.trim()) fence = null;
    } else if (!line.trim()) gap = filled;
    else {
      // A number at the very end may become "2.".
      const item = MARKER.test(line) || (end < 0 && /^\s*\d{1,9}$/.test(line));
      if (gap && !/^(?: {2}|\t)/.test(line) && !(list && item)) {
        blocks.push(text.slice(start, at));
        start = at;
        list = false;
      }
      gap = false;
      filled = true;
      list ||= item;
      const m = FENCE.exec(line);
      if (m && (list || m[1]!.length < 4) && !(m[2]![0] === '`' && m[3]!.includes('`'))) fence = { mark: m[2]![0]!, size: m[2]!.length };
    }
    at = next;
  }
  if (start < text.length) blocks.push(text.slice(start));
  return blocks;
}

/** The last part while more is coming: what has begun is closed, and what cannot be drawn yet waits. */
export function closeOpen(block: string): string {
  const lines = block.split('\n');
  let open: { mark: string; size: number; at: number } | null = null;
  for (const [at, line] of lines.entries()) {
    const m = FENCE.exec(line);
    if (!m) continue;
    if (!open) { if (!(m[2]![0] === '`' && m[3]!.includes('`'))) open = { mark: m[2]![0]!, size: m[2]!.length, at }; } else if (m[2]![0] === open.mark && m[2]!.length >= open.size && !m[3]!.trim()) open = null;
  }
  const last = lines.at(-1)!;
  if (open) {
    // Only the marks that begin the code, or the first of those that end it.
    if (open.at === lines.length - 1 || last.trim() && [...last.trim()].every((c) => c === open.mark)) lines.pop();
    return lines.join('\n');
  }
  // Marks alone on a line may still become a list, a heading, a line, or code.
  if (/^\s*(?:[-*+_=#>`~ ]+|\d{1,9}[.)]?)$/.test(last)) lines.pop();
  if (lines.at(-1) === '') lines.pop();
  // The first row of a table is only a table once the row of dashes below it is there.
  const table = lines.findLastIndex((l) => !/^\s*\|/.test(l)) + 1;
  if (table < lines.length) {
    const cells = (l: string) => l.trim().replace(/^\||\|$/g, '').split('|').length;
    const rule = lines[table + 1];
    if (rule === undefined || !/^\s*\|(?:\s*:?-+:?\s*\|)*\s*:?-+:?\s*\|?\s*$/.test(rule) || cells(rule) !== cells(lines[table]!)) lines.length = table;
  }
  let text = lines.join('\n').replace(/&[a-z0-9#]{0,8}$/i, '');
  // A mark that opens code with nothing in it yet.
  const alone = /`+$/.exec(text.slice(text.lastIndexOf('\n\n') + 1).replace(/(?<!`)(`+)(?!`)[\s\S]*?[^`]\1(?!`)/g, ''));
  if (alone) text = text.slice(0, -alone[0].length);
  // The address of a link may still follow.
  text = text.replace(/(^|[\s(*_])!?\[([^[\]\n]*)\]$/, '$1$2');
  return remend(text, { linkMode: 'text-only', katex: false, pendingInlineMarkers: true });
}
