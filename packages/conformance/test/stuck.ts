// A client that shows Insight's waiting, empty and error screens: it starts slowly, one pull request never gets its
// files, one fails, and one has nothing in it. Asking for a walkthrough of the last one signs the client out.
import { ErrorCode, RpcError, run, type ChangeInput, type Session } from '@insight/client-sdk';

const me = { id: 'me', name: 'Sam' }, jo = { id: 'jo', name: 'Jo' };
const now = '2026-01-01T10:00:00Z';
const pull = (number: number, title: string): ChangeInput => ({ type: 'pullRequest.set', pullRequest: {
  id: `r#${number}`, repo: 'r', number, title, author: jo, state: 'open', sourceBranch: 'a', targetBranch: 'main', revision: 'c1', createdAt: now, updatedAt: now,
  additions: 1, deletions: 1, approvals: { given: 0, needed: 1 }, checks: { passed: 0, failed: 0, total: 0 }, reviewRequests: [{ person: 'me' }],
} });
const never = () => new Promise<never>(() => {});
let session: Session;

run({
  'initialize': async () => {
    await new Promise((r) => setTimeout(r, 2500));
    return { protocolVersion: '1.0', client: { name: 'Stuck client', version: '1' }, reviewer: me, capabilities: { ai: true, walkthroughGenerate: true } };
  },
  'sync/start': () => ({ mode: 'snapshot' }),
  async started(s) {
    session = s;
    await s.push({ cursor: 'a', changes: [pull(1, 'Never arrives'), pull(2, 'Cannot be read'), pull(3, 'Small and quiet')], snapshotComplete: true });
  },
  'revision/files': ({ pullRequest }) => {
    if (pullRequest === 'r#1') return never();
    if (pullRequest === 'r#2') throw new RpcError(ErrorCode.internal, 'The code host is having trouble.');
    return { files: [{ path: 'a.ts', status: 'modified', additions: 1, deletions: 1, patch: '@@ -1,2 +1,2 @@\n const a = 1;\n-const b = 2;\n+const b = 3;\n' }] };
  },
  'walkthrough/generate': ({ pullRequest }) => {
    if (pullRequest === 'r#3') void session.status({ state: 'signedOut', message: 'Sign in again.' });
    return never();
  },
  'review/submit': never,
  'review/status': () => ({ state: 'unknown' }),
});
