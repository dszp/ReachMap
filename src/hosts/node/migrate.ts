import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { inTransaction } from './sqlite.ts';

export interface Migration { name: string; sql: string }

/** The files that Wrangler applies to D1, in order. */
export const readMigrations = (folder: string): Migration[] =>
  readdirSync(folder).filter((name) => name.endsWith('.sql')).sort().map((name) => ({ name, sql: readFileSync(join(folder, name), 'utf8') }));

const hash = (sql: string) => createHash('sha256').update(sql).digest('hex');

/** Applies the migrations that the database doesn't have yet. `beforeChange` is called once, before the first of them. */
export function migrate(db: DatabaseSync, migrations: Migration[], beforeChange: () => void): void {
  const has = (table: string) => db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = ?").get(table) !== undefined;
  const applied = has('schema_migration') ? db.prepare('SELECT name, sha256 FROM schema_migration ORDER BY rowid').all() as { name: string; sha256: string }[] : [];
  for (const [i, { name, sha256 }] of applied.entries()) {
    const ours = migrations[i];
    if (!ours) throw new Error(`The database has ${name}, which this version of the app doesn't have. Use the version that made it, or a newer one.`);
    if (ours.name !== name || hash(ours.sql) !== sha256) throw new Error(`${ours.name} is not the migration that the database was made with (${name}). Nothing was changed.`);
  }
  const missing = migrations.slice(applied.length);
  if (!missing.length) return;
  if (applied.length) beforeChange();
  for (const { name, sql } of missing) {
    inTransaction(db, () => {
      db.exec('CREATE TABLE IF NOT EXISTS schema_migration (name TEXT PRIMARY KEY, sha256 TEXT NOT NULL, applied_at TEXT NOT NULL)');
      db.exec(sql);
      db.prepare('INSERT INTO schema_migration (name, sha256, applied_at) VALUES (?, ?, ?)').run(name, hash(sql), new Date().toISOString());
    });
  }
}
