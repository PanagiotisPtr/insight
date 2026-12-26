import { useEffect, useState, type ReactNode } from 'react';
import type { Boot, PanelPlace, Settings } from '@insight/engine';
import type { Setup } from '@insight/mac/bridge';
import type { Nav } from './app.tsx';
import { Bar } from './bar.tsx';
import { Button, ChoiceMenu, Segments } from './bits.tsx';
import { act, cache, usePull } from './data.ts';
import { mac } from './engine.ts';
import { forgetAll } from './keep.ts';
import { resetSizes, Resizer, size } from './resize.tsx';
import css from './settings.module.css';
import { Bone, Shape, useWait } from './skeleton.tsx';

const ACCENTS = [['blue', '#7DB3FF'], ['mint', '#6FD6B0'], ['coral', '#FF9E8A'], ['white', '#EDEDEF']] as const;
const PANELS = [['files', 'Files', 'The tree of changed files'], ['ai', 'Ask AI', 'Questions about the change'], ['threads', 'Threads', 'Every comment in one list'], ['activity', 'Activity', 'What happened, and when']] as const;
const PLACES = [['left', 'Left'], ['right', 'Right'], ['bottom', 'Bottom'], ['hidden', 'Hidden']] as const;
const STATE = { ok: ['good', 'Connected'], connecting: ['warn', 'Connecting'], degraded: ['warn', 'Working, with problems'], signedOut: ['bad', 'Signed out'], offline: ['bad', 'Not running'] } as const;
const KEYS: [string, [string, string][]][] = [
  ['Everywhere', [['Search', '⌘ J'], ['Back', '⌘ ←'], ['Needs your review', '⌘ 1'], ['Waiting for author', '⌘ 2'], ['Merged', '⌘ 3'], ['Settings', '⌘ ,']]],
  ['Dashboard', [['Move through the table', '↑ ↓'], ['First and last', '↖ ↘'], ['Open the pull request', '↩']]],
  ['Review', [['Open a file by its name', '⌘ P'], ['Find in all files', '⌘ F'], ['Next match', '⌘ G'], ['Previous match', '⇧ ⌘ G'], ['Next file', ']'], ['Previous file', '['], ['Mark the file as viewed', 'V'], ['Move through the code', '↑ ↓'], ['Comment on the line', 'C'], ['Send a comment', '⌘ ↩']]],
];
const PAGES = { look: 'Appearance', panels: 'Panels', ext: 'Extensions', keys: 'Shortcuts', client: 'Client' };
type Page = keyof typeof PAGES;

export function SettingsScreen({ boot, setup, nav, section, from }: { boot: Boot; setup: Setup; nav: Nav; section?: string | undefined; from?: string | undefined }) {
  const [page, setPage] = useState<Page>('look');
  useEffect(() => { if (section && section in PAGES) setPage(section as Page); }, [section]);
  const s = boot.settings;
  const set = (patch: Partial<Settings>) => {
    void cache.cancelQueries({ queryKey: ['boot'] });
    cache.setQueryData<Boot>(['boot'], (b) => b && ({ ...b, settings: { ...b.settings, ...patch } }));
    void act('setSettings', patch);
  };
  const reset = () => { resetSizes(); forgetAll(); void act('resetSettings', undefined); };
  return (
    <div className={css.app}>
      {from ? <From id={from} nav={nav} /> : <Bar nav={nav} path={[{ label: 'Settings' }]} />}
      <div className={css.cols}>
        <nav className={css.side} style={{ '--w': size('settings') } as object} aria-label="Settings">
          <div className={css.sideIn}>
            {(Object.keys(PAGES) as Page[]).map((id) => <button key={id} type="button" aria-pressed={id === page} onClick={() => setPage(id)}>{PAGES[id]}</button>)}
          </div>
          <Resizer name="settings" edge="right" label="Width of the sidebar" />
        </nav>
        <main className={css.scroll} key={page} tabIndex={0} aria-label={PAGES[page]}>
          <div className={css.page}>
            {page === 'look' && <Look boot={boot} s={s} set={set} reset={reset} />}
            {page === 'panels' && <Panels s={s} set={set} />}
            {page === 'ext' && <Extensions boot={boot} s={s} set={set} />}
            {page === 'keys' && <Title name="Shortcuts">Everything you can do without the mouse.</Title>}
            {page === 'keys' && KEYS.map(([where, keys]) => <section key={where}><h3>{where}</h3><div className={css.card}>{keys.map(([what, k]) => <div key={what} className={css.line}><span>{what}</span><span className={css.keys}>{k.split(' ').map((x) => <kbd key={x}>{x}</kbd>)}</span></div>)}</div></section>)}
            {page === 'client' && <Client boot={boot} setup={setup} />}
          </div>
        </main>
      </div>
    </div>
  );
}
/** Opened from a pull request, so back leads there. */
function From({ id, nav }: { id: string; nav: Nav }) {
  const pull = usePull(id).data?.pull;
  return <Bar nav={nav} path={[{ label: pull?.title ?? 'Pull request', onPick: nav.back }, { label: 'Settings' }]} />;
}
const Title = ({ name, children }: { name: string; children: ReactNode }) => <header className={css.title}><h2>{name}</h2><p>{children}</p></header>;
const Line = ({ name, about, children }: { name: string; about?: string; children: ReactNode }) => <div className={css.line}><div><b>{name}</b>{about && <span>{about}</span>}</div>{children}</div>;

type Part = { s: Settings; set(patch: Partial<Settings>): void };
function Look({ boot, s, set, reset }: Part & { boot: Boot; reset(): void }) {
  return (
    <>
      <Title name="Appearance">How Insight looks on this Mac.</Title>
      <section>
        <div className={css.card}>
          <Line name="Accent"><div className={css.dots} role="group" aria-label="Accent">{ACCENTS.map(([id, c]) => <button key={id} type="button" aria-label={id[0]!.toUpperCase() + id.slice(1)} aria-pressed={s.accent === id} style={{ background: c, color: c }} onClick={() => set({ accent: id })} />)}</div></Line>
          <Line name="Density" about="The height of rows and lines"><Segments label="Density" value={s.density} items={[['compact', 'Compact'], ['relaxed', 'Relaxed']]} onPick={(density) => set({ density })} /></Line>
          <Line name="Code size"><Segments label="Code size" value={s.codeSize} items={[['small', 'Small'], ['medium', 'Medium'], ['large', 'Large']]} onPick={(codeSize) => set({ codeSize })} /></Line>
          <Line name="Diff colors"><Segments label="Diff colors" value={s.diffColors} items={[['green-red', 'Green and red'], ['blue-orange', 'Blue and orange']]} onPick={(diffColors) => set({ diffColors })} /></Line>
        </div>
      </section>
      <section aria-label="Live preview">
        <h3>Preview</h3>
        <div className={`${css.card} ${css.sample}`}>
          <div className={css.file}>src/delivery/retry.ts</div>
          <div className={css.code}>
            {([['', 'const attempt = delivery.attempts + 1;'], ['−', 'await sleep(30_000);'], ['+', 'const wait = nextDelay(attempt);'], ['+', 'await queue.schedule(delivery, { after: wait });']] as const).map(([sign, t]) => (
              <div key={t} style={{ background: sign === '+' ? 'var(--add)' : sign ? 'var(--dele)' : undefined }}><i style={{ color: sign === '+' ? 'var(--addink)' : 'var(--delink)' }}>{sign}</i><code>{t}</code></div>
            ))}
          </div>
          {boot.sources.filter((x) => !s.hiddenSources.includes(x.id)).slice(0, 1).map((x) => <div key={x.id} className={css.note}><b>{x.name}</b> {x.description}</div>)}
        </div>
      </section>
      <section>
        <div className={css.card}><Line name="Reset to defaults" about="Colors, sizes, columns and panels. Your pull requests, views and drafts stay."><Button onClick={reset}>Reset</Button></Line></div>
      </section>
    </>
  );
}

function Panels({ s, set }: Part) {
  const at = (place: PanelPlace) => PANELS.filter(([id]) => s.panels[id] === place).map(([id, name]) => <span key={id}>{name}</span>);
  const [left, right, bottom] = [at('left'), at('right'), at('bottom')];
  return (
    <>
      <Title name="Panels">Where everything around the code goes when you review.</Title>
      <section>
        <div className={css.card}>
          {PANELS.map(([id, name, about]) => <Line key={id} name={name} about={about}><ChoiceMenu className={css.pick} label={name} value={s.panels[id]} choices={PLACES.map(([value, label]) => ({ value, label }))} onPick={(place: PanelPlace) => set({ panels: { ...s.panels, [id]: place } })} /></Line>)}
        </div>
      </section>
      <section aria-hidden="true">
        <h3>Preview</h3>
        <div className={css.plan}>
          <div className={css.planBar} />
          <div className={css.planRow}>
            {left.length > 0 && <div className={css.planSide}>{left}</div>}
            <div className={css.planMid}><div className={css.planCode}>{[46, 70, 58, 82, 38, 64].map((w) => <i key={w} style={{ width: `${w}%` }} />)}</div>{bottom.length > 0 && <div className={css.planBottom}>{bottom}</div>}</div>
            {right.length > 0 && <div className={css.planSide}>{right}</div>}
          </div>
        </div>
      </section>
    </>
  );
}

function Extensions({ boot, s, set }: Part & { boot: Boot }) {
  // Until the client said hello, nobody knows what it adds.
  const wait = useWait(boot.clientName === null && boot.client.state === 'connecting');
  const flip = (id: string) => set({ hiddenSources: s.hiddenSources.includes(id) ? s.hiddenSources.filter((x) => x !== id) : [...s.hiddenSources, id] });
  return (
    <>
      <Title name="Extensions">What your client adds to the code. Turn off what you don’t want to see.</Title>
      <section>
        <div className={css.card}>
          {wait !== 'ready' && <Shape on={wait === 'shape'}>{[0, 1, 2].map((i) => <div key={i} className={css.line}><div><b><Bone w={90} /></b><span><Bone w={260} /></span></div></div>)}</Shape>}
          {wait === 'ready' && boot.sources.length === 0 && <p className={css.none}>Your client does not add anything to the code.</p>}
          {boot.sources.map((x) => <Line key={x.id} name={x.name} about={x.description}><button type="button" className={css.switch} role="switch" aria-checked={!s.hiddenSources.includes(x.id)} aria-label={x.name} onClick={() => flip(x.id)} /></Line>)}
        </div>
      </section>
    </>
  );
}

function Client({ boot, setup }: { boot: Boot; setup: Setup }) {
  const [editing, setEditing] = useState(false);
  const [tone, text] = STATE[boot.client.state];
  const demo = setup.mode === 'demo';
  return (
    <>
      <Title name="Client">The program that brings pull requests, AI answers and live updates into Insight, and posts your reviews.</Title>
      <section>
        <div className={css.card}>
          <div className={css.line}><div><b>{boot.clientName ?? (demo ? 'Demo client' : 'Your client')}</b><span className="text">{boot.client.message ?? (demo ? 'Made-up pull requests, for trying Insight.' : 'It runs on this Mac.')}</span></div><span className={css.state} data-tone={tone}><i />{text}</span></div>
          {boot.client.url && <Line name="Signed out" about="Sign in again to get updates."><Button onClick={() => void mac.openLink(boot.client.url!)}>Open sign-in page</Button></Line>}
          {editing ? <div className={css.line}><ClientForm start={setup.command ?? ''} onCancel={() => setEditing(false)} /></div> : (
            <>
              <div className={css.line}><div><b>{demo ? 'Connect your own' : 'Command'}</b><span className={setup.command ? `mono text ${css.wrap}` : ''}>{setup.command ?? 'A program on this Mac that Insight starts.'}</span></div><Button onClick={() => setEditing(true)}>{demo ? 'Connect a client' : 'Change client'}</Button></div>
              {demo ? <Line name="Demo Controls" about="Make things happen: new revisions, comments, failing checks."><Button onClick={() => void mac.openControls()}>Open</Button></Line>
                : <Line name="Demo" about="Go back to the made-up pull requests. Your own data stays."><Button onClick={() => void mac.useDemo()}>Use the demo</Button></Line>}
            </>
          )}
        </div>
      </section>
    </>
  );
}

export function ClientForm({ start, onCancel, onDone }: { start: string; onCancel?: () => void; onDone?: () => void }) {
  const [line, setLine] = useState(start);
  return (
    <form className={css.cmd} onSubmit={(e) => { e.preventDefault(); if (line.trim()) void mac.useClient(line.trim()).then(onDone); }}>
      <input aria-label="Command that starts the client" placeholder="/path/to/client --option" spellCheck={false} autoFocus value={line} onChange={(e) => setLine(e.target.value)} />
      <Button onClick={() => void mac.chooseProgram().then((c) => { if (c) setLine(c); })}>Choose…</Button>
      <Button kind="main" type="submit" disabled={!line.trim()}>Connect</Button>
      {onCancel && <Button kind="quiet" onClick={onCancel}>Cancel</Button>}
    </form>
  );
}
