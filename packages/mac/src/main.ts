import { createHash } from 'node:crypto';
import { existsSync, readdirSync } from 'node:fs';
import { mkdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join, normalize } from 'node:path';
import {
  app, BrowserWindow, dialog, ipcMain, Menu, MessageChannelMain, Notification, protocol, screen, session, shell, utilityProcess,
  type IpcMainEvent, type IpcMainInvokeEvent, type UtilityProcess,
} from 'electron';
import { Control } from '@insight/mock-client/control';
import type { Command, EngineStart, FromEngine, Setup, ToEngine } from './bridge.ts';
import { ConfigFile } from './config.ts';
import { menu } from './menu.ts';

const here = import.meta.dirname;
/** Tests use their own folder, and must not put anything on the person's screen. Their windows are drawn but never shown. Linux draws only windows that are shown, and has a virtual screen for tests. */
const testing = process.env.INSIGHT_TEST === '1';
const hidden = testing && process.platform === 'darwin' && process.env.INSIGHT_SHOW !== '1';
if (hidden) app.setActivationPolicy('prohibited');
app.setName('Insight');
if (process.env.INSIGHT_DATA) app.setPath('userData', process.env.INSIGHT_DATA);
const home = app.getPath('userData');
const ORIGIN = 'app://insight';

// Insight opens no connections. These stop what Chromium would do by itself, and make sure that no name can be looked up.
app.commandLine.appendSwitch('disable-background-networking');
app.commandLine.appendSwitch('disable-component-update');
app.commandLine.appendSwitch('disable-domain-reliability');
app.commandLine.appendSwitch('no-pings');
app.commandLine.appendSwitch('host-resolver-rules', 'MAP * ~NOTFOUND');
app.commandLine.appendSwitch('disable-features', 'SpareRendererForSitePerProcess');
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, codeCache: true } }]);
if (!app.requestSingleInstanceLock()) app.exit(0);

const config = new ConfigFile(join(home, 'config.json'));
const controlPath = join(tmpdir(), `insight-${createHash('sha1').update(home).digest('hex').slice(0, 12)}.sock`);
let window: BrowserWindow | null = null;
let controlsWindow: BrowserWindow | null = null;
let engine: UtilityProcess | null = null;
let engineGone: Promise<void> = Promise.resolve();
let control: Control | null = null;
let quitting = false;
let crashes = 0;
/** For tests: what would have shown up outside the window. */
const shown = { badge: 0, notifications: [] as { title: string; body: string }[], links: [] as string[] };
if (testing) Object.assign(globalThis, { shown });

// ---- Engine ----

const meilisearch = () => {
  const packed = join(process.resourcesPath, 'meilisearch');
  if (existsSync(packed)) return packed;
  const dir = join(here, '../../vendor', `${process.platform}-${process.arch}`);
  return join(dir, readdirSync(dir).find((f) => f.startsWith('meilisearch-'))!);
};

function startEngine() {
  const { mode, command } = config.value;
  if (!mode) return;
  const dir = join(home, mode);
  const start: EngineStart = {
    dbFile: join(dir, 'insight.db'), search: { binary: meilisearch(), dir: join(dir, 'search') },
    ...(mode === 'demo'
      ? {
        views: [
          { name: 'Delivery team', icon: 'team', filter: { chips: [{ key: 'team', value: 'Delivery' }], text: '' } },
          { name: 'Security owned', icon: 'shield', filter: { chips: [{ key: 'team', value: 'Security' }], text: '' } },
        ],
        // Electron's own program can run the demo client, so the Mac needs no Node.
        client: { file: process.execPath, args: [join(here, 'mock.js')] },
        env: { ELECTRON_RUN_AS_NODE: '1', MOCK_DATA: join(dir, 'client'), MOCK_CONTROL: controlPath, ...pick('MOCK_SCALE', 'MOCK_SPEED') },
      }
      : { client: { line: command! }, env: {} }),
  };
  const child = utilityProcess.fork(join(here, 'engine.js'), [], { serviceName: 'Insight Engine', stdio: 'pipe' });
  engine = child;
  const send = (m: ToEngine) => child.postMessage(m);
  if (process.env.INSIGHT_LOG) child.stderr?.pipe(process.stderr);
  else child.stderr?.resume();
  child.stdout?.resume();
  child.on('message', (m: FromEngine) => {
    if (m.type === 'unread') badge(m.count);
    else if (m.type === 'notice') notify(m.title, m.text, m.pullId);
    else {
      dialog.showErrorBox('Insight could not open its data', m.message);
      app.exit(1);
    }
  });
  engineGone = new Promise((resolve) => child.once('exit', () => {
    resolve();
    if (engine !== child) return;
    engine = null;
    if (quitting) return;
    // Everything is on disk, so a fresh engine carries on where this one stopped.
    setTimeout(() => { if (!engine && !quitting) { startEngine(); window?.webContents.send('reconnect'); } }, Math.min(5000, 100 * 2 ** crashes++));
  }));
  send({ type: 'start', start });
  if (mode === 'demo') {
    control = new Control(controlPath);
    control.onState = (state) => { if (controlsWindow) controlsWindow.webContents.send('controls', state); };
  }
}
const pick = (...names: string[]) => Object.fromEntries(names.flatMap((n) => (process.env[n] ? [[n, process.env[n]]] : [])));

async function stopEngine() {
  control?.close();
  control = null;
  const child = engine;
  if (!child) return;
  engine = null;
  child.postMessage({ type: 'stop' } satisfies ToEngine);
  const hard = setTimeout(() => child.kill(), 5000);
  await engineGone;
  clearTimeout(hard);
}

async function restartWith(patch: Partial<Setup>, wipe?: string) {
  await stopEngine();
  if (wipe) await rm(wipe, { recursive: true, force: true });
  config.set(patch);
  badge(0);
  crashes = 0;
  startEngine();
  setMenu();
  window?.webContents.send('reconnect');
}

// ---- Outside the window ----

function badge(count: number) {
  shown.badge = count;
  if (!testing) app.dock?.setBadge(count ? String(count) : '');
}

function notify(title: string, body: string, pullId?: string) {
  if (window?.isFocused()) return; // The window shows it.
  shown.notifications.push({ title, body });
  if (testing) return;
  const n = new Notification({ title, body, silent: true });
  n.on('click', () => { showWindow(); if (pullId) command({ do: 'open', pullId }); });
  n.show();
}

function command(c: Command) {
  if (window) window.webContents.send('command', c);
  else {
    showWindow();
    window!.webContents.once('did-finish-load', () => setTimeout(() => window?.webContents.send('command', c), 200));
  }
}
const setMenu = () => Menu.setApplicationMenu(menu({ command, demo: config.value.mode === 'demo', openControls, resetDemo: () => void resetDemo() }));

async function resetDemo() {
  if (config.value.mode === 'demo') await restartWith({}, join(home, 'demo'));
}

// ---- Windows ----

const WEB = { preload: join(here, 'preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false, backgroundThrottling: false };

function guard(w: BrowserWindow) {
  w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  w.webContents.on('will-navigate', (e, url) => { if (!url.startsWith(`${ORIGIN}/`)) e.preventDefault(); });
}

function showWindow() {
  if (window) {
    if (window.isMinimized()) window.restore();
    if (!hidden) window.show();
    return;
  }
  const saved = config.value.window;
  // A display may be gone since last time.
  const visible = saved?.x !== undefined && screen.getAllDisplays().some(({ workArea: a }) =>
    saved.x! < a.x + a.width - 80 && saved.x! + saved.width > a.x + 80 && saved.y! >= a.y - 10 && saved.y! < a.y + a.height - 60);
  const w = new BrowserWindow({
    width: saved?.width ?? 1440, height: saved?.height ?? 900, ...(visible ? { x: saved.x, y: saved.y } : {}),
    minWidth: 380, minHeight: 480, show: false, backgroundColor: '#0B0B0C', title: 'Insight',
    titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 16, y: 18 }, webPreferences: WEB,
  });
  window = w;
  guard(w);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const save = () => {
    clearTimeout(timer);
    if (w.isDestroyed()) return;
    config.set({ window: { ...w.getNormalBounds(), maximized: w.isMaximized(), fullScreen: w.isFullScreen() } });
  };
  const soon = () => { clearTimeout(timer); timer = setTimeout(save, 400); };
  w.on('move', soon);
  w.on('resize', soon);
  w.on('close', save);
  w.on('closed', () => { window = null; });
  w.on('enter-full-screen', () => w.webContents.send('fullscreen', true));
  w.on('leave-full-screen', () => w.webContents.send('fullscreen', false));
  w.webContents.on('did-finish-load', () => w.webContents.send('fullscreen', w.isFullScreen()));
  w.webContents.on('render-process-gone', (_, d) => { if (d.reason !== 'clean-exit' && !quitting) w.reload(); });
  w.once('ready-to-show', () => {
    if (saved?.maximized && !hidden) w.maximize(); // It also shows the window.
    if (saved?.fullScreen && !hidden) w.setFullScreen(true);
    if (!testing) w.show(); else if (!hidden) w.showInactive();
  });
  void w.loadURL(`${ORIGIN}/index.html`);
}

function openControls() {
  if (controlsWindow) return hidden ? undefined : controlsWindow.show();
  const near = window?.getBounds();
  const w = new BrowserWindow({
    width: 420, height: 640, minWidth: 340, minHeight: 360, show: false, backgroundColor: '#0F0F11', title: 'Demo Controls',
    ...(near ? { x: Math.max(0, near.x + near.width - 460), y: near.y + 70 } : {}), webPreferences: WEB, fullscreenable: false,
  });
  controlsWindow = w;
  guard(w);
  w.on('closed', () => { controlsWindow = null; });
  w.once('ready-to-show', () => { if (!testing) w.show(); else if (!hidden) w.showInactive(); });
  void w.loadURL(`${ORIGIN}/controls.html`);
}

// ---- What the window may ask ----

const trusted = (e: IpcMainInvokeEvent | IpcMainEvent) => e.senderFrame !== null && new URL(e.senderFrame.url).origin === ORIGIN || e.senderFrame?.url.startsWith(`${ORIGIN}/`) === true;
const quote = (path: string) => `'${path.replaceAll("'", `'\\''`)}'`;
const actions: Record<string, (...args: unknown[]) => unknown> = {
  setup: (): Setup => ({ mode: config.value.mode, command: config.value.command }),
  useDemo: () => restartWith({ mode: 'demo' }),
  useClient: (line) => {
    if (typeof line !== 'string' || !line.trim()) throw new Error('Type a command first.');
    return restartWith({ mode: 'client', command: line.trim() });
  },
  chooseProgram: async () => {
    const r = await dialog.showOpenDialog(window!, { title: 'Choose a client', message: 'Choose the client program', buttonLabel: 'Choose', properties: ['openFile'] });
    return r.canceled ? null : quote(r.filePaths[0]!);
  },
  resetDemo, openControls,
  openLink: (url) => {
    const u = new URL(String(url));
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return;
    shown.links.push(u.href);
    if (!testing) void shell.openExternal(u.href);
  },
  control: async (action, value) => {
    if (!control) throw new Error('Demo Controls only work with the demo.');
    await control.do(String(action), value === undefined ? undefined : String(value));
  },
};
ipcMain.handle('insight', (e, name: string, ...args: unknown[]) => {
  if (!trusted(e) || !Object.hasOwn(actions, name)) throw new Error('Not allowed.');
  return actions[name]!(...args);
});
ipcMain.on('connect', (e) => {
  if (!trusted(e) || !engine) return;
  const { port1, port2 } = new MessageChannelMain();
  engine.postMessage({ type: 'port' } satisfies ToEngine, [port1]);
  e.sender.postMessage('port', null, [port2]);
  crashes = 0;
});

// ---- Files of the window ----

const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.json': 'application/json', '.wasm': 'application/wasm' };
const CSP = [
  `default-src 'none'`, `script-src 'self'`, `worker-src 'self'`, `style-src 'self' 'unsafe-inline'`, `img-src 'self' data:`, `font-src 'self'`,
  `connect-src 'self'`, `base-uri 'none'`, `form-action 'none'`, `frame-ancestors 'none'`,
].join('; ');

app.whenReady().then(async () => {
  await mkdir(home, { recursive: true });
  protocol.handle('app', async (request) => {
    const { host, pathname } = new URL(request.url);
    const file = normalize(join(here, 'ui', decodeURIComponent(pathname)));
    if (host !== 'insight' || !file.startsWith(join(here, 'ui') + '/')) return new Response('Not found', { status: 404 });
    try {
      return new Response(new Uint8Array(await readFile(file)), {
        headers: { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'content-security-policy': CSP, 'x-content-type-options': 'nosniff', 'cache-control': 'no-cache' },
      });
    } catch {
      return new Response('Not found', { status: 404 });
    }
  });
  const web = session.defaultSession;
  web.webRequest.onBeforeRequest((d, done) => done({ cancel: !/^(app|data|blob|devtools):/.test(d.url) }));
  web.setPermissionRequestHandler((_, __, done) => done(false));
  web.setPermissionCheckHandler(() => false);
  if (process.argv.includes('--demo') && config.value.mode === null) config.set({ mode: 'demo' });
  startEngine();
  setMenu();
  showWindow();
}).catch((e: unknown) => {
  dialog.showErrorBox('Insight could not start', e instanceof Error ? e.message : String(e));
  app.exit(1);
});

app.on('second-instance', () => showWindow());
app.on('activate', () => { if (app.isReady()) showWindow(); });
app.on('window-all-closed', () => { /* A Mac app stays open, so that it can keep telling you what happens. */ });
app.on('before-quit', (e) => {
  if (quitting) return;
  quitting = true;
  if (!engine) return;
  e.preventDefault();
  void stopEngine().finally(() => app.quit());
});
