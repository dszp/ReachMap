import { chmodSync } from 'node:fs';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type { Database, Result, Statement } from '../../server/database.ts';

/**
 * Opens the database file, and makes it if there is none. The process that has it open is the only one that
 * can: the lock belongs to the operating system, so it also ends when the process is killed.
 */
export function openDatabase(file: string): DatabaseSync {
  // 2 seconds, the limit that the app sets for recording who looks at details. Calls block, so its own timer can't.
  const db = new DatabaseSync(file, { timeout: 2000, enableForeignKeyConstraints: true });
  try {
    if (file !== ':memory:') chmodSync(file, 0o600);
    // FULL and not NORMAL: the history is evidence, so a power cut must not take the last changes. The app writes little.
    db.exec('PRAGMA locking_mode = EXCLUSIVE; PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; BEGIN IMMEDIATE; COMMIT;');
  } catch (error) {
    db.close();
    if (/locked|busy/i.test((error as Error).message)) throw new Error('Another process has the database open. Stop it first.');
    throw error;
  }
  return db;
}

/** Runs the work in one transaction. It can't wait for anything, so no other request comes in between. */
export function inTransaction<T>(db: DatabaseSync, work: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK'); // SQLite ends it by itself after some errors, such as a full disk
    throw error;
  }
}

/** How many values a statement takes, as SQLite counts them. */
function valuesOf(sql: string): number {
  const code = sql.replace(/'(?:[^']|'')*'|"(?:[^"]|"")*"|--[^\n]*|\/\*[\s\S]*?\*\//g, ' ');
  let highest = 0;
  for (const [, number] of code.matchAll(/\?(\d*)/g)) highest = number ? Math.max(highest, Number(number)) : highest + 1;
  return highest;
}

class SqliteStatement implements Statement {
  readonly #db: DatabaseSync;
  readonly #sql: string;
  readonly #values: unknown[];
  constructor(db: DatabaseSync, sql: string, values: unknown[] = []) {
    this.#db = db;
    this.#sql = sql;
    this.#values = values;
  }
  bind(...values: unknown[]): Statement {
    return new SqliteStatement(this.#db, this.#sql, values);
  }
  async first<T>(column?: string): Promise<T | null> {
    const row = this.execute<Record<string, unknown>>().results[0];
    if (!row) return null;
    if (column === undefined) return row as T;
    if (!Object.hasOwn(row, column)) throw new Error('The statement has no such column.');
    return row[column] as T;
  }
  async run<T>(): Promise<Result<T>> {
    return this.execute<T>();
  }
  /** Without a promise, for a batch. */
  execute<T>(): Result<T> {
    // SQLite would store null for a value that is missing.
    const wanted = valuesOf(this.#sql);
    if (wanted !== this.#values.length || wanted > 100) throw new Error(`The statement takes ${wanted} values, 100 at most, and got ${this.#values.length}.`);
    // all() also runs a statement that returns nothing. Its rows have no prototype, and D1's do.
    return { results: this.#db.prepare(this.#sql).all(...this.#values as SQLInputValue[]).map((row) => ({ ...row }) as T) };
  }
}

export const toDatabase = (db: DatabaseSync): Database => ({
  prepare: (sql) => new SqliteStatement(db, sql),
  batch: async <T>(statements: Statement[]) => inTransaction(db, () => statements.map((statement) => (statement as SqliteStatement).execute<T>())),
});
