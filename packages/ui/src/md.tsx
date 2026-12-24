import { memo } from 'react';
import Markdown, { defaultUrlTransform } from 'react-markdown';
import gfm from 'remark-gfm';
import { mac } from './engine.ts';

export type FileRef = { path: string; from?: number; to?: number };
/** Reads links such as src/a.ts#L21-L24. Everything with a scheme is a normal link. */
export function fileRef(href: string | undefined): FileRef | null {
  if (!href || /^[a-z][a-z0-9+.-]*:|^\/\/|^#/i.test(href)) return null;
  const m = /^\/?([^#?]+)(?:#L(\d+)(?:-L?(\d+))?)?/.exec(href);
  if (!m) return null;
  let path = m[1]!;
  try { path = decodeURIComponent(path); } catch { /* A plain % in a file name. */ }
  const from = m[2] ? Number(m[2]) : undefined;
  return { path, ...(from ? { from, to: Math.max(from, m[3] ? Number(m[3]) : from) } : {}) };
}

/** Text written by other people. Never runs or loads anything. */
export const Md = memo(function Md({ text, onRef }: { text: string; onRef?: ((r: FileRef) => void) | undefined }) {
  return (
    <div className="text">
      <Markdown remarkPlugins={[gfm]} urlTransform={(u) => defaultUrlTransform(u)} components={{
        a({ href, children }) {
          const ref = fileRef(href);
          return <a href={href} title={href} onClick={(e) => { e.preventDefault(); if (ref) onRef?.(ref); else if (href && /^(https?|mailto):/i.test(href)) void mac.openLink(href); }}>{children}</a>;
        },
        img: ({ alt }) => <span>{alt}</span>,
        input: (p) => <input type="checkbox" checked={p.checked ?? false} readOnly aria-label="Task" />,
      }}>{text}</Markdown>
    </div>
  );
});
