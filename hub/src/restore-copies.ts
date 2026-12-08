import fs from 'node:fs';
import path from 'node:path';

/** What restores replaced is kept, the newest few only: each copy holds keys (supervisor/z2m.mjs does the same). */
export const KEEP_RESTORE_COPIES = 3;

/** Removes the oldest `<prefix><time>` files or folders in `dir` beyond the newest KEEP_RESTORE_COPIES. */
export function pruneRestoreCopies(dir: string, prefix: string): void {
  const copies = fs.readdirSync(dir).filter((n) => n.startsWith(prefix) && /^\d{8}T\d{6}$/.test(n.slice(prefix.length)));
  for (const old of copies.sort().reverse().slice(KEEP_RESTORE_COPIES)) fs.rmSync(path.join(dir, old), { recursive: true, force: true });
}
