import type { Boot, PanelPlace, PullDetail, Settings } from '@insight/engine';
import type { Nav } from '../app.tsx';
import { PullBar } from '../bar.tsx';
import { Block, Bone, CodeBones, Shape, TalkBones, TreeBones } from '../skeleton.tsx';
import css from './review.module.css';

export type PanelId = keyof Settings['panels'];
export const PANELS: PanelId[] = ['files', 'ai', 'threads', 'activity'];
const LABELS = { files: 'Files', ai: 'Ask AI', threads: 'Threads', activity: 'Activity' };

/** The review before anything of it is here, with every part where it will be. */
export function ReviewShape({ id, on, pull, boot, nav }: { id: string; on: boolean; pull: PullDetail['pull'] | undefined; boot: Boot; nav: Nav }) {
  const { panels } = boot.settings;
  const dock = (place: Exclude<PanelPlace, 'hidden'>) => {
    const list = PANELS.filter((p) => panels[p] === place);
    if (!list.length) return null;
    return (
      <aside className={css[place]}><div className={css.hold}>
        {!(list.length === 1 && list[0] === 'files') && <div className={css.tabs}>{list.map((p, i) => <button key={p} type="button" disabled aria-pressed={i === 0}>{LABELS[p]}</button>)}</div>}
        {list[0] === 'files' ? <TreeBones on={on} /> : <TalkBones on={on} />}
      </div></aside>
    );
  };
  return (
    <div className={css.app} aria-busy="true">
      <PullBar nav={nav} id={id} tab="review" detail={pull && { pull }} actions={<Shape on={on} className={css.ghost}>{[92, 112].map((w) => <Block key={w} w={w} h={30} round={7} />)}</Shape>}>
        <Shape on={on} className={css.ghost}>{[96, 88, 116].map((w) => <Block key={w} w={w} h={28} round={6} />)}</Shape>
      </PullBar>
      <div className={css.cols}>
        {dock('left')}
        <main className={css.diff}><Shape on={on} className={css.bar}><Bone w={240} /></Shape><CodeBones on={on} />{dock('bottom')}</main>
        {dock('right')}
      </div>
    </div>
  );
}
