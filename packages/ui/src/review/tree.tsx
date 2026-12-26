import { useEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import type { FileInfo } from '@insight/engine';
import { Icon } from '../bits.tsx';
import css from './review.module.css';
import { useTop, type Top } from './top.ts';

type Node = { name: string; path: string; depth: number; file?: FileInfo };
type Dir = { dirs: Map<string, Dir>; files: FileInfo[] };

/** Folders first, then files, both by name. Find and Open a file use the same order. */
export function sortFiles(files: FileInfo[]): FileInfo[] { return flatten(files, new Set()).flatMap((n) => (n.file ? [n.file] : [])); }
function flatten(files: FileInfo[], shut: Set<string>): Node[] {
  const root: Dir = { dirs: new Map(), files: [] };
  for (const f of files) {
    let d = root;
    const parts = f.path.split('/');
    for (const p of parts.slice(0, -1)) { let next = d.dirs.get(p); if (!next) d.dirs.set(p, next = { dirs: new Map(), files: [] }); d = next; }
    d.files.push(f);
  }
  const out: Node[] = [];
  const compare = new Intl.Collator('en', { numeric: true }).compare;
  const walk = (d: Dir, path: string, depth: number) => {
    for (const [name, sub] of [...d.dirs].sort((a, b) => compare(a[0], b[0]))) {
      out.push({ name, path: `${path}${name}/`, depth });
      if (!shut.has(`${path}${name}/`)) walk(sub, `${path}${name}/`, depth + 1);
    }
    for (const f of d.files.map((f) => ({ f, name: f.path.slice(path.length) })).sort((a, b) => compare(a.name, b.name))) out.push({ name: f.name, path: f.f.path, depth, file: f.f });
  };
  walk(root, '', 0);
  return out;
}

export function Tree({ files, top, badges, badgeName, onPick, onViewed, onOpenFile, onFind, tickable }: { files: FileInfo[]; top: Top; badges: Map<string, number>; badgeName: 'annotations' | 'matches'; onPick(path: string): void; onViewed(path: string, viewed: boolean): void; onOpenFile(): void; onFind(): void; tickable: Set<string> | null }) {
  const path = useTop(top);
  const [shut, setShut] = useState<Set<string>>(new Set());
  const nodes = useMemo(() => flatten(files, shut), [files, shut]);
  const scroll = useRef<HTMLDivElement>(null);
  const list = useVirtualizer({ count: nodes.length, getScrollElement: () => scroll.current, estimateSize: () => 29, overscan: 12, getItemKey: (i) => nodes[i]!.path });
  const flip = (dir: string) => setShut((s) => { const next = new Set(s); if (!next.delete(dir)) next.add(dir); return next; });
  useEffect(() => {
    if (!path) return;
    // Opens the folders around the file.
    setShut((s) => { const next = [...s].filter((d) => !path.startsWith(d)); return next.length === s.size ? s : new Set(next); });
  }, [path]);
  useEffect(() => { const i = nodes.findIndex((n) => n.path === path); if (i >= 0) list.scrollToIndex(i, { align: 'auto' }); }, [path]);
  const viewed = files.reduce((n, f) => n + (f.viewed ? 1 : 0), 0);
  return (
    <nav className={css.tree} aria-label="Changed files">
      <div className={css.treeTop}><span>{tickable?.size === 0 ? `${files.length.toLocaleString('en')} ${files.length === 1 ? 'file' : 'files'}` : <>{viewed.toLocaleString('en')} of {files.length.toLocaleString('en')} viewed</>}</span><div>
        <button type="button" onClick={onFind} aria-label="Find in the diff ⌘F" title="Find in all files  ⌘F"><Icon name="search" size={13} width={1.6} /></button>
        <button type="button" onClick={onOpenFile} aria-label="Open a file by name ⌘P" title="Open a file by name  ⌘P"><Icon name="file" size={13} width={1.3} /></button></div></div>
      <div className={css.treeList} ref={scroll}>
        <div style={{ height: list.getTotalSize(), position: 'relative' }}>
          {list.getVirtualItems().map((v) => {
            const n = nodes[v.index]!;
            const pad = { paddingLeft: 6 + n.depth * 14 };
            const style = { transform: `translateY(${v.start}px)` };
            if (!n.file) {
              const open = !shut.has(n.path);
              return <div key={v.key} className={css.node} style={style}><button type="button" className={css.dir} style={pad} aria-expanded={open} onClick={() => flip(n.path)}><Icon name="right" size={10} className={open ? css.turned : undefined} /><Icon name="folder" width={1.2} /><span>{n.name}</span></button></div>;
            }
            const f = n.file;
            const count = badges.get(f.path) ?? 0;
            return (
              <div key={v.key} className={css.node} style={style} data-on={f.path === path}>
                <button type="button" style={pad} aria-current={f.path === path} data-dim={f.viewed && f.path !== path} title={f.previousPath ? `${f.previousPath} → ${f.path}` : f.path} onClick={() => onPick(f.path)}>
                  <Icon name="right" size={10} className={css.none} /><Icon name="file" width={1.2} /><span className={f.status === 'deleted' ? css.gone : undefined}>{n.name}</span>
                </button>
                {count > 0 && <span className={css.badge} data-kind={badgeName} title={`${count} ${count === 1 ? (badgeName === 'matches' ? 'match' : 'annotation') : badgeName}`}>{count}</span>}
                {tickable?.has(f.path) !== false && <label><input type="checkbox" checked={f.viewed} onChange={(e) => onViewed(f.path, e.target.checked)} aria-label={`Viewed ${n.name}`} /></label>}
              </div>
            );
          })}
        </div>
      </div>
    </nav>
  );
}
