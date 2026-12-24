import type { ControlState } from '@insight/mock-client/main';

/** What the window may ask of the Mac app itself. Everything about reviews goes to the engine instead. */
export type Setup = { mode: 'demo' | 'client' | null; command: string | null };
/** Menu items and clicks outside the window that the window carries out. */
export type Command =
  | { do: 'search' | 'file' | 'find' | 'findNext' | 'findPrevious' | 'settings' | 'back' | 'unified' | 'split' }
  | { do: 'view'; view: 'review' | 'mentions' | 'waiting' | 'done' }
  | { do: 'open'; pullId: string };

export interface Bridge {
  setup(): Promise<Setup>;
  useDemo(): Promise<void>;
  useClient(command: string): Promise<void>;
  /** Lets the person pick a program, and returns it as a command. */
  chooseProgram(): Promise<string | null>;
  resetDemo(): Promise<void>;
  openControls(): Promise<void>;
  openLink(url: string): Promise<void>;
  /** Asks for a private line to the engine. It arrives as a window message. */
  connect(): void;
  onReconnect(listener: () => void): void;
  onCommand(listener: (command: Command) => void): void;
  onFullScreen(listener: (on: boolean) => void): void;
  control(action: string, value?: string): Promise<void>;
  onControls(listener: (state: ControlState | null) => void): void;
}

/** Between the main process and the engine process. */
export type EngineStart = {
  dbFile: string; views?: { name: string; icon: string; filter: { chips: { key: string; value: string }[]; text: string } }[]; search: { binary: string; dir: string };
  client: { line: string } | { file: string; args: string[] }; env: Record<string, string>;
};
export type ToEngine = { type: 'start'; start: EngineStart } | { type: 'port' } | { type: 'stop' };
export type FromEngine =
  | { type: 'unread'; count: number }
  | { type: 'notice'; title: string; text: string; pullId?: string }
  | { type: 'failed'; message: string };

/** Between the window and the engine. */
export type ToEngineCall = { id: number; name: string; input: unknown } | { cancel: number };
export type FromEngineCall = { id: number; result: unknown } | { id: number; error: string; expected: boolean } | { events: unknown[] };
