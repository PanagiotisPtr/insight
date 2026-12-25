import type { HostParams, HoverCard, Reference } from '@insight/client-sdk';
import { LIMITS, RETRY, TEST, WORKER, type World } from './world.ts';
import type { FileText } from './content.ts';
import { toChange } from './generate.ts';

type Answer = { text: string; references: Reference[] };
/** Cuts an answer up the way a model does: unevenly, and in the middle of words and Markdown. */
export function inPieces(text: string): string[] {
  const sizes = [3, 11, 2, 7, 19, 5, 1, 14, 8], times = Math.ceil(text.length / 2500);
  const out: string[] = [];
  for (let at = 0, i = 0; at < text.length; i++) { const n = sizes[i % sizes.length]! * times; out.push(text.slice(at, at + n)); at += n; }
  return out;
}

const base = (p: string) => p.split('/').pop()!;

/** Scripted answers. A real client would ask a model here. */
export function answer(world: World, { messages, context }: HostParams<'ai/send'>): Answer {
  const pull = world.pulls.get(context.pullRequest);
  const files = (pull && world.files(pull.id, context.revision)) || [];
  const asked = messages.at(-1)!.text.toLowerCase();
  const has = (...words: string[]) => words.some((w) => asked.includes(w));
  if (has('in detail') && files !== 'huge' && files.length) {
    const about = files.filter((f) => f.new !== null);
    const part = (n: number) => {
      const f = about[n % about.length]!, at = firstChange(f), code = f.new!.split('\n').slice(at - 1, at + 5).join('\n');
      return `## ${n + 1}. ${base(f.path)}\n\nThis part starts at [${base(f.path)}:${at}](${f.path}#L${at}). It is **worth a careful look**, because \`${base(f.path)}\` decides what happens next.\n\n\`\`\`\n${code}\n\`\`\`\n\n| Question | Answer |\n| --- | --- |\n| New lines | ${toChange(f).additions} |\n| Removed lines | ${toChange(f).deletions} |\n\n- It keeps the names that were there before\n- It has *no effect* on other files`;
    };
    return { text: Array.from({ length: 40 }, (_, n) => part(n)).join('\n\n'), references: [{ path: about[0]!.path, line: firstChange(about[0]!) }] };
  }
  if (pull?.id === 'acme/relay#482') {
    const fixed = files !== 'huge' && files.some((f) => f.new?.includes('base + jitter(250)'));
    if (has('max_delay', 'longer', 'limit', 'jitter', 'why') || (context.quote?.includes('Jitter') && !has('word'))) {
      return fixed
        ? { text: 'Not any more. Jitter is now added inside `Math.min`, so no wait can go past `MAX_DELAY`.', references: [{ path: RETRY, line: 23 }, { path: LIMITS, line: 3 }] }
        : {
          text: 'Yes, by up to 250 ms. The limit is applied to the base delay first and jitter is added after it.\n\nMoving `jitter` inside `Math.min` keeps the total under one minute. With five attempts the longest wait is about 16 seconds, so only direct callers of `nextDelay` would notice today.',
          references: [{ path: RETRY, line: 23 }, { path: LIMITS, line: 3 }],
        };
    }
    if (has('word', 'phrase', 'shorter', 'kind')) return { text: 'A wait can go up to 250 ms past `MAX_DELAY`, because jitter is added after the limit. Could you move it inside `Math.min`?', references: [{ path: RETRY, line: 23 }] };
    if (has('test')) return { text: 'Two tests cover `nextDelay`. The first checks that waits double, and the second checks the upper limit.\n\nThe second can fail at random: jitter is added after the limit, so about one run in a few goes over. Nothing tests `replay` or a permanent error yet.', references: [{ path: TEST, line: 42, endLine: 44 }, { path: RETRY, line: 43 }] };
    if (has('dead', 'drop', 'lost', 'permanent', '429')) return { text: 'A delivery goes to the dead letter queue in two cases:\n\n- it failed five times\n- the endpoint refused it outright, for example with a 404\n\nIt stays there until someone calls `replay`.', references: [{ path: RETRY, line: 15 }, { path: WORKER, line: 33 }] };
  }
  if (!pull || files === 'huge' || !files.length) return { text: 'This is the demo client, so answers are scripted. A real client would send your question to an AI service.', references: [] };
  const biggest = [...files].sort((a, b) => (b.new?.length ?? 0) - (a.new?.length ?? 0));
  const refs = biggest.slice(0, 2).map((f) => ({ path: f.path, line: firstChange(f) }));
  if (has('test')) {
    const tests = files.filter((f) => /test/.test(f.path));
    return tests.length
      ? { text: `The tests for this change are in ${tests.map((t) => `\`${base(t.path)}\``).join(' and ')}.`, references: tests.map((t) => ({ path: t.path, line: firstChange(t) })) }
      : { text: 'This change adds no tests. The largest changed file would be the first place to cover.', references: refs.slice(0, 1) };
  }
  if (has('risk', 'break', 'wrong', 'safe', 'careful')) return { text: `I would look most closely at \`${base(biggest[0]!.path)}\`, since most of the change is there. ${pull.checks.failed ? 'One check is failing too.' : 'All checks pass.'}`, references: refs };
  return { text: `${pull.summary}\n\nMost of the change is in \`${base(biggest[0]!.path)}\`. This is the demo client, so answers are scripted and I can only say so much.`, references: refs };
}

export function firstChange(f: FileText) {
  const before = (f.old ?? '').split('\n'), after = (f.new ?? '').split('\n');
  const i = after.findIndex((l, n) => l !== before[n]);
  return Math.max(1, i + 1);
}

export function walkthrough(world: World, pullId: string, revision: string): string {
  const pull = world.pulls.get(pullId)!;
  const files = world.files(pullId, revision);
  if (files === 'huge') return `# ${pull.title}\n\nThis is a generated table, so there is little to read. Every row gained a region.\n\n[table-0001.ts:4-8](src/generated/00/table-0001.ts#L4-L8)`;
  const parts = (files ?? []).filter((f) => f.new !== null).map((f) => {
    const from = firstChange(f), total = f.new!.split('\n').length - 1, to = Math.min(total, from + 11);
    const what = f.old === null ? 'This file is new.' : /test/.test(f.path) ? 'The tests follow the new behavior.' : 'This part changed.';
    return `## ${base(f.path)}\n\n${what}\n\n[${base(f.path)}:${from}-${to}](${f.path}#L${from}-L${to})`;
  });
  return `# ${pull.title}\n\n${pull.summary}\n\n${parts.join('\n\n')}`;
}

/** What changed between two revisions, for someone who read the first one. */
export function summarize(change: FileText[] | 'huge'): string {
  if (change === 'huge') return 'Every lookup table was generated again, and each row gained a region. The tables all follow the same pattern.\n\n- [table-0001.ts:4-8](src/generated/00/table-0001.ts#L4-L8)';
  if (!change.length) return 'Nothing of the author’s own changed. This revision only brings in the target branch.';
  const what = (f: FileText) => {
    const link = f.new === null ? `\`${f.path}\`` : `[${base(f.path)}:${firstChange(f)}](${f.path}#L${firstChange(f)})`;
    if (f.new === null) return `${link} is not part of the change any more.`;
    if (f.old === null) return `${link} is new.`;
    if (f.previousPath) return `${link} was called \`${base(f.previousPath)}\` before.${f.old === f.new ? ' Its text is the same.' : ''}`;
    const { additions: plus, deletions: minus } = toChange(f);
    return /base \+ jitter/.test(f.new) && !/base \+ jitter/.test(f.old) ? `${link} adds the jitter before the limit, so no wait goes past \`MAX_DELAY\`.` : `${link} has ${plus} new and ${minus} removed ${plus + minus === 1 ? 'line' : 'lines'}.`;
  };
  return `${change.length === 1 ? 'One file' : `${change.length} files`} changed.\n\n${change.slice(0, 8).map((f) => `- ${what(f)}`).join('\n')}${change.length > 8 ? `\n- And ${change.length - 8} more files.` : ''}`;
}

const row = (label: string, value = '', source?: string, target?: Reference): HoverCard['rows'][number] =>
  ({ label, value, ...(source ? { source } : {}), ...(target ? { target } : {}) });
const KNOWN: Record<string, HoverCard> = {
  jitter: { title: 'jitter(max: number): number', body: 'Returns a random number from 0 to max, so retries do not all arrive at the same moment.', rows: [row('src/lib/random.ts:8', 'Used in 3 places'), row('Production traces', '0.02 ms average', 'traces')] },
  nextDelay: { title: 'nextDelay(attempt: number): number', body: 'How long to wait before the next attempt, in milliseconds. Doubles from one second.', rows: [row('src/delivery/retry.ts:21', 'New in this change', undefined, { path: RETRY, line: 21 }), row('Coverage', 'All lines tested', 'coverage')] },
  MAX_ATTEMPTS: { title: 'const MAX_ATTEMPTS = 5', body: 'Attempts allowed before a delivery moves to the dead letter queue.', rows: [row('src/config/limits.ts:2', 'New in this change', undefined, { path: LIMITS, line: 2 }), row('Code owners', 'Delivery team', 'owners')] },
  MAX_DELAY: { title: 'const MAX_DELAY = 60_000', body: 'The longest wait between two attempts: one minute.', rows: [row('src/config/limits.ts:3', 'New in this change', undefined, { path: LIMITS, line: 3 }), row('Code owners', 'Delivery team', 'owners')] },
  deadLetter: { title: 'deadLetter(d: Delivery, reason: Reason): Promise<void>', body: 'Stores a delivery that will not be retried, so it can be replayed by hand.', rows: [row('src/queue/dead.ts:14', 'Used in 4 places'), row('Production traces', 'About 120 a day', 'traces')] },
};

/** Finds where a name is defined in this pull request. Null when there is nothing to say. */
export function hover(world: World, p: HostParams<'hover/get'>): HoverCard | null {
  if (p.pullRequest === 'acme/relay#482' && KNOWN[p.text]) return KNOWN[p.text]!;
  const files = world.files(p.pullRequest, p.revision);
  if (files === 'huge') return p.text === 'region' ? { title: 'region: string', body: 'Where this row is served from.', rows: [] } : null;
  if (!files || !/^[A-Za-z_]\w{2,}$/.test(p.text)) return null;
  const define = new RegExp(`\\b(?:function|const|class|type|interface|struct|func(?: \\([^)]*\\))?|let)\\s+${p.text}\\b|^type ${p.text}\\b`);
  let found: { path: string; line: number; text: string; note: string } | null = null;
  let uses = 0;
  for (const f of files) {
    const lines = (f.new ?? '').split('\n');
    lines.forEach((text, i) => {
      uses += text.match(new RegExp(`\\b${p.text}\\b`, 'g'))?.length ?? 0;
      if (found || !define.test(text)) return;
      const above = lines[i - 1]?.trim() ?? '';
      found = { path: f.path, line: i + 1, text: text.trim().replace(/\s*\{$/, '').replace(/^export (default )?/, ''), note: above.startsWith('//') ? above.slice(2).trim() : '' };
    });
  }
  if (!found) return null;
  const { path, line, text, note } = found as { path: string; line: number; text: string; note: string };
  const team = world.pulls.get(p.pullRequest)?.fields.team?.[0];
  return {
    title: text, body: note,
    rows: [row(`${path}:${line}`, uses === 1 ? 'Used once here' : `${uses} mentions here`, undefined, { path, line }), ...(team ? [row('Code owners', `${team} team`, 'owners')] : [])],
  };
}
