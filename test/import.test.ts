import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, test } from 'vitest';
import {
  type Backup, FORMAT, type Inventory, type Rows, backupQueries, backupToSql, toBackup, toInventory, toRows, toSql,
} from '../src/shared/inventory.ts';
import { ACCESS_LEVELS, ENTITIES, type Entity, FLOWS, columns, fields, parseNew, sizeErrors } from '../src/shared/model.ts';
import { resetDatabase } from './database.ts';
import { FACTS_OF, NOT_ANSWERED, counts, inventory, manyEnds, observations, rows, run, seed } from './fixture.ts';

type Records = Record<string, unknown>[];
const read = async (sql: string) => (await env.DB.prepare(sql).all()).results;
const execute = (statements: string[]) => env.DB.batch(statements.map((sql) => env.DB.prepare(sql)));
/** Every table, straight from the database, in stored order. */
async function everything(): Promise<Record<string, Records>> {
  const names = await read("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '\\_cf%' ESCAPE '\\' AND name NOT IN ('d1_migrations', 'sqlite_sequence')");
  const tables: Record<string, Records> = {};
  for (const { name } of names) tables[name as string] = await read(`SELECT * FROM ${name}`);
  return tables;
}
const totals = async () => Object.fromEntries(Object.entries(await everything()).map(([name, records]) => [name, records.length]));
const readBackup = async () => toBackup((await env.DB.batch<Record<string, unknown>>(backupQueries.map((sql) => env.DB.prepare(sql)))).map((r) => r.results));

/** The fixture with one change, made to a copy. */
function changed(change: (copy: any) => void): Inventory {
  const copy = structuredClone(inventory);
  change(copy);
  return copy;
}
const withLink = (link: string) => changed((inv) => { inv.vendors[0].credentials[0].link = link; });

describe('inventory and rows', () => {
  test('nothing is lost: inventory to rows and back is identical', () => expect(toInventory(toRows(inventory))).toEqual(inventory));

  test('empty, unknown and left-out values stay different', () => {
    const inv = changed(({ vendors, connections }) => {
      Object.assign(vendors[1], { owner: '', notes: 'unknown', last_reviewed: '', status: 'unknown', category: 'unknown' });
      Object.assign(vendors[1].contract, { document_link: '', renewal_date: 'unknown', cost: ' padded \n' });
      connections[0].last_used = '';
      connections[0].credentials[0].secret_ref = '';
    });
    const result = toRows(inv);
    const use = result.vendor_use[1]!;
    expect(use.owner, 'owner').toBe('');
    expect(use.notes, 'notes').toBeNull();
    expect(use.lastReviewed, 'last reviewed').toBe('');
    expect(use.status, 'status').toBe('unknown');
    expect(result.vendor[1]!.category, 'category').toBe('unknown');
    expect(use.contractLink, 'contract link').toBe('');
    expect(use.renewalDate, 'renewal date').toBeNull();
    expect(use.cost, 'cost').toBe(' padded \n');
    expect(result.credential.map((c) => c.secretRef), 'references').toEqual(['op://REF-MARKER/item/password', '', null]);
    const back = toInventory(result);
    expect(back).toEqual(inv);
    expect(back.connections[0]!.credentials![1], 'no reference').not.toHaveProperty('secret_ref');
    expect(back.vendors[1], 'no credentials').not.toHaveProperty('credentials');
  });

  test('maps direction to flow', () => {
    const cases = { 'to vendor': 'reverse', 'one-way': 'forward', 'two-way': 'both', unknown: 'unknown' };
    expect(Object.values(cases).sort()).toEqual([...FLOWS].sort());
    for (const [direction, flow] of Object.entries(cases)) {
      const result = toRows(changed((inv) => { inv.connections[0].direction = direction; }));
      expect(result.connection[0]!.flow, direction).toBe(flow);
      expect(toInventory(result).connections[0]!.direction, direction).toBe(direction);
    }
  });

  test('ends are found among systems first, then vendors', () => {
    const [desk, docs] = toRows(inventory).connection;
    expect(desk).toMatchObject({ fromVendorId: 'awkward', fromSystemId: null, toVendorId: null, toSystemId: 'desk' });
    expect(docs).toMatchObject({ fromVendorId: null, fromSystemId: 'docs', toVendorId: 'formula', toSystemId: null });
    const sameName = toRows(changed((inv) => { inv.systems['=1+1'] = 'formula'; }));
    expect(sameName.connection[1]).toMatchObject({ toVendorId: null, toSystemId: '-1-1' });
  });

  test('IDs and parents', () => {
    const result = toRows(inventory, 'example-org');
    expect(result.system.map((s) => [s.id, s.name, s.vendorId])).toEqual([['mail', 'Mail', null], ['desk', 'Desk', 'parentco'], ['docs', 'Docs', 'parentco']]);
    expect(result.vendor_use[0]).toMatchObject({ id: 'example-org:parentco', orgId: 'example-org', vendorId: 'parentco' });
    expect(result.credential.map((c) => [c.id, c.vendorUseId, c.connectionId])).toEqual([
      ['example-org:parentco:1', 'example-org:parentco', null], ['awkward-desk:1', null, 'awkward-desk'], ['awkward-desk:2', null, 'awkward-desk'],
    ]);
  });
});

describe('what the import refuses', () => {
  test('a bad link stops the import without repeating it', () =>
    expect(() => toRows(withLink('https://share.1password.com/s#zzz'))).toThrow(/^(?!.*zzz).*credential 1/s));

  test.each<[string, (inv: any) => void, string, string?]>([
    ['a date in words', (inv) => { inv.vendors[1].contract.renewal_date = 'zzz'; }, 'vendor awkward, contract.renewal_date: Enter a date as YYYY-MM-DD.'],
    ['a number for text', (inv) => { inv.vendors[1].contract.cost = 98765; }, 'vendor awkward, contract.cost: Enter text.', '98765'],
    ['null for text', (inv) => { inv.vendors[1].owner = null; }, 'vendor awkward, owner: The import cannot store this exactly.'],
    ['an empty name', (inv) => { inv.connections[1].name = ''; }, 'connection docs-reader, name: Enter text.'],
    ['a field left out', (inv) => { delete inv.connections[1].turn_off; }, 'connection docs-reader, turn_off: This field is missing.'],
    ['a contract left out', (inv) => { delete inv.vendors[1].contract; }, 'vendor awkward, contract: This field is missing.'],
    ['an extra field', (inv) => { inv.vendors[1].nickname = 'zzz'; }, 'vendor awkward, nickname: The import has no place for this.'],
    ['an extra field with an odd name', (inv) => { inv.vendors[1]['zzz 1'] = 'x'; }, 'vendor awkward, unknown field: The import has no place for this.'],
    ['an extra part', (inv) => { inv.zzz_1 = 1; }, 'inventory, unknown field: The import has no place for this.'],
    ['an empty credentials list', (inv) => { inv.vendors[1].credentials = []; }, 'vendor awkward, credentials: The import has no place for this.'],
    ['an unknown reference', (inv) => { inv.connections[0].credentials[1].secret_ref = 'unknown'; }, 'connection awkward-desk, credentials.2.secret_ref: The import has no place for this.'],
    ['a wrong connection count', (inv) => { inv.vendors[1].connections_seen = 98765; }, 'vendor awkward, connections_seen: The import cannot store this exactly.', '98765'],
    ['data types that are not a list', (inv) => { inv.connections[1].data_types = 'zzz'; }, 'connection docs-reader, data_types: Enter a list.'],
    ['a priority out of range', (inv) => { inv.connections[1].priority = 98765; }, 'connection docs-reader, priority: Enter a whole number from 0 to 3.', '98765'],
    ['an unknown direction', (inv) => { inv.connections[1].direction = 'zzz'; }, 'connection docs-reader, direction: Choose one of: to vendor, one-way, two-way, unknown.'],
    ['a direction that names a built-in', (inv) => { inv.connections[1].direction = 'constructor'; }, 'connection docs-reader, direction: Choose one of: to vendor, one-way, two-way, unknown.', 'constructor'],
    ['an end that does not exist', (inv) => { inv.connections[1].from = 'zzz'; }, 'connection docs-reader, from: Not the name of a system or a vendor.'],
    ['a connection to no vendor', (inv) => { inv.connections[1].vendor = 'zzz'; }, 'connection docs-reader, vendor: Not the ID of a vendor.'],
    ['a system of no vendor', (inv) => { inv.systems.Docs = 'zzz'; }, 'system Docs, vendor: Not the ID of a vendor.'],
    ['systems with the same ID', (inv) => { inv.systems.DESK = 'none'; }, 'system DESK, id: Already used by another system.'],
    ['vendors with the same ID', (inv) => { inv.vendors[2].id = 'awkward'; }, 'vendor awkward, id: Already used by another vendor.'],
    ['vendors with the same name', (inv) => { inv.vendors[2].name = 'ParentCo'; }, 'vendor formula, name: Already used by another vendor.'],
    ['connections with the same ID', (inv) => { inv.connections[1].id = 'old-desk'; }, 'connection old-desk, id: Already used by another connection.'],
    ['an ID with a space beside it', (inv) => { inv.vendors[2].id = ' formula'; }, 'vendor number 3, id: Remove the spaces around the ID.', ' formula'],
    ['a secret in meta', (inv) => { inv.meta.rules.push({ a: 'zzz ghp_' + 'A1b2'.repeat(9) }); }, 'meta, rules.3.a: This looks like a password, key or token.', 'A1b2'],
    ['a secret as an ID', (inv) => { inv.vendors[2].id = 'ghp_zzz' + 'A1b2'.repeat(9); }, 'vendor number 3, id: This looks like a password, key or token.', 'A1b2'],
    ['a reference as an ID', (inv) => { inv.vendors[2].id = 'op://Vault/item/password'; }, 'vendor number 3, id: Use only letters', 'Vault'],
    ['a password as an ID', (inv) => { inv.connections[1].id = 'hunter2 pass!'; }, 'connection number 2, id: Use only letters', 'hunter2'],
    ['a share link as an ID', (inv) => { inv.vendors[2].id = 'share.1password.com'; }, 'vendor number 3, id: Remove the share link.', 'share.1password'],
    ['a system named by an item link', (inv) => { inv.systems[inv.vendors[0].credentials[0].link] = 'zzz'; }, 'system number 4, vendor: Not the ID of a vendor.', 'start.1password'],
    ['a system named by a reference', (inv) => { inv.systems['See OP://Vault/item/password'] = 'zzz'; }, 'system number 4, vendor: Not the ID of a vendor.', 'Vault'],
    ['a system named by a share link', (inv) => { inv.systems['https://share.1password.com/s#example'] = 'none'; }, 'system number 4, name: Remove the share link.', 's#example'],
    ['a bad reference', (inv) => { inv.vendors[0].credentials[0].secret_ref = 'op://Vault/item?zzz'; }, 'vendor parentco, credential 1, secret_ref: Enter a 1Password reference', 'Vault'],
    ['an http link', (inv) => { inv.vendors[0].credentials[0].link = inv.vendors[0].credentials[0].link.replace('https', 'http'); }, 'vendor parentco, credential 1, link: Use Copy Private Link', 'start.1password'],
    ['a share link in meta', (inv) => { inv.meta.rules.push({ a: ['See https://share.1password.com/s#example'] }); }, 'meta, rules.3.a.1: Remove the share link.', 's#example'],
    ['a share link as a key in meta', (inv) => { inv.meta.rules.push({ 'https://share.1password.com/s#example': 1 }); }, 'meta, rules.3.unknown field: Remove the share link.', 's#example'],
    ['a number in meta that JSON has rounded', (inv) => { inv.meta.rules[0].order = JSON.parse('9007199254740993'); }, 'meta, rules.1.order: This number is too large to keep exactly.', '90071992'],
    ['a number in meta beyond any limit', (inv) => { inv.meta.scope = JSON.parse('1e999'); }, 'meta, scope: This number is too large to keep exactly.', 'Infinity'],
    ['a collected date in words', (inv) => { inv.meta.collected = 'zzz'; }, 'meta, collected: Enter a date as YYYY-MM-DD.'],
    ['no collected date', (inv) => { delete inv.meta.collected; }, 'meta, collected: Enter a date as YYYY-MM-DD.'],
    ['a collected date that does not exist', (inv) => { inv.meta.collected = '2026-02-30'; }, 'meta, collected: Enter a date as YYYY-MM-DD.', '02-30'],
    ['a record that is too large', (inv) => { for (const f of ['owner', 'finding', 'source', 'confidence']) inv.connections[1][f] = '漢'.repeat(4000); }, 'connection docs-reader, whole record: Use less text', '漢'],
    ['too much blank space', (inv) => { inv.connections[1].finding = `x${' '.repeat(40_000)}`; }, 'connection docs-reader, whole record: Use less text'],
    ['a vendor ID that is an object', (inv) => { inv.vendors[2].id = { toString: 98765 }; }, 'vendor number 3, id: Enter an ID.', '98765'],
    ['a connection ID that is an object', (inv) => { inv.connections[0].id = { toString: 98765 }; }, 'connection number 1, id: Enter an ID.', '98765'],
    ['a vendor name that is an object', (inv) => { inv.vendors[2].name = { toString: 98765 }; }, 'vendor formula, name: Enter text.', '98765'],
    ['an end that is an object', (inv) => { inv.connections[1].from = { toString: 98765 }; }, 'connection docs-reader, from: Not the name', '98765'],
    ['a vendor, name and direction that are objects', (inv) => { for (const f of ['vendor', 'name', 'direction']) inv.connections[1][f] = { toString: 98765 }; }, 'connection docs-reader, vendor: Not the ID of a vendor.', '98765'],
    ['a system whose vendor is an object', (inv) => { inv.systems.Docs = { toString: 98765 }; }, 'system Docs, vendor: Not the ID of a vendor.', '98765'],
    ['a vendor that is null', (inv) => { inv.vendors[2] = null; }, 'vendor number 3, id: Enter an ID.'],
    ['a key ID as an extra field', (inv) => { inv.vendors[1]['AKIA' + 'ABCD'.repeat(4)] = 1; }, 'vendor awkward, unknown field: The import has no place for this.', 'AKIA'],
    ['a key ID as a key in meta', (inv) => { inv.meta['AKIA' + 'ABCD'.repeat(4)] = 1; }, 'meta, unknown field: This looks like a password', 'AKIA'],
    ['vendors that are not a list', (inv) => { inv.vendors = { zzz: 1 }; }, 'The inventory needs meta, systems, vendors and connections.'],
    ['no meta', (inv) => { delete inv.meta; }, 'The inventory needs meta, systems, vendors and connections.'],
  ])('%s', (_name, change, message, rejected = 'zzz') => {
    let problem = '';
    try { toRows(changed(change)); } catch (e) { problem = (e as Error).message; }
    expect(problem).toContain(message);
    expect(problem).not.toContain(rejected);
  });

  test('every problem is listed at once', () => {
    const inv = changed(({ vendors, connections }) => { vendors[0].last_reviewed = 'soon'; connections[2].priority = 9; });
    expect(() => toRows(inv)).toThrow(/vendor parentco, last_reviewed:.*\n.*connection old-desk, priority:/);
  });
});

describe('importing into the database', () => {
  beforeEach(resetDatabase);

  test('every row lands, including awkward names', async () => {
    await seed(env.DB);
    expect(await totals()).toEqual({
      org: 1, vendor: 10, vendor_use: 10, system: 3, connection: 10, data_item: 2, credential: 3,
      data_count: 2, observation: 1, change_set: 38, change_field: 0, access_event: 0, import_run: 1,
    });
    expect(await env.DB.prepare("SELECT name FROM vendor WHERE id = 'awkward'").first('name')).toBe(`O'Brien "A" <b>|x]`);
    expect(await read('SELECT * FROM import_run')).toEqual([
      { id: 1, imported_at: run.importedAt, collected: '2026-01-02', source_sha256: run.sourceSha256, meta: JSON.stringify(inventory.meta) },
    ]);
  });

  test('the database gives back the same inventory, in the same order', async () => {
    await seed(env.DB);
    const backup = await readBackup();
    for (const entity of ENTITIES) expect(backup.rows[entity], entity).toEqual(rows[entity]);
    expect(toInventory({ ...backup.rows, meta: inventory.meta })).toEqual(inventory);
    expect(Object.keys(toInventory({ ...backup.rows, meta: inventory.meta }).systems), 'systems').toEqual(['Mail', 'Desk', 'Docs']);
  });

  test('each imported record has a history entry', async () => {
    await seed(env.DB);
    for (const entity of ENTITIES) {
      const entries = await read(`SELECT entity_id, version, action, actor, kind, reason, at, request_id FROM change_set WHERE entity = '${entity}' ORDER BY entity_id`);
      const expected = rows[entity].map((row) => row.id!).sort()
        .map((id) => ({ entity_id: id, version: 1, action: 'create', actor: 'import', kind: 'import', reason: null, at: run.importedAt, request_id: null }));
      expect(expected.length, entity).toBeGreaterThan(0);
      expect(entries, entity).toEqual(expected);
    }
  });

  test('refuses a database that already has records', async () => {
    await seed(env.DB);
    const before = await everything();
    await expect(seed(env.DB)).rejects.toThrow(/NOT NULL constraint failed: org.id/);
    expect(await everything()).toEqual(before);
  });
  test.each([
    ['vendor', "INSERT INTO vendor (id, name, category) VALUES ('mine', 'Mine', 'Software')"],
    ['system', "INSERT INTO system (id, name) VALUES ('mine', 'Mine')"],
  ])('the first statement alone refuses a database with one %s', async (_table, sql) => {
    const [guard] = toSql(rows, run);
    await execute([guard!]);
    expect(Object.values(await totals()).every((n) => n === 0), 'an empty database is left alone').toBe(true);
    await execute([sql]);
    await expect(execute([guard!]), 'import').rejects.toThrow(/NOT NULL constraint failed: org.id/);
    await expect(execute([backupToSql({ format: FORMAT, orgs: [], rows, counts: [], observations: [], changes: [], importRuns: [] })[0]!]), 'backup')
      .rejects.toThrow(/NOT NULL constraint failed: org.id/);
  });

  test('a failed import leaves nothing behind', async () => {
    await expect(execute([...toSql(rows, run), "INSERT INTO vendor (id) VALUES ('no-name')"])).rejects.toThrow(/NOT NULL constraint failed: vendor/);
    for (const [table, n] of Object.entries(await totals())) expect(n, table).toBe(0);
  });

  test('text that cannot be stored exactly is refused by name and not repeated', () => {
    for (const [name, bad] of Object.entries({ NUL: 'zzz\0', 'half a character': 'zzz\ud800' })) {
      const inv = changed(({ vendors }) => { vendors[1].notes = bad; });
      expect(() => toRows(inv), name).toThrow(/^(?!.*zzz)vendor awkward, notes: Remove the character/s);
    }
  });

  test('a statement over the D1 limit is refused by name', () => {
    const large = { ...run, meta: { a: 'é '.repeat(35_000) } }; // 105,000 bytes, 70,000 characters
    expect(() => toSql(rows, large)).toThrow('import_run: This record is too large');
    for (const sql of toSql(rows, { ...run, meta: { a: 'é '.repeat(33_000) } })) expect(new TextEncoder().encode(sql).length).toBeLessThan(100_000);
  });
});

describe('backups', () => {
  test('a backup restores everything', async () => {
    await resetDatabase();
    await seed(env.DB);
    await execute([
      "INSERT INTO data_count (id, data_item_id, count, counted_on, source, kind, actor, recorded_at) VALUES (9, 'desk-contacts', 0, '2026-02-01', 'Counted by hand', 'person', 'alex@example.com', '2026-02-01T00:00:00Z')",
      "INSERT INTO observation (id, entity, entity_id, field, source, value, observed_at, actor, recorded_at) VALUES (7, 'vendor', 'formula', 'name', 'demo-pull', NULL, '2026-02-01', 'demo-pull', '2026-02-01T00:00:00Z')",
      "UPDATE vendor_use SET owner = 'New Owner', notes = NULL, version = 2 WHERE vendor_id = 'awkward'",
      "INSERT INTO change_set (entity, entity_id, version, action, actor, kind, reason, at, request_id) VALUES ('vendor_use', 'example-org:awkward', 2, 'edit', 'alex@example.com', 'person', 'Asked; they said \"yes\"', '2026-02-01T00:00:00Z', '11111111-1111-4111-8111-111111111111')",
      "INSERT INTO change_field (entity, entity_id, version, field, old, new) VALUES ('vendor_use', 'example-org:awkward', 2, 'owner', '', 'New Owner'), ('vendor_use', 'example-org:awkward', 2, 'notes', 'It''s; old', NULL)",
      "UPDATE connection SET archived = 1, version = 3 WHERE id = 'old-desk'",
      "INSERT INTO change_set (entity, entity_id, version, action, actor, kind, at) VALUES ('connection', 'old-desk', 2, 'edit', 'demo-agent', 'agent', '2026-02-02T00:00:00Z'), ('connection', 'old-desk', 3, 'archive', 'demo-agent', 'agent', '2026-02-03T00:00:00Z')",
      "INSERT INTO org (id, name) VALUES ('another-org', 'Another Org')",
      `INSERT INTO import_run (id, imported_at, collected, source_sha256, meta) VALUES (5, '2026-02-04T00:00:00Z', '2026-02-04', '${'ab'.repeat(32)}', '[1,"two"]')`,
      "INSERT INTO access_event (at, actor, method, action) VALUES ('2026-02-01T00:00:00Z', 'alex@example.com', 'GET', 'export')",
    ]);
    const before = await everything();
    const backup = await readBackup();
    expect(backup.changes.find((c) => c.entityId === 'example-org:awkward' && c.version === 2)).toEqual({
      entity: 'vendor_use', entityId: 'example-org:awkward', version: 2, action: 'edit', actor: 'alex@example.com', kind: 'person',
      reason: 'Asked; they said "yes"', at: '2026-02-01T00:00:00Z', requestId: '11111111-1111-4111-8111-111111111111',
      fields: [{ field: 'notes', old: "It's; old", new: null }, { field: 'owner', old: '', new: 'New Owner' }],
    });

    await resetDatabase();
    await execute(backupToSql(JSON.parse(JSON.stringify(backup))));
    const after = await everything();
    expect(Object.keys(after)).toEqual(Object.keys(before));
    for (const [table, records] of Object.entries(before)) {
      expect(records.length, `${table} had records`).toBeGreaterThan(0);
      expect(after[table], table).toEqual(table === 'access_event' ? [] : records);
    }
  });

  test('history of links and lists restores as it was', async () => {
    const documentId = 'Ab1'.repeat(14) + 'Cd';
    const link = `https://docs.google.com/document/d/${documentId}/edit`;
    // As JSON, the escaped line break would join the rest into 40 characters that look like a secret.
    const list = JSON.stringify([`a\n${'b'.repeat(39)}`]);
    const change = { version: 2, action: 'edit', actor: 'alex@example.com', kind: 'person', reason: null, at: run.importedAt, requestId: null } as const;
    const backup: Backup = {
      ...small,
      changes: [
        { entity: 'connection', entityId: 'docs-reader', ...change, fields: [{ field: 'dataTypes', old: list, new: '[]' }] },
        { entity: 'credential', entityId: 'awkward-desk:1', ...change, fields: [{ field: 'link', old: '(hidden)', new: null }, { field: 'secretRef', old: '', new: 'op://a/b/c' }] },
        { entity: 'vendor_use', entityId: 'example-org:awkward', ...change, fields: [{ field: 'contractLink', old: link, new: '(hidden)' }] },
      ],
      observations: [...observations, { ...observations[0]!, id: 2, entity: 'vendor_use', entityId: 'example-org:awkward', field: 'contractLink', value: link }],
    };
    await resetDatabase();
    await execute(backupToSql(backup));
    expect({ ...(await readBackup()).changes }).toEqual({ ...backup.changes });
    expect((await readBackup()).observations).toEqual(backup.observations);
  });

  const { meta: _, ...entityRows } = rows;
  const change = { entity: 'vendor', entityId: 'parentco', version: 2, action: 'edit', actor: 'alex@example.com', kind: 'person', reason: null, at: run.importedAt, requestId: null, fields: [] } as const;
  const importRun = { id: 1, importedAt: run.importedAt, collected: run.collected, sourceSha256: run.sourceSha256, meta: run.meta };
  const small: Backup = { format: FORMAT, orgs: run.orgs, rows: entityRows, counts, observations, changes: [{ ...change, fields: [] }], importRuns: [importRun] };
  const token = 'ghp_' + 'A1b2'.repeat(9);
  const share = 'https://share.1password.com/s#example';
  const use = (values: object) => (b: any) => Object.assign(b.rows.vendor_use[0], values);
  const history = (field: string, old: unknown, entity = 'vendor_use') => (b: any) => { b.changes = [{ ...change, entity, fields: [{ field, old, new: null }] }]; };

  test('the backup that the cases below change is a good one', () => expect(backupToSql(small).length).toBeGreaterThan(40));
  test.each<[string, (b: any) => void, string, string?]>([
    ['an older format, even with a column missing', (b) => { b.format = FORMAT - 1; delete b.rows.vendor[0].internal; }, `This backup has format ${FORMAT - 1}, and this version of the app restores format ${FORMAT}. Restore it with the version that made it, then apply the newer migrations. README.md has the steps.`],
    ['a newer format', (b) => { b.format = FORMAT + 1; }, `This backup has format ${FORMAT + 1}, from a newer version of the app. This version restores format ${FORMAT}. Update the app, then try again.`],
    ['a format in words', (b) => { b.format = 'zzz'; }, 'This is not a backup of ReachMap: it has no format number.', 'zzz'],
    ['an observation of a reference', (b) => { b.observations[0].entityId = 'op://a/b/c'; }, 'observation 1, entityId: Use only letters, digits, dots, hyphens and underscores.'],
    ['an observation of an unknown kind of record', (b) => { b.observations[0].entity = 'zzz'; }, 'observation 1, entity: Choose one of: vendor, vendor_use, system, connection, data_item, credential.'],
    ['an observation of a field that does not exist', (b) => { b.observations[0].field = 'zzz'; }, 'observation 1, field: This record has no such field.'],
    ['a note that it is incomplete that is not text', (b) => { b.incomplete = 1; }, 'backup, incomplete: This is not text.'],
    ['a column left out', (b) => { delete b.rows.vendor[0].version; }, 'vendor parentco, version: This column is missing.'],
    ['a column it does not know', (b) => { b.rows.vendor[0].nickname = 'zzz'; }, 'vendor parentco, nickname: This column is not known.'],
    ['a table it does not know', (b) => { b.rows.zzz_1 = []; }, 'backup, unknown field: This table is not known.'],
    ['a table left out', (b) => { delete b.counts; }, 'backup, counts: This table is missing.'],
    ['a null table', (b) => { b.observations = null; }, 'backup, observations: This is not a list.'],
    ['a null table of records', (b) => { b.rows.credential = null; }, 'backup, credential: This is not a list.'],
    ['null for all records', (b) => { b.rows = null; }, 'backup, rows: This table is missing.'],
    ['a null record', (b) => { b.rows.vendor[1] = null; }, 'vendor number 2: This is not a record.'],
    ['a change without its fields', (b) => { delete b.changes[0].fields; }, 'vendor parentco version 2, fields: This is not a list.'],
    ['a null field in a change', (b) => { b.changes[0].fields = [null]; }, 'vendor parentco version 2, field number 1: This is not a record.'],
    ...['entity', 'entityId', 'version'].map((key): [string, (b: any) => void, string] =>
      [`a changed field with its own ${key}`, (b) => { b.changes[0].fields = [{ field: 'name', old: 'a', new: 'b', [key]: 'zzz' }]; }, `vendor parentco version 2, ${key}: This column is not known.`]),
    ['a fraction', (b) => { b.counts[0].count = 98.75; }, 'data_count 1, count: This is not text or a whole number.', '98.75'],
    ['version 0', (b) => { b.rows.vendor[0].version = 0; }, 'vendor parentco, version: '],
    ['archived 2', (b) => { b.rows.vendor[0].archived = 2; }, 'vendor parentco, archived: '],

    ['a token in notes', use({ notes: `key ${token}` }), 'vendor_use example-org:parentco, notes: This looks like a password', token],
    ['a script as a link', use({ contractLink: 'javascript:alert(1)' }), 'vendor_use example-org:parentco, contractLink: Enter a full address', 'alert'],
    ['a share link as a credential link', (b) => { b.rows.credential[0].link = share; }, 'credential example-org:parentco:1, link: Use Copy Private Link', '#example'],
    ['data types that are not a list', (b) => { b.rows.connection[0].dataTypes = 'zzz'; }, 'connection awkward-desk, dataTypes: Enter a list.'],
    ['a record that is too large', use({ notes: '漢'.repeat(4000), owner: '漢'.repeat(4000), cost: '漢'.repeat(4000), contractTerm: '漢'.repeat(4000) }), 'vendor_use example-org:parentco, whole record: Use less text', '漢'],

    ['a reference as a vendor ID', (b) => { b.rows.vendor[2].id = 'op://Vault/item/password'; }, 'vendor number 3, id: Use only letters', 'Vault'],
    ['a password as an organization ID', (b) => { b.orgs[0].id = 'hunter2 pass!'; }, 'org number 1, id: Use only letters', 'hunter2'],
    ['a token as an organization ID', (b) => { b.orgs[0].id = token; }, 'org number 1, id: This looks like a password', token],
    ['a token as a count ID', (b) => { b.counts[1].id = token; }, 'data_count number 2, id: This looks like a password', token],
    ['a password as the entity of a change', (b) => { b.changes[0].entity = 'hunter2 pass!'; }, 'change number 1, entity: ', 'hunter2'],
    ['a password as the ID in a change', (b) => { b.changes[0].entityId = 'hunter2 pass!'; }, 'change number 1, entityId: Use only letters', 'hunter2'],
    ['a password as the request ID of a change', (b) => { b.changes[0].requestId = 'hunter2 pass!'; }, 'vendor parentco version 2, requestId: Send a UUID.', 'hunter2'],
    ['a password as the version of a change', (b) => { b.changes[0].version = 'hunter2 pass!'; }, 'change number 1, version: ', 'hunter2'],
    ['a token as the ID of an import', (b) => { b.importRuns[0].id = token; }, 'import_run number 1, id: This looks like a password', token],

    ['a token as an organization name', (b) => { b.orgs[0].name = token; }, 'org example-org, name: This looks like a password', token],
    ['a share link as the source of a count', (b) => { b.counts[0].source = share; }, 'data_count 1, source: Remove the share link.', '#example'],
    ['a token as the actor of a count', (b) => { b.counts[0].actor = token; }, 'data_count 1, actor: This looks like a password', token],
    ['a token as an observed value', (b) => { b.observations[0].value = token; }, 'observation 1, value: This looks like a password', token],
    ['a script as an observed link', (b) => { Object.assign(b.observations[0], { entity: 'vendor_use', field: 'contractLink', value: 'javascript:alert(1)' }); }, 'observation 1, value: This is not a link', 'alert'],
    ['a token as a reason', (b) => { b.changes[0].reason = token; }, 'vendor parentco version 2, reason: This looks like a password', token],
    ['a token as an old value', history('notes', token), 'vendor_use parentco version 2, old: This looks like a password', token],
    ['a share link in an old list', history('dataTypes', JSON.stringify(['a', share]), 'connection'), 'connection parentco version 2, old: Remove the share link.', '#example'],
    ['a script as an old link', history('contractLink', 'javascript:alert(1)'), 'vendor_use parentco version 2, old: This is not a link', 'alert'],
    ['a share link as an old credential link', history('link', share, 'credential'), 'credential parentco version 2, old: This is not a link', '#example'],
    ['a broken old reference', history('secretRef', 'op://Vault', 'credential'), 'credential parentco version 2, old: This is not a link', 'Vault'],
    ['a list with a hidden duplicate key', history('dataTypes', `{"a":"${token}","a":"ok"}`, 'connection'), 'connection parentco version 2, old: This is not a list of text', token],
    ['a list with a value that JSON drops', history('flags', `["a", "b"]`, 'connection'), 'connection parentco version 2, old: This is not a list of text'],
    ['a list with a number', history('flags', '[98765]', 'connection'), 'connection parentco version 2, old: This is not a list of text', '98765'],
    ['an old list that is not JSON', history('dataTypes', 'zzz', 'connection'), 'connection parentco version 2, old: This is not a list of text'],
    ['an old list that is an object', history('dataTypes', { toString: 98765 }, 'connection'), 'connection parentco version 2, old: This is not a list of text', '98765'],
    ['a reference as an old ID', history('vendorId', 'op://zzz/item/field', 'connection'), 'connection parentco version 2, old: Use only letters, digits, dots, hyphens and underscores.'],
    ['a reference as a new ID', (b) => { b.changes = [{ ...change, entity: 'connection', fields: [{ field: 'toSystemId', old: null, new: 'op://zzz/item/field' }] }]; }, 'connection parentco version 2, new: Use only letters, digits, dots, hyphens and underscores.'],
    ['a link as an ID that was observed', (b) => { Object.assign(b.observations[0], { field: 'fromSystemId', value: 'https://start.1password.com/zzz' }); }, 'observation 1, value: Use only letters, digits, dots, hyphens and underscores.'],
    ['an old ID that is an object', history('vendorId', { toString: 98765 }, 'connection'), 'connection parentco version 2, old: Enter an ID.', '98765'],
    ['a changed field that the entity does not have', history('zzz', 'a'), 'vendor_use parentco version 2, field: This record has no such field.'],
    ['a changed field that names a built-in', history('constructor', 'a'), 'vendor_use parentco version 2, field: This record has no such field.', 'constructor'],
    ['a field name that is an object', (b) => { b.changes[0].fields = [{ field: { toString: 98765 }, old: null, new: null }]; }, 'vendor parentco version 2, field: This record has no such field.', '98765'],
    ['a vendor ID that is an object', (b) => { b.rows.vendor[2].id = { toString: 98765 }; }, 'vendor number 3, id: Enter an ID.', '98765'],
    ['a hash that is an object', (b) => { b.importRuns[0].sourceSha256 = { toString: 98765 }; }, 'import_run 1, sourceSha256: This is not a SHA-256 hash.', '98765'],
    ['a key ID as a column', (b) => { b.rows.vendor[0]['AKIA' + 'ABCD'.repeat(4)] = 1; }, 'vendor parentco, unknown field: This column is not known.', 'AKIA'],
    ['a null character in a reason', (b) => { b.changes[0].reason = 'zzz\0'; }, 'vendor parentco version 2, reason: Remove the character that cannot be stored'],
    ['a null character in a source', (b) => { b.counts[0].source = 'zzz\0'; }, 'data_count 1, source: Remove the character that cannot be stored'],
    ['a token in meta', (b) => { b.importRuns[0].meta = { a: [token] }; }, 'import_run 1, meta.a.1: This looks like a password', token],
    ['a token as the whole meta', (b) => { b.importRuns[0].meta = token; }, 'import_run 1, meta: This looks like a password', token],
    ['a hash that is not one', (b) => { b.importRuns[0].sourceSha256 = token; }, 'import_run 1, sourceSha256: This is not a SHA-256 hash.', token],
    ['a collected date in words', (b) => { b.importRuns[0].collected = 'zzz'; }, 'import_run 1, collected: Enter a date as YYYY-MM-DD.'],
  ])('refuses %s, without repeating it', (_name, change, message, rejected = 'zzz') => {
    const backup = structuredClone(small);
    change(backup);
    let problem = '';
    try { backupToSql(backup); } catch (e) { problem = (e as Error).message; }
    expect(problem).toContain(message);
    expect(problem).not.toContain(rejected);
  });
});

describe('a record that the field rules accept can always be restored', () => {
  const samples = [
    '', ' ', 'a\0b', '\0', 'a\ud83d', '\ude42a', '🙂', '漢', '\u0001', '\u007f', '\ufeff', '\uffff', '\u2028', '\r\n', "'", "''; --", '/*', '\\', '"', '(hidden)', 'unknown', 'null',
    'BEGIN TRANSACTION', 'BEGIN TRANSACTION;COMMIT;'.repeat(100), 'op://a/b/c', '2026-01-02', 'https://docs.example.com/a', "https://docs.example.com/'\0", 'https://docs.example.com/\ud83d',
    '-1', '=1+1', '%00', '{"a":1}', '["a"]', 'x '.repeat(2000), "'".repeat(4000), '漢'.repeat(4000),
  ];
  const backupOf = (entity: Entity, row: object): Backup => ({
    format: FORMAT, orgs: [], counts: [], observations: [], changes: [], importRuns: [],
    rows: { ...Object.fromEntries(ENTITIES.map((e) => [e, []])), [entity]: [row] } as unknown as Rows,
  });
  test.each(ENTITIES)('%s', (entity) => {
    const { version: _, archived: __, ...record } = rows[entity][0]! as Record<string, unknown>;
    let accepted = 0;
    for (const field of Object.keys(record)) {
      for (const sample of samples) {
        for (const value of Array.isArray(record[field]) ? [[sample], ['a', sample, sample]] : [sample]) {
          const result = parseNew(entity, { ...record, [field]: value });
          if (!result.ok) continue;
          accepted++;
          const row = { ...record, ...result.value, version: 1, archived: 0 };
          expect(() => backupToSql(backupOf(entity, row)), `${field}: ${JSON.stringify(sample).slice(0, 60)}`).not.toThrow();
        }
      }
    }
    expect(accepted, 'samples accepted').toBeGreaterThan(20);
  });
});

describe('the largest records still fit in a statement', () => {
  /** The longest text, up to `max` characters, that leaves the record acceptable. */
  const fill = (entity: Entity, record: Record<string, unknown>, field: string, make: (n: number) => unknown, max: number) => {
    let [low, high] = [0, max];
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (parseNew(entity, { ...record, [field]: make(middle) }).ok) low = middle; else high = middle - 1;
    }
    if (low) record[field] = make(low);
  };
  const list = (char: string) => (n: number) => Array.from({ length: Math.ceil(n / 200) }, (_, i) => char.repeat(Math.min(200, n - i * 200) / char.length));
  const POINTERS: Record<string, (char: string) => (n: number) => string> = {
    contractLink: (char) => (n) => `https://docs.example.com/${char.repeat(n / char.length)}`,
    diligenceLink: (char) => (n) => `https://docs.example.com/${char.repeat(n / char.length)}`,
    website: (char) => (n) => `https://docs.example.com/${char.repeat(n / char.length)}`,
    securityPage: (char) => (n) => `https://docs.example.com/${char.repeat(n / char.length)}`,
    secretRef: () => (n) => `op://a/b/${'a-'.repeat(n / 2)}a`,
  };
  const pages = (char: string) => (n: number) => Array.from({ length: Math.ceil(n / 1000) }, (_, i) => `https://s${i}.example.com/${char.repeat(Math.min(900, n - i * 1000) / char.length)}`);
  const long = (letter: string) => `${letter}-`.repeat(100);

  test.each([['single quotes', "'"], ['double quotes', '"'], ['three-byte characters', '漢'], ['four-byte characters', '🙂']])('%s', async (_name, char) => {
    const name = (text: string) => text + char.repeat((200 - text.length) / char.length);
    const [orgId, vendorId, systemId] = [long('o'), long('v'), long('s')];
    const useId = `${orgId}:${vendorId}`;
    const connectionId = `${long('c')}:${long('d')}`;
    const item = inventory.vendors[0]!.credentials![0]!.link;
    const base: { [E in Entity]: Record<string, unknown> } = {
      vendor: { id: vendorId, name: name('Vendor'), category: char },
      vendor_use: { id: useId, orgId, vendorId, status: char },
      system: { id: systemId, name: name('System'), vendorId },
      connection: { id: connectionId, orgId, vendorId, name: name('Connection'), fromVendorId: vendorId, toSystemId: systemId, flow: 'forward', dataTypes: [], accessLevel: 'user-write', status: 'disabled' },
      data_item: { id: `${long('i')}:${long('j')}`, orgId, systemId, dataType: char, sensitivity: 'confidential' },
      credential: { id: `${long('k')}:${long('l')}`, connectionId, title: name('Credential'), purpose: char, link: item },
    };
    const full = Object.fromEntries(ENTITIES.map((entity) => {
      const record = base[entity];
      for (const field of Object.keys(fields[entity].shape)) {
        if (['ifDown', 'topCall'].includes(field)) continue; // as the database fills them in
        if (['dataTypes', 'flags'].includes(field)) fill(entity, record, field, list(char), 10_000);
        else if (field === 'statusPages') fill(entity, record, field, pages(char), 16_000);
        else if (POINTERS[field]) fill(entity, record, field, POINTERS[field](char), 4000);
        // A vendor with a status page can't also have a note that it has none.
        else if (!field.startsWith('no') || field === 'notes' || field === 'noticePeriod') { if (record[field] === undefined || record[field] === char) fill(entity, record, field, (n) => char.repeat(n / char.length) || null, 4000); }
      }
      const defaults = { flags: [], priority: 0 };
      return [entity, [{ ...Object.fromEntries(columns[entity].map((c) => [c, null])), ...(entity === 'connection' && defaults), ...(entity === 'vendor' && { statusPages: [], ifDown: 'unknown', topCall: 'points', ...FACTS_OF.unknown }), ...(['vendor', 'system'].includes(entity) && NOT_ANSWERED), ...(entity === 'vendor_use' && { hasContract: 'unknown' }), ...(entity === 'connection' && { accessBy: 'unknown' }), ...(entity === 'data_item' && { about: 'unknown' }), ...record, version: 1, archived: 0 }]];
    })) as unknown as Rows;

    expect(full.vendor[0]!.statusPages.length, 'the vendor has status pages').toBeGreaterThan(5);
    const connection = full.connection[0]!;
    expect(sizeErrors('connection', connection), 'the connection is accepted').toEqual([]);
    const more = Object.keys(fields.connection.shape).find((f) => connection[f as 'owner'] === null && f !== 'fromSystemId' && f !== 'toVendorId' && !f.startsWith('last'));
    expect(sizeErrors('connection', { ...connection, [more ?? 'finding']: 'x'.repeat(4000) }), 'and it is full').toHaveLength(1);

    const biggest = JSON.stringify(connection.dataTypes);
    const text = char.repeat(4000 / char.length);
    const backup: Backup = {
      format: FORMAT, orgs: [{ id: orgId, name: 'Example Org' }], rows: full, counts: [], observations: [],
      changes: [{ entity: 'connection', entityId: connectionId, version: 2, action: 'edit', actor: 'alex@example.com', kind: 'person', reason: text, at: run.importedAt, requestId: null,
        fields: [{ field: 'dataTypes', old: biggest, new: biggest }, { field: 'finding', old: text, new: text }] }],
      importRuns: [],
    };
    const statements = backupToSql(backup);
    for (const sql of statements) expect(new TextEncoder().encode(sql).length, sql.slice(0, 40)).toBeLessThan(100_000);
    await resetDatabase();
    await execute(statements);
    expect(await readBackup()).toEqual(backup);
  });
});

test('the phrase that Wrangler removes cannot make a record grow, however it is varied', async () => {
  const variants = (n: number, separator: string) => Array.from({ length: n }, (_, i) => `BEGIN${'_'.repeat(i + 1)}TRANSACTION`).join(separator);
  const phrases = (text: string, max: number) => text + ' BEGIN TRANSACTION'.repeat(Math.floor((max - text.length) / 18));
  const entries = Array.from({ length: 50 }, (_, i) => phrases(i < 30 ? [i + 1, i + 31].map((n) => `BEGIN${'_'.repeat(n)}TRANSACTION`).join(' ') : '', 200));
  const text = phrases(variants(40, ' '), 4000);
  const connection = { ...rows.connection[0]!, dataTypes: entries, flags: entries, accessDetail: text, signIn: text, turnOff: text, owner: text };
  expect(sizeErrors('connection', connection), 'the record is accepted').toEqual([]);
  const list = JSON.stringify(entries);
  const backup: Backup = {
    format: FORMAT, orgs: run.orgs, rows: { ...rows, connection: [connection, ...rows.connection.slice(1)] }, counts: [], observations: [], importRuns: [],
    changes: [{ entity: 'connection', entityId: connection.id!, version: 2, action: 'edit', actor: 'alex@example.com', kind: 'person', reason: null, at: run.importedAt, requestId: null,
      fields: [{ field: 'dataTypes', old: list, new: list }] }],
  };
  const statements = backupToSql(backup);
  for (const sql of statements) {
    expect(sql, 'Wrangler would remove this').not.toContain('BEGIN TRANSACTION');
    expect(new TextEncoder().encode(sql).length, sql.slice(0, 40)).toBeLessThan(45_000);
  }
  await resetDatabase();
  await execute(statements);
  const restored = await readBackup();
  expect(restored.rows.connection[0]).toEqual(connection);
  expect(restored.changes).toEqual(backup.changes);
});

describe('the fixture', () => {
  test('three connections touch the systems of ParentCo', () => {
    const systems = rows.system.filter((s) => s.vendorId === 'parentco').map((s) => s.id);
    const touching = rows.connection.filter((c) => systems.includes(c.fromSystemId!) || systems.includes(c.toSystemId!));
    expect(touching.map((c) => [c.id, c.status])).toEqual([['awkward-desk', 'enabled'], ['docs-reader', 'enabled'], ['old-desk', 'disabled']]);
  });
  test('it has every access level', () =>
    expect(new Set(rows.connection.map((c) => c.accessLevel))).toEqual(new Set(ACCESS_LEVELS)));
  test('an observation disagrees with the record', () => {
    expect(observations[0]).toMatchObject({ entityId: 'docs-reader', field: 'accessLevel', source: 'demo-pull', value: 'write' });
    expect(rows.connection.find((c) => c.id === 'docs-reader')!.accessLevel).toBe('read');
  });
  test('manyEnds gives one connection for each end', async () => {
    await resetDatabase();
    expect(manyEnds(0).connection).toEqual([]);
    const many = manyEnds(40);
    expect(new Set(many.connection.map((c) => c.fromVendorId)).size).toBe(40);
    expect(new Set(many.connection.map((c) => c.toSystemId))).toEqual(new Set(['hub']));
    await execute(toSql(many, run));
    expect((await totals()).connection).toBe(40);
  });
});
