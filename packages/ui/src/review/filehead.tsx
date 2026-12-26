import type { FileInfo } from '@insight/engine';
import { ActionMenu, Button, Icon, Spinner } from '../bits.tsx';
import css from './files.module.css';
import { useEdit } from './suggest.tsx';

const KINDS = { added: ['Added', 'M5 2v6M2 5h6'], deleted: ['Deleted', 'M2 5h6'], renamed: ['Renamed', 'M2 5h5.5M5.5 3l2 2-2 2'], modified: ['Changed', 'M5 4.4a.6.6 0 100 1.2a.6.6 0 000-1.2z'] } as const;
const Kind = ({ status }: { status: FileInfo['status'] }) => {
  const [name, path] = KINDS[status as keyof typeof KINDS] ?? KINDS.modified;
  return <svg className={css.kind} data-kind={status} viewBox="0 0 10 10" width="14" height="14" role="img" aria-label={name}><title>{name}</title><path d={path} fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" /></svg>;
};
export type HeadProps = {
  file: FileInfo; folded: boolean; comments: number; editing: string | null;
  /** Null when this code cannot be ticked. */ onViewed: ((viewed: boolean) => void) | null; /** Why it cannot, where people would look for it. */ offViewed?: string | undefined;
  onFold(): void; onComments(): void; onDone(save: string | null): void; items: { label: string; onPick(): void }[];
};

/** Sits on top of a file and stays there while you read it. Exactly HEAD high. */
export function FileHead({ file, folded, comments, editing, onViewed, offViewed, onFold, onComments, onDone, items }: HeadProps) {
  const name = file.path.split('/').pop()!;
  const dir = file.path.slice(0, -name.length);
  return (
    <div className={css.head} data-file={file.path} data-folded={folded}>
      <button type="button" className={css.name} aria-expanded={!folded} aria-label={file.path} title={file.previousPath ? `${file.previousPath} → ${file.path}` : file.path} onClick={onFold}>
        <Icon name="right" size={10} width={1.6} className={css.arrow} />
        <Kind status={file.status} />
        <span className={css.path}>
          {file.previousPath && file.previousPath !== file.path && <><span className={css.was}>{file.previousPath}</span><i>→</i></>}
          <span className={css.dir}>{dir}</span><b>{name}</b>
        </span>
      </button>
      {editing !== null ? <EditEnd id={editing} onDone={onDone} /> : (
        <div className={css.end}>
          {comments > 0 && <button type="button" className={css.talk} title={comments === 1 ? 'Go to the comment' : 'Go to the first comment'} aria-label={comments === 1 ? '1 comment' : `${comments} comments`} onClick={onComments}><Icon name="comment" size={13} width={1.3} />{comments}</button>}
          <span className={css.size}>{file.additions > 0 && <b>+{file.additions.toLocaleString('en')}</b>}{file.deletions > 0 && <i>−{file.deletions.toLocaleString('en')}</i>}</span>
          {onViewed && <label className={css.viewed}><input type="checkbox" checked={file.viewed} onChange={(e) => onViewed(e.target.checked)} aria-label={`Viewed ${file.path}`} /><span>Viewed</span></label>}
          {!onViewed && offViewed && <label className={css.viewed} data-off title={offViewed}><input type="checkbox" checked={false} disabled aria-label={`Viewed ${file.path}`} /><span>Viewed</span></label>}
          <ActionMenu label={`More for ${file.path}`} className={css.more} trigger={<Icon name="dots" size={14} />} items={items} />
        </div>
      )}
    </div>
  );
}

/** While a file is being edited, its header holds the buttons, so they are always in reach. */
function EditEnd({ id, onDone }: { id: string; onDone(save: string | null): void }) {
  const edit = useEdit(id);
  return (
    <div className={css.end}>
      <span className={css.hint}>{edit?.changed ? 'The author decides whether to apply it' : 'Change the code below'}</span>
      {edit?.changed && <Button kind="quiet" className={css.small} disabled={edit.busy} onClick={edit.reset}>Start over</Button>}
      <Button className={css.small} disabled={edit?.busy} onClick={() => onDone(null)}>Close</Button>
      <Button kind="main" className={css.small} disabled={!edit?.changed || edit.busy} onClick={() => onDone(edit!.text)}>{edit?.busy && <Spinner />}Add suggestion</Button>
    </div>
  );
}
