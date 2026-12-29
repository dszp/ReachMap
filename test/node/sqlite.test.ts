import { execFileSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { saveCopy, saveDaily } from '../../src/hosts/node/copies.ts';
import { migrate, readMigrations } from '../../src/hosts/node/migrate.ts';
import { restore } from '../../src/hosts/node/restore.ts';
import { inTransaction, openDatabase, toDatabase } from '../../src/hosts/node/sqlite.ts';
import { demoBackup, readDemo } from '../../tools/demo.ts';

let folder: string;
let db: DatabaseSync;
beforeEach(() => { folder = mkdtempSync(join(tmpdir(), 'reachmap-test-')); db = openDatabase(join(folder, 'a.db')); });
afterEach(() => { if (db.isOpen) db.close(); rmSync(folder, { recursive: true, force: true }); });
const all = readMigrations('migrations');
const count = (table: string) => (db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n;

describe('the database has the form that D1 has', () => {
  beforeEach(() => { db.exec('CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT NOT NULL)'); });

  test('a batch is stored whole or not at all', async () => {
    const d = toDatabase(db);
    const add = (name: string | null) => d.prepare('INSERT INTO t (name) VALUES (?)').bind(name);
    await expect(d.batch([add('a'), add(null)])).rejects.toThrow(/NOT NULL constraint failed: t\.name/);
    expect(count('t')).toBe(0);
    await d.batch([add('a'), add('b')]);
    expect(await d.prepare('SELECT name FROM t ORDER BY id').run()).toEqual({ results: [{ name: 'a' }, { name: 'b' }] });
  });
  test('first() gives a row, a column or null', async () => {
    const d = toDatabase(db);
    expect(await d.prepare('SELECT name FROM t').first()).toBeNull();
    await d.prepare("INSERT INTO t (name) VALUES ('a')").run();
    expect(await d.prepare('SELECT name FROM t').first()).toEqual({ name: 'a' });
    expect(await d.prepare('SELECT name FROM t').first('name')).toBe('a');
    await expect(d.prepare('SELECT name FROM t').first('other')).rejects.toThrow('no such column');
  });
  test('a wrong number of values is an error and not an empty field', async () => {
    const d = toDatabase(db);
    await expect(d.prepare('INSERT INTO t (id, name) VALUES (?, ?)').bind(1).run()).rejects.toThrow('takes 2 values');
    await expect(d.prepare('SELECT ?').bind(1, 2).run()).rejects.toThrow('takes 1 values');
    await expect(d.prepare(`SELECT ${Array(101).fill('?').join()}`).bind(...Array(101).fill(1)).run()).rejects.toThrow('100 at most');
    expect(await d.prepare("SELECT '?' AS a, ?1 AS b, ?1 AS c -- ?").bind(5).first()).toEqual({ a: '?', b: 5, c: 5 });
  });
});

test('only one process can have the database open, and the file is private', () => {
  expect(statSync(join(folder, 'a.db')).mode & 0o777).toBe(0o600);
  const open = `import('${process.cwd()}/src/hosts/node/sqlite.ts').then(({ openDatabase }) => openDatabase('${join(folder, 'a.db')}')).catch((e) => { console.log(e.message); })`;
  expect(execFileSync(process.execPath, ['-e', open], { encoding: 'utf8' })).toContain('Another process has the database open');
  db.close();
  expect(execFileSync(process.execPath, ['-e', open], { encoding: 'utf8' })).toBe('');
});

describe('migrations', () => {
  test('are applied once, and a copy is made only before a change to existing data', () => {
    let copies = 0;
    migrate(db, all.slice(0, 2), () => copies++);
    expect([copies, count('schema_migration')]).toEqual([0, 2]);
    migrate(db, all, () => copies++);
    migrate(db, all, () => copies++);
    expect([copies, count('schema_migration')]).toEqual([1, all.length]);
  });
  test('one that fails leaves nothing behind', () => {
    migrate(db, all, () => {});
    expect(() => migrate(db, [...all, { name: '9999_bad.sql', sql: 'CREATE TABLE extra (id TEXT); SELECT * FROM missing;' }], () => {})).toThrow('missing');
    expect(db.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'extra'").get()).toBeUndefined();
    expect(count('schema_migration')).toBe(all.length);
  });
  test('an older app refuses a newer database, and a changed migration is refused', () => {
    migrate(db, all, () => {});
    expect(() => migrate(db, all.slice(0, -1), () => {})).toThrow("doesn't have");
    expect(() => migrate(db, all.map((m, i) => (i ? m : { ...m, sql: `${m.sql} ` })), () => {})).toThrow('Nothing was changed');
  });
});

describe('restore', () => {
  beforeEach(() => migrate(db, all, () => {}));
  const text = JSON.stringify(demoBackup(readDemo()));

  test('stores a backup, once', () => {
    expect(restore(db, text)).toMatch(/^Restored \d+ vendors and \d+ connections\.$/);
    const vendors = count('vendor');
    expect(vendors).toBeGreaterThan(20);
    expect(() => restore(db, text)).toThrow('already has records');
    expect(count('vendor')).toBe(vendors);
  });
  test.each([['{"a": "secret', 'not valid JSON'], ['{}', ''], ['null', '']])('refuses %s and stores nothing', (bad, message) => {
    expect(() => restore(db, bad)).toThrow(message);
    expect(() => restore(db, bad)).not.toThrow('secret');
    expect(count('org')).toBe(0);
  });
  test('refuses a file with something that the database would not keep', () => {
    const backup = demoBackup(readDemo());
    (backup.rows.vendor[0] as unknown as Record<string, unknown>).extra = 'x';
    expect(() => restore(db, JSON.stringify(backup))).toThrow();
    expect(count('org')).toBe(0);
  });
  test('stores nothing if a row is refused', () => {
    const backup = demoBackup(readDemo());
    (backup.rows.connection[0] as unknown as Record<string, unknown>).vendorId = 'nobody';
    expect(() => restore(db, JSON.stringify(backup))).toThrow();
    expect(count('org')).toBe(0);
  });
});

describe('copies', () => {
  const copies = () => join(folder, 'copies');
  beforeEach(() => { db.exec("CREATE TABLE t (name TEXT); INSERT INTO t VALUES ('a')"); });

  test('a copy opens, has everything and is private', () => {
    const path = saveCopy(db, copies(), 'before-migration');
    expect([statSync(copies()).mode & 0o777, statSync(path).mode & 0o777]).toEqual([0o700, 0o600]);
    const copy = new DatabaseSync(path, { readOnly: true });
    expect(copy.prepare('SELECT name FROM t').get()).toEqual({ name: 'a' });
    copy.close();
  });
  test('one a day, and only the oldest daily ones are deleted', () => {
    const day = (n: number) => new Date(Date.UTC(2026, 0, n, 12));
    saveCopy(db, copies(), 'before-migration', day(1));
    writeFileSync(join(copies(), 'notes.txt'), 'mine');
    for (let n = 1; n <= 5; n++) {
      expect(saveDaily(db, copies(), 3, day(n)), `day ${n}`).toBe(true);
      const newest = readdirSync(copies()).filter((name) => name.startsWith('daily-')).sort().at(-1)!;
      utimesSync(join(copies(), newest), day(n), day(n));
      expect(saveDaily(db, copies(), 3, new Date(day(n).getTime() + 3_600_000)), 'an hour later').toBe(false);
    }
    expect(readdirSync(copies()).sort()).toEqual(['before-migration-2026-01-01T12-00-00Z.db', 'daily-2026-01-03T12-00-00Z.db', 'daily-2026-01-04T12-00-00Z.db', 'daily-2026-01-05T12-00-00Z.db', 'notes.txt']);
  });
  test('a copy from the future does not stop the next one, and what a killed app left is removed', () => {
    const future = saveCopy(db, copies(), 'daily', new Date(Date.UTC(2030, 0, 1)));
    utimesSync(future, new Date(Date.UTC(2030, 0, 1)), new Date(Date.UTC(2030, 0, 1)));
    writeFileSync(join(copies(), 'daily-2026-01-01T00-00-00Z.db.partial'), 'half');
    const today = new Date(Date.UTC(2026, 0, 2));
    expect(saveDaily(db, copies(), 3, today)).toBe(true);
    utimesSync(join(copies(), 'daily-2026-01-02T00-00-00Z.db'), today, today);
    expect(saveDaily(db, copies(), 3, new Date(today.getTime() + 3_600_000)), 'an hour later').toBe(false);
    expect(readdirSync(copies()).sort()).toEqual(['daily-2026-01-02T00-00-00Z.db', 'daily-2030-01-01T00-00-00Z.db']);
  });
  test('a copy that fails leaves no file', () => {
    inTransaction(db, () => expect(() => saveCopy(db, copies(), 'daily')).toThrow()); // SQLite makes no copy inside a transaction
    expect(readdirSync(copies())).toEqual([]);
  });
  test('a folder that cannot be written to is an error', () => {
    saveCopy(db, copies(), 'daily');
    chmodSync(copies(), 0o500);
    try { expect(() => saveCopy(db, copies(), 'before-migration')).toThrow(); } finally { chmodSync(copies(), 0o700); }
  });
});
