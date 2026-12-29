import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, expect, test } from 'vitest';
import { FORMAT, backupQueries, toBackup } from '../../src/shared/inventory.ts';

// "Restore a backup of an older format" in README.md, with a backup of format 1. In format-1.json, `backup` holds
// invented records, and `sql` is what the last version with that format made of them. Neither changes again.

const { backup, sql } = JSON.parse(readFileSync('test/tools/format-1.json', 'utf8'));
const folder = mkdtempSync(join(tmpdir(), 'vendor-map-format-'));
afterAll(() => rmSync(folder, { recursive: true }));

/** The folder of the older version: its only migration, and a config that points to it. */
const older = join(folder, 'older');
mkdirSync(join(older, 'migrations'), { recursive: true });
cpSync('migrations/0001_init.sql', join(older, 'migrations/0001_init.sql'));
cpSync('wrangler.jsonc', join(older, 'wrangler.jsonc'));

const wrangler = (cwd: string, ...args: string[]) => {
  const result = spawnSync(process.execPath, [resolve('node_modules/wrangler/bin/wrangler.js'), 'd1', ...args, '--local', '--persist-to', join(folder, 'restored')],
    { cwd, encoding: 'utf8', env: { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false', WRANGLER_LOG_PATH: join(folder, 'logs') } });
  expect(result.status, `${args.join(' ')}: ${result.stderr}`).toBe(0);
  return result.stdout;
};
const read = (sql: string) => (JSON.parse(wrangler('.', 'execute', 'DB', '--json', '--command', sql)) as { results: Record<string, unknown>[] }[]).map((r) => r.results);

test('this version refuses the backup, and names the steps', () => {
  const { status, stdout, stderr } = spawnSync(process.execPath, ['tools/import.ts'], { input: JSON.stringify(backup), encoding: 'utf8' });
  expect([status, stdout]).toEqual([1, '']);
  expect(stderr).toContain(`This backup has format 1, and this version of the app restores format ${FORMAT}. Restore it with the version that made it, then apply the newer migrations. README.md has the steps.`);
});

test('the steps in README.md restore it: the older version loads it, and the newer migrations bring it up to date', { timeout: 120_000 }, () => {
  writeFileSync(join(folder, 'restore.sql'), sql.join('\n'));
  wrangler(older, 'migrations', 'apply', 'DB');
  wrangler(older, 'execute', 'DB', '--file', join(folder, 'restore.sql'));
  expect(read('SELECT id, used_by FROM vendor WHERE used_by <> \'us\' ORDER BY id'), 'as the older version had it').toEqual([[{ id: 'awkward', used_by: 'both' }, { id: 'parentco', used_by: 'clients' }]]);
  expect(wrangler('.', 'migrations', 'apply', 'DB')).toContain('0002_relationships.sql');

  const converted = 'Converted from the earlier "Used by" field.';
  const NOT_KNOWN = { isConnected: 'unknown', connectedEvidence: null, holdsData: 'unknown', holdsEvidence: null, canAccess: 'unknown', accessEvidence: null };
  const NOTHING = { internal: 'unknown', internalEvidence: null, soldToClients: 'unknown', soldEvidence: null, clientsUse: 'unknown', clientsUseEvidence: null, ...NOT_KNOWN, ifDown: 'unknown', whatStops: null, ifDownEvidence: null, topCall: 'points', topReason: null, noStatusPage: null, noSecurityPage: null, noSecurityContact: null, noSupportContact: null };
  const facts: Record<string, object> = {
    us: NOTHING,
    clients: { ...NOTHING, internal: 'no', internalEvidence: converted, clientsUse: 'yes', clientsUseEvidence: converted },
    both: { ...NOTHING, internal: 'yes', internalEvidence: converted, clientsUse: 'yes', clientsUseEvidence: converted },
  };
  // Everything else is as it was, history included.
  expect(toBackup(read(backupQueries.join(';')))).toEqual({
    ...backup, format: FORMAT, rows: {
      ...backup.rows,
      system: backup.rows.system.map((system: object) => ({ ...system, ...NOT_KNOWN })),
      vendor_use: backup.rows.vendor_use.map((use: object) => ({ ...use, hasContract: 'unknown', contractEvidence: null })),
      // The vendor that provides the connection has the access. In one of them, that vendor is at the "to" end.
      connection: backup.rows.connection.map((c: { id: string }) => ({ ...c, accessBy: c.id === 'docs-reader' ? 'to' : 'from' })),
      data_item: backup.rows.data_item.map((item: object) => ({ ...item, about: 'unknown', evidence: null })),
      vendor: backup.rows.vendor.map(({ usedBy, ...vendor }: { usedBy: string }) => ({ ...vendor, ...facts[usedBy] })),
    },
  });
  expect(read('PRAGMA foreign_key_check')).toEqual([[]]);

  // A backup of the result is one that this version restores.
  const again = spawnSync(process.execPath, ['tools/import.ts'], { input: JSON.stringify(toBackup(read(backupQueries.join(';')))), encoding: 'utf8' });
  expect(again.status, again.stderr).toBe(0);
});
