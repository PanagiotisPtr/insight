import { contextBridge, ipcRenderer } from 'electron';
import type { Bridge, Command } from './bridge.ts';

const ask = (name: string) => (...args: unknown[]) => ipcRenderer.invoke('insight', name, ...args);
const on = <T>(channel: string) => (listener: (value: T) => void) => { ipcRenderer.on(channel, (_, value: T) => listener(value)); };

// The port goes straight to the page. Page and engine then talk without the main process in between.
ipcRenderer.on('port', (event) => window.postMessage('insight-port', location.origin, [...event.ports]));

contextBridge.exposeInMainWorld('insight', {
  setup: ask('setup'), useDemo: ask('useDemo'), useClient: ask('useClient'), chooseProgram: ask('chooseProgram'), resetDemo: ask('resetDemo'),
  openControls: ask('openControls'), openLink: ask('openLink'), control: ask('control'),
  connect: () => ipcRenderer.send('connect'),
  onReconnect: on('reconnect'), onCommand: on<Command>('command'), onFullScreen: on<boolean>('fullscreen'), onControls: on('controls'),
} as Bridge);
