import { useMemo, useRef, useState } from 'react';
import type { FileInfo } from '@insight/engine';
import { Close, Icon, Marked, useDialog, Veil } from '../bits.tsx';
import { fuzzy, ranges } from './lines.ts';
import css from './openfile.module.css';

type Found = { file: FileInfo; name: string; dir: string; inName: number[]; inDir: number[]; rank: number };
const LIMIT = 100;

export function OpenFile({ files, path, onClose, onPick }: { files: FileInfo[]; path: string | null; onClose(): void; onPick(path: string): void }) {
  const [q, setQ] = useState('');
  const [selected, setSelected] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  useDialog(box, onClose);
  const found = useMemo(() => {
    const want = q.trim().toLowerCase();
    const out: Found[] = [];
    for (const file of files) {
      const name = file.path.split('/').pop()!;
      const dir = file.path.slice(0, -name.length - 1);
      const inName = fuzzy(name, want);
      if (inName) { out.push({ file, name, dir, inName, inDir: [], rank: name.toLowerCase().startsWith(want) ? 0 : name.toLowerCase().includes(want) ? 1 : 2 }); continue; }
      const all = fuzzy(file.path, want);
      const cut = dir.length + 1;
      if (all) out.push({ file, name, dir, inName: all.filter((i) => i >= cut).map((i) => i - cut), inDir: all.filter((i) => i < cut), rank: 3 });
    }
    return want ? out.sort((a, b) => a.rank - b.rank || a.name.length - b.name.length).slice(0, LIMIT) : out.slice(0, LIMIT);
  }, [q, files]);
  const at = Math.min(selected, Math.max(0, found.length - 1));
  const pick = (f: Found) => { onClose(); onPick(f.file.path); };
  return (
    <Veil onClose={onClose} top={92}>
      <div className={css.box} role="dialog" aria-modal="true" aria-label="Open a file" ref={box}>
        <div className={css.top}><Icon name="file" size={15} width={1.2} />
          <input autoFocus role="combobox" aria-expanded="true" aria-controls="open-list" aria-activedescendant={found[at] ? `open-${at}` : undefined} aria-label="File name" autoComplete="off" spellCheck={false} placeholder="Open a file in this pull request" value={q} onChange={(e) => { setQ(e.target.value); setSelected(0); }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && found[at]) { e.preventDefault(); pick(found[at]); }
              if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && found.length) {
                e.preventDefault();
                const next = (at + (e.key === 'ArrowDown' ? 1 : -1) + found.length) % found.length;
                setSelected(next);
                requestAnimationFrame(() => box.current?.querySelector(`#open-${next}`)?.scrollIntoView({ block: 'nearest' }));
              }
            }} />
          <Close onClick={onClose} /></div>
        <div className={css.list} role="listbox" id="open-list" aria-label="Files">
          {found.map((f, i) => (
            <div key={f.file.path} id={`open-${i}`} role="option" aria-selected={i === at} className={css.row} onClick={() => pick(f)} onMouseMove={(e) => { if ((e.movementX || e.movementY) && i !== at) setSelected(i); }}>
              <span className={css.name}><Marked text={f.name} ranges={ranges(f.inName)} /></span><span className={`${css.dir} cut`}><Marked text={f.dir} ranges={ranges(f.inDir)} /></span>
              <span className={css.note}>{f.file.path === path ? 'Open now' : f.file.viewed ? 'Viewed' : ''}</span><span className={css.size}><b>+{f.file.additions}</b> <i>−{f.file.deletions}</i></span>
            </div>
          ))}
        </div>
        {!found.length && <p className={css.none} role="status">No file in this pull request has that name.</p>}
      </div>
    </Veil>
  );
}
