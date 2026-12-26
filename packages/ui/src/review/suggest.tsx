import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { parseDiffFromFile } from '@pierre/diffs';
import type { Suggestion } from '@insight/engine';
import css from './files.module.css';

const split = (t: string) => { const l = t.split('\n'); if (l.at(-1) === '') l.pop(); return l; };
/** Every changed part becomes its own suggestion. Pure additions take a neighboring line along, since a suggestion always replaces lines. */
export function suggestionsFrom(before: string, after: string): Suggestion[] {
  const a = split(before);
  const b = split(after);
  const diff = parseDiffFromFile({ name: 'a', contents: before }, { name: 'a', contents: after }, { context: 0 });
  return diff.hunks.map((h): Suggestion => {
    if (h.deletionCount > 0) return { startLine: h.deletionStart, endLine: h.deletionStart + h.deletionCount - 1, text: b.slice(h.additionStart - 1, h.additionStart - 1 + h.additionCount).join('\n') };
    const added = b.slice(h.additionStart - 1, h.additionStart - 1 + h.additionCount);
    // Added after line deletionStart. Zero means before the first line.
    const n = h.deletionStart;
    return n > 0 ? { startLine: n, endLine: n, text: [a[n - 1]!, ...added].join('\n') } : { startLine: 1, endLine: 1, text: [...added, a[0] ?? ''].join('\n') };
  }).filter((s) => s.startLine <= Math.max(1, a.length));
}
/** The file as it would look with these suggestions applied. */
export function applySuggestions(text: string, list: Suggestion[]) {
  const lines = split(text);
  for (const s of [...list].sort((x, y) => y.startLine - x.startLine)) lines.splice(s.startLine - 1, s.endLine - s.startLine + 1, ...(s.text === '' ? [] : s.text.split('\n')));
  return lines.join('\n') + (text.endsWith('\n') ? '\n' : '');
}

type Edit = { text: string; start: string; busy: boolean };
const edits = new Map<string, Edit>();
const tell = new Set<() => void>();
const key = (id: string) => `text edit ${id}`;
const put = (id: string, e: Edit | null) => {
  if (e) edits.set(id, e); else edits.delete(id);
  try { if (e && e.text !== e.start) localStorage.setItem(key(id), e.text); else localStorage.removeItem(key(id)); } catch { /* Full. The text is still on screen. */ }
  for (const f of tell) f();
};
/** A file being edited. Its text is in the list and its buttons are in the header, so it belongs to neither. It survives a restart. */
export function useEdit(id: string) {
  const e = useSyncExternalStore((f) => { tell.add(f); return () => { tell.delete(f); }; }, () => edits.get(id));
  return e && { ...e, changed: e.text !== e.start, reset: () => put(id, { ...e, text: e.start }) };
}
export const setBusy = (id: string, busy: boolean) => { const e = edits.get(id); if (e) put(id, { ...e, busy }); };
export const forgetEdit = (id: string) => put(id, null);

export function Suggest({ id, path, original, saved }: { id: string; path: string; original: string; saved: Suggestion[] }) {
  const edit = useEdit(id);
  useEffect(() => {
    const start = applySuggestions(original, saved);
    let kept: string | null = null;
    try { kept = localStorage.getItem(key(id)); } catch { /* Nothing was kept. */ }
    put(id, { text: edits.get(id)?.text ?? kept ?? start, start, busy: false });
  }, [id, original]);
  const lines = useMemo(() => split(edit?.text ?? original), [edit?.text, original]);
  return (
    <div className={css.editor}>
      <div aria-hidden="true">{lines.map((_, i) => i + 1).join('\n')}</div>
      <textarea aria-label={`Edit ${path}`} spellCheck={false} wrap="off" value={edit?.text ?? original} rows={lines.length + 1} disabled={edit?.busy} onChange={(e) => { const now = edits.get(id); if (now) put(id, { ...now, text: e.target.value }); }}
        onKeyDown={(e) => { if (e.key === 'Tab' && !e.shiftKey && !e.altKey) { e.preventDefault(); document.execCommand('insertText', false, '  '); } if (e.key === 'Escape') { e.preventDefault(); e.currentTarget.blur(); } }} />
    </div>
  );
}
