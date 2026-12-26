import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQueries } from '@tanstack/react-query';
import { CodeView, type CodeViewHandle, type CodeViewReactOptions } from '@pierre/diffs/react';
import type { Boot } from '@insight/engine';
import type { Nav } from './app.tsx';
import { AiText, useFollow } from './ai.tsx';
import { PullBar } from './bar.tsx';
import { Button, Empty } from './bits.tsx';
import { act, usePatches, usePull } from './data.ts';
import { call } from './engine.ts';
import { useAnswer } from './live.ts';
import { fileRef, Links } from './md.tsx';
import { codeStyles, diffOf } from './review/code.tsx';
import { linesOf } from './review/lines.ts';
import { shadows } from './review/marks.ts';
import { CodeBones, ProseBones, useWait } from './skeleton.tsx';
import { Resizer, size } from './resize.tsx';
import { Decide } from './review/submit.tsx';
import { generate } from './table.tsx';
import css from './walkthrough.module.css';

type Ref = { href: string; path: string; from: number; to: number };
const styles = `${codeStyles}
:host{--diffs-font-size:13px;--diffs-line-height:24px}
[data-line]{position:relative}
[data-new]{background:var(--add)!important}[data-column-number][data-new]{color:var(--addink)!important}[data-line][data-new]::before{content:"+";position:absolute;left:0;color:var(--addink)!important}
[data-lit]{background:#453613!important}[data-column-number][data-lit]{color:var(--hlink)!important;box-shadow:inset 3px 0 0 var(--amber)}`;

/** Links to files, in the order they appear. */
export function refsIn(markdown: string): Ref[] {
  const seen = new Map<string, Ref>();
  for (const m of markdown.matchAll(/\]\(\s*<?([^)\s>]+)>?[^)]*\)/g)) {
    const r = fileRef(m[1]);
    if (r && !seen.has(m[1]!)) seen.set(m[1]!, { href: m[1]!, path: r.path, from: r.from ?? 1, to: r.to ?? r.from ?? 0 });
  }
  return [...seen.values()];
}

export function Walkthrough({ id, boot, nav }: { id: string; boot: Boot; nav: Nav }) {
  const detail = usePull(id).data;
  const patches = usePatches(id).data;
  const finished = detail?.walkthrough ?? null, attempt = detail?.attempt ?? null;
  const writing = attempt?.state === 'streaming';
  // One that brought no words has nothing to show over the finished one.
  const trying = attempt && (writing || attempt.markdown || !finished) ? attempt : null;
  const shown = trying?.markdown ?? finished?.markdown ?? '';
  // Only a new link redraws the code, and not every word.
  const linked = useAnswer(writing ? attempt.live?.key : undefined, (now) => refsIn(now?.text ?? shown).map((r) => r.href).join('\n'));
  const refs = useMemo(() => refsIn(linked.split('\n').map((href) => `[](${href})`).join(' ')), [linked]);
  const doc = useRef<HTMLElement>(null);
  useFollow(doc, writing);
  const [picked, setPicked] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const paths = useMemo(() => [...new Set(refs.map((r) => r.path))], [refs]);
  const revision = detail?.pull.revision ?? '';
  const files = useQueries({
    queries: paths.map((path) => ({ queryKey: ['content', id, revision, path], enabled: !!revision && boot.capabilities.fileContent, retry: false, gcTime: 300_000, queryFn: () => call('content', { id, path, side: 'new' as const }).then((r) => r.content) })),
  });
  const settled = files.every((f) => !f.isPending || f.fetchStatus === 'idle');
  // Code that is there stays while more of it comes.
  const code = useWait((!settled && !files.some((f) => f.data !== undefined)) || (writing && !refs.length));
  const stamp = files.map((f) => f.dataUpdatedAt + f.errorUpdatedAt).join(' ');

  const { items, added, missing } = useMemo(() => {
    const items: ({ id: string; type: 'file'; file: { name: string; contents: string; cacheKey: string } } | { id: string; type: 'diff'; fileDiff: NonNullable<ReturnType<typeof diffOf>> })[] = [];
    const added = new Map<string, Set<number>>();
    const missing = new Set<string>();
    paths.forEach((path, i) => {
      const file = detail?.files?.find((f) => f.path === path);
      const patch = patches?.files.find((f) => f.path === path)?.patch;
      const contents = files[i]?.data;
      if (contents !== undefined) {
        items.push({ id: path, type: 'file', file: { name: path, contents, cacheKey: `${id} ${revision} ${path} file` } });
        if (patch && file?.status !== 'added') added.set(path, new Set(linesOf(patch).flatMap((l) => (l.kind === '+' ? [l.new!] : []))));
        else if (file?.status === 'added') added.set(path, new Set(contents.split('\n').map((_, n) => n + 1)));
      } else {
        // Without whole files, the changed part is the next best thing.
        const d = file && patch ? diffOf(id, revision, file, patch) : null;
        if (d) items.push({ id: path, type: 'diff', fileDiff: d }); else missing.add(path);
      }
    });
    return { items, added, missing };
  }, [paths, stamp, detail?.files, patches]);

  const view = useRef<CodeViewHandle<undefined, undefined>>(null);
  const box = useRef<HTMLDivElement>(null);
  const now = refs[picked];
  const decorate = useRef(() => {});
  decorate.current = () => {
    if (!box.current) return;
    for (const root of shadows(box.current)) {
      const name = (root.host as HTMLElement).querySelector('[data-path]')?.getAttribute('data-path');
      if (!name) continue;
      const fresh = added.get(name);
      const lit = now && now.path === name && now.to > 0 ? now : null;
      const gutter = root.querySelectorAll('[data-column-number]');
      root.querySelectorAll('[data-line]').forEach((line, i) => {
        const n = Number(line.getAttribute('data-line'));
        const old = line.getAttribute('data-line-type') === 'change-deletion';
        for (const el of [line, gutter[i]]) { el?.toggleAttribute('data-new', !old && (fresh?.has(n) ?? false)); el?.toggleAttribute('data-lit', !old && !!lit && n >= lit.from && n <= lit.to); }
      });
    }
  };
  useLayoutEffect(() => decorate.current(), [now, items]);
  const frame = useRef(0);
  const options = useMemo((): CodeViewReactOptions<undefined, undefined> => ({
    theme: 'insight', themeType: 'dark', overflow: 'wrap', diffIndicators: 'classic', lineDiffType: 'none', hunkSeparators: 'line-info-basic', stickyHeaders: true, pointerEventsOnScroll: true, unsafeCSS: styles, searchOptions: { disableShortcuts: true },
    itemMetrics: { lineHeight: 24, diffHeaderHeight: 41, hunkSeparatorHeight: 32, spacing: 0, paddingTop: 10, paddingBottom: 28 }, layout: { paddingTop: 0, paddingBottom: 280, gap: 0 }, smoothScrollSettings: { omega: .02 } as never,
    onPostRender: () => { cancelAnimationFrame(frame.current); decorate.current(); frame.current = requestAnimationFrame(() => decorate.current()); },
  }), []);
  const scroll = useCallback((r: Ref | undefined, smooth: boolean) => {
    if (!r) return;
    const behavior = smooth && !matchMedia('(prefers-reduced-motion: reduce)').matches ? 'smooth' as const : 'instant' as const;
    if (r.to > 0) view.current?.scrollTo({ type: 'line', id: r.path, lineNumber: r.from, side: 'additions', align: 'start', offset: Math.min(80, (box.current?.clientHeight ?? 400) / 3), behavior });
    else view.current?.scrollTo({ type: 'item', id: r.path, align: 'start', behavior });
  }, []);
  // The first link is open from the start, without an animation.
  const begun = useRef(false);
  useEffect(() => {
    if (begun.current || code !== 'ready' || !items.length) return;
    begun.current = true;
    requestAnimationFrame(() => requestAnimationFrame(() => scroll(refs[0], false)));
  }, [settled, items, refs, scroll, code]);
  const pick = (i: number) => { setPicked(i); requestAnimationFrame(() => scroll(refs[i], true)); };

  const online = boot.client.state === 'ok' || boot.client.state === 'degraded';
  const wait = useWait(!detail);
  const links = useMemo(() => ({
    draw(href: string, children: ReactNode) {
      const i = refs.findIndex((r) => r.href === href);
      const r = refs[i];
      if (!r) return undefined;
      const where = r.to === 0 ? r.path : `${r.path}, ${r.from === r.to ? `line ${r.from}` : `lines ${r.from} to ${r.to}`}`;
      return <a href={href} className={css.ref} aria-current={i === picked} title={missing.has(r.path) && settled ? `${where} (not available)` : where} onClick={(e) => { e.preventDefault(); pick(i); }}>{children}</a>;
    },
  }), [refs, picked, missing, settled]);
  return (
    <div className={css.app}>
      <PullBar nav={nav} id={id} tab="walkthrough" detail={detail} actions={detail && <Decide nav={nav} id={id} shown={detail.pull.revision} detail={detail} boot={boot} open={submitting} setOpen={setSubmitting} />}>
        {writing && <Button onClick={() => void act('stopWalkthrough', { id })}>Stop</Button>}
      </PullBar>
      {!detail || wait !== 'ready' ? <div className={css.cols} aria-busy="true"><div className={css.story} style={{ '--w': size('story') } as object}><div className={css.doc}><h1><ProseBones on={wait === 'shape'} n={1} /></h1>{[3, 4, 2, 4].map((n, i) => <div key={i} style={{ marginBottom: 32 }}><ProseBones on={wait === 'shape'} n={n} /></div>)}</div></div><div className={css.code}><CodeBones on={wait === 'shape'} /></div></div> : !trying && !finished ? (
        <Empty title="No walkthrough yet"><span>It explains the change step by step, next to the code. The AI of your client writes it.</span><Button kind="main" onClick={() => generate(id)}>Generate walkthrough</Button></Empty>
      ) : (
        <div className={css.cols}>
          <div className={css.story} style={{ '--w': size('story') } as object}>
            <main className={css.doc} tabIndex={0} aria-label="Walkthrough" ref={doc}>
              {!trying && attempt && <div className={css.old}><span>{attempt.state === 'stopped' ? 'You stopped the new one.' : 'The new one did not arrive.'}</span><Button disabled={!online} onClick={() => generate(id)}>Try again</Button></div>}
              {!attempt && finished?.stale && <div className={css.old}><span>The code changed after this was written.</span><Button onClick={() => generate(id)}>Write it again</Button></div>}
              <Links value={links}>
                <AiText what="walkthrough" className="" state={trying?.state ?? 'done'} text={shown} live={trying?.live} blocked={!online} onRetry={() => generate(id)}>
                  {finished && <button type="button" onClick={() => void act('dropAttempt', { id })}>Show the one from before</button>}
                </AiText>
              </Links>
            </main>
            <Resizer name="story" edge="right" label="Width of the walkthrough" />
          </div>
          {code !== 'ready' ? <div className={css.code}><CodeBones on={code === 'shape'} /></div>
            : !items.length ? <div className={css.code}><Empty>{paths.length ? 'The code is not available right now.' : trying ? 'It ended before it came to any code.' : 'This walkthrough does not link to any code.'}</Empty></div>
              : <CodeView<undefined, undefined> ref={view} containerRef={box} className={css.code!} items={items} options={options}
                renderCustomHeader={(item) => <div className={css.file} data-path={item.id}><span className="cut">{item.id}</span>{detail.files?.some((f) => f.path === item.id) && <button type="button" onClick={() => nav.open(id, { path: item.id, ...(now?.path === item.id && now.to ? { line: now.from } : {}) })}>Open in review</button>}</div>} />}
        </div>
      )}
    </div>
  );
}
