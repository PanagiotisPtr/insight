import { randomUUID } from 'node:crypto';
import { ErrorCode, RpcError, type Change, type FileChange, type HostParams, type PullRequest, type SubmitResult, type Thread } from '@insight/protocol';
import { sleep, TestHost, words, type Command } from './host.ts';

export type { Command };
export type Result = { rule: string; title: string; status: 'pass' | 'fail' | 'skip'; detail: string };
export type Options = {
  /** The id of a pull request that may get a real comment. Without it, nothing is submitted. */
  submitTo?: string;
  env?: Record<string, string>;
  /** How long to wait for an answer, in ms. */
  patience?: number;
  onResult?: (r: Result) => void;
};

export const RULES = {
  'start': 'Starts, and answers initialize',
  'sync-start': 'A first sync is a snapshot',
  'snapshot': 'The snapshot arrives and says when it is complete',
  'order': 'Pushes wait: after sync/start, and one at a time',
  'schema': 'Every message matches the schema',
  'messages': 'Standard output has JSON-RPC messages and nothing else',
  'references': 'Changes only point at things that exist',
  'files': 'revision/files returns patches that add up',
  'file-content': 'file/content matches the patches',
  'ai': 'ai/send answers, and streams with the token it was given',
  'walkthrough': 'walkthrough/generate returns markdown',
  'hover': 'hover/get returns a card or null',
  'cancel': 'A cancelled request stops',
  'parallel': 'A slow answer does not block other requests',
  'unknown': 'What it does not know or have gets an error, and it keeps running',
  'submit': 'review/submit posts, and the comment comes back',
  'submit-once': 'The same submission is never posted twice',
  'status': 'review/status knows every submission, also after a restart',
  'shutdown': 'Stops when asked',
  'resume': 'A restart carries on from the cursor',
  'lost-cursor': 'An unknown cursor leads to a snapshot',
} as const;
type Rule = keyof typeof RULES;

const REPO_LINE = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;
/** Checks a patch and returns the lines it shows of each side. */
export function readPatch(f: FileChange): { error: string | null; old: Map<number, string>; new: Map<number, string> } {
  const sides = { old: new Map<number, string>(), new: new Map<number, string>() };
  const bad = (error: string) => ({ error: `${f.path}: ${error}`, ...sides });
  if (f.patch === null) return { error: null, ...sides };
  const lines = f.patch.split('\n');
  if (lines.at(-1) === '') lines.pop();
  if (lines.length && !REPO_LINE.test(lines[0]!)) return bad(`the patch has to start at the first @@ line, and starts with "${lines[0]!.slice(0, 40)}"`);
  let [o, n, oLeft, nLeft, plus, minus] = [0, 0, 0, 0, 0, 0];
  for (const l of lines) {
    if (oLeft === 0 && nLeft === 0) {
      if (l[0] === '\\') continue;
      const m = REPO_LINE.exec(l);
      if (!m) return bad(`expected a @@ line, and got "${l.slice(0, 40)}"`);
      o = Number(m[1]); oLeft = Number(m[2] ?? 1); n = Number(m[3]); nLeft = Number(m[4] ?? 1);
      continue;
    }
    if (l[0] === '\\') continue;
    const text = l.slice(1).replace(/\r$/, '');
    if (l[0] !== '+') { sides.old.set(o++, text); oLeft--; if (l[0] === '-') minus++; }
    if (l[0] !== '-') { sides.new.set(n++, text); nLeft--; if (l[0] === '+') plus++; }
    if (oLeft < 0 || nLeft < 0) return bad('a @@ line announces fewer lines than follow it');
  }
  if (oLeft || nLeft) return bad('a @@ line announces more lines than follow it');
  if (plus !== f.additions || minus !== f.deletions) return bad(`additions and deletions say +${f.additions} −${f.deletions}, and the patch has +${plus} −${minus}`);
  return { error: null, ...sides };
}

/** What Insight would have stored. */
class Mirror {
  pulls = new Map<string, PullRequest>();
  threads = new Map<string, Thread>();
  problems = new Set<string>();
  apply(changes: Change[], sources: Set<string>, fields: Set<string>) {
    const needs = (pull: string, what: string) => { if (!this.pulls.has(pull)) this.problems.add(`${what} belongs to pull request "${pull}", which was not sent before it.`); };
    const span = (what: string, a: { startLine: number; endLine: number }) => { if (a.endLine < a.startLine) this.problems.add(`${what} ends on line ${a.endLine}, before it starts on line ${a.startLine}.`); };
    for (const c of changes) {
      switch (c.type) {
        case 'pullRequest.set':
          this.pulls.set(c.pullRequest.id, c.pullRequest);
          for (const k of Object.keys(c.pullRequest.fields)) if (!fields.has(k)) this.problems.add(`Pull request "${c.pullRequest.id}" has the field "${k}", which initialize did not declare.`);
          break;
        case 'pullRequest.remove': this.pulls.delete(c.id); break;
        case 'thread.set': {
          needs(c.thread.pullRequest, `Thread "${c.thread.id}"`);
          const ids = new Set(c.thread.comments.map((x) => x.id));
          for (const x of c.thread.comments) if (x.parentId && !ids.has(x.parentId)) this.problems.add(`Comment "${x.id}" replies to "${x.parentId}", which is not in its thread.`);
          this.threads.set(c.thread.id, c.thread);
          break;
        }
        case 'thread.remove': this.threads.delete(c.id); break;
        case 'annotations.set':
          needs(c.pullRequest, `An annotation from "${c.source}"`);
          if (!sources.has(c.source)) this.problems.add(`Annotations come from the source "${c.source}", which initialize did not declare.`);
          if (new Set(c.items.map((i) => i.id)).size < c.items.length) this.problems.add(`Two annotations from "${c.source}" have the same id.`);
          for (const i of c.items) span(`Annotation "${i.id}"`, i);
          break;
        case 'walkthrough.set': needs(c.pullRequest, 'A walkthrough'); break;
        case 'activity.add': needs(c.activity.pullRequest, `Activity "${c.activity.id}"`);
      }
    }
  }
  /** How many comments have this text. */
  said(text: string) { let n = 0; for (const t of this.threads.values()) for (const c of t.comments) if (c.body.includes(text)) n++; return n; }
}

/** Runs a client and checks every rule of the contract. */
export async function conformance(command: Command, { submitTo, env = {}, patience = 15_000, onResult = () => {} }: Options = {}): Promise<Result[]> {
  const results: Result[] = [];
  const say = (rule: Rule, status: Result['status'], detail = '') => {
    if (results.some((r) => r.rule === rule)) return;
    const r = { rule, title: RULES[rule], status, detail };
    results.push(r);
    onResult(r);
  };
  const verdict = (rule: Rule, problems: Iterable<string>, detail = '') => {
    const p = [...problems];
    say(rule, p.length ? 'fail' : 'pass', p.length ? p.slice(0, 3).join(' ') + (p.length > 3 ? ` And ${p.length - 3} more.` : '') : detail);
  };
  const check = async (rule: Rule, run: () => Promise<string | void>) => {
    try { say(rule, 'pass', (await run()) ?? ''); } catch (e) { say(rule, 'fail', words(e)); }
  };
  const need: (ok: unknown, text: string) => asserts ok = (ok, text) => { if (!ok) throw new Error(text); };

  const hosts: TestHost[] = [];
  const open = () => { const h = new TestHost(command, env, patience); hosts.push(h); return h; };
  const mirror = new Mirror();
  const collected = (k: keyof TestHost['wrong']) => new Set(hosts.flatMap((h) => [...h.wrong[k]]));
  const finish = async () => {
    await Promise.all(hosts.map((h) => h.kill()));
    const strays = collected('progress');
    const streams = results.find((r) => r.rule === 'ai' && r.status !== 'skip') ?? results.find((r) => r.rule === 'walkthrough');
    if (strays.size && streams?.status === 'pass') Object.assign(streams, { status: 'fail', detail: [...strays].slice(0, 3).join(' ') });
    verdict('order', collected('order'));
    verdict('schema', collected('schema'));
    verdict('messages', collected('messages'));
    if (mirror.pulls.size) verdict('references', mirror.problems);
    for (const rule of Object.keys(RULES) as Rule[]) say(rule, 'skip', 'An earlier rule failed first.');
    const at = Object.keys(RULES);
    return results.sort((a, b) => at.indexOf(a.rule) - at.indexOf(b.rule));
  };

  // ---- The first run ----

  const a = open();
  try {
    const info = await a.initialize();
    need(info.protocolVersion.split('.')[0] === '1', `The client speaks version ${info.protocolVersion} of the contract. This command checks version 1.`);
    say('start', 'pass', `${info.client.name} ${info.client.version}`);
  } catch (e) {
    await sleep(50); // A client that crashed closes its output first.
    say('start', 'fail', a.exited ? `The client stopped before it answered. The last line on standard error was: ${a.lastWords || '(nothing)'}` : words(e));
    return finish();
  }
  const info = a.info!;
  const can = info.capabilities;
  const sources = new Set(info.sources.map((s) => s.id));
  const fields = new Set(info.fields.map((f) => f.key));
  const listen = (h: TestHost) => { h.onPush = (p) => mirror.apply(p.changes, sources, fields); };
  listen(a);

  await check('sync-start', async () => { need(await a.startSync(null) === 'snapshot', 'Insight has no cursor yet, so the answer to sync/start has to be "snapshot".'); });
  if (!a.mode) return finish();
  await check('snapshot', async () => {
    need(await a.snapshot(), a.exited ? `The client stopped during the snapshot. ${a.lastWords}` : 'The last push of a snapshot needs "snapshotComplete": true, and none came.');
    return `${mirror.pulls.size} pull requests in ${a.pushes.length} pushes`;
  });
  if (!a.complete) return finish();

  // ---- Code ----

  const open5 = [...mirror.pulls.values()].filter((p) => p.state === 'open').slice(0, 5);
  const code = new Map<string, FileChange[]>();
  await check('files', async () => {
    need(open5.length, 'There is no open pull request to look at.');
    for (const p of open5) {
      const all: FileChange[] = [];
      const pages = new Set<string>();
      for (let page: string | null = null; ;) {
        const r: { files: FileChange[]; nextPage: string | null } = await a.ask('revision/files', { pullRequest: p.id, revision: p.revision, page });
        all.push(...r.files);
        if (r.nextPage === null) break;
        need(!pages.has(r.nextPage), `revision/files returned page "${r.nextPage}" twice for ${p.id}.`);
        pages.add(page = r.nextPage);
      }
      need(new Set(all.map((f) => f.path)).size === all.length, `revision/files returned a file twice for ${p.id}.`);
      for (const f of all) { const { error } = readPatch(f); need(!error, `${p.id}, ${error}`); }
      const sum = (k: 'additions' | 'deletions') => all.reduce((n, f) => n + f[k], 0);
      need(sum('additions') === p.additions && sum('deletions') === p.deletions, `${p.id} says +${p.additions} −${p.deletions}, and its files add up to +${sum('additions')} −${sum('deletions')}.`);
      code.set(p.id, all);
    }
    return `${[...code.values()].flat().length} files in ${open5.length} pull requests`;
  });
  const [pull, file] = [...code].flatMap(([id, files]) => files.filter((f) => f.status === 'modified' && f.patch).map((f) => [mirror.pulls.get(id)!, f] as const))[0] ?? [open5[0], undefined];
  if (!pull) return finish();
  const at = { pullRequest: pull.id, revision: pull.revision };

  if (!can.fileContent) say('file-content', 'skip', 'Not offered: capabilities.fileContent is false.');
  else if (!file) say('file-content', 'skip', 'None of the first pull requests has a modified text file.');
  else await check('file-content', async () => {
    const shown = readPatch(file);
    for (const side of ['old', 'new'] as const) {
      const { content } = await a.ask('file/content', { ...at, path: file.path, side });
      const lines = content.split('\n').map((l) => l.replace(/\r$/, ''));
      for (const [n, text] of shown[side]) need(lines[n - 1] === text, `Line ${n} of the ${side} ${file.path} is "${(lines[n - 1] ?? '').slice(0, 60)}", and the patch says "${text.slice(0, 60)}".`);
    }
  });

  // ---- What the client offers ----

  const line = file ? [...readPatch(file).new.keys()][0]! : 1;
  const chat = (token: string): HostParams<'ai/send'> => ({ conversationId: randomUUID(), messages: [{ role: 'user', text: 'What does this change do?' }], context: { ...at }, progressToken: a.token(token) });
  const point: HostParams<'hover/get'> | null = file ? { ...at, path: file.path, side: 'new', line, column: 1, text: /[\w$]+/.exec(readPatch(file).new.get(line)!)?.[0] ?? 'x' } : null;
  const slow = Math.max(patience, 60_000);
  if (can.ai) await check('ai', async () => {
    const r = await a.ask('ai/send', chat('chat-1'), slow);
    need(r.text.trim(), 'The answer is empty.');
    const paths = new Set((code.get(pull.id) ?? []).map((f) => f.path));
    const odd = can.fileContent ? undefined : r.references.find((x) => !paths.has(x.path));
    need(!odd, `The answer refers to ${odd?.path}, which is not part of the pull request.`);
    return a.progress.get('chat-1')!.length ? 'Streams' : 'Does not stream. The answer appears all at once.';
  }); else say('ai', 'skip', 'Not offered: capabilities.ai is false.');
  if (can.walkthroughGenerate) await check('walkthrough', async () => {
    const r = await a.ask('walkthrough/generate', { ...at, progressToken: a.token('walk-1') }, slow);
    need(r.markdown.trim(), 'The walkthrough is empty.');
  }); else say('walkthrough', 'skip', 'Not offered: capabilities.walkthroughGenerate is false.');
  if (can.hover && point) await check('hover', async () => {
    const r = await a.ask('hover/get', point, 5000);
    const odd = r?.rows.find((x) => x.source && !sources.has(x.source));
    need(!odd, `A row comes from the source "${odd?.source}", which initialize did not declare.`);
  }); else say('hover', 'skip', can.hover ? 'There is no code to point at.' : 'Not offered: capabilities.hover is false.');

  if (!can.ai && !can.walkthroughGenerate && !can.hover) say('cancel', 'skip', 'The client offers nothing that Insight cancels.');
  else {
    const tried: { late: boolean; problem: string | null }[] = [];
    if (can.ai) tried.push(await a.cancel('ai/send', chat('chat-2'), 'chat-2', 40));
    if (can.walkthroughGenerate) tried.push(await a.cancel('walkthrough/generate', { ...at, progressToken: a.token('walk-2') }, 'walk-2', 40));
    if (can.hover && point) tried.push(await a.cancel('hover/get', point, null, 0));
    const problems = tried.flatMap((t) => t.problem ?? []);
    if (!problems.length && tried.every((t) => t.late)) say('cancel', 'pass', 'Every answer came before it could be cancelled.');
    else verdict('cancel', problems);
  }
  const long = can.ai ? 'ai/send' as const : can.walkthroughGenerate ? 'walkthrough/generate' as const : null;
  if (!long) say('parallel', 'skip', 'The client offers nothing that takes long.');
  else await check('parallel', async () => {
    let busy = true;
    const work = (long === 'ai/send' ? a.raw(long, chat('chat-3'), slow) : a.raw(long, { ...at, progressToken: a.token('walk-3') }, slow)).catch(() => {}).finally(() => { busy = false; });
    const from = Date.now();
    await a.ask('review/status', { submissionId: `unknown-${randomUUID()}` });
    const took = Date.now() - from;
    need(busy || took < 500, `review/status had to wait ${took} ms for ${long} to finish.`);
    await work;
  });
  await check('unknown', async () => {
    const fails = async (what: string, method: string, params: unknown, code?: number) => {
      const e = await a.raw(method, params).then(() => null, (e: RpcError) => e);
      need(e, `${what} got an answer. It has to be an error.`);
      need(e.code !== ErrorCode.disconnected, `${what} stopped the client. ${a.lastWords}`);
      need(e.code !== ErrorCode.timeout, `${what} got no answer. It has to be an error.`);
      need(code === undefined || e.code === code, `${what} got error ${e.code}. It has to be ${code}.`);
    };
    await fails('The unknown method "insight/later"', 'insight/later', {}, ErrorCode.methodNotFound);
    await fails('revision/files for a revision that does not exist', 'revision/files', { pullRequest: pull.id, revision: `no-such-revision-${randomUUID()}`, page: null });
    a.peer.notify('insight/laterToo', {});
    await a.ask('review/status', { submissionId: `unknown-${randomUUID()}` });
  });

  // ---- Submitting ----

  const text = `Insight conformance check ${randomUUID().slice(0, 8)}`;
  const submissionId = randomUUID();
  let posted: SubmitResult | null = null;
  const settle = (r: SubmitResult) => mirror.apply(r.changes, sources, fields);
  const never = await a.ask('review/status', { submissionId: `unknown-${randomUUID()}` }).then((r) => r.state, words);
  if (never !== 'unknown') say('status', 'fail', `A submission that was never sent has to be "unknown". The answer was: ${never}`);

  const goal = submitTo === undefined ? null : mirror.pulls.get(submitTo);
  if (submitTo === undefined) {
    const why = 'Name a pull request that may get a real comment: --submit-to <id>';
    say('submit', 'skip', why); say('submit-once', 'skip', why); say('status', 'skip', why);
  } else if (!goal) say('submit', 'fail', `The client did not send a pull request with the id "${submitTo}".`);
  else {
    const where = await a.ask('revision/files', { pullRequest: goal.id, revision: goal.revision, page: null }).then((r) => r.files.find((f) => f.patch && readPatch(f).new.size), () => undefined);
    const review: HostParams<'review/submit'> = {
      submissionId, pullRequest: goal.id, revision: goal.revision, decision: 'comment', summary: '',
      items: [{ id: randomUUID(), type: 'comment', path: where?.path ?? 'README.md', side: 'new', line: where ? [...readPatch(where).new.keys()][0]! : null, body: text }],
    };
    const back = async () => { for (let i = 0; i < 100 && !mirror.said(text); i++) await sleep(50); };
    await check('submit', async () => {
      const r = await a.ask('review/submit', review, 30_000);
      settle(r);
      need(r.status === 'accepted', `The review was not accepted. ${r.message ?? r.failed[0]?.reason ?? ''}`);
      await back();
      need(mirror.said(text), 'The comment was accepted but never came back, neither in "changes" nor in a sync/push.');
      posted = r;
      const author = [...mirror.threads.values()].flatMap((t) => t.comments).find((c) => c.body.includes(text))!.author.id;
      need(author === info.reviewer.id, `The posted comment has the author "${author}". The reviewer in initialize is "${info.reviewer.id}".`);
      const now = mirror.pulls.get(goal.id)!;
      need(now.reviews.some((r) => r.person.id === info.reviewer.id && r.revision === goal.revision), 'The review itself never came back. Send the pull request again with the decision in "reviews".');
    });
    if (posted) {
      await check('submit-once', async () => {
        const r = await a.ask('review/submit', review, 30_000);
        settle(r);
        need(r.status === 'accepted', `The same submission got "accepted" first and "${r.status}" the second time.`);
        await sleep(700);
        need(mirror.said(text) === 1, `The same submissionId was sent twice, and the comment was posted ${mirror.said(text)} times.`);
      });
    }
  }

  await check('shutdown', async () => { const p = await a.shutdown(); need(!p, p!); });

  // ---- Again, from the last cursor, and then again after a crash ----

  const cursor = a.pushes.at(-1)!.cursor;
  const known = new Set(a.pushes.flatMap((p) => p.changes.flatMap((c) => (c.type === 'activity.add' ? [c.activity.id] : []))));
  const again = async (h: TestHost, from: string) => {
    listen(h);
    await h.initialize();
    const mode = await h.startSync(from);
    if (mode === 'snapshot') need(await h.snapshot(), 'The snapshot after a restart never completed.');
    else await sleep(400);
    return mode;
  };
  const b = open();
  await check('resume', async () => {
    const mode = await again(b, cursor);
    if (mode === 'snapshot') return 'Sends a full snapshot after every restart. That is allowed, but slow when there is a lot.';
    const twice = b.pushes.flatMap((p) => p.changes).find((c) => c.type === 'activity.add' && known.has(c.activity.id));
    need(!twice, 'After resuming, the client sent something again that came before the cursor.');
    return;
  });
  if (posted) await check('status', async () => {
    const r = await b.ask('review/status', { submissionId });
    need(r.state === 'finished', `After a restart, the posted submission has the state "${r.state}". It has to be "finished".`);
    need(r.result, 'A finished submission needs its "result".');
    need(r.result.status === posted!.status, `The submission was "${posted!.status}", and review/status says "${r.result.status}".`);
  });
  await b.kill();
  const c = open();
  await check('lost-cursor', async () => {
    mirror.threads.clear();
    need(await again(c, 'a-cursor-this-client-never-sent') === 'snapshot', 'The client said "resume" for a cursor it never sent. It has to say "snapshot".');
    need(!posted || mirror.said(text), 'The comment that was posted is not in the next snapshot, so Insight would delete it.');
  });
  if (posted && results.find((r) => r.rule === 'submit-once')?.status === 'pass' && mirror.said(text) > 1) {
    const r = results.find((r) => r.rule === 'submit-once')!;
    r.status = 'fail';
    r.detail = `After a crash and a restart, the comment exists ${mirror.said(text)} times.`;
  }
  await c.shutdown();
  return finish();
}
