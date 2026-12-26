import type { InboxRow } from '@insight/engine';
import type { Nav } from './app.tsx';
import { agoIn, Avatar, Button, Icon, Spinner } from './bits.tsx';
import { usePreview } from './data.ts';
import { Block, Bone, ProseBones, Shape, useWait } from './skeleton.tsx';
import { generate, Why } from './table.tsx';
import css from './peek.module.css';

/** What the selected pull request is about, before you open it. */
export function Peek({ row, me, nav }: { row: InboxRow; me: string | undefined; nav: Nav }) {
  const p = usePreview(row.id).data;
  const wait = useWait(!p);
  const max = Math.max(1, ...(p?.files.map((f) => f.additions + f.deletions) ?? []));
  const walk = () => nav.go({ at: 'walkthrough', id: row.id });
  return (
    <div className={css.all}>
      <div className={css.first}>
        <span className={css.where}>{row.repo} #{row.number}</span>
        <h3>{row.title}</h3>
        <div className={css.by}><Avatar person={row.author} size={18} /><span className="cut"><b>{row.author.name}</b> updated it {agoIn(row.updatedAt)}</span></div>
      </div>
      <div className={css.go}>
        <Button kind="main" onClick={() => nav.open(row.id)}>Open review</Button>
        {row.walkthrough === 'ready' ? <Button onClick={walk}><Icon name="walk" />Walkthrough</Button>
          : row.walkthrough === 'busy' ? <Button title="Watch it being written" onClick={walk}><Spinner />Writing</Button>
            : <Button aria-label="Generate walkthrough" title="Generate walkthrough" onClick={() => generate(row.id)}><Icon name="spark" />Walkthrough</Button>}
      </div>
      {row.reason && <section className={css.why} aria-label="Why it is here"><Why row={row} />{row.snippet && row.snippet !== p?.summary && <p className="text">{row.snippet}</p>}</section>}
      {wait !== 'ready' && <PeekBones on={wait === 'shape'} />}
      {p && wait === 'ready' && (
        <>
          {p.summary && <section><h4>What it does</h4><p className="text">{p.summary}</p></section>}
          {p.approvals.needed > 0 && (
            <section aria-label="Approvals">
              <h4>Approvals<span>{p.approvals.given.length} of {p.approvals.needed}</span></h4>
              {p.approvals.given.map((a) => <div key={a.id} className={css.person}><Avatar person={a} size={18} /><b className="cut">{a.id === me ? 'You' : a.name}</b><span data-tone="good">Approved</span></div>)}
              {p.approvals.outdated.map((a) => <div key={a.id} className={css.person}><Avatar person={a} size={18} /><b className="cut">{a.id === me ? 'You' : a.name}</b><span>Approved an earlier revision</span></div>)}
              {!p.approvals.given.length && !p.approvals.outdated.length && <p className={css.none}>Nobody has approved it yet.</p>}
            </section>
          )}
          {p.files.length > 0 && (
            <section>
              <h4>Files<span>{p.fileCount.toLocaleString('en')} changed</span></h4>
              <div className={css.files}>
                {p.files.map((f) => (
                  <button key={f.path} type="button" title={`${f.path}, ${f.additions} added and ${f.deletions} removed`} onClick={() => nav.open(row.id, { path: f.path })}>
                    <span className={css.path}><bdi>{f.path}</bdi></span>
                    <span className={css.meter} style={{ width: `${Math.max(8, (f.additions + f.deletions) / max * 100) * .64}px` }}><i style={{ flex: f.additions }} /><b style={{ flex: f.deletions }} /></span>
                  </button>
                ))}
                {p.fileCount > p.files.length && <button type="button" className={css.rest} onClick={() => nav.open(row.id)}>And {(p.fileCount - p.files.length).toLocaleString('en')} more</button>}
              </div>
            </section>
          )}
          {p.details.length > 0 && <section><h4>Details</h4><dl>{p.details.map((d) => <div key={d.label}><dt>{d.label}</dt><dd data-tone={d.tone}>{d.value}</dd></div>)}</dl></section>}
        </>
      )}
    </div>
  );
}

export const PeekBones = ({ on, whole = false }: { on: boolean; whole?: boolean }) => {
  const parts = (
    <>
      <Shape on={on} className={css.part}><h4><Bone w={84} /></h4><ProseBones on={on} n={3} /></Shape>
      <Shape on={on} className={css.part}><h4><Bone w={60} /></h4>{[62, 48, 70, 55, 40].map((w) => <div key={w} className={css.person}><Bone w={`${w}%`} /></div>)}</Shape>
    </>
  );
  if (!whole) return parts;
  return (
    <div className={css.all}>
      <Shape on={on} className={css.first}><Bone w={96} /><h3><Bone w="85%" /></h3><div className={css.by}><Block w={18} h={18} round="50%" /><Bone w={140} /></div></Shape>
      <Shape on={on} className={css.go}><Block w="calc(50% - 4px)" h={32} round={7} /><Block w="calc(50% - 4px)" h={32} round={7} /></Shape>
      {parts}
    </div>
  );
};
