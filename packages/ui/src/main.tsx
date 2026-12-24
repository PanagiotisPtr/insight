import '@fontsource-variable/geist';
import '@fontsource-variable/geist-mono';
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { processFile } from '@pierre/diffs';
import { CodeView, WorkerPoolContextProvider } from '@pierre/diffs/react';
import { call, mac } from './engine.ts';

function Slice() {
  const [rows, setRows] = useState<string[]>([]);
  const [items, setItems] = useState<any[]>([]);
  useEffect(() => {
    void (async () => {
      if (!(await mac.setup()).mode) await mac.useDemo();
      for (;;) {
        const r = await call('inbox', { view: 'review', limit: 50 }).catch(() => null) as any;
        const list = r?.rows ?? r ?? [];
        if (list.length) {
          setRows(list.map((x: any) => x.title));
          const p = await call('patches', { id: list[0].id }) as any;
          (window as any).raw = { r, p };
          const files = p.files ?? p;
          setItems(files.slice(0, 3).flatMap((f: any) => { const d = processFile(f.patch, { cacheKey: f.path, isGitDiff: true }); return d ? [{ id: f.path, type: 'diff', fileDiff: d }] : []; }));
          return;
        }
        await new Promise((s) => setTimeout(s, 200));
      }
    })();
  }, []);
  return <div style={{ font: '13px Geist Variable', color: '#eee', height: '100vh', display: 'flex' }}><ul>{rows.map((r) => <li key={r}>{r}</li>)}</ul>
    <CodeView items={items} style={{ flex: 1, height: '100%', overflow: 'auto' }} options={{ theme: 'pierre-dark', themeType: 'dark', useTokenTransformer: true }} /></div>;
}
createRoot(document.getElementById('root')!).render(
  <WorkerPoolContextProvider poolOptions={{ workerFactory: () => new Worker(new URL('@pierre/diffs/worker/worker.js', import.meta.url), { type: 'module' }) }} highlighterOptions={{ theme: 'pierre-dark', langs: ['typescript'], useTokenTransformer: true }}><Slice /></WorkerPoolContextProvider>,
);
