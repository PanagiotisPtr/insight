/** How somebody arranged a screen. Kept on this Mac, next to the sizes, and gone with "Reset to defaults". */
const KEYS = ['sort', 'columns', 'preview'] as const;
type Key = (typeof KEYS)[number];

export function recall<T>(key: Key, otherwise: T): T {
  try { return (JSON.parse(localStorage.getItem(key) ?? 'null') as T | null) ?? otherwise; } catch { return otherwise; }
}
export const keep = (key: Key, value: unknown) => localStorage.setItem(key, JSON.stringify(value));
export const forgetAll = () => { for (const key of KEYS) localStorage.removeItem(key); };
