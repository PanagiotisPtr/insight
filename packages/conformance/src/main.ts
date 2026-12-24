// Checks a client: node packages/conformance/src/main.ts [--submit-to <pull request id>] -- <command>
import { parseArgs } from 'node:util';
import { conformance } from './index.ts';

const split = process.argv.indexOf('--', 2);
const own = split < 0 ? process.argv.slice(2) : process.argv.slice(2, split);
const command = split < 0 ? [] : process.argv.slice(split + 1).filter((x, i) => !(i === 0 && x === '--'));
const usage = `Checks that a client follows the contract in docs/client-guide.md.

  pnpm conformance [options] -- <command that starts the client>

  --submit-to <id>   Also check submitting. This posts one real comment on that pull request.
  --patience <ms>    How long to wait for an answer. 15000 if left out.
  --json             Print the results as JSON.`;
let options;
try {
  options = parseArgs({ args: own, options: { 'submit-to': { type: 'string' }, patience: { type: 'string' }, json: { type: 'boolean' }, help: { type: 'boolean' } } }).values;
} catch (e) {
  console.error(`${(e as Error).message}\n\n${usage}`);
  process.exit(2);
}
if (options.help || !command.length) {
  console.log(usage);
  process.exit(options.help ? 0 : 2);
}
const color = (n: number, s: string) => (process.stdout.isTTY && !process.env.NO_COLOR ? `\x1b[${n}m${s}\x1b[0m` : s);
const MARK = { pass: color(32, 'pass'), fail: color(31, 'FAIL'), skip: color(33, 'skip') };
const results = await conformance(command.length === 1 ? { line: command[0]! } : { file: command[0]!, args: command.slice(1) }, {
  ...(options['submit-to'] !== undefined ? { submitTo: options['submit-to'] } : {}), ...(options.patience ? { patience: Number(options.patience) } : {}),
});
if (options.json) console.log(JSON.stringify(results, null, 2));
else {
  for (const r of results) console.log(`${MARK[r.status]}  ${r.title} ${color(90, `(${r.rule})`)}${r.detail ? `\n      ${r.detail}` : ''}`);
  const n = (s: string) => results.filter((r) => r.status === s).length;
  console.log(`\n${n('pass')} passed, ${n('fail')} failed, ${n('skip')} not checked`);
}
process.exit(results.some((r) => r.status === 'fail') ? 1 : 0);
