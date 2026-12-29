import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { readD1Migrations } from '@cloudflare/vitest-plugin';
import type { Statement } from '../../src/server/database.ts';
import { inTransaction, openDatabase, toDatabase } from '../../src/hosts/node/sqlite.ts';

// The tests of the server run in Node too, on the database that a container uses. This file stands in for
// 'cloudflare:test' and 'cloudflare:workers' there. Like D1, each test file has its own database.

type Migration = { name: string; queries: string[] };

const folder = mkdtempSync(join(tmpdir(), 'reachmap-test-'));
process.once('exit', () => rmSync(folder, { recursive: true, force: true }));
let db: DatabaseSync;
let applied: Set<string>;
let made = 0;
export async function reset(): Promise<void> {
  db?.close();
  db = openDatabase(join(folder, `${made++}.db`));
  applied = new Set();
}
await reset();

export async function applyD1Migrations(_: unknown, migrations: Migration[]): Promise<void> {
  for (const { name, queries } of migrations) {
    if (applied.has(name)) continue;
    inTransaction(db, () => { for (const query of queries) db.exec(query); });
    applied.add(name);
  }
}

/** D1 has all() too. Only the tests use it. */
const withAll = (statement: Statement): Statement & { all: Statement['run'] } =>
  Object.assign(statement, { all: statement.run.bind(statement), bind: (bind => (...values: unknown[]) => withAll(bind(...values)))(statement.bind.bind(statement)) });

export const env = {
  /** What the server uses, and what only the tests do. */
  DB: {
    prepare: (sql: string) => withAll(toDatabase(db).prepare(sql)),
    batch: (statements: Parameters<ReturnType<typeof toDatabase>['batch']>[0]) => toDatabase(db).batch(statements),
    exec: async (sql: string) => db.exec(sql),
  },
  TEST_MIGRATIONS: await readD1Migrations('./migrations'),
};

// Workers have these, and one test listens for a promise that nobody handled. In Node, Vitest itself fails the run for one.
Object.assign(globalThis, { addEventListener() {}, removeEventListener() {} });

export const createExecutionContext = () => ({ waitUntil() {}, passThroughOnException() {} });
export const waitOnExecutionContext = async () => {};
