import { useEffect, useRef, useState } from 'react';
import type { Boot, PanelPlace, Settings } from '@insight/engine';
import type { Setup } from '@insight/mac/bridge';
import type { Nav } from './app.tsx';
import { Back, bits, Button, Segments } from './bits.tsx';
import { act, cache } from './data.ts';
import { mac } from './engine.ts';
import css from './settings.module.css';
import { Bone, Shape, useWait } from './skeleton.tsx';

const ACCENTS = [['blue', '#7DB3FF'], ['mint', '#6FD6B0'], ['coral', '#FF9E8A'], ['white', '#EDEDEF']] as const;
const PANELS = [['files', 'Files'], ['ai', 'Ask AI'], ['threads', 'Threads'], ['activity', 'Activity']] as const;
const PLACES = [['left', 'Left'], ['right', 'Right'], ['bottom', 'Bottom'], ['hidden', 'Hidden']] as const;
const SAMPLES = {
  'Annotation': { method: 'sync/push', params: { cursor: 'evt_90211', changes: [{ type: 'annotations.set', pullRequest: 'acme/relay#482', revision: '9f2c1e7', source: 'ci', items: [{ id: 'retry-test', path: 'src/delivery/retry.ts', startLine: 23, endLine: 23, tone: 'bad', title: 'Test failed', body: 'expected at most 60000 and got 60118' }] }] } },
  'Hover card': { id: 12, result: { title: 'jitter(max: number): number', body: 'Returns a random number from 0 to max.', rows: [{ label: 'Production traces', value: '0.02 ms average', source: 'traces' }] } },
  'Walkthrough': { method: 'sync/push', params: { cursor: 'evt_90212', changes: [{ type: 'walkthrough.set', pullRequest: 'acme/relay#482', revision: '9f2c1e7', markdown: '## Limits\n\nA delivery now gets five attempts.\n\n[limits.ts:2](src/config/limits.ts#L2)' }] } },
  'Inbox details': { details: [{ label: 'CI', value: '41 of 42 checks passed', tone: 'bad' }, { label: 'Coverage', value: '92% of new lines', tone: 'good' }] },
};
type Sample = keyof typeof SAMPLES;
const STATE = { ok: ['good', 'Connected'], connecting: ['warn', 'Connecting'], degraded: ['warn', 'Working, with problems'], signedOut: ['bad', 'Signed out'], offline: ['bad', 'Not running'] } as const;

export function SettingsScreen({ boot, setup, nav, section }: { boot: Boot; setup: Setup; nav: Nav; section?: string | undefined }) {
  const s = boot.settings;
  const [sample, setSample] = useState<Sample>('Annotation');
  // Until the client said hello, nobody knows what it adds.
  const wait = useWait(boot.clientName === null && boot.client.state === 'connecting');
  const page = useRef<HTMLDivElement>(null);
  const jump = (id: string) => page.current?.querySelector(`#${id}`)?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  useEffect(() => { if (section) page.current?.querySelector(`#${section}`)?.scrollIntoView({ block: 'start' }); }, [section]);
  const set = (patch: Partial<Settings>) => {
    void cache.cancelQueries({ queryKey: ['boot'] });
    cache.setQueryData<Boot>(['boot'], (b) => b && ({ ...b, settings: { ...b.settings, ...patch } }));
    void act('setSettings', patch);
  };
  const flip = (id: string) => set({ hiddenSources: s.hiddenSources.includes(id) ? s.hiddenSources.filter((x) => x !== id) : [...s.hiddenSources, id] });
  return (
    <div className={css.app}>
      <header className={`${bits.head} ${css.head}`}>
        <Back label="Back" onClick={nav.back} />
        <h1 className={bits.grab}>Settings</h1>
        <Button onClick={() => void act('resetSettings', undefined)}>Reset to defaults</Button>
      </header>
      <div className={css.cols} ref={page}>
        <nav className={css.side} aria-label="Settings">
          {[['look', 'Appearance'], ['panels', 'Panels'], ['ext', 'Extensions'], ['client', 'Client'], ['build', 'Build your own']].map(([id, name]) => <button key={id} type="button" onClick={() => jump(id!)}>{name}</button>)}
        </nav>
        <main className={css.set}>
          <section id="look">
            <h2>Appearance</h2>
            <div className={css.line}><span>Accent</span><div className={css.dots} role="group" aria-label="Accent">{ACCENTS.map(([id, c]) => <button key={id} type="button" aria-label={id[0]!.toUpperCase() + id.slice(1)} aria-pressed={s.accent === id} style={{ background: c, color: c }} onClick={() => set({ accent: id })} />)}</div></div>
            <div className={css.line}><span>Code size</span><Segments label="Code size" value={s.codeSize} items={[['small', 'Small'], ['medium', 'Medium'], ['large', 'Large']]} onPick={(codeSize) => set({ codeSize })} /></div>
            <div className={css.line}><span>Density</span><Segments label="Density" value={s.density} items={[['compact', 'Compact'], ['relaxed', 'Relaxed']]} onPick={(density) => set({ density })} /></div>
            <div className={css.line}><span>Diff colors</span><Segments label="Diff colors" value={s.diffColors} items={[['green-red', 'Green and red'], ['blue-orange', 'Blue and orange']]} onPick={(diffColors) => set({ diffColors })} /></div>
          </section>
          <section id="panels">
            <h2>Panels</h2>
            {PANELS.map(([id, name]) => (
              <div key={id} className={css.line}><label htmlFor={`panel-${id}`}>{name}</label>
                <select id={`panel-${id}`} value={s.panels[id]} onChange={(e) => set({ panels: { ...s.panels, [id]: e.target.value as PanelPlace } })}>{PLACES.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></div>
            ))}
          </section>
          <section id="ext">
            <h2>Extensions</h2>
            {wait !== 'ready' && <Shape on={wait === 'shape'}>{[0, 1, 2].map((i) => <div key={i} className={css.ext}><div><b><Bone w={90} /></b><span><Bone w={260} /></span></div></div>)}</Shape>}
            {wait === 'ready' && boot.sources.length === 0 && <p style={{ color: 'var(--mid)' }}>Your client does not add any annotations or hover cards.</p>}
            {boot.sources.map((x) => (
              <div key={x.id} className={css.ext}><div><b>{x.name}</b><span>{x.description}</span></div>
                <button type="button" className={css.switch} role="switch" aria-checked={!s.hiddenSources.includes(x.id)} aria-label={x.name} onClick={() => flip(x.id)} /></div>
            ))}
          </section>
          <ClientSection boot={boot} setup={setup} />
        </main>
        <aside className={css.pre} aria-label="Live preview">
          <section>
            <h2>Preview</h2>
            <div className={css.card}>
              <div><span>retry.ts</span><span style={{ color: 'var(--accent)' }}>1 thread</span></div>
              <div className={css.code}>
                {([['', 'const attempt = delivery.attempts + 1;'], ['−', 'await sleep(30_000);'], ['+', 'const wait = nextDelay(attempt);'], ['+', 'await queue.schedule(delivery, { after: wait });']] as const).map(([sign, t]) => (
                  <div key={t} style={{ background: sign === '+' ? 'var(--add)' : sign ? 'var(--dele)' : undefined }}><i style={{ color: sign === '+' ? 'var(--addink)' : 'var(--delink)' }}>{sign}</i><code>{t}</code></div>
                ))}
              </div>
              <div className={css.notes}>
                {boot.sources.filter((x) => !s.hiddenSources.includes(x.id)).slice(0, 5).map((x) => <div key={x.id}><b>{x.name}</b> {x.description}</div>)}
                <Button kind="main" tabIndex={-1} aria-hidden="true">Add comment</Button>
              </div>
            </div>
          </section>
          <section id="build" className={css.build}>
            <h2>Build your own</h2>
            <p>Your client can add annotations, hover cards, walkthroughs, activity, detail rows and filters. It sends them to Insight as messages like these.</p>
            <div className={css.tabs} role="group" aria-label="Example">{(Object.keys(SAMPLES) as Sample[]).map((l) => <button key={l} type="button" aria-pressed={l === sample} onClick={() => setSample(l)}>{l}</button>)}</div>
            <pre tabIndex={0}>{JSON.stringify(SAMPLES[sample], null, 2)}</pre>
          </section>
        </aside>
      </div>
    </div>
  );
}

function ClientSection({ boot, setup }: { boot: Boot; setup: Setup }) {
  const [editing, setEditing] = useState(false);
  const [tone, text] = STATE[boot.client.state];
  return (
    <section id="client" className={css.client}>
      <h2 style={{ marginBottom: 0 }}>Client</h2>
      <p>The client brings pull requests, AI answers and live updates into Insight, and posts your reviews.</p>
      <div className={css.state} data-tone={tone}><i /><b style={{ fontWeight: 500 }}>{boot.clientName ?? (setup.mode === 'demo' ? 'Demo client' : 'Your client')}</b><span style={{ color: 'var(--mid)' }}>{text}</span></div>
      {boot.client.message && <p className="text">{boot.client.message}</p>}
      {boot.client.url && <Button style={{ alignSelf: 'flex-start' }} onClick={() => void mac.openLink(boot.client.url!)}>Open sign-in page</Button>}
      {setup.command && !editing && <p className="mono text">{setup.command}</p>}
      {editing ? <ClientForm start={setup.command ?? ''} onCancel={() => setEditing(false)} /> : (
        <div className={css.cmd}>
          <Button onClick={() => setEditing(true)}>{setup.mode === 'demo' ? 'Connect a client' : 'Change client'}</Button>
          {setup.mode === 'client' && <Button onClick={() => void mac.useDemo()}>Use the demo</Button>}
          {setup.mode === 'demo' && <Button onClick={() => void mac.openControls()}>Demo Controls</Button>}
        </div>
      )}
    </section>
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
