import { structuredPatch } from 'diff';
import type { FileChange } from '@insight/client-sdk';
import type { FileText } from './content.ts';

/** Turns the old and new text of a file into what the contract asks for. */
export function toChange(f: FileText): FileChange {
  const p = structuredPatch(f.path, f.path, f.old ?? '', f.new ?? '', undefined, undefined, { context: 3 });
  const lines = p.hunks.flatMap((h) => [`@@ -${h.oldLines ? h.oldStart : 0},${h.oldLines} +${h.newLines ? h.newStart : 0},${h.newLines} @@`, ...h.lines]);
  return {
    path: f.path, ...(f.previousPath ? { previousPath: f.previousPath } : {}),
    status: f.old === null ? 'added' : f.new === null ? 'deleted' : f.previousPath ? 'renamed' : 'modified',
    additions: lines.filter((l) => l[0] === '+').length, deletions: lines.filter((l) => l[0] === '-').length,
    patch: lines.length ? lines.join('\n') + '\n' : null,
  };
}

/** The same number every time for the same input. */
export const roll = (seed: number, salt: number) => {
  let x = Math.imul(seed + 1, 0x9e3779b1) ^ Math.imul(salt + 1, 0x85ebca6b);
  x = Math.imul(x ^ (x >>> 15), 0x2c1b3c6d);
  x = Math.imul(x ^ (x >>> 12), 0x297a2d39);
  return ((x ^ (x >>> 15)) >>> 0) / 2 ** 32;
};

const AREAS = [
  { repo: 'acme/relay', package: '@acme/delivery', dir: 'src/delivery', ext: 'ts', team: 'Delivery', nouns: ['delivery batches', 'webhook headers', 'timeouts', 'the send loop'] },
  { repo: 'acme/relay', package: '@acme/queue', dir: 'src/queue', ext: 'ts', team: 'Delivery', nouns: ['queue metrics', 'the claim lock', 'stale claims', 'queue priorities'] },
  { repo: 'acme/relay', package: '@acme/intake', dir: 'src/intake', ext: 'ts', team: 'Delivery', nouns: ['payload parsing', 'content types', 'intake errors', 'idempotency keys'] },
  { repo: 'acme/gateway', package: '@acme/auth', dir: 'src/auth', ext: 'ts', team: 'Security', nouns: ['token checks', 'the login throttle', 'audit events', 'service accounts'] },
  { repo: 'acme/gateway', package: '@acme/routing', dir: 'src/routing', ext: 'ts', team: 'Platform', nouns: ['route matching', 'the health check', 'rate limits', 'request ids'] },
  { repo: 'acme/console', package: '@acme/console', dir: 'app/components', ext: 'tsx', team: 'Console', nouns: ['the endpoint form', 'table sorting', 'empty states', 'the date picker'] },
  { repo: 'acme/console', package: '@acme/billing', dir: 'app/billing', ext: 'tsx', team: 'Console', nouns: ['invoice totals', 'plan limits', 'the usage export', 'card errors'] },
  { repo: 'acme/docs', package: '@acme/docs', dir: 'guides', ext: 'mdx', team: 'Docs', nouns: ['the quick start', 'signature examples', 'the API reference', 'error codes'] },
] as const;
const VERBS = ['Simplify', 'Fix', 'Speed up', 'Add tests for', 'Clean up', 'Log', 'Rework', 'Validate'];
const NAMES = ['parse', 'apply', 'collect', 'merge', 'check', 'format', 'load', 'store'];
const THINGS = ['Batch', 'Header', 'Limit', 'Token', 'Route', 'Record', 'Event', 'Window'];
const pick = <T>(list: readonly T[], seed: number, salt: number): T => list[Math.floor(roll(seed, salt) * list.length)]!;

/** A plausible small pull request. */
export function made(i: number) {
  const area = pick(AREAS, i, 1);
  const noun = pick(area.nouns, i, 2);
  const verb = pick(VERBS, i, 3);
  const files: FileText[] = [];
  const count = 1 + Math.floor(roll(i, 4) * 3);
  for (let f = 0; f < count; f++) {
    const a = pick(NAMES, i, 10 + f), b = pick(THINGS, i, 20 + f);
    const path = `${area.dir}/${b.toLowerCase()}-${a}${f || ''}.${area.ext}`;
    files.push(area.ext === 'mdx' ? prose(path, noun, i + f) : code(path, a + b, b, i + f));
  }
  return { area, title: `${verb} ${noun}`, noun, files };
}

function code(path: string, name: string, type: string, seed: number): FileText {
  const limit = 10 + Math.floor(roll(seed, 5) * 90);
  const shared = [`import { log } from '../lib/log';`, `import type { ${type} } from './types';`, '', `const MAX_${type.toUpperCase()}S = ${limit};`, ''];
  return {
    path,
    old: [...shared, `export function ${name}(input: ${type}[]) {`, '  const out = [];', '  for (const item of input) {', '    if (item) out.push(item);', '  }', '  return out;', '}', ''].join('\n'),
    new: [...shared, `export function ${name}(input: readonly ${type}[], limit = MAX_${type.toUpperCase()}S) {`, '  if (input.length > limit) {', `    log.warn('too many ${type.toLowerCase()}s', { count: input.length, limit });`, '  }',
      `  return input.slice(0, limit).filter(Boolean);`, '}', '', `export const is${type}Empty = (input: readonly ${type}[]) => ${name}(input).length === 0;`, ''].join('\n'),
  };
}

function prose(path: string, noun: string, seed: number): FileText {
  const minutes = 1 + Math.floor(roll(seed, 6) * 9);
  return {
    path,
    old: `# About ${noun}\n\nThis page explains ${noun}.\n`,
    new: `# About ${noun}\n\nThis page explains ${noun}, and takes about ${minutes} minutes to read.\n\n## Before you start\n\nYou need an account and one endpoint that can receive requests.\n`,
  };
}

export const HUGE_FILES = 3000;
/** One file is very long, because that is the hardest thing to draw. The others share the rest evenly. */
const blocksIn = (file: number) => (file === 0 ? 4001 : 2);
/** 100,000 changed lines in 3,000 files. Written directly, because comparing this much text is slow. */
export function huge(only?: string): { change: FileChange; text: FileText }[] {
  const out = [];
  for (let f = 0; f < HUGE_FILES; f++) {
    const path = `src/generated/${String(Math.floor(f / 100)).padStart(2, '0')}/table-${String(f + 1).padStart(4, '0')}.ts`;
    if (only !== undefined && path !== only) continue;
    const patch: string[] = [], before: string[] = [], after: string[] = [];
    for (let b = 0; b < blocksIn(f); b++) {
      const same = [`export const group${b} = [`, `  // Rows ${b * 5} to ${b * 5 + 4}`, `  'start',`];
      const minus = Array.from({ length: 5 }, (_, i) => `  { id: ${b * 5 + i}, name: 'row ${b}-${i}', weight: ${(b * 7 + i) % 100} },`);
      const plus = Array.from({ length: 5 }, (_, i) => `  { id: ${b * 5 + i}, name: 'row ${b}-${i}', weight: ${(b * 7 + i) % 100}, region: 'eu-${1 + (b + i) % 3}' },`);
      const end = [`  'end',`, '];', ''];
      const at = b * 11 + 1;
      patch.push(`@@ -${at},11 +${at},11 @@`, ...same.map((l) => ' ' + l), ...minus.map((l) => '-' + l), ...plus.map((l) => '+' + l), ...end.map((l) => ' ' + l));
      before.push(...same, ...minus, ...end);
      after.push(...same, ...plus, ...end);
    }
    out.push({
      change: { path, status: 'modified' as const, additions: blocksIn(f) * 5, deletions: blocksIn(f) * 5, patch: patch.join('\n') + '\n' },
      text: { path, old: before.join('\n') + '\n', new: after.join('\n') + '\n' },
    });
  }
  return out;
}
