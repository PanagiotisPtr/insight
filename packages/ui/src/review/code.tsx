import type { ReactNode } from 'react';
import { i18n, processFile, registerCustomTheme, type FileDiffMetadata } from '@pierre/diffs';
import { WorkerPoolContextProvider } from '@pierre/diffs/react';
import type { FileInfo, Settings } from '@insight/engine';
import { markStyles } from './marks.ts';

const rule = (foreground: string, ...scope: string[]) => ({ scope, settings: { foreground } });
registerCustomTheme('insight', async () => ({
  name: 'insight', type: 'dark',
  colors: { 'editor.background': '#0B0B0C', 'editor.foreground': '#EDEDEF', 'editorLineNumber.foreground': '#9A9AA3', 'terminal.ansiGreen': '#5FD08F', 'terminal.ansiRed': '#FF8A8A', 'terminal.ansiBlue': '#7DB3FF' },
  settings: [
    { settings: { foreground: '#EDEDEF', background: '#0B0B0C' } },
    rule('#9A9AA3', 'comment', 'punctuation.definition.comment', 'string.quoted.docstring'),
    rule('#8FD6A8', 'string', 'punctuation.definition.string', 'markup.inline.raw', 'markup.fenced_code'),
    rule('#F0B27A', 'constant.numeric', 'constant.language', 'constant.character.escape', 'keyword.other.unit'),
    rule('#C9A2F5', 'keyword.control', 'keyword.other', 'keyword.operator.new', 'keyword.operator.expression', 'storage', 'keyword.function', 'keyword.package', 'keyword.import', 'keyword.type', 'keyword.var', 'keyword.const', 'keyword.struct', 'keyword.interface', 'keyword.map', 'entity.name.tag', 'markup.heading', 'entity.name.section', 'support.type.property-name.css'),
    rule('#EDEDEF', 'meta.template.expression', 'punctuation.definition.template-expression', 'storage.type.function.arrow', 'storage.type.numeric', 'keyword.operator'),
  ],
}));

i18n.set({ messages: { unknownUnmodifiedLines: 'Show more lines' } });

const workers = { poolSize: 2, workerFactory: () => new Worker(new URL('@pierre/diffs/worker/worker.js', import.meta.url), { type: 'module' }) };
const highlighting = { theme: 'insight', langs: ['typescript', 'tsx'] as ('typescript' | 'tsx')[], useTokenTransformer: true, lineDiffType: 'none' as const };
/** Colors code away from the page, so that scrolling never waits for it. */
export const CodeWorkers = ({ children }: { children: ReactNode }) =>
  <WorkerPoolContextProvider poolOptions={workers} highlighterOptions={highlighting}>{children}</WorkerPoolContextProvider>;

const parsed = new Map<string, { patch: string; made: FileDiffMetadata | null }[]>();
let pullKept = '';
let made = 0;
/** Clients send patches from the first @@ line, but the library also needs the names. `whole` says that the patch has every line of the file. */
export function diffOf(pull: string, revision: string, file: Pick<FileInfo, 'path' | 'previousPath' | 'status'>, patch: string, whole = file.status === 'added' || file.status === 'deleted'): FileDiffMetadata | null {
  if (pullKept !== pull) { parsed.clear(); pullKept = pull; }
  // A file that a push or a comparison leaves alone keeps its colors.
  const key = `${file.path} ${file.previousPath ?? ''} ${file.status} ${whole}`;
  const list = parsed.get(key) ?? [];
  const have = list.find((x) => x.patch === patch);
  if (have) return have.made;
  const before = file.previousPath ?? file.path;
  const head = [`diff --git a/${before} b/${file.path}`,
    ...(file.status === 'added' ? ['new file mode 100644'] : file.status === 'deleted' ? ['deleted file mode 100644'] : file.status === 'renamed' ? ['similarity index 90%', `rename from ${before}`, `rename to ${file.path}`] : []),
    `--- ${file.status === 'added' ? '/dev/null' : `a/${before}`}`, `+++ ${file.status === 'deleted' ? '/dev/null' : `b/${file.path}`}`, ''].join('\n');
  const diff = processFile(head + patch, { cacheKey: `${pull} ${revision} ${file.path} ${++made}`, isGitDiff: true }) ?? null;
  if (diff && whole) diff.isPartial = false;
  if (list.length > 3) list.shift();
  list.push({ patch, made: diff });
  parsed.set(key, list);
  return diff;
}

export const lineHeight = (s: Settings) => ({ compact: { small: 20, medium: 22, large: 24 }, relaxed: { small: 24, medium: 26, large: 29 } })[s.density][s.codeSize];

/** The look of code everywhere. Goes inside the library's shadow root. */
export const codeStyles = `
:host{--diffs-font-family:var(--mono);--diffs-header-font-family:var(--sans);--diffs-font-size:var(--code);--diffs-line-height:var(--lh);--diffs-gap-block:0px;--diffs-gap-inline:0px;--diffs-gap-style:0;
--diffs-bg-addition-override:var(--add);--diffs-bg-addition-number-override:var(--add);--diffs-bg-deletion-override:var(--dele);--diffs-bg-deletion-number-override:var(--dele);
--diffs-fg-number-addition-override:var(--addink);--diffs-fg-number-deletion-override:var(--delink);--diffs-addition-color-override:var(--addink);--diffs-deletion-color-override:var(--delink);--diffs-bg-context-override:var(--sheet);--diffs-bg-buffer-override:var(--panel);--diffs-bg-separator-override:var(--sheet);--diffs-fg-number-override:var(--mid);--diffs-min-number-column-width:26px;--diffs-scrollbar-gutter-override:0px}
[data-line],[data-column-number],[data-gutter-buffer],[data-line-annotation]{--mix-dark:0%!important}
[data-column-number]{padding:0 10px 0 16px!important;font-size:12px;border:0!important}
[data-line]{padding-inline:18px 12px!important}
[data-line]::before{color:var(--delink)!important}
[data-line][data-line-type=change-addition]::before{color:var(--addink)!important}
[data-line][data-line-type=change-deletion]::before{content:"−"!important}
[data-line-annotation],[data-gutter-buffer=annotation]{background:var(--sheet)!important}
[data-gutter-utility-slot]{left:24px!important;right:auto!important}
[data-separator-content]{font-family:var(--sans);font-size:12.5px}
[data-code]{padding-block:0!important;scrollbar-width:none!important;scrollbar-gutter:auto!important}
[data-code]::-webkit-scrollbar{display:none}
${markStyles}`;
