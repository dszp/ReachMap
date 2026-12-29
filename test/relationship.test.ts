import { applyD1Migrations, reset } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { type Outside, run as vmap } from '../cli/commands.ts';
import type { ChangeResult, HistoryAnswer, LookupAnswer, MapAnswer, RecordAnswer } from '../src/shared/api.ts';
import { around, overview } from '../src/shared/graph.ts';
import { type Backup, type Inventory, backupQueries, backupToSql, toBackup, toInventory, toRows } from '../src/shared/inventory.ts';
import { isOrdinary, parsePatch, sizeErrors } from '../src/shared/model.ts';
import { labelOf } from '../src/shared/fields.ts';
import { describe as describeValue } from '../src/shared/format.ts';
import { GROUPS, GROUP_LABELS, type Group, type Ties, concernsUs, groupOf, isDisputed, isOurs, notOursNotice, rankOf, ranksOf, relationshipOf, tiesOf } from '../src/shared/relationship.ts';
import { ANSWERS, FACTS } from '../src/shared/values.ts';
import { type As, ORIGIN, call } from './call.ts';
import { resetDatabase } from './database.ts';
import { EVIDENCE_OF, FACTS_OF, NO_EVIDENCE, inventory, seed } from './fixture.ts';

// What a vendor is to us: three answers, each with its evidence, and the group that they make.

const ONLY = 'Only clients use this vendor.';
const UNUSED = 'This vendor is not in use.';
/** What the notice says about parentco. */
const MISMATCH = 'Marked as used only by clients, but connected to our systems, provides one or more of our systems, and we have a contract and data with it.';
const UNKNOWN = "Marked as used only by clients. This can't be checked without the archived records.";
const DISPUTED = 'Marked as used only by clients, but a source reports otherwise.';
const NOTHING: Ties = { connections: 'no', hasSystem: false, hasContract: false, hasData: false, isDisputed: false, isComplete: true };
const ALL = { signInOnly: true, disabled: true };

beforeEach(async () => {
  for (const level of ['log', 'info', 'debug', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => {});
  await resetDatabase();
  await seed(env.DB);
});

const sql = async (text: string, ...values: unknown[]) => (await env.DB.prepare(text).bind(...values).all<Record<string, unknown>>()).results;
const post = async <T>(path: string, body: unknown, as: As = 'main') =>
  (await call(path, as, { method: 'POST', headers: { 'content-type': 'application/json', origin: ORIGIN }, body: JSON.stringify(body) })).json<T>();
const get = async <T>(path: string) => (await call(path, 'main')).json<T>();
const mark = (group: Group, id = 'parentco', version = 1) => post<ChangeResult>('/api/changes', { entity: 'vendor', id, version, patch: { ...FACTS_OF[group], ...EVIDENCE_OF[group] } });
const lookup = (q: string) => post<LookupAnswer>('/api/lookup', { q });
const stored = async (id: string) => (await get<RecordAnswer<'vendor'>>(`/api/record/vendor/${id}`)).record;
const readAll = async () => toBackup((await env.DB.batch<Record<string, unknown>>(backupQueries.map((q) => env.DB.prepare(q)))).map((r) => r.results));
const tool = async (args: string[]) => {
  let out = '';
  const outside = {
    request: async (method: string, path: string, body?: unknown) => {
      const response = await call(path, 'agent', { method, ...(body !== undefined && { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) });
      return { status: response.status, type: response.headers.get('content-type') ?? '', text: await response.text() };
    },
    isRead: async () => true, out: (text: string) => { out += text; }, err: (text: string) => { out += text; },
  } as unknown as Outside;
  return { code: await vmap(args, outside), out };
};
/** A vendor that nothing of ours is connected to. */
const addClientVendor = () => sql("INSERT INTO vendor (id, name, category, internal, sold_to_clients, clients_use) VALUES ('clientco', 'ClientCo', 'Backup', 'no', 'no', 'yes')");

const observe = (field: string, value: string, id = 'clientco') => sql(`INSERT INTO observation (entity, entity_id, field, source, value, observed_at, actor, recorded_at)
  VALUES ('vendor', '${id}', '${field}', 'demo-pull', '${value}', '2026-01-04', 'agent', '2026-01-04')`);

describe('the rule', () => {
  const COMBINATIONS = ANSWERS.flatMap((internal) => ANSWERS.flatMap((soldToClients) => ANSWERS.map((clientsUse) => ({ internal, soldToClients, clientsUse }))));
  test('each of the 27 combinations is in one group', () => {
    // y = yes, n = no, u = unknown. In this order: we use it, we sell it to clients, clients use it.
    const expected: Record<Group, string> = {
      both: 'yyy yyn yyu', internal: 'yny ynn ynu yuy yun yuu', sold: 'nyy nyn nyu uyy uyn uyu',
      unknown: 'nnu nuy nun nuu uny unn unu uuy uun uuu', unused: 'nnn', clients: 'nny',
    };
    const groups = Object.fromEntries(Object.entries(expected).flatMap(([group, all]) => all.split(' ').map((key) => [key, group])));
    expect(COMBINATIONS).toHaveLength(27);
    expect(Object.fromEntries(COMBINATIONS.map((facts) => [`${facts.internal[0]}${facts.soldToClients[0]}${facts.clientsUse[0]}`, groupOf(facts)]))).toEqual(groups);
  });
  test('the groups in order, with their ranks and names', () => expect(GROUPS.map((group) => [group, rankOf(group), GROUP_LABELS[group]])).toEqual([
    ['both', 0, 'Internal and sold to clients'], ['internal', 0, 'Internal'], ['sold', 0, 'Sold to clients'], ['unknown', 1, 'Not known yet'], ['unused', 2, 'Not in use'], ['clients', 3, 'Clients only'],
  ]));
  test('only three certain answers make a vendor no concern of ours', () => {
    for (const facts of COMBINATIONS) expect(isOurs(facts), JSON.stringify(facts)).toBe(!(facts.internal === 'no' && facts.soldToClients === 'no' && facts.clientsUse !== 'unknown'));
  });
  test('a vendor that is missing counts as not known', () => {
    const rank = ranksOf([{ id: 'a', ...FACTS_OF.clients }, { id: 'b', ...FACTS_OF.sold }]);
    expect(['a', 'b', 'c', null].map(rank)).toEqual([3, 0, 1, 1]);
  });
  test.each<[string, Parameters<typeof tiesOf>[0]['connections'], Ties['connections']]>([
    ['nothing', [], 'no'], ['an archived one', [{ status: 'enabled', archived: 1 }], 'no'], ['a disabled one', [{ status: 'disabled', archived: 0 }], 'disabled'],
    ['a disabled one beside an archived one in use', [{ status: 'disabled', archived: 0 }, { status: 'enabled', archived: 1 }], 'disabled'],
    ['an unknown status', [{ status: 'disabled', archived: 0 }, { status: 'unknown', archived: 0 }], 'yes'], ['one in use', [{ status: 'enabled', archived: 0 }], 'yes'],
  ])('connected by %s', (_, connections, expected) => expect(tiesOf({ connections, systems: [], contracts: [], data: [], isDisputed: false })).toEqual({ ...NOTHING, connections: expected }));
  test('systems, contracts and data count unless they are archived', () => {
    const [current, old] = [{ archived: 0 }, { archived: 1 }] as const;
    expect(tiesOf({ connections: [], systems: [old, current], contracts: [], data: [], isDisputed: false }), 'a system').toEqual({ ...NOTHING, hasSystem: true });
    expect(tiesOf({ connections: [], systems: [], contracts: [old, current], data: [], isDisputed: false }), 'a contract').toEqual({ ...NOTHING, hasContract: true });
    expect(tiesOf({ connections: [], systems: [], contracts: [], data: [old, current], isDisputed: false }), 'data').toEqual({ ...NOTHING, hasData: true });
    expect(tiesOf({ connections: [], systems: [old], contracts: [old], data: [old], isDisputed: false }), 'archived').toEqual(NOTHING);
  });
  test('"every" is only said of a complete list', () => {
    const parts = { connections: [{ status: 'disabled', archived: 0 }], systems: [], contracts: [], data: [], isDisputed: false } as const;
    expect(tiesOf(parts, false)).toEqual({ ...NOTHING, connections: 'yes', isComplete: false });
  });
  test.each<[string, Partial<Ties>, string]>([
    ['nothing', {}, ONLY], ['a connection', { connections: 'yes' }, 'Marked as used only by clients, but connected to our systems.'],
    ['a disabled connection', { connections: 'disabled' }, 'Marked as used only by clients, but connected to our systems. Every connection is disabled.'],
    ['a contract', { hasContract: true }, 'Marked as used only by clients, but we have a contract with it.'], ['data', { hasData: true }, 'Marked as used only by clients, but we have data with it.'],
    ['a contract and data', { hasContract: true, hasData: true }, 'Marked as used only by clients, but we have a contract and data with it.'],
    ['a connection and a contract', { connections: 'yes', hasContract: true }, 'Marked as used only by clients, but connected to our systems, and we have a contract with it.'],
    ['all of them, disabled', { connections: 'disabled', hasContract: true, hasData: true }, 'Marked as used only by clients, but connected to our systems, and we have a contract and data with it. Every connection is disabled.'],
    ['a system', { hasSystem: true }, 'Marked as used only by clients, but provides one or more of our systems.'],
    ['a system and data', { hasSystem: true, hasData: true }, 'Marked as used only by clients, but provides one or more of our systems, and we have data with it.'],
    ['a system and a connection', { hasSystem: true, connections: 'yes' }, 'Marked as used only by clients, but connected to our systems, and provides one or more of our systems.'],
    ['everything', { connections: 'disabled', hasSystem: true, hasContract: true, hasData: true }, `${MISMATCH} Every connection is disabled.`],
    ['a source', { isDisputed: true }, DISPUTED], ['a source and a contract', { isDisputed: true, hasContract: true }, 'Marked as used only by clients, but we have a contract with it, and a source reports otherwise.'],
    ['a source so far', { isDisputed: true, isComplete: false }, DISPUTED],
    ['nothing so far', { isComplete: false }, UNKNOWN], ['a contract so far', { hasContract: true, isComplete: false }, 'Marked as used only by clients, but we have a contract with it.'],
  ])('a vendor that is marked as no concern of ours: %s', (_, more, notice) => {
    const ties = { ...NOTHING, ...more };
    expect(notOursNotice(FACTS_OF.clients, ties)).toBe(notice);
    const unused = notice === ONLY ? UNUSED : notice.replace('Marked as used only by clients', 'Marked as not in use');
    expect(notOursNotice(FACTS_OF.unused, ties), 'not in use').toBe([ONLY, UNKNOWN, DISPUTED].includes(notice) ? unused : `${unused} Remove what is left, or correct the mark.`);
    for (const group of GROUPS) {
      const isMarked = group === 'clients' || group === 'unused';
      expect(concernsUs(FACTS_OF[group], ties), `${group}: only a certain "nothing" leaves it out`).toBe(!isMarked || notice !== ONLY);
      if (!isMarked) expect(notOursNotice(FACTS_OF[group], ties), group).toBeUndefined();
      expect(relationshipOf(FACTS_OF[group], ties), `${group}: the name is said as a fact only if the notice is`).toBe(!isMarked || notice === ONLY ? GROUP_LABELS[group] : `Marked as ${group === 'clients' ? 'clients only' : 'not in use'}`);
      expect(relationshipOf(FACTS_OF[group]), `${group}: nothing was checked`).toBe(isMarked ? `Marked as ${group === 'clients' ? 'clients only' : 'not in use'}` : GROUP_LABELS[group]);
    }
  });
  test.each<[string, string, string | null, boolean]>([
    ['we use it', 'internal', 'yes', true], ['nobody knows whether we use it', 'internal', 'unknown', true], ['no answer', 'internal', null, true], ['a word that is no answer', 'internal', 'maybe', true],
    ['we sell it', 'soldToClients', 'yes', true], ['nobody knows whether clients use it', 'clientsUse', 'unknown', true],
    ['another answer about clients', 'clientsUse', 'no', false], ['other evidence', 'internalEvidence', 'yes', false], ['another website', 'website', 'yes', false],
  ])('a source disputes the mark if it says that the vendor could be ours: %s', (_, field, value, expected) => {
    expect(isDisputed(FACTS_OF.clients, [{ field, value }])).toBe(expected);
    expect(isDisputed(FACTS_OF.clients, [{ field: 'clientsUse', value: 'no' }, { field, value }]), 'beside another').toBe(expected);
    for (const group of ['both', 'internal', 'sold', 'unknown'] as const) expect(isDisputed(FACTS_OF[group], [{ field, value }]), `${group} has no such mark`).toBe(false);
  });
});

describe('the migration', () => {
  const CONVERTED = 'Converted from the earlier "Used by" field.';
  const MIGRATION = env.TEST_MIGRATIONS.findIndex(({ name }) => name.startsWith('0002'));
  const tables = ['org', 'vendor_use', 'system', 'connection', 'data_item', 'credential', 'data_count', 'observation', 'change_set', 'change_field', 'access_event', 'import_run'];
  const everything = async () => new Map(await Promise.all(tables.map(async (table) => [table, await sql(`SELECT * FROM ${table} ORDER BY 1, 2`)] as const)));
  /** Everything beside the columns of vendor. */
  const structure = () => sql("SELECT type, name, sql FROM sqlite_master WHERE name <> 'vendor' AND name NOT LIKE '\\_cf%' ESCAPE '\\' ORDER BY type, name");
  test('keeps every row, reference and rule, and converts each value once', async () => {
    await reset();
    await applyD1Migrations(env.DB, env.TEST_MIGRATIONS.slice(0, MIGRATION));
    for (const text of [
      "INSERT INTO org (id, name) VALUES ('example-org', 'Example Org')",
      `INSERT INTO vendor (id, name, category, website, status_pages, security_page, security_contact, support_contact, used_by, version, archived) VALUES
        ('ours', 'Ours', 'Backup', 'https://a.example.com/', '["https://b.example.com/"]', 'https://c.example.com/', 'd', 'e', 'us', 3, 0), ('shared', 'Shared', 'Backup', NULL, '[]', NULL, NULL, NULL, 'both', 2, 0),
        ('theirs', 'Theirs', 'Backup', NULL, '[]', NULL, NULL, NULL, 'clients', 2, 1)`,
      "INSERT INTO vendor_use (id, org_id, vendor_id, status) VALUES ('example-org:shared', 'example-org', 'shared', 'paid')",
      "INSERT INTO system (id, name, vendor_id) VALUES ('desk', 'Desk', 'ours')",
      "INSERT INTO connection (id, org_id, vendor_id, name, from_vendor_id, to_system_id, flow, data_types, access_level, status) VALUES ('link', 'example-org', 'shared', 'Link', 'shared', 'desk', 'forward', '[]', 'read', 'enabled')",
      "INSERT INTO data_item (id, org_id, vendor_id, data_type, sensitivity) VALUES ('files', 'example-org', 'ours', 'Files', 'internal')",
      "INSERT INTO credential (id, vendor_use_id, title, purpose) VALUES ('key', 'example-org:shared', 'Key', 'Sync')",
      "INSERT INTO observation (entity, entity_id, field, source, value, observed_at, actor, recorded_at) VALUES ('vendor', 'shared', 'usedBy', 'demo-pull', 'us', '2026-01-02', 'demo-pull', '2026-01-02')",
      "INSERT INTO change_set (entity, entity_id, version, action, actor, kind, at) VALUES ('vendor', 'shared', 1, 'create', 'alex@example.com', 'person', '2026-01-02'), ('vendor', 'shared', 2, 'edit', 'alex@example.com', 'person', '2026-01-03')",
      "INSERT INTO change_field (entity, entity_id, version, field, old, new) VALUES ('vendor', 'shared', 1, 'usedBy', NULL, 'us'), ('vendor', 'shared', 2, 'usedBy', 'us', 'both')",
    ]) await sql(text);
    const [before, rules, vendors] = [await everything(), await structure(), await sql('SELECT * FROM vendor ORDER BY id')];
    await applyD1Migrations(env.DB, env.TEST_MIGRATIONS.slice(0, MIGRATION + 1));

    const facts = (internal: string, sold: string, use: string) => ({
      internal, internal_evidence: internal === 'unknown' ? null : CONVERTED, sold_to_clients: sold, sold_evidence: null, clients_use: use, clients_use_evidence: use === 'unknown' ? null : CONVERTED,
    });
    const FACTS: Record<string, object> = { us: facts('unknown', 'unknown', 'unknown'), both: facts('yes', 'unknown', 'yes'), clients: facts('no', 'unknown', 'yes') };
    expect(await sql('SELECT * FROM vendor ORDER BY id')).toEqual(vendors.map(({ used_by, ...vendor }) => ({ ...vendor, ...FACTS[used_by as string] })));
    for (const [table, records] of await everything()) expect(records, table).toEqual(before.get(table));
    expect(await structure(), 'indexes, triggers and other tables').toEqual(rules);
    expect(await sql('PRAGMA foreign_key_check')).toEqual([]);
    await expect(sql("DELETE FROM vendor WHERE id = 'shared'"), 'references still hold').rejects.toThrow(/FOREIGN KEY/);
    await expect(sql("UPDATE change_field SET new = 'x'"), 'history is still append-only').rejects.toThrow();

    // A "no" that was stored without evidence gets some, or the app would refuse the record and a backup of it.
    await sql("UPDATE vendor SET sold_to_clients = 'no', sold_evidence = NULL WHERE id = 'theirs'");
    await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
    expect(await sql("SELECT internal_evidence, sold_evidence FROM vendor WHERE id = 'theirs'")).toEqual([{ internal_evidence: CONVERTED, sold_evidence: 'Recorded before "no" needed evidence.' }]);
    expect(await sql("SELECT count(*) AS n FROM vendor WHERE sold_evidence IS NOT NULL")).toEqual([{ n: 1 }]);

    // History still has the field, and shows it.
    expect((await get<HistoryAnswer>('/api/history/vendor/shared')).changes[0]!.fields).toEqual([{ field: 'usedBy', old: 'us', new: 'both' }]);
    expect(labelOf('vendor', 'usedBy')).toBe('Used by (earlier)');
    expect(['us', 'clients', 'both'].map((value) => describeValue('usedBy', value))).toEqual(['We use it', 'Clients use it', 'Both']);
    expect((await tool(['history', 'vendor', 'shared'])).out).toContain('usedBy: "us" -> "both"');
    // And a backup with it can be restored.
    const backup = await readAll();
    await resetDatabase();
    await env.DB.batch(backupToSql(backup).map((q) => env.DB.prepare(q)));
    expect(await readAll()).toEqual(backup);
  });
  test('nobody can record the earlier field again', async () => {
    expect(await post('/api/changes', { entity: 'vendor', id: 'parentco', version: 1, patch: { usedBy: 'us' } })).toMatchObject({ ok: false });
  });
});

describe('storing', () => {
  const FULL = { internal: { value: 'yes', evidence: 'In our price list on 2026-01-02' }, sold_to_clients: { value: 'no', evidence: 'Asked on 2026-01-02' }, clients_use: { value: 'unknown', evidence: 'Not asked yet' } } as const;
  const withRelationship = (relationship: unknown) => ({ ...inventory, vendors: inventory.vendors.map((v) => (v.id === 'parentco' ? { ...v, relationship } : v)) }) as unknown as Inventory;
  test('an import without a relationship knows nothing, and the way back leaves it out', async () => {
    const imported = toRows(inventory);
    const NOTHING_KNOWN = { ...FACTS_OF.unknown, internalEvidence: null, soldEvidence: null, clientsUseEvidence: null };
    for (const vendor of imported.vendor) expect(vendor, vendor.id!).toMatchObject(NOTHING_KNOWN);
    expect(toInventory(imported)).toEqual(inventory);
    for (const vendor of (await get<MapAnswer>('/api/map')).vendors) expect(vendor, vendor.id!).toMatchObject(NOTHING_KNOWN);
  });
  test('an import takes the relationship with its evidence, and the way back has it too', () => {
    const rows = toRows(withRelationship(FULL));
    expect(rows.vendor.find((v) => v.id === 'parentco')).toMatchObject({
      internal: 'yes', internalEvidence: 'In our price list on 2026-01-02', soldToClients: 'no', soldEvidence: 'Asked on 2026-01-02', clientsUse: 'unknown', clientsUseEvidence: 'Not asked yet',
    });
    expect(rows.vendor.find((v) => v.id === 'awkward')).toMatchObject(FACTS_OF.unknown);
    expect(toInventory(rows)).toEqual(withRelationship(FULL));
  });
  test('a relationship that says nothing is accepted', () => {
    const nothing = { value: 'unknown', evidence: 'unknown' };
    expect(toRows(withRelationship({ internal: nothing, sold_to_clients: nothing, clients_use: nothing }))).toEqual(toRows(inventory));
  });
  test.each<[string, unknown]>([
    ['another word', { ...FULL, internal: { value: 'ZZZ', evidence: '' } }], ['a real yes', { ...FULL, internal: { value: true, evidence: '' } }], ['no value', { ...FULL, internal: { evidence: 'ZZZ' } }],
    ['a fact left out', { internal: FULL.internal, sold_to_clients: FULL.sold_to_clients }], ['a fact as text', { ...FULL, internal: 'ZZZ' }], ['another fact', { ...FULL, other: { value: 'ZZZ', evidence: '' } }],
    ['evidence that is not text', { ...FULL, internal: { value: 'yes', evidence: ['ZZZ'] } }], ['text for all', 'ZZZ'], ['null', null], ['a list', []],
  ])('an import refuses %s, without repeating it', (_, relationship) => {
    let message = '';
    try { toRows(withRelationship(relationship)); } catch (error) { message = (error as Error).message; }
    expect(message).toContain('parentco');
    expect(message).not.toMatch(/ZZZ|true/);
  });
  test('nothing is known of a new vendor unless something is chosen', async () => {
    for (const [i, facts] of [{}, { ...FACTS_OF.clients, ...EVIDENCE_OF.clients }, { internal: 'yes', internalEvidence: 'On the invoice of 2026-01-02' }].entries()) {
      const result = await post<{ id: string }>('/api/changes', { entity: 'vendor', id: null, version: null, patch: { name: `New ${i}`, category: 'Backup', ...facts } });
      expect(await stored(result.id)).toMatchObject({ ...FACTS_OF.unknown, ...NO_EVIDENCE, ...facts });
    }
  });
  test('its size counts before the database fills it in, or the backup of a new record that is as large as they get could not be restored', () => {
    const isTooLarge = (n: number, more: object) => sizeErrors('vendor', { name: 'a'.repeat(n), ...more }).length > 0;
    const sizes = Array.from({ length: 200 }, (_, i) => 39_810 + i);
    expect(sizes.map((n) => isTooLarge(n, {}))).toEqual(sizes.map((n) => isTooLarge(n, FACTS_OF.unknown)));
    expect(new Set(sizes.map((n) => isTooLarge(n, {}))).size, 'the limit is among these sizes').toBe(2);
  });
  test('an edit changes one fact, history has both values, and other edits leave it alone', async () => {
    const patch = { internal: 'yes', internalEvidence: 'On the invoice of 2026-01-02' };
    expect(await post('/api/changes', { entity: 'vendor', id: 'parentco', version: 1, patch })).toEqual({ ok: true, id: 'parentco', version: 2 });
    expect((await get<HistoryAnswer>('/api/history/vendor/parentco')).changes[0]!.fields).toEqual([
      { field: 'internal', old: 'unknown', new: 'yes' }, { field: 'internalEvidence', old: null, new: 'On the invoice of 2026-01-02' },
    ]);
    await post('/api/changes', { entity: 'vendor', id: 'parentco', version: 2, patch: { category: 'Tools' } });
    expect(await stored('parentco')).toMatchObject({ ...FACTS_OF.unknown, ...patch });
  });
  test.each([['internal', 'internal'], ['soldToClients', 'sold_to_clients'], ['clientsUse', 'clients_use']] as const)('%s holds one of the three answers and nothing else, such as the name of a client', async (field, column) => {
    expect(isOrdinary('vendor', field)).toBe(true);
    for (const value of ['Client Example Ltd', 'yes, Client Example Ltd', ['yes'], '', null, 'Yes', true]) {
      expect(parsePatch('vendor', { [field]: value }), JSON.stringify(value)).toEqual({ ok: false, errors: [{ field, message: 'Choose one of: yes, no, unknown.' }] });
      expect((await post<ChangeResult>('/api/changes', { entity: 'vendor', id: 'parentco', version: 1, patch: { [field]: value } })).ok, `${JSON.stringify(value)}, on the server`).toBe(false);
    }
    await expect(sql(`UPDATE vendor SET ${column} = 'Client Example Ltd'`)).rejects.toThrow(/CHECK/);
    await expect(sql(`UPDATE vendor SET ${column} = NULL`)).rejects.toThrow(/NOT NULL/);
  });
  test('evidence follows the rules of other notes', () => {
    for (const field of ['internalEvidence', 'soldEvidence', 'clientsUseEvidence']) {
      expect(parsePatch('vendor', { [field]: `ghp_${'A1b2'.repeat(9)}` }), field).toMatchObject({ ok: false, errors: [{ field }] });
      expect(parsePatch('vendor', { [field]: ' ' }), field).toEqual({ ok: true, value: { [field]: null } });
    }
  });
});

describe('a backup', () => {
  test('restores the answers with their evidence, and their history', async () => {
    await mark('clients');
    await mark('both', 'awkward');
    await sql("UPDATE vendor SET sold_evidence = 'Asked on 2026-01-02' WHERE id = 'awkward'");
    const before = await readAll();
    await resetDatabase();
    await env.DB.batch(backupToSql(before).map((q) => env.DB.prepare(q)));
    expect(await readAll()).toEqual(before);
    expect((await Promise.all(['parentco', 'awkward', 'formula'].map(stored))).map(groupOf)).toEqual(['clients', 'both', 'unknown']);
  });
  test.each<[string, (backup: any) => void, string]>([
    ['without a fact', (b) => { delete b.rows.vendor[0].soldToClients; }, 'vendor parentco, soldToClients: This column is missing.'],
    ['with the earlier field', (b) => { b.rows.vendor[0].usedBy = 'us'; }, 'vendor parentco, usedBy: This column is not known.'],
    ['with another value', (b) => { b.rows.vendor[0].internal = 'Client Example Ltd'; }, 'vendor parentco, internal: Choose one of: yes, no, unknown.'],
    ['without a value', (b) => { b.rows.vendor[0].internal = null; }, 'vendor parentco, internal: Choose one of: yes, no, unknown.'],
  ])('%s is refused', async (_, change, message) => {
    const backup: Backup = await readAll();
    change(backup);
    expect(() => backupToSql(backup)).toThrow(new Error(message));
  });
});

describe('the lookup', () => {
  const found = async (q: string) => (await lookup(q)).hits.map((hit) => [hit.end.id, hit.vendor && groupOf(hit.vendor), hit.vendorTies]);
  const answer = (more: Partial<Ties> = {}) => [['clientco', 'clients', { ...NOTHING, ...more }]];
  const connect = (columns: string, values: string) => sql(`INSERT INTO connection (id, org_id, name, flow, data_types, access_level, turn_off, status, vendor_id, ${columns})
    VALUES ('link', 'example-org', 'Link', 'forward', '[]', 'read', 'Remove the key.', 'enabled', ${values})`);
  const addSystem = (archived = 0) => sql(`INSERT INTO system (id, name, vendor_id, archived) VALUES ('shelf', 'Shelf', 'clientco', ${archived})`);
  test('finds a vendor that only clients use, and says that we have nothing with it', async () => {
    await addClientVendor();
    expect(await found('clientco')).toEqual(answer());
  });
  test.each<[string, string, string]>([
    ['is at the start of it', 'from_vendor_id, to_system_id', "'awkward', 'clientco', 'mail'"], ['is at the end of it', 'from_system_id, to_vendor_id', "'awkward', 'mail', 'clientco'"],
    ['provides it', 'from_vendor_id, to_system_id', "'clientco', 'awkward', 'mail'"], ['owns a system at an end', 'from_vendor_id, to_system_id', "'awkward', 'awkward', 'shelf'"],
  ])('a connection counts if the vendor %s', async (_, columns, values) => {
    await addClientVendor();
    await addSystem();
    await connect(columns, values);
    expect(await found('clientco')).toEqual(answer({ hasSystem: true, connections: 'yes' }));
    await sql("UPDATE connection SET status = 'disabled' WHERE id = 'link'");
    expect(await found('clientco'), 'disabled').toEqual(answer({ hasSystem: true, connections: 'disabled' }));
    await sql("UPDATE connection SET archived = 1 WHERE id = 'link'");
    expect(await found('clientco'), 'archived').toEqual(answer({ hasSystem: true }));
  });
  test.each<[string, Partial<Ties>, string, string]>([
    ['a contract', { hasContract: true }, 'vendor_use', "INSERT INTO vendor_use (id, org_id, vendor_id, status) VALUES ('example-org:clientco', 'example-org', 'clientco', 'paid')"],
    ['data', { hasData: true }, 'data_item', "INSERT INTO data_item (id, org_id, vendor_id, data_type, sensitivity) VALUES ('files', 'example-org', 'clientco', 'Files', 'internal')"],
    ['data in a system of the vendor', { hasData: true }, 'data_item', "INSERT INTO data_item (id, org_id, system_id, data_type, sensitivity) VALUES ('files', 'example-org', 'shelf', 'Files', 'internal')"],
  ])('%s counts, until it is archived', async (_, more, table, insert) => {
    await addClientVendor();
    await addSystem();
    expect(await found('clientco'), 'a system alone').toEqual(answer({ hasSystem: true }));
    await sql(insert);
    expect(await found('clientco')).toEqual(answer({ hasSystem: true, ...more }));
    expect((await lookup('shelf')).hits.map((hit) => [hit.end.id, hit.vendorTies]), 'under the name of its system').toEqual([['shelf', { ...NOTHING, hasSystem: true, ...more }]]);
    await sql("UPDATE system SET archived = 1 WHERE id = 'shelf'");
    expect(await found('clientco'), 'with an archived system').toEqual(answer(more));
    await sql(`UPDATE ${table} SET archived = 1 WHERE id IN ('files', 'example-org:clientco')`);
    expect(await found('clientco'), 'archived').toEqual(answer());
  });
  test('a source that reports otherwise counts, and its report comes along', async () => {
    await addClientVendor();
    await observe('internal', 'no');
    expect(await found('clientco'), 'the same').toEqual(answer());
    await observe('soldToClients', 'yes');
    expect(await found('clientco')).toEqual(answer({ isDisputed: true }));
    expect((await lookup('clientco')).reports).toEqual([{ entity: 'vendor', entityId: 'clientco', field: 'soldToClients', source: 'demo-pull', value: 'yes', observedAt: '2026-01-04' }]);
    expect((await get<MapAnswer>('/api/map')).reports.filter(({ entityId }) => entityId === 'clientco').map(({ field }) => field).sort()).toEqual(['internal', 'soldToClients']);
  });
  test('a system says it about its vendor, whose other systems count too', async () => {
    await mark('clients');
    await sql("INSERT INTO system (id, name, vendor_id, archived) VALUES ('shelf', 'Shelf', 'parentco', 0), ('attic', 'Attic', 'parentco', 1)");
    const all = { connections: 'yes', hasSystem: true, hasContract: true, hasData: true, isDisputed: false, isComplete: true };
    expect((await lookup('shelf')).hits.map((hit) => [hit.end.id, hit.connections.length, hit.vendorTies])).toEqual([['shelf', 0, all]]);
    expect((await lookup('attic')).archived.map((match) => [match.end.id, match.vendorTies]), 'an archived one').toEqual([['attic', all]]);
    expect((await lookup('mail')).hits.find((hit) => hit.end.id === 'mail')!.vendorTies, 'no vendor').toEqual(NOTHING);
  });
});

describe('what comes first', () => {
  /** parentco is not in use, awkward is for clients only, and formula is sold. The rest isn't known. */
  const markThree = async () => { for (const [id, group] of [['parentco', 'unused'], ['awkward', 'clients'], ['formula', 'sold']] as const) await mark(group, id); };
  test('in the lookup: the vendors by rank and then by name, and each system by the rank of its vendor', async () => {
    await markThree();
    await sql("INSERT INTO system (id, name, vendor_id) VALUES ('e-one', 'Shelf one', 'awkward'), ('e-two', 'Shelf two', NULL), ('e-three', 'Shelf three', 'level-read')");
    await sql("UPDATE vendor SET name = 'Example ' || name WHERE id IN ('parentco', 'awkward', 'formula', 'level-admin', 'level-user-read')");
    expect((await lookup('example')).hits.map((hit) => hit.end.id)).toEqual(['formula', 'level-admin', 'level-user-read', 'parentco', 'awkward']);
    await mark('internal', 'level-read');
    expect((await lookup('shelf')).hits.map((hit) => hit.end.id)).toEqual(['e-three', 'e-two', 'e-one']);
  });
  test('in the lookup, the highest access of a vendor stays first', async () => {
    await markThree();
    const [hit] = (await lookup('desk')).hits;
    expect(hit!.connections.map((c) => [c.id, c.accessLevel])).toEqual([['awkward-desk', 'admin'], ['old-desk', 'write']]);
  });
  test('among connections with the same access, those of the vendors that we use or sell', async () => {
    await markThree();
    await sql("UPDATE connection SET access_level = 'read', status = 'enabled'");
    expect((await lookup('desk')).hits[0]!.connections.map((c) => c.vendorId)).toEqual(['formula', 'awkward']);
  });
  test('in a chart', async () => {
    await markThree();
    const { systems, vendors, connections, dataItems } = await get<MapAnswer>('/api/map');
    const graph = around({ systems, vendors, connections, dataItems, neverHidden: { signInOnly: new Set(), disabled: new Set() } }, { kind: 'system', id: 'desk' }, ALL);
    // Without the ranks, awkward comes first: it has admin access.
    expect(graph.nodes.map(({ recordId, group }) => [recordId, group])).toEqual([['desk', null], ['formula', 'sold'], ['awkward', 'clients']]);
  });
});

describe('the charts', () => {
  const map = async () => {
    const { systems, vendors, connections, dataItems } = await get<MapAnswer>('/api/map');
    return { systems, vendors, connections, dataItems, neverHidden: { signInOnly: new Set<string>(), disabled: new Set<string>() } };
  };
  /** What each chart draws, by its center. Kept apart: a vendor that is missing in one can be in another. */
  const drawn = async () => {
    const data = await map();
    const centers = [...data.systems.map((s) => ({ kind: 'system' as const, id: s.id! })), ...data.vendors.map((v) => ({ kind: 'vendor' as const, id: v.id! }))];
    const parts = ({ nodes, lines }: ReturnType<typeof overview>) => ({ nodes: nodes.map((node) => node.id), lines });
    return new Map([['overview', parts(overview(data, ALL))], ...centers.map((center) => [`${center.kind}:${center.id}`, parts(around(data, center, ALL))] as const)]);
  };
  test('a vendor that only clients use is in none of them, and has no lines of its own', async () => {
    await addClientVendor();
    const charts = await drawn();
    expect(charts.get('vendor:clientco')?.lines).toEqual([]);
    for (const [center, { nodes }] of charts) if (center !== 'vendor:clientco') expect(nodes, center).not.toContain('vendor:clientco');
  });
  test('one with a connection to our systems is drawn as any other, in every chart', async () => {
    // The overview draws connections between systems. The vendor of this one is at neither end.
    const [from, to] = (await map()).systems.map((s) => s.id!);
    await sql(`INSERT INTO connection (id, org_id, vendor_id, name, from_system_id, to_system_id, flow, data_types, access_level, turn_off, status, archived)
      VALUES ('provided', (SELECT id FROM org LIMIT 1), 'awkward', 'Provided', ?, ?, 'forward', '[]', 'admin', 'Remove the key.', 'enabled', 0)`, from, to);
    const before = await drawn();
    expect(JSON.stringify(before.get('overview')?.lines)).toContain('provided');
    const connected = [...before].filter(([center, { lines }]) => center.startsWith('vendor:') && lines.length).map(([center]) => center.slice('vendor:'.length));
    expect(connected.length).toBeGreaterThan(1);
    await sql("UPDATE vendor SET internal = 'no', sold_to_clients = 'no', clients_use = 'yes'");
    const after = await drawn();
    expect([...after.keys()]).toEqual([...before.keys()]);
    for (const [center, chart] of before) expect(after.get(center), center).toEqual(chart);
  });
});

describe('vmap', () => {
  const set = (...values: string[]) => tool(['set', 'vendor', 'parentco', ...values, '--reason', 'Checked']);
  test('set changes a fact and its evidence, and refuses anything else without repeating it', async () => {
    const { code, out } = await set('soldToClients=yes', 'soldEvidence=In the price list of 2026-01-02');
    expect([code, out]).toEqual([0, expect.stringContaining('  soldToClients: "unknown" -> "yes"\n')]);
    expect(await stored('parentco')).toMatchObject({ ...FACTS_OF.unknown, soldToClients: 'yes', soldEvidence: 'In the price list of 2026-01-02' });
    expect(await set('internal=Client Example Ltd')).toEqual({ code: 2, out: 'internal: Choose one of: yes, no, unknown.\n' });
    const help = (await tool(['set', '--help'])).out;
    for (const field of FACTS.flat()) expect(help, field).toContain(field);
  });
  test('show and find give the group and the facts, also in JSON', async () => {
    const line = '  relationship: Internal and sold to clients (internal: "yes", soldToClients: "yes", clientsUse: "yes")\n';
    await mark('both');
    expect((await tool(['show', 'vendor', 'parentco'])).out).toContain(line);
    expect((await tool(['find', 'parentco'])).out).toContain(`vendor parentco "ParentCo"\n${line}`);
    expect(JSON.parse((await tool(['find', 'parentco', '--json'])).out).hits[0]).toMatchObject({ group: 'both', vendor: FACTS_OF.both });
    expect((await tool(['find', 'formula'])).out).toContain('  relationship: Not known yet (internal: "unknown", soldToClients: "unknown", clientsUse: "unknown")\n');
  });
  const FACTS_TEXT = '(internal: "no", soldToClients: "no", clientsUse: "yes")\n';
  const LINE = `  relationship: Clients only ${FACTS_TEXT}`;
  const MARKED = `  relationship: Marked as clients only ${FACTS_TEXT}`;
  test('find gives no all-clear if a source reports otherwise, and says what it reports', async () => {
    await addClientVendor();
    await observe('internal', 'yes');
    const REPORT = '    internal: "yes", from "demo-pull" at 2026-01-04. This differs from the record.\n';
    expect((await tool(['find', 'clientco'])).out).toContain(`vendor clientco "ClientCo"\n${MARKED}  ${DISPUTED}\n${REPORT}`);
    expect(JSON.parse((await tool(['find', 'clientco', '--json'])).out)).toMatchObject({ hits: [{ group: 'clients', vendorTies: { isDisputed: true } }], reports: [{ field: 'internal', value: 'yes' }] });
    await sql("INSERT INTO system (id, name, vendor_id) VALUES ('shelf', 'Shelf', 'clientco')");
    expect((await tool(['find', 'shelf'])).out, 'its system').toContain(`${MARKED}  Marked as used only by clients, but provides one or more of our systems, and a source reports otherwise.\n${REPORT}`);
  });
  test('show says it with the same check as find', async () => {
    await addClientVendor();
    const shown = async (id = 'clientco') => (await tool(['show', 'vendor', id])).out;
    expect(await shown(), 'nothing contradicts it').toContain(`version 1\n${LINE}  ${ONLY}\n`);
    await sql("INSERT INTO vendor (id, name, category, internal, sold_to_clients, clients_use) VALUES ('clientco-two', 'Clientco', 'Backup', 'no', 'no', 'no')");
    expect(await shown(), 'another vendor matches too').toContain(`${LINE}  ${ONLY}\n`);
    await observe('internal', 'yes');
    expect(await shown(), 'a source').toContain(`${MARKED}  ${DISPUTED}\n`);
    await sql("UPDATE vendor SET archived = 1 WHERE id = 'clientco'");
    expect(await shown(), 'archived').toContain(`archived\n${MARKED}  ${DISPUTED}\n`);
    await mark('unused');
    expect(await shown('parentco')).toContain('  relationship: Marked as not in use (internal: "no", soldToClients: "no", clientsUse: "no")\n  Marked as not in use, but connected to our systems, provides one or more of our systems, and we have a contract and data with it. Remove what is left, or correct the mark.\n');
  });
  test('find says it for a vendor, a system and an archived match', async () => {
    await addClientVendor();
    expect((await tool(['find', 'clientco'])).out).toContain(`vendor clientco "ClientCo"\n${LINE}  ${ONLY}\n`);
    await sql("INSERT INTO vendor_use (id, org_id, vendor_id, status) VALUES ('example-org:clientco', 'example-org', 'clientco', 'paid')");
    expect((await tool(['find', 'clientco'])).out, 'with a contract').toContain(`vendor clientco "ClientCo"\n${MARKED}  Marked as used only by clients, but we have a contract with it.\n`);
    await sql("UPDATE vendor_use SET archived = 1 WHERE vendor_id = 'clientco'");
    await sql("UPDATE vendor SET archived = 1 WHERE id = 'clientco'");
    expect((await tool(['find', 'clientco'])).out, 'archived').toContain(`with no current connections\n${LINE}  ${ONLY}\n`);
    expect((await tool(['find', 'parentco'])).out, 'one of ours').not.toMatch(/Only clients|used only/);
    await mark('clients');
    expect((await tool(['find', 'parentco'])).out).toContain(`vendor parentco "ParentCo"\n${MARKED}  ${MISMATCH}\n`);
    expect((await tool(['find', 'desk'])).out, 'its system').toContain(`  vendor parentco "ParentCo"\n${MARKED}  ${MISMATCH}\n`);
  });
});
