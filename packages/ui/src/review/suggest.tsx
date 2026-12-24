import { useRef, useState } from 'react';
import { parseDiffFromFile } from '@pierre/diffs';
import type { Suggestion } from '@insight/engine';
import { Button } from '../bits.tsx';
import css from './review.module.css';
import { useText } from './text.ts';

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

export function Suggest({ path, storageKey, original, saved, onSave }: { path: string; storageKey: string; original: string; saved: Suggestion[]; onSave(list: Suggestion[]): Promise<boolean> }) {
  const start = applySuggestions(original, saved);
  const [text, setText] = useText(storageKey, start);
  const [busy, setBusy] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  const same = text === start;
  const save = async () => {
    setBusy(true);
    if (await onSave(suggestionsFrom(original, text))) setText('');
    setBusy(false);
  };
  // An emptied store falls back to the saved suggestions.
  const shown = text === '' && start !== '' ? start : text;
  return (
    <div className={css.suggest}>
      <div className={css.editor}>
        <div aria-hidden="true">{split(shown).map((_, i) => i + 1).join('\n')}</div>
        <textarea ref={area} aria-label={`Edit ${path}`} spellCheck={false} wrap="off" value={shown} rows={split(shown).length + 1} onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Tab' && !e.shiftKey && !e.altKey) { e.preventDefault(); document.execCommand('insertText', false, '  '); } if (e.key === 'Escape') { e.preventDefault(); area.current?.blur(); } }} />
      </div>
      <div className={css.editFoot}><span>{saved.length && same ? 'Saved as a draft. It posts when you submit your review.' : 'Your edit is a suggestion. The author decides whether to apply it.'}</span><Button kind="main" disabled={busy || same || shown === start} onClick={() => void save()}>Add as draft suggestion</Button></div>
    </div>
  );
}
