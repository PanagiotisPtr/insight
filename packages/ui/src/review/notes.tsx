import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { Boot, ChatMessage, Draft, DraftData, Person, PullDetail, Side, SourceAnnotation, Suggestion, Thread } from '@insight/engine';
import { ago, AiMark, Avatar, Button, Icon, Spinner } from '../bits.tsx';
import { act, actNow } from '../data.ts';
import { Md, type FileRef } from '../md.tsx';
import { dedent, type Spot } from './lines.ts';
import css from './notes.module.css';
import { useText } from './text.ts';

/** What every note needs to know about the review around it. */
export type Room = {
  id: string; boot: Boot; detail: PullDetail; me: Person; openChat: string | null; setOpenChat(key: string | null): void;
  replyTo: { thread: string; comment: string } | null; setReplyTo(r: Room['replyTo']): void; unfolded: Set<string>; unfold(id: string, open: boolean): void;
  compose: (Spot & { path: string }) | null; setCompose(c: Room['compose']): void; addComment(c: Extract<DraftData, { type: 'comment' }>): Promise<boolean>; go(r: FileRef): void; now: number;
};
export const RoomContext = createContext<Room | null>(null);
export const useRoom = () => useContext(RoomContext)!;

export type CommentDraft = Extract<Draft, { type: 'comment' }>;
export type Placed = { threads: Thread[]; annotations: SourceAnnotation[]; drafts: CommentDraft[] };
export const isResolved = (d: PullDetail, t: Thread) => d.drafts.findLast((x) => x.type === 'resolve' && x.threadId === t.id) !== undefined ? !t.resolved : t.resolved;
export const newDraft = (id: string, draft: DraftData) =>
  actNow(id, (d) => ({ ...d, drafts: [...d.drafts, { id: `new ${d.drafts.length}`, createdAt: Date.now(), ...draft } as Draft] }), 'addDraft', { id, draft });
export const dropDraft = (id: string, draftId: string) => actNow(id, (d) => ({ ...d, drafts: d.drafts.filter((x) => x.id !== draftId) }), 'removeDraft', { draftId });

const Fix = ({ s }: { s: Suggestion }) => <div className={css.fix}>Suggested change<pre>{s.text ? dedent(s.text) : `Remove ${s.startLine === s.endLine ? `line ${s.startLine}` : `lines ${s.startLine} to ${s.endLine}`}`}</pre></div>;
const DraftTag = ({ draft }: { draft?: Draft }) => <span className={css.tag}>{draft?.type === 'comment' && draft.outdated ? 'Draft, outdated' : 'Draft'}</span>;
const Problem = ({ draft }: { draft: Draft }) => (draft.error ? <div className={css.err} role="alert"><Icon name="warn" size={14} />{draft.error}</div> : null);

/** Everything under one line of code. */
export function NotesAt({ at, spot, composing, where }: { at: Placed; spot: Spot; composing: boolean; where?: ReactNode }) {
  const room = useRoom();
  const accepted = new Set(at.drafts.map((d) => d.origin && `${d.origin.source}\n${d.origin.annotationId}`));
  return (
    <div className={css.all}>
      {where && <div className={css.where}>{where}</div>}
      {at.threads.map((t) => <ThreadCard key={t.id} thread={t} />)}
      {at.annotations.filter((a) => !accepted.has(`${a.source}\n${a.id}`)).map((a) => <NoteCard key={`${a.source} ${a.id}`} note={a} />)}
      {at.drafts.map((d) => <DraftCard key={d.id} draft={d} />)}
      {composing && <Composer key={`${room.compose!.path} ${spot.side} ${spot.line}`} spot={spot} />}
    </div>
  );
}

function ThreadCard({ thread: t }: { thread: Thread }) {
  const room = useRoom();
  const { detail, id, boot } = room;
  const done = isResolved(detail, t);
  const pending = done !== t.resolved;
  const replies = detail.drafts.filter((d) => d.type === 'reply' && d.threadId === t.id) as Extract<Draft, { type: 'reply' }>[];
  if (done && !room.unfolded.has(t.id)) {
    return <button type="button" className={css.fold} onClick={() => room.unfold(t.id, true)}><Icon name="check" size={12} width={1.8} />Resolved, {t.comments.length === 1 ? '1 comment' : `${t.comments.length} comments`}{pending && <DraftTag />}<b>Show</b></button>;
  }
  type Entry = { id: string; parent?: string | undefined; author: Person; body: string; at: string | number; suggestion?: Suggestion | undefined; draft?: Extract<Draft, { type: 'reply' }> };
  const all: Entry[] = [
    ...t.comments.map((c) => ({ id: c.id, parent: c.parentId, author: c.author, body: c.body, at: c.createdAt, suggestion: c.suggestion })),
    ...replies.map((d) => ({ id: d.id, parent: d.parentId, author: room.me, body: d.body, at: d.createdAt, draft: d })),
  ];
  const known = new Set(all.map((e) => e.id));
  const order: { e: Entry; depth: number }[] = [];
  const visit = (parent: string | null, depth: number) => {
    for (const e of all) if ((e.parent && known.has(e.parent) ? e.parent : null) === parent) { order.push({ e, depth }); visit(e.id, depth + 1); }
  };
  visit(null, 0);
  const resolve = () => {
    room.unfold(t.id, false);
    room.setReplyTo(null);
    void actNow(id, (d) => {
      const rest = d.drafts.filter((x) => !(x.type === 'resolve' && x.threadId === t.id));
      return { ...d, drafts: t.resolved === !done ? rest : [...rest, { id: `resolve ${t.id}`, createdAt: Date.now(), type: 'resolve', threadId: t.id, resolved: !done }] };
    }, 'addDraft', { id, draft: { type: 'resolve', threadId: t.id, resolved: !done } });
  };
  return (
    <article className={`${css.card} ${css.thread}`} aria-label={`Thread by ${t.comments[0]!.author.name}`} data-thread={t.id}>
      {order.map(({ e, depth }, i) => (
        <div key={e.id} className={depth ? css.nest : i ? css.next : undefined} style={depth > 1 ? { marginLeft: (Math.min(depth, 4) - 1) * 34 + 11 } : undefined}>
          <div className={css.msg}>
            <Avatar person={e.author} size={24} />
            <div className={css.say}>
              <div className={css.line}>
                <b>{e.draft || e.author.id === room.me.id ? 'You' : e.author.name}</b><span>{ago(e.at, true)}</span>{e.draft && <DraftTag />}
                {i === 0 && pending && <span className={css.tag}>{done ? 'Resolving' : 'Reopening'}</span>}
                <span style={{ flex: 1 }} />
                {!e.draft && detail.pull.state === 'open' && <button type="button" className={css.small} onClick={() => { room.setCompose(null); room.setReplyTo({ thread: t.id, comment: e.id }); }}>Reply</button>}
                {i === 0 && (boot.capabilities.resolveThreads || pending) && <button type="button" className={css.small} onClick={resolve}>{done ? 'Reopen' : 'Resolve'}</button>}
                {i === 0 && done && <button type="button" className={css.small} onClick={() => room.unfold(t.id, false)}>Hide</button>}
              </div>
              {e.draft ? <EditableBody draft={e.draft} /> : <Md text={e.body} onRef={room.go} />}
              {e.suggestion && <Fix s={e.suggestion} />}
              {room.replyTo?.thread === t.id && room.replyTo.comment === e.id && <ReplyBox thread={t} to={e.id} name={e.author.name} />}
            </div>
          </div>
        </div>
      ))}
    </article>
  );
}

function ReplyBox({ thread, to, name }: { thread: Thread; to: string; name: string }) {
  const { id, setReplyTo } = useRoom();
  const [text, setText] = useText(`reply ${id} ${thread.id} ${to}`);
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { box.current?.focus({ preventScroll: true }); box.current?.closest('article')?.scrollIntoView({ block: 'nearest' }); }, []);
  const send = () => {
    if (!text.trim()) return;
    void newDraft(id, { type: 'reply', threadId: thread.id, parentId: to, body: text.trim() }).then((ok) => { if (ok) { setText(''); setReplyTo(null); } });
  };
  return (
    <div className={css.reply}>
      <textarea ref={box} rows={1} aria-label={`Reply to ${name}`} placeholder={`Reply to ${name}`} value={text} onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } else if (e.key === 'Escape') { e.preventDefault(); setReplyTo(null); } }} />
      <Button kind="quiet" style={{ color: 'var(--mid)' }} onClick={() => { setText(''); setReplyTo(null); }}>Cancel</Button>
      <Button kind="main" disabled={!text.trim()} onClick={send}>Add draft</Button>
    </div>
  );
}

function Composer({ spot }: { spot: Spot }) {
  const { id, compose, setCompose, addComment } = useRoom();
  const [text, setText] = useText(`comment ${id} ${compose!.path} ${spot.side} ${spot.line}`);
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { box.current?.focus({ preventScroll: true }); box.current?.closest('form')?.scrollIntoView({ block: 'nearest' }); }, []);
  const send = () => {
    if (!text.trim()) return;
    void addComment({ type: 'comment', path: compose!.path, side: spot.side, line: spot.line, body: text.trim() }).then((ok) => { if (ok) { setText(''); setCompose(null); } });
  };
  return (
    <form className={`${css.card} ${css.compose}`} onSubmit={(e) => { e.preventDefault(); send(); }}>
      <textarea ref={box} rows={3} aria-label="Comment on this line" placeholder="Leave a comment" value={text} onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && e.metaKey) { e.preventDefault(); send(); } else if (e.key === 'Escape') { e.preventDefault(); setCompose(null); } }} />
      <div><Button kind="quiet" onClick={() => { setText(''); setCompose(null); }}>Cancel</Button><Button kind="main" type="submit" disabled={!text.trim()}>Add draft</Button></div>
    </form>
  );
}

/** A draft in reading or writing form. Saves when you are done. */
function EditableBody({ draft, open, onOpen }: { draft: CommentDraft | Extract<Draft, { type: 'reply' }>; open?: boolean; onOpen?: (open: boolean) => void }) {
  const { id, go } = useRoom();
  const [own, setOwn] = useState(false);
  const [text, setText] = useState(draft.body);
  const editing = open ?? own;
  const set = onOpen ?? setOwn;
  useEffect(() => { if (editing) setText(draft.body); }, [editing]);
  const save = () => {
    const body = text.trim();
    set(false);
    if (body !== draft.body && (body || draft.type === 'comment')) void actNow(id, (d) => ({ ...d, drafts: d.drafts.map((x) => (x.id === draft.id ? { ...x, body } as Draft : x)) }), 'updateDraft', { draftId: draft.id, body });
  };
  if (editing) {
    return (
      <>
        <textarea className={css.area} autoFocus aria-label="Edit draft comment" rows={3} value={text} onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && e.metaKey) { e.preventDefault(); save(); } else if (e.key === 'Escape') { e.preventDefault(); set(false); } }} />
        <div className={css.acts}><Button kind="main" className={css.go} onClick={save}>Done</Button><Button onClick={() => set(false)}>Cancel</Button></div>
      </>
    );
  }
  return (
    <>
      {draft.body && <div className={draft.type === 'comment' ? css.body : undefined}><Md text={draft.body} onRef={go} /></div>}
      {draft.type === 'reply' && <><Problem draft={draft} /><div className={css.acts}><Button onClick={() => set(true)}>Edit</Button><Button onClick={() => void dropDraft(id, draft.id)}>Remove from review</Button></div></>}
    </>
  );
}

function DraftCard({ draft }: { draft: CommentDraft }) {
  const room = useRoom();
  const [editing, setEditing] = useState(false);
  const { origin } = draft;
  const chat = origin && `note ${origin.source} ${origin.annotationId}`;
  const from = origin && (room.boot.sources.find((s) => s.id === origin.source)?.name ?? origin.source);
  return (
    <article className={`${css.card} ${css.mine}`} aria-label="Your draft" data-draft={draft.id}>
      <div className={css.in}>
        <div className={css.top}>{origin ? <span className={css.dot} data-tone="warn" /> : <Avatar person={room.me} size={24} />}<b>You</b><span>{from ? `from ${from}` : ago(draft.createdAt, true)}</span><span className={css.push}><DraftTag draft={draft} /></span></div>
        <EditableBody draft={draft} open={editing} onOpen={setEditing} />
        {draft.suggestion && <Fix s={draft.suggestion} />}
        <Problem draft={draft} />
        {!editing && (
          <div className={css.acts}>
            <Button onClick={() => setEditing(true)}>{draft.body ? 'Edit' : 'Add a comment'}</Button>
            <Button onClick={() => void dropDraft(room.id, draft.id)}>Remove from review</Button>
            {chat && room.boot.capabilities.ai && room.openChat !== chat && <AskButton chat={chat} />}
          </div>
        )}
      </div>
      {chat && room.openChat === chat && <NoteChat chat={chat} quote={draft.body} at={draft} onUse={(body) => void act('updateDraft', { draftId: draft.id, body })} />}
    </article>
  );
}

function AskButton({ chat }: { chat: string }) {
  const { detail, setOpenChat } = useRoom();
  const n = detail.messages.filter((m) => m.conversation === chat).length;
  return <Button onClick={() => setOpenChat(chat)}>{n ? `Show thread (${n})` : 'Ask about this'}</Button>;
}

function NoteCard({ note: a }: { note: SourceAnnotation }) {
  const room = useRoom();
  const chat = `note ${a.source} ${a.id}`;
  const accept = (body = a.body) => void room.addComment({ type: 'comment', path: a.path, side: a.side, line: a.endLine, body, ...(a.suggestion ? { suggestion: a.suggestion } : {}), origin: { source: a.source, annotationId: a.id } });
  const dismiss = () => void actNow(room.id, (d) => ({ ...d, annotations: d.annotations.filter((x) => x.source !== a.source || x.id !== a.id) }), 'dismiss', { id: room.id, source: a.source, annotationId: a.id, dismissed: true });
  return (
    <article className={css.card} aria-label={`${a.source} annotation`} data-note={a.id}>
      <div className={css.in}>
        <div className={css.top}><span className={css.dot} data-tone={a.tone} /><b>{room.boot.sources.find((s) => s.id === a.source)?.name ?? a.source}</b><span>{a.title}</span>{a.stale && <span className={`${css.tag} ${css.old} ${css.push}`}>From an earlier version</span>}</div>
        <div className={css.body}><Md text={a.body} onRef={room.go} /></div>
        {a.suggestion && <Fix s={a.suggestion} />}
        <div className={css.acts}>
          {room.detail.pull.state === 'open' && <Button kind="main" className={css.go} onClick={() => accept()}>Accept</Button>}
          {room.boot.capabilities.ai && room.openChat !== chat && <AskButton chat={chat} />}
          <Button onClick={dismiss}>Dismiss</Button>
        </div>
      </div>
      {room.openChat === chat && <NoteChat chat={chat} quote={`${a.title}. ${a.body}`} at={{ path: a.path, side: a.side, line: a.endLine }} onUse={(body) => accept(body)} />}
    </article>
  );
}

/** Why a question cannot be sent right now, or null. */
export const cannotAsk = (boot: Boot) => (!boot.capabilities.ai ? 'Your client has no AI.' : boot.client.state === 'ok' || boot.client.state === 'degraded' ? null : boot.client.state === 'signedOut' ? 'Sign in to ask questions.' : 'You can ask again when the client is back.');

function NoteChat({ chat, quote, at, onUse }: { chat: string; quote: string; at: { path: string; side: Side; line: number | null }; onUse(text: string): void }) {
  const room = useRoom();
  const messages = room.detail.messages.filter((m) => m.conversation === chat);
  const [tall, setTall] = useState(false);
  const [text, setText] = useText(`ask ${room.id} ${chat}`);
  const list = useRef<HTMLDivElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const size = messages.length;
  const words = messages.at(-1)?.text.length ?? 0;
  useEffect(() => { input.current?.focus({ preventScroll: true }); }, []);
  // The newest words stay in view, and so does the whole card when it grows.
  useLayoutEffect(() => { const l = list.current; if (l && l.scrollHeight - l.scrollTop - l.clientHeight < 160) l.scrollTop = l.scrollHeight; }, [words]);
  useLayoutEffect(() => { const l = list.current; if (l) l.scrollTop = l.scrollHeight; requestAnimationFrame(() => card.current?.scrollIntoView({ block: 'nearest' })); }, [size, tall]);
  const context = { path: at.path, side: at.side, ...(at.line ? { line: at.line } : {}), quote };
  const blocked = cannotAsk(room.boot);
  const busy = messages.at(-1)?.state === 'streaming';
  const send = () => { if (text.trim() && !blocked && !busy) { void act('ask', { id: room.id, conversation: chat, text: text.trim(), context }); setText(''); } };
  return (
    <div className={css.chat} ref={card}>
      <div className={css.chatTop}><span>Your questions to AI. Only you can see these.</span><button type="button" onClick={() => setTall(!tall)}>{tall ? 'Shorter' : 'Taller'}</button><button type="button" onClick={() => room.setOpenChat(null)}>Hide</button></div>
      {size > 0 && (
        <div className={css.msgs} ref={list} tabIndex={0} aria-label="Thread messages" style={{ maxHeight: tall ? 520 : 270 }}>
          {messages.map((m) => (
            <div key={m.id} className={css.msg}>
              {m.role === 'user' ? <Avatar person={room.me} size={24} /> : <AiMark />}
              <div className={css.say}>
                <div className={css.line} style={{ minHeight: 24 }}><b style={{ flex: 1 }}>{m.role === 'user' ? 'You' : 'AI'}</b>{m.role === 'assistant' && m.state === 'done' && room.detail.pull.state === 'open' && <button type="button" className={css.use} onClick={() => onUse(m.text)}>Use as comment</button>}</div>
                <Answer m={m} context={context} />
              </div>
            </div>
          ))}
        </div>
      )}
      <div className={css.askBox}>
        <input ref={input} aria-label="Ask about this comment" disabled={blocked !== null} placeholder={blocked ?? (size ? 'Ask a follow-up' : 'Ask why, or how to word it')} value={text} onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) send(); else if (e.key === 'Escape') { e.preventDefault(); room.setOpenChat(null); } }} />
        <SendButton message={messages.at(-1)} disabled={!text.trim() || blocked !== null} onSend={send} />
      </div>
    </div>
  );
}

export function SendButton({ message, disabled, onSend, size = 28 }: { message: ChatMessage | undefined; disabled: boolean; onSend(): void; size?: number }) {
  const style = { width: size, height: size };
  if (message?.state === 'streaming') return <button type="button" className={css.send} style={style} aria-label="Stop" title="Stop" onClick={() => void act('stopAnswer', { messageId: message.id })}><Icon name="stop" size={14} fill /></button>;
  return <button type="button" className={css.send} style={style} aria-label="Send" title="Send" disabled={disabled} onClick={onSend}><Icon name="send" size={size / 2} width={2} /></button>;
}

/** One message, with what went wrong if it did. */
export function Answer({ m, context }: { m: ChatMessage; context: { path?: string; side?: Side; line?: number; quote?: string } }) {
  const room = useRoom();
  return (
    <div>
      {m.text ? <Md text={m.text} onRef={room.go} /> : m.state === 'streaming' ? <span className={css.dim} role="status" style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}><Spinner size={12} />Thinking</span> : null}
      {(m.state === 'failed' || m.state === 'stopped') && (
        <div className={css.dim} role="status" style={{ marginTop: m.text ? 6 : 0 }}>{m.state === 'failed' ? 'The answer did not arrive.' : 'Stopped.'} <button type="button" className={css.stopBtn} disabled={cannotAsk(room.boot) !== null} onClick={() => void act('askAgain', { id: room.id, messageId: m.id, context })}>Try again</button></div>
      )}
    </div>
  );
}
export { css as notes };
