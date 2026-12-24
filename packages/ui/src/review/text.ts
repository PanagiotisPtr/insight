import { useState } from 'react';

const read = (key: string) => { try { return localStorage.getItem(`text ${key}`) ?? ''; } catch { return ''; } };
const write = (key: string, text: string) => { try { if (text) localStorage.setItem(`text ${key}`, text); else localStorage.removeItem(`text ${key}`); } catch { /* Full. The text is still on screen. */ } };

/** Text being written. It is still there after moving to another file, a reload or a crash. */
export function useText(key: string, start = ''): [string, (text: string) => void] {
  const [state, setState] = useState(() => ({ key, text: read(key) || start }));
  const now = state.key === key ? state : { key, text: read(key) || start };
  if (now !== state) setState(now);
  return [now.text, (text) => { write(key, text); setState({ key, text }); }];
}
