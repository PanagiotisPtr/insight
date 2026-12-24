import type { Side } from '@insight/protocol';

export type PatchLine = { kind: ' ' | '+' | '-'; old: number | null; new: number | null; text: string };

/** Walks a unified diff that starts at its first @@ line. */
export function* patchLines(patch: string): Generator<PatchLine> {
  let oldLine = 0;
  let newLine = 0;
  let oldLeft = 0;
  let newLeft = 0;
  for (const raw of patch.split('\n')) {
    if (oldLeft <= 0 && newLeft <= 0) {
      const m = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(raw);
      if (m) {
        oldLine = Number(m[1]);
        oldLeft = m[2] === undefined ? 1 : Number(m[2]);
        newLine = Number(m[3]);
        newLeft = m[4] === undefined ? 1 : Number(m[4]);
      }
      continue;
    }
    const kind = raw[0] === '+' ? '+' : raw[0] === '-' ? '-' : raw[0] === '\\' ? null : ' ';
    if (kind === null) continue;
    const text = raw.slice(1).replace(/\r$/, '');
    yield { kind, old: kind === '+' ? null : oldLine, new: kind === '-' ? null : newLine, text };
    if (kind !== '+') { oldLine++; oldLeft--; }
    if (kind !== '-') { newLine++; newLeft--; }
  }
}

/** Finds the line nearest to `near` with the same text, to keep a draft in place after a push. */
export function findLine(patch: string, side: Side, text: string, near: number): number | null {
  let best: number | null = null;
  for (const l of patchLines(patch)) {
    const n = side === 'old' ? l.old : l.new;
    if (n === null || l.text !== text) continue;
    if (best === null || Math.abs(n - near) < Math.abs(best - near)) best = n;
  }
  return best;
}
