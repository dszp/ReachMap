import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { type Backup, FORMAT, type Rows, backupToSql } from '../src/shared/inventory.ts';
import { ENTITIES, type Entity, columns } from '../src/shared/model.ts';
import { defaultOf } from '../src/shared/values.ts';
import { start } from './dev-server.ts';
import { createDatabase } from './local-db.ts';

// The demo: a fictional company, all of it from demo/demo.json. The file has the names of the columns and leaves out what
// is empty. It becomes a backup, so the app's own restore checks every record, and refuses a database that has any.

type Values = Record<string, unknown>;
type Item = Values & { id: string };
export type Demo = {
  notice: string; collected: string; org: { id: string; name: string };
  /** `contract` is the vendor_use, and any `credentials` are in it. */
  vendors: (Item & { contract?: Values & { credentials?: Item[] } })[];
  /** `vendor` is the ID of the vendor that provides it. */
  systems: (Item & { vendor?: string })[];
  /** `from` and `to` are the ID of a system or a vendor. */
  connections: (Item & { vendor: string; from: string; to: string; credentials?: Item[] })[];
  data: (Item & { vendor?: string; system?: string; counts?: { count: number; on: string; source: string; /** Without it, the source counted. */ by?: string }[] })[];
  reports: { entity: Entity; id: string; field: string; value: string; source: string; on: string }[];
  /** Each field has its old and its new value. */
  changes: { entity: Entity; id: string; on: string; by: string; reason: string; fields: Record<string, [string | null, string | null]> }[];
};

export const readDemo = (): Demo => JSON.parse(readFileSync('demo/demo.json', 'utf8')) as Demo;
const at = (day: string) => `${day}T15:00:00.000Z`;

export function demoBackup(demo: Demo): Backup {
  const { org, collected } = demo;
  const rows: Rows = { vendor: [], vendor_use: [], system: [], connection: [], data_item: [], credential: [] };
  const versions = Map.groupBy(demo.changes, ({ entity, id }) => `${entity}/${id}`);
  const add = (entity: Entity, values: Item) => {
    const changes = versions.get(`${entity}/${values.id}`)?.length ?? 0;
    (rows[entity] as unknown[]).push({ ...Object.fromEntries(columns[entity].map((column) => [column, defaultOf(column)])), ...values, version: 1 + changes, archived: 0 });
  };
  const systems = new Set(demo.systems.map(({ id }) => id));
  const end = (id: string, side: 'from' | 'to') => (systems.has(id) ? { [`${side}SystemId`]: id } : { [`${side}VendorId`]: id });

  for (const { contract, ...vendor } of demo.vendors) {
    add('vendor', vendor);
    if (!contract) continue;
    const { credentials = [], ...use } = contract;
    const id = `${org.id}:${vendor.id}`;
    add('vendor_use', { ...use, id, orgId: org.id, vendorId: vendor.id });
    for (const credential of credentials) add('credential', { ...credential, vendorUseId: id });
  }
  for (const { vendor = null, ...system } of demo.systems) add('system', { ...system, vendorId: vendor });
  for (const { vendor, from, to, credentials = [], ...connection } of demo.connections) {
    add('connection', { status: 'enabled', ...connection, orgId: org.id, vendorId: vendor, ...end(from, 'from'), ...end(to, 'to') });
    for (const credential of credentials) add('credential', { ...credential, connectionId: connection.id });
  }
  const counts: Backup['counts'] = [];
  for (const { vendor = null, system = null, counts: counted = [], ...item } of demo.data) {
    add('data_item', { ...item, orgId: org.id, vendorId: vendor, systemId: system });
    for (const { count, on, source, by } of counted) {
      counts.push({ id: counts.length + 1, dataItemId: item.id, count, countedOn: on, source, kind: by ? 'person' : 'source', actor: by ?? source, recordedAt: at(on) });
    }
  }
  return {
    format: FORMAT, orgs: [org], rows, counts,
    observations: demo.reports.map(({ entity, id, field, value, source, on }, i) =>
      ({ id: i + 1, entity, entityId: id, field, source, value, observedAt: at(on), actor: source, recordedAt: at(on) })),
    changes: [
      ...ENTITIES.flatMap((entity) => rows[entity].map(({ id }) =>
        ({ entity, entityId: id!, version: 1, action: 'create' as const, actor: 'import', kind: 'import' as const, reason: null, at: at('2025-01-15'), requestId: null, fields: [] }))),
      ...[...versions.values()].flatMap((list) => list.map(({ entity, id, on, by, reason, fields }, i) => ({
        entity, entityId: id, version: i + 2, action: 'edit' as const, actor: by, kind: 'person' as const, reason, at: at(on), requestId: null,
        fields: Object.entries(fields).map(([field, [old, now]]) => ({ field, old, new: now })),
      }))),
    ],
    importRuns: [{ id: 1, importedAt: at(collected), collected, sourceSha256: '0'.repeat(64), meta: { collected, notice: demo.notice } }],
  };
}

/** SQL that fills an empty database. It fails if the demo breaks a rule of the app, or if the database has records. */
export const demoSql = (demo = readDemo()): string => backupToSql(demoBackup(demo)).map((sql) => `${sql};\n`).join('');

const USAGE = `Starts the app on this machine with made-up data.
Usage: pnpm demo [--port N] [--persist-to FOLDER]
       node tools/demo.ts --backup > demo-backup.json
Without --persist-to, the data is in a temporary folder and is gone when you stop the server.
With it, the folder has to be new or empty. To open it again later: pnpm dev --persist-to FOLDER
With --backup, it starts nothing and prints the data as a backup, for the restore command of the Docker version.`;

async function main() {
  let values;
  try {
    ({ values } = parseArgs({ options: { port: { type: 'string' }, 'persist-to': { type: 'string' }, backup: { type: 'boolean' } } }));
  } catch {
    throw new Error(USAGE);
  }
  const { port, 'persist-to': kept } = values;
  if (values.backup) {
    if (port !== undefined || kept !== undefined) throw new Error(USAGE);
    process.stdout.write(JSON.stringify(demoBackup(readDemo())));
    return;
  }
  const folder = kept === undefined ? mkdtempSync(join(tmpdir(), 'reachmap-demo-')) : undefined;
  if (folder) process.on('exit', () => rmSync(folder, { recursive: true, force: true }));
  createDatabase(kept ?? folder!, demoSql());
  const server = await start({ port: port === undefined ? undefined : Number(port), persist: kept ?? folder });
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => void server.stop().finally(() => process.exit(0)));
  await server.failed;
}

if (import.meta.main) {
  try {
    await main();
  } catch (error) {
    console.error((error as Error).message);
    process.exit(1);
  }
}
