import { useLayoutEffect, useRef, useState } from 'react';
import type { Boot, Person, PullDetail, Thread } from '@insight/engine';
import { ago, Avatar, Empty, Icon } from '../bits.tsx';
import { useFollow } from '../ai.tsx';
import { act } from '../data.ts';
import type { FileRef } from '../md.tsx';
import { Answer, cannotAsk, SendButton, type CommentDraft } from './notes.tsx';
import { isResolved } from './place.ts';
import css from './panels.module.css';
import { useText } from './text.ts';
import type { Top } from './top.ts';

const base = (p: string) => p.split('/').pop()!;

export function AskPanel({ id, detail, boot, top, go }: { id: string; detail: PullDetail; boot: Boot; top: Top; go(r: FileRef): void }) {
  const messages = detail.messages.filter((m) => m.conversation === 'main');
  const [text, setText] = useText(`ask ${id} main`);
  const list = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { const l = list.current; if (l) l.scrollTop = l.scrollHeight; }, [messages.length]);
  useFollow(list);
  const blocked = cannotAsk(boot);
  // Asking is about the file you are at, whichever that is by then.
  const context = () => (top.path ? { path: top.path } : {});
  const send = () => { if (text.trim() && !blocked && messages.at(-1)?.state !== 'streaming') { void act('ask', { id, conversation: 'main', text: text.trim(), context: context() }); setText(''); } };
  return (
    <div className={css.panel}>
      <div className={css.chat} ref={list} tabIndex={0} aria-label="Conversation">
        {messages.length === 0 && <p className={css.hint}>Ask anything about this change. Only you can see the conversation.</p>}
        {messages.map((m) => (
          <div key={m.id} className={m.role === 'user' ? css.me : css.ai}>
            {m.role === 'user' ? <div className="text" style={{ whiteSpace: 'pre-line' }}>{m.text}</div> : <Answer m={m} context={context()} />}
            {m.references.length > 0 && <div className={css.refs}>{m.references.map((r, i) => <button key={i} type="button" title={r.path} onClick={() => go({ path: r.path, from: r.line, to: r.endLine ?? r.line })}>{base(r.path)}:{r.line}</button>)}</div>}
          </div>
        ))}
      </div>
      <div className={css.ask}>
        <textarea rows={1} aria-label="Ask about this pull request" disabled={blocked !== null} placeholder={blocked ?? 'Ask about this change'} value={text} onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }} />
        <SendButton size={30} message={messages.at(-1)} disabled={!text.trim() || blocked !== null} onSend={send} />
      </div>
    </div>
  );
}

type Entry = { key: string; path: string | null; line: number | null; side: 'old' | 'new'; done: boolean; mine: boolean; who: Person; name: string; time: string; text: string; last: { who: Person; text: string; n: number } | null; thread?: Thread };
const TABS = [['Open', (e: Entry) => !e.done], ['Yours', (e: Entry) => e.mine], ['Resolved', (e: Entry) => e.done]] as const;

export function ThreadsPanel({ detail, me, order, here, go }: { detail: PullDetail; me: Person; order: Map<string, number>; here: string | null; go(e: { path: string | null; line: number | null; side: 'old' | 'new'; thread?: string; done?: boolean }): void }) {
  const [tab, setTab] = useState<'Open' | 'Yours' | 'Resolved'>('Open');
  const all: Entry[] = [
    ...detail.threads.map((t): Entry => {
      const replies = detail.drafts.filter((d) => d.type === 'reply' && d.threadId === t.id);
      const first = t.comments[0]!;
      const draft = replies.at(-1);
      const last = t.comments.at(-1)!;
      const n = t.comments.length - 1 + replies.length;
      return {
        key: t.id, path: t.path, line: t.line, side: t.side, done: isResolved(detail, t), mine: replies.length > 0 || t.comments.some((c) => c.author.id === me.id), who: first.author, name: first.author.id === me.id ? 'You' : first.author.name, time: ago(first.createdAt, true), text: first.body, thread: t,
        last: n ? { who: draft ? me : last.author, text: draft && draft.type === 'reply' ? `Draft: ${draft.body}` : last.body, n } : null,
      };
    }),
    ...detail.drafts.filter((d): d is CommentDraft => d.type === 'comment').map((d): Entry => ({ key: d.id, path: d.path, line: d.outdated ? null : d.line, side: d.side, done: false, mine: true, who: me, name: 'You', time: d.outdated ? 'Draft, outdated' : 'Draft', text: d.body || 'Suggested edit', last: null })),
  ].sort((a, b) => (order.get(a.path ?? '') ?? -1) - (order.get(b.path ?? '') ?? -1) || (a.line ?? 0) - (b.line ?? 0));
  const shown = all.filter(TABS.find((t) => t[0] === tab)![1]);
  const groups = Map.groupBy(shown, (e) => e.path);
  return (
    <div className={css.panel}>
      <div className={css.filters} role="group" aria-label="Which threads">{TABS.map(([name, test]) => <button key={name} type="button" aria-pressed={tab === name} onClick={() => setTab(name)}>{name} <span>{all.filter(test).length}</span></button>)}</div>
      <div className={css.list}>
        {[...groups].map(([path, rows]) => (
          <div key={path ?? ''}>
            <div className={css.file} title={path ?? ''}>{path ?? 'Whole pull request'}</div>
            {rows.map((t) => (
              <button key={t.key} type="button" className={css.thread} aria-current={here === t.key} onClick={() => go({ path: t.path, line: t.line, side: t.side, ...(t.thread ? { thread: t.thread.id } : {}), done: t.done })}>
                <Avatar person={t.who} size={24} />
                <span className={css.words}>
                  <span className={css.line}><b>{t.name}</b><span className={css.dim}>{t.time}</span><span style={{ flex: 1 }} />{t.done && <Icon name="check" size={12} width={1.8} className={css.ok} />}{t.line && <code>line {t.line}</code>}</span>
                  <span className={css.say}>{t.text}</span>
                  {t.last && <span className={css.last}><Avatar person={t.last.who} size={18} /><span className="cut">{t.last.text}</span><span>{t.last.n === 1 ? '1 reply' : `${t.last.n} replies`}</span></span>}
                </span>
              </button>
            ))}
          </div>
        ))}
        {!shown.length && <p className={css.hint} style={{ padding: '16px 10px' }}>No threads here.</p>}
      </div>
    </div>
  );
}

export function ActivityPanel({ detail, go }: { detail: PullDetail; go(r: FileRef): void }) {
  if (!detail.activity.length) return <Empty>Nothing has happened yet.</Empty>;
  return (
    <div className={`${css.panel} ${css.activity}`}>
      {detail.activity.map((a) => {
        const inside = <><span><b>{a.title}</b><span>{ago(a.at, true)}</span></span><span>{a.text}</span></>;
        return a.path ? <button key={a.id} type="button" onClick={() => go({ path: a.path!, ...(a.line ? { from: a.line, to: a.line } : {}) })}>{inside}</button> : <div key={a.id}>{inside}</div>;
      })}
    </div>
  );
}
