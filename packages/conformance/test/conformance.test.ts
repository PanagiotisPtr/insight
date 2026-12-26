import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { conformance, type Result } from '../src/index.ts';

const file = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const failed = (r: Result[]) => r.filter((x) => x.status === 'fail').map((x) => x.rule);
const broken = async (how: string) => conformance(
  { file: process.execPath, args: [file('./broken.ts')] },
  { submitTo: 'r#1', patience: 2500, silence: 1500, env: { BREAK: how, STORE: join(await mkdtemp(join(tmpdir(), 'conformance-')), 'state.json') } },
);

describe.concurrent('conformance', () => {
  test('the demo client passes every rule', async () => {
    const r = await conformance({ file: process.execPath, args: [file('../../mock-client/src/main.ts')] }, { submitTo: 'acme/relay#482', env: { MOCK_DATA: await mkdtemp(join(tmpdir(), 'conformance-')), MOCK_SPEED: '0.2' } });
    expect(r.filter((x) => x.status !== 'pass')).toEqual([]);
  });

  test('the Python client passes', async () => {
    const r = await conformance({ file: 'python3', args: [file('../../../examples/python-client/client.py')] }, { submitTo: 'harbor/ferry#12', env: { CLIENT_STATE: join(await mkdtemp(join(tmpdir(), 'conformance-')), 'state.json') } });
    expect(failed(r)).toEqual([]);
    expect(r.filter((x) => x.status === 'skip').map((x) => x.rule)).toEqual(['file-content', 'ai', 'walkthrough', 'hover']);
  });

  test('a small client passes, and hears what was not checked', async () => {
    const r = await broken('');
    expect(failed(r)).toEqual([]);
    expect(r.filter((x) => x.status === 'skip').map((x) => x.rule)).toEqual(['walkthrough', 'hover']);
  });

  for (const [how, rule, reason] of [
    ['order', 'order', /second sync\/push came before/],
    ['early', 'order', /before the answer to sync\/start/],
    ['twice', 'submit-once', /posted 2 times/],
    ['cancel', 'cancel', /carried on and answered it \d+ ms later/],
    ['schema', 'schema', /pullRequest\.title/],
    ['log', 'messages', /not JSON: Starting up/],
    ['stranger', 'references', /"r#9", which was not sent/],
    ['patch', 'files', /say \+2 −1, and the patch has \+1 −1/],
    ['content', 'file-content', /Line 2 of the new a.ts/],
    ['list', 'revisions', /last revision of r#1 is "c9"/],
    ['between', 'compare', /Line 2 of a.ts in c1 is "const b = 3;"/],
    ['past', 'compare', /No such revision/],
    ['anybase', 'unknown', /"base" that does not exist/],
    ['mute', 'summary', /empty/],
    ['erase', 'references', /"r#8", which was not sent/],
    ['older', 'refresh', /older than what the client sent/],
    ['token', 'ai', /token "mine"/],
    ['kindless', 'schema', /progress: .*kind/],
    ['leak', 'ai', /do not add up to the answer.*character 1/],
    ['again', 'ai', /only the new words/],
    ['quiet', 'ai', /said nothing for 2 seconds/],
    ['forget', 'status', /has the state "unknown"/],
    ['lost', 'lost-cursor', /has to say "snapshot"/],
    ['endless', 'snapshot', /snapshotComplete/],
    ['silent', 'submit', /review itself never came back/],
    ['someone', 'submit', /has the author "bot"/],
    ['amnesia', 'lost-cursor', /not in the next snapshot/],
    ['stay', 'shutdown', /still running/],
  ] as const) test(`a client that breaks "${how}" fails with a clear reason`, async () => {
    const r = await broken(how);
    expect(failed(r)).toContain(rule);
    expect(r.find((x) => x.rule === rule)!.detail).toMatch(reason);
    // One mistake does not look like many.
    expect(failed(r).length).toBeLessThanOrEqual(2);
  });
});
