import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { type Backup, backupQueries, backupToSql, isIdColumn, toBackup, toRows, toSql } from '../src/shared/inventory.ts';
import { CLASSES, ENTITIES, HIDDEN, columns, isOrdinary } from '../src/shared/model.ts';
import { MAX_BACKUP } from '../src/server/backup.ts';
import { type As, ORIGIN, access, call, person, send } from './call.ts';
import { resetDatabase } from './database.ts';
import { inventory, rows, run as importRun, seed } from './fixture.ts';

const NOW = '2026-02-03T04:05:06.000Z';
const MARKERS = ['LOCATION-MARKER', 'TITLE-MARKER', 'NO-LINK-TITLE', 'REF-MARKER', 'Desk key', 'Admin sign-in', 'Recovery codes', '1password.com', 'op://'];

let logs: unknown[][];
beforeEach(async () => {
  logs = [];
  for (const level of ['log', 'info', 'debug', 'warn', 'error'] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void logs.push([level, ...args]));
  }
  await resetDatabase();
  await seed(env.DB);
  // Two places beside the records that can hold a sensitive value if something other than the app wrote them.
  await env.DB.batch([
    env.DB.prepare("INSERT INTO change_set (entity, entity_id, version, action, actor, kind, reason, at) VALUES ('credential', 'awkward-desk:1', 2, 'edit', 'agent', 'agent', 'Checked', ?)").bind(NOW),
    env.DB.prepare("INSERT INTO change_field (entity, entity_id, version, field, old, new) VALUES ('credential', 'awkward-desk:1', 2, 'title', NULL, 'TITLE-MARKER new')"),
    env.DB.prepare("INSERT INTO observation (entity, entity_id, field, source, value, observed_at, actor, recorded_at) VALUES ('connection', 'awkward-desk', 'credentialLocation', 'demo-pull', 'LOCATION-MARKER seen', ?1, 'agent', ?1)").bind(NOW),
  ]);
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(NOW) });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const init = (body: unknown, headers: Record<string, string> = {}): RequestInit =>
  ({ method: 'POST', headers: { 'content-type': 'application/json', origin: ORIGIN, ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });
const make = async (withCredentials: boolean, as: As = 'main') => {
  const response = await call('/api/backup', as, init({ withCredentials }));
  expect(response.status, 'status').toBe(200);
  return response.json<Backup>();
};
const events = async () => (await env.DB.prepare('SELECT at, actor, method, action, entity, entity_id FROM access_event ORDER BY id').all()).results;
const readAll = async () => toBackup((await env.DB.batch<Record<string, unknown>>(backupQueries.map((q) => env.DB.prepare(q)))).map((r) => r.results));
const restore = async (backup: Backup) => {
  await resetDatabase();
  await env.DB.batch(backupToSql(backup).map((q) => env.DB.prepare(q)));
  return readAll();
};

describe('with 1Password details', () => {
  test('the backup is everything in the database, does not call itself incomplete, and restores exactly', async () => {
    const stored = await readAll();
    const backup = await make(true);
    expect(backup).toEqual(stored);
    expect(backup).not.toHaveProperty('incomplete');
    for (const marker of MARKERS) expect(JSON.stringify(backup), marker).toContain(marker);
    expect(await restore(backup)).toEqual(stored);
  });
});

describe('without 1Password details', () => {
  test('links and references are null, and no sensitive value is anywhere', async () => {
    const backup = await make(false);
    expect(backup.rows.credential.length).toBe(rows.credential.length);
    for (const c of backup.rows.credential) {
      for (const field of ['link', 'secretRef', 'lastRotated'] as const) expect(c[field], `${c.id} ${field}`).toBeNull();
      for (const field of ['title', 'purpose'] as const) expect(c[field], `${c.id} ${field}`).toBe(HIDDEN);
    }
    for (const c of backup.rows.connection) expect(c.credentialLocation, c.id!).toBeNull();
    expect(backup.changes.find((c) => c.entityId === 'awkward-desk:1' && c.version === 2)!.fields).toEqual([{ field: 'title', old: null, new: HIDDEN }]);
    expect(backup.observations.find((o) => o.field === 'credentialLocation')!.value).toBe(HIDDEN);
    for (const marker of MARKERS) expect(JSON.stringify(backup.rows) + JSON.stringify(backup.changes) + JSON.stringify(backup.observations), marker).not.toContain(marker);
  });
  test('it says so first in the file', async () => {
    const backup = await make(false);
    expect(backup.incomplete).toMatch(/left out/);
    expect(Object.keys(backup).slice(0, 2)).toEqual(['format', 'incomplete']);
  });
  test('every other value is there', async () => {
    const stored = await readAll();
    const backup = await make(false);
    for (const entity of ENTITIES) {
      for (const [i, row] of stored.rows[entity].entries()) {
        for (const column of CLASSES[entity].ordinary) expect((backup.rows[entity][i] as Record<string, unknown>)[column], `${entity} ${row.id} ${column}`).toEqual((row as Record<string, unknown>)[column]);
        expect(Object.keys(backup.rows[entity][i]!), `${entity} columns`).toEqual(columns[entity]);
      }
    }
    for (const part of ['orgs', 'counts', 'importRuns'] as const) expect(backup[part], part).toEqual(stored[part]);
    expect(backup.observations.filter((o) => isOrdinary(o.entity, o.field)), 'observations').toEqual(stored.observations.filter((o) => isOrdinary(o.entity, o.field)));
  });
  test('it says that other text is kept as written', async () =>
    expect((await make(false)).incomplete).toMatch(/Notes, reasons and other text are kept as written.*broken over two lines may keep its second part/));
  test('it still restores', async () => {
    const { incomplete: _, ...rest } = await make(false);
    expect(await restore({ ...rest, incomplete: 'x' })).toEqual(rest);
  });
});

describe('references and links that characters nobody sees break up', () => {
  test.each(['\u0001', '\x0b', '\x7f', '\u00ad', '\u034f', '\u200b', '\u200e', '\ufe0f', '\ufeff', '\u2028', '\u2029', '\u2800', '\ufffc'].map((char) => [`U+${char.charCodeAt(0).toString(16)}`, char]))('%s', async (_, char) => {
    const bad = [`See o${char}p://Demo Vault/b/c`, `op:/${char}/Demo Vault/b/c`, `https://start.1pass${char}word.com/open/i?a=Demo Vault`].join('\n');
    await env.DB.prepare("UPDATE connection SET turn_off = ?, data_types = ? WHERE id = 'docs-reader'").bind(bad, JSON.stringify([bad])).run();
    await env.DB.prepare("UPDATE system SET name = ? WHERE id = 'desk'").bind(bad).run();
    const { rows: made } = await make(false);
    const row = made.connection.find(({ id }) => id === 'docs-reader')!;
    const cleaned = 'See (hidden)\n(hidden)\n(hidden) Vault';
    expect(row.turnOff).toBe(cleaned);
    expect(row.dataTypes).toEqual([cleaned]);
    expect(made.system.find(({ id }) => id === 'desk')!.name).toBe(cleaned);
  });
});

describe('references and links in free text, without 1Password details', () => {
  const REF = 'op://Demo Vault/Admin login/password';
  const LINK = `https://start.1password.com/open/i?a=${'A'.repeat(26)}&v=${'b'.repeat(26)}&i=${'c'.repeat(26)}&h=example.1password.com`;
  const TRACES = [/op:/i, /1password\.com/i, /Demo Vault/, /Admin login/, /password$/, /A{26}|b{26}|c{26}/];
  const text = (place: string) => `${place} before ${LINK} between ${REF}, after\n${place} next line`;
  const cleaned = (place: string) => `${place} before (hidden) between (hidden)\n${place} next line`;
  const listOf = (place: string) => [`${place} ${LINK}`, REF, `${place} kept`];
  const cleanList = (place: string) => [`${place} (hidden)`, '(hidden)', `${place} kept`];
  /** All that a file has, but for the note that names what is left out. */
  const strings = (value: unknown): string[] => (typeof value === 'string' ? [value]
    : value && typeof value === 'object' ? Object.entries(value).flatMap(([key, v]) => [key, ...strings(v)]) : []);

  beforeEach(async () => {
    const run = (sql: string, ...values: unknown[]) => env.DB.prepare(sql).bind(...values).run();
    await run('UPDATE org SET name = ?', text('org'));
    await run('UPDATE vendor SET name = ?, category = ? WHERE id = ?', REF, text('category'), 'parentco');
    await run('UPDATE vendor SET name = ? WHERE id = ?', LINK.slice(0, 190), 'awkward');
    await run('UPDATE system SET name = ?, notes = ? WHERE id = ?', REF, text('system'), 'desk');
    await run('UPDATE system SET name = ? WHERE id = ?', `${REF} `, 'docs');
    await run('UPDATE vendor_use SET notes = ?, contract_link = ?, diligence_link = ? WHERE id = ?', text('notes'), LINK, `https://go.example.com/?u=${encodeURIComponent(LINK)}`, 'example-org:parentco');
    await run('UPDATE connection SET finding = ?, data_types = ?, flags = ?, last_used = ? WHERE id = ?', text('finding'), JSON.stringify(listOf('type')), JSON.stringify(listOf('flag')), REF, 'awkward-desk');
    await run('UPDATE data_item SET contents = ? WHERE id = ?', text('contents'), 'desk-tickets');
    await run("INSERT INTO data_count (id, data_item_id, count, counted_on, source, kind, actor, recorded_at) VALUES (9, 'desk-tickets', 1, '2026-02-03', ?, 'agent', 'agent', ?)", text('count'), NOW);
    await run("INSERT INTO import_run (id, imported_at, collected, source_sha256, meta) VALUES (9, ?, '2026-01-02', ?, ?)", NOW, '1'.repeat(64), JSON.stringify({ collected: '2026-01-02', scope: text('meta'), deep: [{ [REF]: 1, [`${REF} two`]: LINK }] }));
    await run("INSERT INTO change_set (entity, entity_id, version, action, actor, kind, reason, at) VALUES ('vendor_use', 'example-org:parentco', 2, 'edit', 'agent', 'agent', ?, ?)", text('reason'), NOW);
    await run("INSERT INTO change_set (entity, entity_id, version, action, actor, kind, reason, at) VALUES ('connection', 'awkward-desk', 2, 'edit', 'agent', 'agent', NULL, ?)", NOW);
    const changed = (entity: string, id: string, field: string, before: string, after: string) =>
      run('INSERT INTO change_field (entity, entity_id, version, field, old, new) VALUES (?, ?, 2, ?, ?, ?)', entity, id, field, before, after);
    await changed('vendor_use', 'example-org:parentco', 'notes', text('old'), text('new'));
    await changed('vendor_use', 'example-org:parentco', 'contractLink', LINK, 'https://docs.example.com/kept');
    await changed('connection', 'awkward-desk', 'flags', JSON.stringify(listOf('old')), JSON.stringify(listOf('new')));
    const observed = (field: string, value: string) =>
      run("INSERT INTO observation (entity, entity_id, field, source, value, observed_at, actor, recorded_at) VALUES ('connection', 'docs-reader', ?1, ?2, ?3, ?4, 'agent', ?4)", field, text(`source ${field}`), value, NOW);
    await observed('finding', text('seen'));
    await observed('dataTypes', JSON.stringify(listOf('seen')));
  });

  const row = (backup: Backup, entity: keyof typeof CLASSES, id: string) => backup.rows[entity].find((r) => r.id === id) as Record<string, unknown>;
  test('each is replaced where it stands, and the text around it is kept', async () => {
    const backup = await make(false);
    const change = (entity: string, field: string) => backup.changes.find((c) => c.entity === entity && c.version === 2 && c.entityId !== 'awkward-desk:1')!.fields.find((f) => f.field === field);
    const observation = (field: string) => backup.observations.find((o) => o.entityId === 'docs-reader' && o.field === field)!;
    const cases: [string, unknown, unknown][] = [
      ['org', backup.orgs[0]!.name, cleaned('org')], ['category', row(backup, 'vendor', 'parentco').category, cleaned('category')],
      ['system notes', row(backup, 'system', 'desk').notes, cleaned('system')], ['notes', row(backup, 'vendor_use', 'example-org:parentco').notes, cleaned('notes')],
      ['contractLink', row(backup, 'vendor_use', 'example-org:parentco').contractLink, null], ['a link in another link', row(backup, 'vendor_use', 'example-org:parentco').diligenceLink, null],
      ['finding', row(backup, 'connection', 'awkward-desk').finding, cleaned('finding')], ['dataTypes', row(backup, 'connection', 'awkward-desk').dataTypes, cleanList('type')],
      ['flags', row(backup, 'connection', 'awkward-desk').flags, cleanList('flag')], ['lastUsed', row(backup, 'connection', 'awkward-desk').lastUsed, HIDDEN],
      ['contents', row(backup, 'data_item', 'desk-tickets').contents, cleaned('contents')], ['count source', backup.counts.find((c) => c.id === 9)!.source, cleaned('count')],
      ['reason', backup.changes.find((c) => c.entity === 'vendor_use' && c.version === 2)!.reason, cleaned('reason')],
      ['old and new', change('vendor_use', 'notes'), { field: 'notes', old: cleaned('old'), new: cleaned('new') }],
      ['old link', change('vendor_use', 'contractLink'), { field: 'contractLink', old: HIDDEN, new: 'https://docs.example.com/kept' }],
      ['old and new list', change('connection', 'flags'), { field: 'flags', old: JSON.stringify(cleanList('old')), new: JSON.stringify(cleanList('new')) }],
      ['observation', observation('finding').value, cleaned('seen')], ['observation source', observation('finding').source, cleaned('source finding')],
      ['observed list', observation('dataTypes').value, JSON.stringify(cleanList('seen'))],
      ['meta', backup.importRuns.find((r) => r.id === 9)!.meta, { collected: '2026-01-02', scope: cleaned('meta'), deep: [{ '(hidden)': 1, '(hidden) 2': HIDDEN }] }],
    ];
    for (const [place, actual, expected] of cases) expect(actual, place).toEqual(expected);
  });
  test('no trace of one is anywhere in the file, names of keys included', async () => {
    const { incomplete: _, ...backup } = await make(false);
    const all = strings(backup);
    expect(all.length).toBeGreaterThan(500);
    for (const trace of TRACES) expect(all.filter((s) => trace.test(s)), String(trace)).toEqual([]);
  });
  test('names stay different from each other, and the file restores', async () => {
    const { incomplete, ...rest } = await make(false);
    const names = [...rest.rows.vendor, ...rest.rows.system].map((r) => r.name).filter((name) => name.includes(HIDDEN));
    expect(names).toHaveLength(4);
    expect(new Set(rest.rows.vendor.map((v) => v.name)).size, 'vendors').toBe(rows.vendor.length);
    expect(new Set(rest.rows.system.map((s) => s.name)).size, 'systems').toBe(rows.system.length);
    expect(await restore({ ...rest, incomplete: incomplete! })).toEqual(rest);
  });
  test('with 1Password details they are all kept', async () => {
    const stored = await readAll();
    const backup = await make(true);
    expect(backup).toEqual(stored);
    expect(row(backup, 'vendor_use', 'example-org:parentco').notes).toBe(text('notes'));
  });
});

describe('IDs that look like 1Password addresses, without 1Password details', () => {
  const VENDORS: Record<string, string> = { parentco: 'onepassword', awkward: '1password.com', formula: '1password' };
  const CONNECTIONS: Record<string, string> = { 'awkward-desk': 'desk-onepassword', 'docs-reader': '1password.com', 'old-desk': 'a.onepassword' };
  const ORG = 'onepassword';
  beforeEach(async () => {
    const credentials = [1, 2].map((n) => ({ label: `Key ${n}`, link: 'unknown', purpose: 'API key', last_rotated: 'unknown' }));
    const renamed = toRows({
      ...inventory,
      systems: Object.fromEntries(Object.entries(inventory.systems).map(([name, vendor]) => [name, VENDORS[vendor] ?? vendor])),
      vendors: inventory.vendors.map((v) => ({ ...v, id: VENDORS[v.id] ?? v.id, credentials })),
      connections: inventory.connections.map((c) => ({ ...c, id: CONNECTIONS[c.id] ?? c.id, vendor: VENDORS[c.vendor] ?? c.vendor, credentials })),
    }, ORG);
    renamed.data_item = Object.values(VENDORS).map((vendorId) =>
      ({ id: `${ORG}:${vendorId}:1`, orgId: ORG, vendorId, systemId: null, dataType: 'Items', contents: null, sensitivity: 'internal', about: 'unknown', evidence: null, notes: null, version: 1, archived: 0 }));
    await resetDatabase();
    await env.DB.batch(toSql(renamed, { ...importRun, orgs: [{ id: ORG, name: 'Example Org' }] }).map((q) => env.DB.prepare(q)));
    // An edit of each reference to another record, and an observation of each record, about a reference if it has one.
    const observed = { vendor: 'category', vendor_use: 'vendorId', system: 'vendorId', connection: 'vendorId', data_item: 'vendorId', credential: 'connectionId' };
    await env.DB.batch(ENTITIES.flatMap((entity) => (renamed[entity] as Record<string, unknown>[]).flatMap((record) => [
      env.DB.prepare("INSERT INTO change_set (entity, entity_id, version, action, actor, kind, reason, at) VALUES (?, ?, 2, 'edit', 'agent', 'agent', 'Checked', ?)").bind(entity, record.id, NOW),
      ...Object.keys(record).filter((column) => column !== 'id' && isIdColumn(column)).map((column) =>
        env.DB.prepare('INSERT INTO change_field (entity, entity_id, version, field, old, new) VALUES (?, ?, 2, ?, ?, ?)').bind(entity, record.id, column, record[column], record[column])),
      env.DB.prepare("INSERT INTO observation (entity, entity_id, field, source, value, observed_at, actor, recorded_at) VALUES (?1, ?2, ?3, 'demo-pull', ?4, ?5, 'agent', ?5)")
        .bind(entity, record.id, observed[entity], record[observed[entity]], NOW),
    ])));
    await env.DB.batch(renamed.data_item.map(({ id }) =>
      env.DB.prepare("INSERT INTO data_count (data_item_id, count, counted_on, source, kind, actor, recorded_at) VALUES (?, 1, '2026-02-03', 'By hand', 'agent', 'agent', ?)").bind(id, NOW)));
  });

  test('every ID, every reference to a record and every value in history is as it was', async () => {
    const stored = await readAll();
    const backup = await make(false);
    for (const entity of ENTITIES) for (const [i, record] of (stored.rows[entity] as Record<string, unknown>[]).entries()) {
      for (const column of Object.keys(record).filter(isIdColumn)) expect((backup.rows[entity][i] as Record<string, unknown>)[column], `${entity} ${record.id} ${column}`).toBe(record[column]);
    }
    expect(backup.changes, 'changes').toEqual(stored.changes);
    expect(backup.observations, 'observations').toEqual(stored.observations);
    expect(backup.counts, 'counts').toEqual(stored.counts);
    expect(backup.orgs, 'orgs').toEqual(stored.orgs);
    for (const id of ['onepassword:onepassword:1', 'onepassword:1password.com:2', '1password.com:1', 'desk-onepassword:1']) expect(backup.rows.credential.map((c) => c.id), 'the test has it').toContain(id);
  });
  test('it restores with every link between records, and its own backup is the same', async () => {
    const first = await make(false);
    expect({ ...await restore(first), incomplete: first.incomplete }).toEqual(first);
    const count = async (sql: string) => (await env.DB.prepare(sql).first<number>('n'))!;
    expect(await count('SELECT count(*) AS n FROM credential c JOIN vendor_use u ON u.id = c.vendor_use_id JOIN vendor v ON v.id = u.vendor_id'), 'credentials of vendors').toBe(2 * rows.vendor.length);
    expect(await count('SELECT count(*) AS n FROM credential c JOIN connection k ON k.id = c.connection_id JOIN vendor v ON v.id = k.vendor_id'), 'credentials of connections').toBe(2 * rows.connection.length);
    for (const entity of ENTITIES) {
      const total = await count(`SELECT count(*) AS n FROM ${entity}`);
      expect(await count(`SELECT count(*) AS n FROM ${entity} r JOIN change_set c ON c.entity = '${entity}' AND c.entity_id = r.id AND c.version = 2`), `history of ${entity}`).toBe(total);
      expect(await count(`SELECT count(*) AS n FROM ${entity} r JOIN observation o ON o.entity = '${entity}' AND o.entity_id = r.id`), `observations of ${entity}`).toBe(total);
    }
    expect(await make(false)).toEqual(first);
  });
});

test.each([true, false])('withCredentials %s: request IDs are kept, and restored', async (withCredentials) => {
  const id = '11111111-1111-4111-8111-111111111111';
  const request = { entity: 'connection', id: 'docs-reader', version: 1, patch: { owner: 'Blair Example' }, requestId: id };
  const change = () => call('/api/changes', 'main', { method: 'POST', headers: { 'content-type': 'application/json', origin: ORIGIN }, body: JSON.stringify(request) });
  expect((await change()).status).toBe(200);
  const backup = await make(withCredentials);
  expect(backup.changes.filter((c) => c.requestId).map((c) => [c.entityId, c.version, c.requestId]), 'in the backup').toEqual([['docs-reader', 2, id]]);
  expect((await restore(backup)).changes, 'after the restore').toEqual(backup.changes);
  expect(await (await change()).json(), 'the same request, sent again').toEqual({ ok: true, id: 'docs-reader', version: 2 });
});

test('every column that refers to a record in the database counts as an ID', async () => {
  const { results } = await env.DB.prepare('SELECT m.name AS "table", f."from" AS name FROM sqlite_master m, pragma_foreign_key_list(m.name) f').all<{ table: string; name: string }>();
  const names = results.filter(({ name }) => !['entity', 'version'].includes(name)); // with entity_id they are one reference
  expect(names.length).toBeGreaterThan(12);
  for (const { table, name } of names) expect(isIdColumn(name.replace(/_(\w)/g, (_, letter: string) => letter.toUpperCase())), `${table}.${name}`).toBe(true);
});

describe('the record of who made it', () => {
  test.each<[As, boolean, object]>([
    ['main', false, { actor: 'a@example.com', method: 'main', entity: null }],
    ['agent', false, { actor: 'agent', method: 'token', entity: null }],
    ['agent', true, { actor: 'agent', method: 'token', entity: 'credential' }],
  ])('%s, with 1Password details: %s', async (as, withCredentials, who) => {
    await make(withCredentials, as);
    expect(await events()).toEqual([{ at: NOW, action: 'export', entity_id: null, ...who }]);
  });

  /** The database, with a note of each use. `fail` makes the insert into access_event fail. */
  const watched = (used: string[], fail = false): Partial<Env> => ({ DB: {
    prepare: (text: string) => {
      const kind = text.includes('INTO access_event') ? 'record' : 'read';
      if (kind === 'record' && fail) return env.DB.prepare('INSERT INTO access_event (id) SELECT NULL');
      used.push(kind);
      return env.DB.prepare(text);
    },
    batch: (statements: D1PreparedStatement[]) => { used.push('batch'); return env.DB.batch(statements); },
  } as unknown as D1Database });
  test('it is recorded before anything is read, and everything is read in one batch', async () => {
    const used: string[] = [];
    expect((await send('/api/backup', access(person()), init({ withCredentials: false }), watched(used))).status).toBe(200);
    expect(used[0]).toBe('record');
    expect(used.filter((u) => u === 'record')).toHaveLength(1);
    expect(used.filter((u) => u === 'batch')).toHaveLength(1);
  });
  test('when it cannot be recorded, nothing is read or returned', async () => {
    const used: string[] = [];
    const db = watched(used, true);
    vi.spyOn(db.DB!, 'prepare').mockImplementation((text) => {
      if (!text.includes('INTO access_event')) { used.push('read'); return env.DB.prepare(text); }
      return { bind: () => ({ run: async () => { throw new Error('MARKER'); } }) } as unknown as D1PreparedStatement;
    });
    const response = await send('/api/backup', access(person()), init({ withCredentials: true }), db);
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: 'Something went wrong.', requestId: expect.any(String) });
    expect(used).toEqual([]);
  });
});

describe('refused, and not recorded', () => {
  test.each<[string, unknown]>([
    ['no body', ''], ['no choice', {}], ['text', { withCredentials: 'true' }], ['null', { withCredentials: null }], ['a list', []],
    ['another key', { withCredentials: true, zzz: 1 }],
  ])('%s: 400', async (_, body) => {
    const response = await call('/api/backup', 'main', init(body));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'Send withCredentials as true or false, and nothing else.' });
    expect(await events()).toEqual([]);
  });
  test('another Origin: 403', async () => expect((await call('/api/backup', 'main', init({ withCredentials: false }, { origin: 'https://other.example.com' }))).status).toBe(403));
  test('not JSON: 415', async () => expect((await call('/api/backup', 'agent', init({ withCredentials: false }, { 'content-type': 'text/plain' }))).status).toBe(415));
  test('GET: 405', async () => expect((await call('/api/backup', 'main')).status).toBe(405));
  test('someone without a rule: 403', async () => expect((await call('/api/backup', 'none', init({ withCredentials: false }))).status).toBe(403));
  afterEach(async () => expect(await events()).toEqual([]));
});

test('a map that is too large for one answer gives a clear message and no part of it', async () => {
  // Observations are what grows: each pull adds rows. One statement fills just over the limit.
  await env.DB.prepare(`INSERT INTO observation (entity, entity_id, field, source, value, observed_at, actor, recorded_at)
    WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?1)
    SELECT 'vendor_use', 'example-org:awkward', 'notes', 'demo-pull', hex(zeroblob(1900)) || i, ?2, 'agent', ?2 FROM n`).bind(Math.ceil(MAX_BACKUP / 3800), NOW).run();
  const response = await call('/api/backup', 'main', init({ withCredentials: false }));
  expect(response.status).toBe(507);
  const { error } = await response.json<{ error: string }>();
  expect(error).toMatch(/too large for this backup, so nothing was written.*MAX_BACKUP.*D1 Time Travel/);
  expect(error).not.toMatch(/d1 export/);
});

test('logs show the route and nothing from the backup', async () => {
  await make(true);
  expect(logs).toEqual([['log', { route: '/api/backup', method: 'POST', status: 200, requestId: expect.any(String) }]]);
});
