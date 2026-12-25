import './base.css';
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { ControlState } from '@insight/mock-client/main';
import { Button, Segments } from './bits.tsx';
import css from './controls.module.css';

const mac = window.insight;
const HAPPEN = [['create', 'New pull request'], ['push', 'Push a commit'], ['annotate', 'Fail a test on a line'], ['reply', 'Reply to you'], ['mention', 'Mention you'], ['failChecks', 'Fail a check'], ['passChecks', 'Pass the checks'], ['mergeMain', 'Merge main into it'], ['merge', 'Merge one'], ['huge', 'Add a huge one']] as const;

/** Stands in for the outside world while you try the demo. */
function Controls() {
  const [state, setState] = useState<ControlState | null | undefined>(undefined);
  const [error, setError] = useState('');
  useEffect(() => { mac.onControls(setState); void mac.control('look').catch(() => setState(null)); }, []);
  const go = (action: string, value?: string) => { setError(''); void mac.control(action, value).catch((e: Error) => setError(e.message.replace(/^Error invoking remote method '\w+': (Error: )?/, ''))); };
  return (
    <main className={css.all}>
      <h1 className="sr">Demo Controls</h1>
      {state === null && <div className={css.off} role="status">The demo client is not running. Insight is starting it again.</div>}
      <section><h2>Make something happen</h2><div className={css.grid}>{HAPPEN.map(([a, t]) => <Button key={a} onClick={() => go(a)}>{t}</Button>)}<Button className={state?.busy ? css.on : ''} aria-pressed={state?.busy ?? false} onClick={() => go('busy')}>{state?.busy ? 'Stop the busy day' : 'Busy day'}</Button></div></section>
      <section><h2>The next review you submit</h2><Segments label="The next review you submit" value={state?.failNext ?? ''} items={[['', 'Works'], ['reject', 'Is refused'], ['partial', 'Half posts'], ['lose', 'Gets lost']]} onPick={(v) => go('failNext', v)} /></section>
      <section><h2>AI answers</h2><div className={css.grid}>{([['think', 'Think longer'], ['pause', 'Pause halfway'], ['fail', 'Fail halfway']] as const).map(([a, t]) => <Button key={a} className={state?.[a] ? css.on : ''} aria-pressed={state?.[a] ?? false} onClick={() => go(a)}>{t}</Button>)}</div></section>
      <section><h2>The client</h2><div className={css.grid}><Button onClick={() => go(state?.signedOut ? 'signIn' : 'signOut')}>{state?.signedOut ? 'Connect again' : 'Disconnect'}</Button><Button onClick={() => go('crash')}>Crash</Button><Button className={state?.slow ? css.on : ''} aria-pressed={state?.slow ?? false} onClick={() => go('slow')}>Slow client</Button><Button className={state?.failRefresh ? css.on : ''} aria-pressed={state?.failRefresh ?? false} onClick={() => go('failRefresh')}>Fail to refresh</Button></div></section>
      <div className={css.err} role="alert">{error}</div>
      <section><h2>What the client received</h2>{state?.received ? <pre tabIndex={0}>{JSON.stringify(state.received, null, 2)}</pre> : <p className={css.hint}>Submit a review, and it shows up here exactly as Insight sent it.</p>}</section>
    </main>
  );
}
createRoot(document.getElementById('root')!).render(<Controls />);
