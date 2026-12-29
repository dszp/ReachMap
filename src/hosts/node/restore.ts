import type { DatabaseSync } from 'node:sqlite';
import { type Backup, backupQueries, backupToSql, toBackup } from '../../shared/inventory.ts';
import { inTransaction } from './sqlite.ts';

/** Puts a backup into an empty database. Reads everything back, and stores nothing if any of it differs from the file. */
export function restore(db: DatabaseSync, text: string): string {
  let backup: Backup;
  try {
    backup = JSON.parse(text) as Backup;
  } catch {
    throw new Error('This is not valid JSON, so nothing was restored.'); // JSON.parse would repeat part of it
  }
  const statements = backupToSql(backup);
  try {
    inTransaction(db, () => {
      for (const sql of statements) db.exec(sql);
      const stored = toBackup(backupQueries.map((sql) => db.prepare(sql).all() as Record<string, unknown>[]));
      const { incomplete: _, ...given } = backup;
      if (toText(stored) !== toText(given)) throw new Error('What was stored differs from the file, so nothing was restored.');
    });
  } catch (error) {
    if ((error as Error).message.includes('NOT NULL constraint failed: org.id')) throw new Error('The database already has records, so nothing was restored.');
    throw error;
  }
  const { vendor, connection } = backup.rows;
  return `Restored ${vendor.length} vendors and ${connection.length} connections.${backup.incomplete === undefined ? '' : ' The backup was made without password manager details, so the map has none.'}`;
}
/** The same text for the same records, in whatever order the file has them. Each record has its own key, so the order means nothing. */
function toText(value: unknown): string {
  if (Array.isArray(value)) {
    const items = value.map(toText);
    return `[${(typeof value[0] === 'object' ? items.sort() : items).join()}]`;
  }
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  return `{${Object.entries(value).filter(([, v]) => v !== undefined).map(([key, v]) => `${JSON.stringify(key)}:${toText(v)}`).sort().join()}}`;
}
