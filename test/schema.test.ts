import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, test } from 'vitest';
import { ACCESS_LEVELS, CLASSES, ENTITIES, type Entity, FLOWS, SENSITIVITIES, fields } from '../src/shared/model.ts';
import { FORMAT, backupQueries } from '../src/shared/inventory.ts';
import { ACCESS_ANSWERS, ACCESS_ENDS, ANSWERS, IF_DOWN, SUBJECTS, TOP_CALLS } from '../src/shared/values.ts';
import { HISTORY_EXISTS, REQUEST_EXISTS } from '../src/shared/history.ts';

type Values = Record<string, string | number | null>;
const insert = (table: string, values: Values, verb = 'INSERT', suffix = '') => {
  const columns = Object.keys(values);
  return env.DB.prepare(`${verb} INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')}) ${suffix}`)
    .bind(...Object.values(values)).run();
};
const run = (sql: string) => env.DB.prepare(sql).run();

const use = 'example-org:example-vendor';
const connection = {
  org_id: 'example-org', vendor_id: 'example-vendor', name: 'Example sync', from_vendor_id: 'example-vendor',
  to_system_id: 'example-crm', flow: 'forward', data_types: '["contacts"]', access_level: 'read', status: 'enabled',
};
const dataItem = { org_id: 'example-org', data_type: 'contacts', sensitivity: 'internal' };
const credential = { title: 'Example key', purpose: 'Nightly sync' };
const count = { data_item_id: 'item-1', count: 5, counted_on: '2027-01-02', source: 'report', kind: 'person', actor: 'alex@example.com', recorded_at: '2027-01-02T00:00:00Z' };
const observation = { entity: 'vendor', entity_id: 'example-vendor', field: 'name', source: 'first', value: 'Example Vendor', observed_at: '2027-01-02', actor: 'alex@example.com', recorded_at: '2027-01-02T00:00:00Z' };
const event = { at: '2027-01-02T00:00:00Z', actor: 'alex@example.com', method: 'GET', action: 'export' };

beforeAll(async () => {
  await insert('org', { id: 'example-org', name: 'Example Org' });
  await insert('vendor', { id: 'example-vendor', name: 'Example Vendor', category: 'Software' });
  await insert('vendor', { id: 'spare-vendor', name: 'Spare Vendor', category: 'Software' });
  await insert('vendor_use', { id: use, org_id: 'example-org', vendor_id: 'example-vendor', status: 'active' });
  await insert('system', { id: 'example-crm', name: 'Example CRM' });
  await insert('connection', { id: 'example-sync', ...connection });
  await insert('data_item', { id: 'item-1', vendor_id: 'example-vendor', ...dataItem });
  await insert('change_set', { entity: 'vendor', entity_id: 'example-vendor', version: 1, action: 'create', actor: 'alex@example.com', kind: 'person', at: event.at });
  await insert('change_field', { entity: 'vendor', entity_id: 'example-vendor', version: 1, field: 'name', new: 'Example Vendor' });
  await insert('access_event', event);
  await insert('data_count', count);
  await insert('observation', observation);
});

/**
 * What a backup of each format holds. If the test below fails, a column or a table has changed: raise
 * FORMAT in src/shared/inventory.ts and add an entry for the new number. Never edit an entry of a format
 * that a release has used: a backup with that number would then fail with a message about a column.
 */
const FORMAT_1 = {
  org: 'id name',
  vendor: 'archived category id name security_contact security_page status_pages support_contact used_by version website',
  vendor_use: 'archived contract_link contract_term cost diligence_link diligence_review_date id last_reviewed notes notice_period org_id owner payment_evidence renewal_date status vendor_id version',
  system: 'archived id name notes vendor_id version',
  connection: 'access_detail access_level archived confidence credential_location data_types finding flags flow from_system_id from_vendor_id id last_reviewed last_used last_used_evidence name org_id owner priority sign_in source status to_system_id to_vendor_id turn_off vendor_id version',
  data_item: 'archived contents data_type id notes org_id sensitivity system_id vendor_id version',
  credential: 'archived connection_id id last_rotated link purpose secret_ref title vendor_use_id version',
  data_count: 'actor count counted_on data_item_id id kind recorded_at source',
  observation: 'actor entity entity_id field id observed_at recorded_at source value',
  change_set: 'action actor at entity entity_id kind reason request_id version',
  change_field: 'entity entity_id field new old version',
  import_run: 'collected id imported_at meta source_sha256',
};
const FORMATS: Record<number, Record<string, string>> = {
  1: FORMAT_1,
  2: { ...FORMAT_1, vendor: 'archived category clients_use clients_use_evidence id internal internal_evidence name security_contact security_page sold_evidence sold_to_clients status_pages support_contact version website' },
};
FORMATS[3] = {
  ...FORMATS[2],
  vendor: 'access_evidence archived can_access category clients_use clients_use_evidence connected_evidence holds_data holds_evidence id internal internal_evidence is_connected name no_security_contact no_security_page no_status_page no_support_contact security_contact security_page sold_evidence sold_to_clients status_pages support_contact version website',
  system: 'access_evidence archived can_access connected_evidence holds_data holds_evidence id is_connected name notes vendor_id version',
  vendor_use: FORMAT_1.vendor_use.replace('contract_link', 'contract_evidence contract_link').replace(' id ', ' has_contract id '),
  connection: `access_by ${FORMAT_1.connection}`,
  data_item: 'about archived contents data_type evidence id notes org_id sensitivity system_id vendor_id version',
};
FORMATS[4] = { ...FORMATS[3], vendor: FORMATS[3].vendor!.replace(' internal ', ' if_down if_down_evidence internal ').replace('support_contact version website', 'support_contact top_call top_reason version website what_stops') };
test('a changed column or table needs a new backup format', async () => {
  // access_event, the log of who read what, is in no backup. D1 makes the others.
  const { results } = await env.DB.prepare(`SELECT t.name AS "table", group_concat(c.name, ' ' ORDER BY c.name) AS columns FROM sqlite_master t, pragma_table_info(t.name) c
    WHERE t.type = 'table' AND t.name NOT IN ('access_event', 'd1_migrations', 'sqlite_sequence') AND t.name NOT LIKE '\\_cf%' ESCAPE '\\' GROUP BY t.name`).all<{ table: string; columns: string }>();
  const stored = Object.fromEntries(results.map(({ table, columns }) => [table, columns]));
  expect(stored, `Raise FORMAT in src/shared/inventory.ts, now ${FORMAT}, and add the new number to FORMATS in this file.`).toEqual(FORMATS[FORMAT]);
  expect(Math.max(...Object.keys(FORMATS).map(Number)), 'the newest format').toBe(FORMAT);
  const read = Object.fromEntries(backupQueries.map((text) => [/ FROM (\w+)/.exec(text)![1]!, [...text.matchAll(/(\w+) AS /g)].map(([, column]) => column).sort().join(' ')]));
  expect(read, 'what a backup reads').toEqual(stored);
});

describe('columns and field rules agree', () => {
  /** Columns that are set when a record is created and never edited. */
  const fixed: { [E in Entity]: string[] } = {
    vendor: [], vendor_use: ['orgId', 'vendorId'], system: [], connection: ['orgId'],
    data_item: ['orgId', 'vendorId', 'systemId'], credential: ['vendorUseId', 'connectionId'],
  };
  test.each(ENTITIES)('%s', async (entity) => {
    const { results } = await env.DB.prepare('SELECT name, "notnull", dflt_value FROM pragma_table_info(?)').bind(entity)
      .all<{ name: string; notnull: number; dflt_value: string | null }>();
    const columns = results.map((c) => ({ ...c, name: c.name.replace(/_(\w)/g, (_, l: string) => l.toUpperCase()) }));
    const { shape } = fields[entity];
    expect(columns.map((c) => c.name).sort()).toEqual(['id', 'version', 'archived', ...fixed[entity], ...Object.keys(shape)].sort());
    for (const c of columns.filter((c) => c.name in shape)) {
      const schema = shape[c.name]!;
      expect(schema.safeParse(null).success, `${c.name} can be null`).toBe(!c.notnull);
      expect(schema.safeParse(undefined).success, `${c.name} can be left out`).toBe(!c.notnull || c.dflt_value !== null);
    }
  });

  test.each(ENTITIES)('%s: every column is classed once, as ordinary or sensitive', async (entity) => {
    const { results } = await env.DB.prepare('SELECT name FROM pragma_table_info(?)').bind(entity).all<{ name: string }>();
    const { ordinary, sensitive } = CLASSES[entity];
    expect([...ordinary, ...sensitive].sort()).toEqual(results.map((c) => c.name.replace(/_(\w)/g, (_, l: string) => l.toUpperCase())).sort());
  });
  test('the sensitive columns', () => {
    expect(Object.fromEntries(ENTITIES.map((entity) => [entity, CLASSES[entity].sensitive]))).toEqual({
      vendor: [], vendor_use: [], system: [], connection: ['credentialLocation'], data_item: [],
      credential: ['title', 'link', 'secretRef', 'purpose', 'lastRotated'],
    });
  });

  test.each(ENTITIES)('%s: a new row starts at version 1, not archived, and archived is 0 or 1', async (entity) => {
    const { results } = await env.DB.prepare('SELECT name, "notnull", dflt_value FROM pragma_table_info(?)').bind(entity).all();
    expect(results).toContainEqual({ name: 'version', notnull: 1, dflt_value: '1' });
    expect(results).toContainEqual({ name: 'archived', notnull: 1, dflt_value: '0' });
    if (entity === 'credential') await insert('credential', { id: 'archive-check', vendor_use_id: use, ...credential });
    await expect(run(`UPDATE ${entity} SET archived = 2`)).rejects.toThrow(/CHECK/);
  });

  test.each([
    ['flow', FLOWS, 'connection'], ['access_level', ACCESS_LEVELS, 'connection'], ['sensitivity', SENSITIVITIES, 'data_item'], 
    ['internal', ANSWERS, 'vendor'], ['sold_to_clients', ANSWERS, 'vendor'], ['clients_use', ANSWERS, 'vendor'],
    ['holds_data', ANSWERS, 'vendor'], ['holds_data', ANSWERS, 'system'], ['is_connected', ANSWERS, 'vendor'], ['is_connected', ANSWERS, 'system'], ['has_contract', ANSWERS, 'vendor_use'],
    ['can_access', ACCESS_ANSWERS, 'vendor'], ['can_access', ACCESS_ANSWERS, 'system'], ['access_by', ACCESS_ENDS, 'connection'], ['about', SUBJECTS, 'data_item'], ['if_down', IF_DOWN, 'vendor'], ['top_call', TOP_CALLS, 'vendor'],
  ] as const)('%s takes every listed value and no other', async (column, values, table) => {
    for (const value of values) {
      const { results } = await env.DB.prepare(`UPDATE ${table} SET ${column} = ? RETURNING id`).bind(value).run();
      expect(results.length, value).toBeGreaterThan(0);
    }
    await expect(run(`UPDATE ${table} SET ${column} = 'other'`)).rejects.toThrow(/CHECK/);
  });
});

test('no organization comes with the tables', () =>
  expect(env.TEST_MIGRATIONS.flatMap((m) => m.queries).filter((q) => /insert\s+into/i.test(q))).toEqual([]));

test('a credential belongs to exactly one thing', async () => {
  await insert('credential', { id: 'on-use', vendor_use_id: use, ...credential });
  await insert('credential', { id: 'on-connection', connection_id: 'example-sync', ...credential });
  await expect(insert('credential', { id: 'both', vendor_use_id: use, connection_id: 'example-sync', ...credential }), 'both').rejects.toThrow(/CHECK/);
  await expect(insert('credential', { id: 'neither', ...credential }), 'neither').rejects.toThrow(/CHECK/);
});

test('a connection end is a vendor or a system, not both', async () => {
  for (const [name, change] of Object.entries<Values>({
    'both from': { from_system_id: 'example-crm' }, 'no from': { from_vendor_id: null },
    'both to': { to_vendor_id: 'example-vendor' }, 'no to': { to_system_id: null },
  })) {
    await expect(insert('connection', { id: name, ...connection, ...change }), name).rejects.toThrow(/CHECK/);
  }
});

test('a data item is about a vendor or a system, not both', async () => {
  await expect(insert('data_item', { id: 'both', vendor_id: 'example-vendor', system_id: 'example-crm', ...dataItem }), 'both').rejects.toThrow(/CHECK/);
  await expect(insert('data_item', { id: 'neither', ...dataItem }), 'neither').rejects.toThrow(/CHECK/);
});

test.each([
  ['change_set', "actor = 'x'"], ['change_field', "new = 'x'"], ['access_event', "actor = 'x'"],
  ['data_count', 'count = 6'], ['observation', "value = 'x'"],
])('history cannot be changed or removed: %s', async (table, change) => {
  const read = async () => (await env.DB.prepare(`SELECT * FROM ${table}`).all()).results;
  const before = await read();
  expect(before).toHaveLength(1);
  await expect(run(`UPDATE ${table} SET ${change}`), 'update').rejects.toThrow(/append-only/);
  await expect(run(`DELETE FROM ${table}`), 'delete').rejects.toThrow(/append-only/);
  expect(await read()).toEqual(before);
});

// Every other column is valid, so the empty key is the only thing wrong.
const change = { entity: 'vendor', entity_id: 'example-vendor', version: 1 };
test.each<[string, string, Values]>([
  ['org', 'id', { name: 'No ID' }],
  ['vendor', 'id', { name: 'No ID', category: 'Software' }],
  ['vendor_use', 'id', { org_id: 'example-org', vendor_id: 'spare-vendor', status: 'active' }],
  ['system', 'id', { name: 'No ID' }],
  ['connection', 'id', connection],
  ['data_item', 'id', { vendor_id: 'example-vendor', ...dataItem }],
  ['credential', 'id', { vendor_use_id: use, ...credential }],
  ...Object.keys(change).map((key): [string, string, Values] =>
    ['change_set', key, { ...change, version: 2, action: 'edit', actor: 'alex@example.com', kind: 'person', at: event.at }]),
  ...[...Object.keys(change), 'field'].map((key): [string, string, Values] => ['change_field', key, { ...change, field: 'category' }]),
])('%s: an empty %s is refused', async (table, key, values) => {
  const problem = `NOT NULL constraint failed: ${table}.${key}`;
  await expect(insert(table, { ...values, [key]: null }), 'null').rejects.toThrow(problem);
  const { [key]: _, ...rest } = values;
  await expect(insert(table, rest), 'left out').rejects.toThrow(problem);
});

describe.each([
  ['change_set', 'actor'], ['change_field', 'new'], ['access_event', 'actor'],
  ['data_count', 'source'], ['observation', 'value'],
])('%s: an insert cannot replace history', (table, column) => {
  test.each([
    ['INSERT', ''], ['INSERT OR REPLACE', ''], ['REPLACE', ''], ['INSERT OR IGNORE', ''],
    ['INSERT', `ON CONFLICT DO UPDATE SET ${column} = 'changed'`], ['INSERT', 'ON CONFLICT DO NOTHING'],
  ])('%s %s', async (verb, suffix) => {
    const read = async () => (await env.DB.prepare(`SELECT * FROM ${table} ORDER BY 1, 2, 3, 4`).all<Values>()).results;
    const before = await read();
    await expect(insert(table, { ...before[0]!, [column]: 'changed' }, verb, suffix)).rejects.toThrow(HISTORY_EXISTS);
    expect(await read()).toEqual(before);
  });
});

// A hidden rowid would be a second key, through which INSERT OR REPLACE could take an old row's place.
test.each(['change_set', 'change_field'])('%s has no rowid', async (table) => {
  await expect(run(`SELECT rowid FROM ${table}`)).rejects.toThrow(/no such column: rowid/);
});

test.each<[string, Values]>([['access_event', event], ['data_count', count], ['observation', observation]])(
  '%s numbers its own rows from 1 up', async (table, values) => {
    const ids = async () => (await env.DB.prepare(`SELECT id FROM ${table} ORDER BY id`).all<{ id: number }>()).results.map((row) => row.id);
    const before = await ids();
    for (const id of [-1, 0]) await expect(insert(table, { id, ...values }), String(id)).rejects.toThrow(/CHECK/);
    await insert(table, values);
    await insert(table, values);
    await insert(table, { id: null, ...values });
    const last = before.at(-1)!;
    expect(await ids()).toEqual([...before, last + 1, last + 2, last + 3]);
  });

test('new history can still be added', async () => {
  const total = async (table: string) => (await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<number>('n'))!;
  await insert('change_set', { ...change, version: 2, action: 'edit', actor: 'alex@example.com', kind: 'person', at: event.at });
  await insert('change_field', { ...change, version: 2, field: 'name', old: 'a', new: 'b' });
  expect(await total('change_set')).toBe(2);
  expect(await total('change_field')).toBe(2);
});

test('a request ID is recorded once, and an insert with the same one replaces nothing', async () => {
  const request_id = '11111111-1111-4111-8111-111111111111';
  const entry = { ...change, action: 'edit', actor: 'alex@example.com', kind: 'person', at: event.at };
  const read = async () => (await env.DB.prepare('SELECT * FROM change_set ORDER BY version').all<Values>()).results;
  await insert('change_set', { ...entry, version: 11, request_id });
  const before = await read();
  for (const verb of ['INSERT', 'INSERT OR REPLACE', 'REPLACE', 'INSERT OR IGNORE']) {
    await expect(insert('change_set', { ...entry, version: 12, request_id }, verb), verb).rejects.toThrow(REQUEST_EXISTS);
  }
  expect(await read()).toEqual(before);
  for (const version of [12, 13]) await insert('change_set', { ...entry, version, request_id: null });
  expect(await read(), 'any number have none').toHaveLength(before.length + 2);
});

test('a count is a whole number, zero or more', async () => {
  await insert('data_count', { ...count, count: 0 });
  for (const bad of [-1, 1.5, 'many']) await expect(insert('data_count', { ...count, count: bad }), String(bad)).rejects.toThrow(/CHECK/);
});

test('latest_count is the newest per item, kind and source, by date and then ID', async () => {
  await insert('data_item', { id: 'item-2', vendor_id: 'example-vendor', ...dataItem });
  const at = { ...count, data_item_id: 'item-2' };
  await insert('data_count', { ...at, count: 20, counted_on: '2027-03-01' });
  await insert('data_count', { ...at, count: 21, counted_on: '2027-03-01' }); // same day, later ID
  await insert('data_count', { ...at, count: 10, counted_on: '2027-02-01' }); // recorded last, counted earlier
  await insert('data_count', { ...at, count: 30, kind: 'agent' });
  await insert('data_count', { ...at, count: 40, source: 'other report' });
  const { results } = await env.DB.prepare("SELECT kind, source, count FROM latest_count WHERE data_item_id = 'item-2' ORDER BY count").all();
  expect(results).toEqual([
    { kind: 'person', source: 'report', count: 21 },
    { kind: 'agent', source: 'report', count: 30 },
    { kind: 'person', source: 'other report', count: 40 },
  ]);
});

test('latest_observation is the newest per record, field and source', async () => {
  const seen = { entity: 'connection', entity_id: 'example-sync', field: 'status', source: 'console', actor: 'alex@example.com', recorded_at: event.at };
  await insert('observation', { ...seen, value: 'enabled', observed_at: '2027-03-01' });
  await insert('observation', { ...seen, value: 'disabled', observed_at: '2027-03-01' }); // same time, later ID
  await insert('observation', { ...seen, value: 'unknown', observed_at: '2027-02-01' }); // recorded last, seen earlier
  await insert('observation', { ...seen, value: 'other source', source: 'report', observed_at: '2027-01-01' });
  await insert('observation', { ...seen, value: 'other field', field: 'owner', observed_at: '2027-01-01' });
  await insert('observation', { ...seen, value: 'other record', entity_id: 'example-other', observed_at: '2027-01-01' });
  await insert('observation', { ...seen, value: 'other entity', entity: 'system', observed_at: '2027-01-01' });
  const { results } = await env.DB.prepare("SELECT value FROM latest_observation WHERE source <> 'first' ORDER BY value").all<{ value: string }>();
  expect(results.map((r) => r.value)).toEqual(['disabled', 'other entity', 'other field', 'other record', 'other source']);
});
