import { createContext, memo, useContext, useMemo, type ComponentProps, type ReactNode } from 'react';
import Markdown, { defaultUrlTransform, type Components } from 'react-markdown';
import gfm from 'remark-gfm';
import { blocksOf, closeOpen } from './blocks.ts';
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

type Links = { onRef?: ((r: FileRef) => void) | undefined; /** Draws a link its own way, or returns undefined for the usual one. */ draw?: (href: string, children: ReactNode) => ReactNode };
const LinkContext = createContext<Links>({});
export const Links = LinkContext.Provider;

function A({ href, children }: ComponentProps<'a'>) {
  const { onRef, draw } = useContext(LinkContext);
  const own = href && draw?.(href, children);
  if (own) return own;
  const ref = fileRef(href);
  return <a href={href} title={href} onClick={(e) => { e.preventDefault(); if (ref) onRef?.(ref); else if (href && /^(https?|mailto):/i.test(href)) void mac.openLink(href); }}>{children}</a>;
}
const components: Components = {
  a: ({ href, children }) => <A href={href}>{children}</A>,
  img: ({ alt }) => <span>{alt}</span>,
  input: (p) => <input type="checkbox" checked={p.checked ?? false} readOnly aria-label="Task" />,
};

type Node = { type: string; value?: string; children?: Node[] };
/** One text node for each word. A word that arrives then leaves the ones before it alone, and with them what is selected. */
function words() {
  const split = (n: Node) => {
    if (!n.children) return;
    n.children = n.children.flatMap((c) => {
      split(c);
      return c.type === 'text' ? c.value!.split(/(?<=\s)(?=\S)/).map((value) => ({ type: 'text', value })) : [c];
    });
  };
  return (tree: Node) => split(tree);
}

const Block = memo(function Block({ text, live }: { text: string; live: boolean }) {
  return <Markdown remarkPlugins={[gfm]} rehypePlugins={live ? [words] : []} urlTransform={(u) => defaultUrlTransform(u)} components={components}>{text}</Markdown>;
});

/** Text written by other people or by AI. Never runs or loads anything. "live" is for text that is still arriving, or was a moment ago, and "partial" for text that may end anywhere. */
export const Md = memo(function Md({ text, onRef, live = false, growing = false, partial = growing, className = 'text' }: { text: string; onRef?: ((r: FileRef) => void) | undefined; live?: boolean; growing?: boolean; partial?: boolean; className?: string }) {
  const blocks = blocksOf(text);
  const outer = useContext(LinkContext);
  const links = useMemo(() => (onRef ? { onRef } : outer), [onRef, outer]);
  return (
    <LinkContext value={links}>
      <div className={className} data-growing={growing || undefined}>{blocks.map((b, i) => <Block key={i} live={live} text={partial && i === blocks.length - 1 ? closeOpen(b) : b} />)}</div>
    </LinkContext>
  );
});
