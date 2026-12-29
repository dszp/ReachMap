import { type SpawnSyncReturns, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, test } from 'vitest';
import { type Backup, backupQueries, toBackup, toInventory } from '../../src/shared/inventory.ts';
import { inventory as base } from '../fixture.ts';
import { MIGRATIONS } from './migrations.ts';

// The whole path a real import takes: JSON in, a file of SQL, then Wrangler, which splits the
// file into statements itself. Everything stays on this machine.

const folder = mkdtempSync(join(tmpdir(), 'vendor-map-'));
afterAll(() => rmSync(folder, { recursive: true }));


const importer = (input: string | Uint8Array, ...args: string[]) =>
  spawnSync(process.execPath, ['tools/import.ts', ...args], { input, encoding: 'utf8' });
const wrangler = (state: string, ...args: string[]) =>
  spawnSync(process.execPath, ['node_modules/wrangler/bin/wrangler.js', 'd1', ...args, '--local', '--persist-to', join(folder, state)], {
    encoding: 'utf8', env: { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false', WRANGLER_LOG_PATH: join(folder, 'logs') },
  });
const succeeded = (what: string, result: SpawnSyncReturns<string>) => {
  expect(result.status, `${what}: ${result.stderr}`).toBe(0);
  return result.stdout;
};
const load = (state: string, sql: string) => {
  const file = join(folder, `${state}.sql`);
  writeFileSync(file, sql);
  return wrangler(state, 'execute', 'DB', '--file', file);
};
const readBackup = (state: string): Backup => {
  const out = succeeded('read', wrangler(state, 'execute', 'DB', '--json', '--command', backupQueries.join(';')));
  return toBackup((JSON.parse(out) as { results: Record<string, unknown>[] }[]).map((r) => r.results));
};

const awkward = [
  `a; b;\nc;\r\nd '; -- not a comment`, `/* not a comment */ "quoted" \`ticks\` [brackets`, `it's '' ''' \\' \\`, `'; DROP TABLE vendor; --`,
  'BEGIN TRANSACTION; inner; COMMIT; BEGIN TRANSACTION BEGIN_TRANSACTION', 'BEGIN TRANSACTION;'.repeat(200), 'CREATE TRIGGER t BEGIN; END;', `/* unclosed ' and "`, 'tab\t é 漢 🙂 $1 ?1 :x',
];
const inventory = structuredClone(base);
inventory.meta.rules = awkward;
awkward.forEach((text, n) => { inventory.connections[n]!.finding = text; });
inventory.vendors[1]!.notes = awkward.join('\n');

test('an import and a restore both survive Wrangler', { timeout: 120_000 }, () => {
  const source = JSON.stringify(inventory);
  const sql = succeeded('import', importer(source, '--org', 'example-org=Example = Org', '--org', 'another-org=Another'));

  succeeded('load', load('first', MIGRATIONS + sql));
  const again = load('first', sql);
  expect(again.status, 'second import').not.toBe(0);
  expect(again.stdout + again.stderr).toContain('NOT NULL constraint failed: org.id');

  const backup = readBackup('first');
  expect(backup.importRuns).toEqual([{
    id: 1, collected: '2026-01-02', importedAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT[\d:.]+Z$/),
    sourceSha256: createHash('sha256').update(source).digest('hex'), meta: inventory.meta,
  }]);
  expect(backup.orgs).toEqual([{ id: 'example-org', name: 'Example = Org' }, { id: 'another-org', name: 'Another' }]);
  expect(new Set(backup.rows.vendor_use.map((u) => u.orgId))).toEqual(new Set(['example-org']));
  awkward.forEach((text, n) => expect(backup.rows.connection[n]!.finding, text).toBe(text));
  expect(toInventory({ ...backup.rows, meta: inventory.meta })).toEqual(inventory);

  succeeded('restore', load('second', MIGRATIONS + succeeded('backup', importer(JSON.stringify(backup)))));
  expect(readBackup('second')).toEqual(backup);
});

test('the usage says what to do with open tabs after a restore', () => {
  expect(importer('', '--help').stderr).toContain('After a restore, close or reload every open tab of the app.');
});

const source = JSON.stringify(base);
test.each<[string, string | Uint8Array, string[], string]>([
  ['no company', source, [], '--org'],
  ['a company without a name', source, ['--org', 'example-org='], '--org'],
  ['a company with a bad ID', source, ['--org', 'example org=Example'], '--org'],
  ['the same company twice', source, ['--org', 'a=Example', '--org', 'a=Other'], '--org'],
  ['an unknown option', source, ['--zzz'], 'Usage'],
  ['a company with a backup', '{"format":1}', ['--org', 'a=Example'], '--org'],
  ['input that is not JSON', 'zzz', ['--org', 'a=Example'], 'not valid JSON'],
  ['input that is not UTF-8', Uint8Array.of(0x22, 0xff, 0x22), ['--org', 'a=Example'], 'not valid JSON'],
  ['JSON that is not an object', 'null', ['--org', 'a=Example'], 'needs meta, systems, vendors and connections'],
  ['a collected date in words', source.replace('"2026-01-02"', '"soon"'), ['--org', 'a=Example'], 'meta, collected: Enter a date as YYYY-MM-DD.'],
  ['a token as a company name', source, ['--org', `a=zzz ghp_${'A1b2'.repeat(9)}`], 'org a, name: This looks like a password'],
  ['a bad inventory', source.replace('"ParentCo"', '""'), ['--org', 'a=Example'], 'vendor parentco, name'],
])('the tool explains %s in a few words and prints no SQL', (_name, input, args, message) => {
  const result = importer(input, ...args);
  expect(result.status).toBe(1);
  expect(result.stdout).toBe('');
  expect(result.stderr).toContain(message);
  expect(result.stderr).not.toMatch(/zzz|\n\s+at /);
});
