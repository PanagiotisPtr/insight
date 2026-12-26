// A small client that is right, except for the one thing that BREAK names.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { ErrorCode, RpcError, run, type ChangeInput, type Session, type SubmitResult } from '@insight/client-sdk';

const how = process.env.BREAK ?? '';
const store = process.env.STORE!;
type State = { posted: Record<string, SubmitResult>; bodies: string[] };
const state: State = existsSync(store) ? JSON.parse(readFileSync(store, 'utf8')) as State : { posted: {}, bodies: [] };
const save = () => writeFileSync(store, JSON.stringify(state));
const raw = (m: unknown) => process.stdout.write(JSON.stringify(m) + '\n');

const me = { id: 'me', name: 'Sam' };
const now = '2026-01-01T10:00:00Z';
const patch = '@@ -1,2 +1,2 @@\n const a = 1;\n-const b = 2;\n+const b = 3;\n';
const pull = {
  id: 'r#1', repo: 'r', number: 1, title: 'One', author: me, state: 'open' as const, sourceBranch: 'a', targetBranch: 'main', revision: 'c1', createdAt: now, updatedAt: now,
  revisions: [{ id: 'c0', number: 1, createdAt: now, title: 'First' }, { id: how === 'list' ? 'c9' : 'c1', number: 2, createdAt: now, title: 'Second' }],
  additions: 1, deletions: 1, approvals: { needed: 1 }, checks: { passed: 0, failed: 0, total: 0 },
};
const reviewed = (): ChangeInput => ({ type: 'pullRequest.set', pullRequest: { ...pull, reviews: state.bodies.length && how !== 'silent' ? [{ person: me, decision: 'comment', revision: 'c1', at: now }] : [] } });
const threads = (): ChangeInput[] => state.bodies.map((body, i) => ({ type: 'thread.set', thread: { id: `t${i}`, pullRequest: pull.id, path: 'a.ts', line: 1, comments: [{ id: `c${i}`, author: how === 'someone' ? { id: 'bot', name: 'Bot' } : me, body, createdAt: now }] } }));
const cursor = () => `at ${state.bodies.length}`;
let session: Session;

if (how === 'log') console.log('Starting up');
if (how === 'early') raw({ jsonrpc: '2.0', id: 900, method: 'sync/push', params: { cursor: 'x', changes: [] } });

run({
  'initialize': () => ({ protocolVersion: '1.0', client: { name: 'Test client', version: '1' }, reviewer: me, capabilities: { ai: true, fileContent: true, compareRevisions: true, revisionSummary: true, refresh: true } }),
  'sync/start': ({ cursor: c }) => ({ mode: c !== null && (how === 'lost' || /^at \d+$/.test(c)) ? 'resume' : 'snapshot' }),
  async started(s, from) {
    session = s;
    if (from !== null && /^at \d+$/.test(from)) return;
    if (from !== null && how === 'lost') return;
    if (how === 'schema') return void raw({ jsonrpc: '2.0', id: 901, method: 'sync/push', params: { cursor: 'x', changes: [{ type: 'pullRequest.set', pullRequest: { ...pull, title: 7 } }], snapshotComplete: true } });
    if (how === 'order') {
      raw({ jsonrpc: '2.0', id: 902, method: 'sync/push', params: { cursor: 'x', changes: [{ type: 'pullRequest.set', pullRequest: pull }] } });
      raw({ jsonrpc: '2.0', id: 903, method: 'sync/push', params: { cursor: cursor(), changes: [], snapshotComplete: true } });
      return;
    }
    await s.push({ cursor: cursor(), changes: [...(how === 'stranger' ? [] : [reviewed()]), ...(how === 'stranger' ? [{ type: 'walkthrough.set' as const, pullRequest: 'r#9', revision: 'c1', markdown: 'x' }, { type: 'pullRequest.set' as const, pullRequest: pull }] : []), ...(how === 'amnesia' ? [] : threads())], snapshotComplete: how !== 'endless' });
  },
  'pullRequest/refresh': () => ({ changes: how === 'erase' ? [{ type: 'pullRequest.update', pullRequest: { id: 'r#8', title: 'Who?' } }] : how === 'older' ? [{ type: 'pullRequest.update', pullRequest: { id: 'r#1', updatedAt: '2025-01-01T10:00:00Z' } }] : [{ type: 'pullRequest.update', pullRequest: { id: 'r#1', checks: { passed: 1, failed: 0, total: 1 } } }] }),
  'revisions/summarize': () => ({ markdown: how === 'mute' ? ' ' : 'It changes b.' }),
  'revision/files': ({ revision, base }) => {
    if (base !== undefined && base !== 'c0' && how !== 'anybase') throw new RpcError(ErrorCode.invalidParams, 'No such revision');
    if (base === 'c0') return { files: [{ path: 'a.ts', status: 'modified', additions: 1, deletions: 1, patch: how === 'between' ? patch.replace('b = 3', 'b = 5') : patch.replace('b = 2', 'b = 0') }] };
    if (revision === 'c0' && how !== 'past') return { files: [{ path: 'a.ts', status: 'modified', additions: 1, deletions: 1, patch: patch.replace('b = 3', 'b = 0') }] };
    if (revision !== 'c1') throw new RpcError(ErrorCode.invalidParams, 'No such revision');
    return { files: [{ path: 'a.ts', status: 'modified', additions: how === 'patch' ? 2 : 1, deletions: 1, patch }] };
  },
  'file/content': ({ side }) => ({ content: `const a = 1;\nconst b = ${side === 'old' ? 2 : how === 'content' ? 4 : 3};\n` }),
  'review/submit': ({ submissionId, items }) => {
    const before = state.posted[submissionId];
    if (before && how !== 'twice') return before;
    for (const i of items) if (i.type === 'comment') state.bodies.push(i.body);
    state.posted[submissionId] = { status: 'accepted', decisionPosted: true, failed: [], changes: [] };
    save();
    void session.push({ cursor: cursor(), changes: [reviewed(), ...threads()] });
    return state.posted[submissionId];
  },
  'review/status': ({ submissionId }) => {
    const result = how === 'forget' ? undefined : state.posted[submissionId];
    return result ? { state: 'finished', result } : { state: 'unknown' };
  },
  'ai/send': ({ progressToken }, signal) => new Promise((resolve, reject) => {
    const token = how === 'token' ? 'mine' : progressToken;
    if (how === 'kindless') raw({ jsonrpc: '2.0', method: '$/progress', params: { token, text: 'It ' } });
    else if (how !== 'quiet') session.think(token, 'Reading a.ts');
    if (how === 'leak') session.write(token, 'Reading a.ts');
    if (how === 'again') for (const text of ['It ', 'It changes ', 'It changes b.']) session.write(token, text);
    else if (how !== 'quiet') for (const text of ['It ', 'changes ', 'b.']) session.write(token, text);
    const t = setTimeout(() => resolve({ text: 'It changes b.' }), how === 'quiet' ? 5000 : 600);
    if (how !== 'cancel') signal.addEventListener('abort', () => { clearTimeout(t); reject(new RpcError(ErrorCode.cancelled, 'Cancelled')); });
  }),
  ...(how === 'stay' ? { shutdown: () => { process.stdin.removeAllListeners(); setInterval(() => {}, 1000); } } : {}),
});
