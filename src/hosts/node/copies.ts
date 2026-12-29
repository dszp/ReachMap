import { chmodSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

// Full copies of the database file. Unlike the app's own backup, they also have who looked at details and who
// exported. They are beside the database, so they help after a mistake and not after a lost disk.

const DAY = 24 * 60 * 60 * 1000;
const DAILY = /^daily-[\dTZ-]+\.db$/;

/** Writes a copy, opens it to check it, and only then gives it its name. Returns its path. */
export function saveCopy(db: DatabaseSync, folder: string, kind: 'daily' | 'before-migration', now = new Date()): string {
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const path = join(folder, `${kind}-${now.toISOString().slice(0, 19).replaceAll(':', '-')}Z.db`);
  const partial = `${path}.partial`;
  rmSync(partial, { force: true });
  try {
    db.prepare('VACUUM INTO ?').run(partial);
    chmodSync(partial, 0o600);
    const copy = new DatabaseSync(partial, { readOnly: true });
    try {
      const { integrity_check: found } = copy.prepare('PRAGMA integrity_check').get() as { integrity_check: string };
      if (found !== 'ok') throw new Error('The copy is damaged.');
    } finally {
      copy.close();
    }
    renameSync(partial, path);
  } catch (error) {
    rmSync(partial, { force: true });
    throw error;
  }
  return path;
}

/** Saves a copy if the newest daily one is a day old, and deletes the oldest ones over `keep`. Copies from before a migration stay. */
export function saveDaily(db: DatabaseSync, folder: string, keep: number, now = new Date()): boolean {
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const daily = () => readdirSync(folder).filter((name) => DAILY.test(name)).sort();
  // What is left if the app was killed while it wrote a copy
  for (const name of readdirSync(folder)) if (/^(daily|before-migration)-.*\.db\.partial$/.test(name)) rmSync(join(folder, name));
  // One from the future is from before the clock was corrected, and says nothing about today.
  const ages = daily().map((name) => now.getTime() - statSync(join(folder, name)).mtimeMs);
  if (ages.some((age) => age >= 0 && age < DAY)) return false;
  saveCopy(db, folder, 'daily', now);
  for (const name of daily().slice(0, -keep)) rmSync(join(folder, name));
  return true;
}
