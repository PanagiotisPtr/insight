import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export type Config = {
  mode: 'demo' | 'client' | null; command: string | null;
  window: { x?: number; y?: number; width: number; height: number; maximized?: boolean; fullScreen?: boolean } | null;
};

/** Small things the app must know before the engine runs. */
export class ConfigFile {
  value: Config = { mode: null, command: null, window: null };
  private file: string;

  constructor(file: string) {
    this.file = file;
    try {
      this.value = { ...this.value, ...(JSON.parse(readFileSync(file, 'utf8')) as Partial<Config>) };
    } catch { /* First launch. */ }
  }

  set(patch: Partial<Config>) {
    this.value = { ...this.value, ...patch };
    mkdirSync(dirname(this.file), { recursive: true });
    writeFileSync(`${this.file}.new`, JSON.stringify(this.value, null, 2));
    renameSync(`${this.file}.new`, this.file);
  }
}
