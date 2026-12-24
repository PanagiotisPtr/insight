import { Menu, type MenuItemConstructorOptions } from 'electron';
import type { Command } from './bridge.ts';

export function menu(o: { command(c: Command): void; demo: boolean; openControls(): void; resetDemo(): void }) {
  const item = (label: string, accelerator: string | undefined, c: Command): MenuItemConstructorOptions => ({ label, ...(accelerator ? { accelerator } : {}), click: () => o.command(c) });
  const line: MenuItemConstructorOptions = { type: 'separator' };
  return Menu.buildFromTemplate([
    { label: 'Insight', submenu: [{ role: 'about' }, line, item('Settings…', 'Cmd+,', { do: 'settings' }), line, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, line, { role: 'quit' }] },
    { label: 'File', submenu: [item('Open File…', 'Cmd+P', { do: 'file' }), line, { role: 'close' }] },
    {
      label: 'Edit', submenu: [
        { role: 'undo' }, { role: 'redo' }, line, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }, line,
        item('Find in the Diff…', 'Cmd+F', { do: 'find' }), item('Find Next', 'Cmd+G', { do: 'findNext' }), item('Find Previous', 'Cmd+Shift+G', { do: 'findPrevious' }),
      ],
    },
    {
      label: 'View', submenu: [
        item('Unified', undefined, { do: 'unified' }), item('Split', undefined, { do: 'split' }), line,
        { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, line, { role: 'togglefullscreen' },
      ],
    },
    {
      label: 'Go', submenu: [
        item('Search…', 'Cmd+J', { do: 'search' }), item('Back', 'Cmd+[', { do: 'back' }), line,
        item('Needs Your Review', 'Cmd+1', { do: 'view', view: 'review' }), item('Mentions and Replies', 'Cmd+2', { do: 'view', view: 'mentions' }),
        item('Waiting on Author', 'Cmd+3', { do: 'view', view: 'waiting' }), item('Done', 'Cmd+4', { do: 'view', view: 'done' }),
      ],
    },
    ...(o.demo ? [{ label: 'Demo', submenu: [{ label: 'Demo Controls', accelerator: 'Cmd+Shift+D', click: o.openControls }, line, { label: 'Start the Demo Again', click: o.resetDemo }] } satisfies MenuItemConstructorOptions] : []),
    { role: 'windowMenu' },
  ]);
}
