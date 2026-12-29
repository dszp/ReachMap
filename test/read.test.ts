import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { HistoryAnswer, LookupAnswer, MapAnswer, RecordAnswer, SensitiveAnswer } from '../src/shared/api.ts';
import { toSql } from '../src/shared/inventory.ts';
import { CLASSES, type Entity } from '../src/shared/model.ts';
import { routes } from '../src/server/routes.ts';
import { type As, ORIGIN, access, call, person, send } from './call.ts';
import { resetDatabase } from './database.ts';
import { ID_LINK, manyEnds, rows, run, seed } from './fixture.ts';

type Value = string | number | null;
const statement = (text: string, ...values: Value[]) => env.DB.prepare(text).bind(...values);
const sql = (text: string, ...values: Value[]) => statement(text, ...values).run();
const events = async () => (await sql('SELECT * FROM access_event ORDER BY id')).results;
const observation = (entity: string, id: string, field: string, value: string | null, source = 'demo-pull') =>
  statement(`INSERT INTO observation (entity, entity_id, field, source, value, observed_at, actor, recorded_at)
    VALUES (?, ?, ?, ?, ?, '2026-01-04T00:00:00.000Z', 'demo-pull', '2026-01-04T00:00:01.000Z')`, entity, id, field, source, value);
const observe = (...args: Parameters<typeof observation>) => observation(...args).run();
const change = (entity: string, id: string, version: number, fields: Record<string, [string | null, string | null]>, at = '2026-01-05T00:00:00.000Z') => [
  statement("INSERT INTO change_set (entity, entity_id, version, action, actor, kind, reason, at) VALUES (?, ?, ?, 'edit', 'alex@example.com', 'person', 'Checked', ?)", entity, id, version, at),
  ...Object.entries(fields).map(([field, [before, after]]) =>
    statement('INSERT INTO change_field (entity, entity_id, version, field, old, new) VALUES (?, ?, ?, ?, ?, ?)', entity, id, version, field, before, after)),
];
const edit = (...args: Parameters<typeof change>) => env.DB.batch(change(...args));

/** Every console call. */
let logs: unknown[][];
beforeEach(async () => {
  logs = [];
  for (const level of ['log', 'info', 'debug', 'warn', 'error'] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void logs.push([level, ...args]));
  }
  await resetDatabase();
  await seed(env.DB);
});
afterEach(() => vi.restoreAllMocks());

const read = async <T>(path: string, as: As = 'main', init?: RequestInit): Promise<T> => {
  const response = await call(path, as, init);
  expect(response.status, `status of ${path}`).toBe(200);
  return response.json<T>();
};
const post = (body: unknown): RequestInit => ({
  method: 'POST', headers: { 'content-type': 'application/json', origin: ORIGIN }, body: typeof body === 'string' ? body : JSON.stringify(body),
});
const lookup = async (q: string) => (await read<LookupAnswer>('/api/lookup', 'main', post({ q }))).hits;
const sensitive = (entity: string, id: string, as: As = 'main') => read<SensitiveAnswer>('/api/sensitive', as, post({ entity, id }));
const ids = (list: { id: string }[]) => list.map((r) => r.id);

const MARKERS = ['LOCATION-MARKER', 'TITLE-MARKER', 'NO-LINK-TITLE', 'REF-MARKER', '1password.com', 'op://'];
const AWKWARD = { entity: 'connection', id: 'awkward-desk' };
const DOCS_REPORT = { entity: 'connection', entityId: 'docs-reader', field: 'accessLevel', source: 'demo-pull', value: 'write', observedAt: '2026-01-03T06:00:00.000Z' };
const PARENT_USE = 'example-org:parentco';

describe('sensitive details', () => {
  /** A copy of each marker in the two places beside the record that can hold one: history and observations. */
  beforeEach(async () => {
    const places: [string, string, string, string][] = [
      ['connection', 'awkward-desk', 'credentialLocation', 'LOCATION-MARKER'], ['credential', 'awkward-desk:1', 'title', 'TITLE-MARKER'],
      ['credential', 'awkward-desk:2', 'title', 'NO-LINK-TITLE'], ['credential', `${PARENT_USE}:1`, 'secretRef', 'op://REF-MARKER/item/password'],
      ['credential', `${PARENT_USE}:1`, 'link', rows.credential[0]!.link!],
    ];
    await env.DB.batch(places.flatMap(([entity, id, field, value]) => [
      observation(entity, id, field, `${value} observed`),
      ...change(entity, id, field === 'link' ? 3 : 2, { [field]: [`${value} before`, `${value} after`] }),
    ]));
  });

  const RECORDS: [Entity, string][] = [
    ['vendor', 'parentco'], ['vendor', 'awkward'], ['vendor_use', PARENT_USE], ['vendor_use', 'example-org:awkward'],
    ['system', 'desk'], ['connection', 'awkward-desk'], ['connection', 'docs-reader'], ['data_item', 'desk-tickets'],
  ];
  const ordinaryRoutes: [string, RequestInit?][] = [
    ['/api/me'], ['/api/map'], ['/api/archived'],
    ...RECORDS.flatMap(([entity, id]): [string][] => [[`/api/record/${entity}/${id}`], [`/api/history/${entity}/${id}`]]),
    ...ids(rows.credential as { id: string }[]).map((id): [string] => [`/api/history/credential/${id}`]),
    ...['', 'parentco', "o'brien", 'desk', 'e', ...MARKERS].map((q): [string, RequestInit] => ['/api/lookup', post({ q })]),
  ];
  /** Routes that the list leaves out, each with its own tests. */
  const EXCEPTIONS = ['/api/sensitive', '/api/changes', '/api/counts', '/api/observations', '/api/backup', '/api/export', '/api/export/flowchart'];
  test('the list of ordinary routes has every route, whatever its method, except the named ones', () => {
    const pattern = (path: string) => path.split('/').map((part, i) => (i < 3 ? part : i === 3 ? ':entity' : ':id')).join('/');
    const covered = new Set(ordinaryRoutes.map(([path, init]) => `${init?.method ?? 'GET'} ${pattern(path)}`));
    for (const { method, pattern: name } of routes.filter((r) => !EXCEPTIONS.includes(r.pattern))) expect(covered, name).toContain(`${method} ${name}`);
    for (const name of EXCEPTIONS) expect(routes.map((r) => r.pattern), `the exception ${name}`).toContain(name);
  });
  test.each(ordinaryRoutes)('%s has no sensitive data, even for an admin (%#)', async (path, init) => {
    for (const as of ['main', 'backup', 'agent'] as const) {
      const response = await call(path, as, init);
      const body = await response.text();
      expect(response.status, as).toBe(200);
      for (const marker of MARKERS) expect(body, `${marker} for ${as}`).not.toContain(marker);
    }
    expect((await events()).filter((e) => e.action === 'sensitive'), 'events').toEqual([]);
  });

  test('sensitive details come only from their own route, and are recorded', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-02-03T04:05:06.000Z') });
    const location = await sensitive('connection', 'awkward-desk');
    const use = await sensitive('vendor_use', PARENT_USE, 'agent');
    vi.useRealTimers();

    const recorded = (value: string) => ({ source: 'demo-pull', value, observedAt: '2026-01-04T00:00:00.000Z', actor: 'demo-pull', recordedAt: '2026-01-04T00:00:01.000Z', id: expect.any(Number) });
    const on = (parent: object) => ({ vendorUseId: null, connectionId: null, version: 1, archived: 0, ...parent });
    expect(location, 'connection').toEqual({
      credentialLocation: 'LOCATION-MARKER',
      credentials: [
        {
          id: 'awkward-desk:1', ...on({ connectionId: 'awkward-desk' }), title: 'Desk key', link: rows.credential[1]!.link, secretRef: null, purpose: 'API key', lastRotated: null,
          observations: [{ field: 'title', ...recorded('TITLE-MARKER observed') }],
        },
        {
          id: 'awkward-desk:2', ...on({ connectionId: 'awkward-desk' }), title: 'NO-LINK-TITLE', link: null, secretRef: null, purpose: 'Recovery codes', lastRotated: null,
          observations: [{ field: 'title', ...recorded('NO-LINK-TITLE observed') }],
        },
      ],
      observations: [{ field: 'credentialLocation', ...recorded('LOCATION-MARKER observed') }],
    });
    expect(use, 'vendor use').toEqual({
      credentialLocation: null,
      credentials: [{
        id: `${PARENT_USE}:1`, ...on({ vendorUseId: PARENT_USE }), title: 'TITLE-MARKER', link: rows.credential[0]!.link,
        secretRef: 'op://REF-MARKER/item/password', purpose: 'Admin sign-in', lastRotated: '2025-10-01',
        observations: [
          { field: 'link', ...recorded(`${rows.credential[0]!.link} observed`) },
          { field: 'secretRef', ...recorded('op://REF-MARKER/item/password observed') },
        ],
      }],
      observations: [],
    });
    // So the markers that the tests above look for do exist.
    for (const marker of MARKERS) expect(JSON.stringify([location, use]), marker).toContain(marker);

    const at = '2026-02-03T04:05:06.000Z';
    expect(await events(), 'access_event').toEqual([
      { id: 1, at, actor: 'a@example.com', method: 'main', action: 'sensitive', entity: 'connection', entity_id: 'awkward-desk' },
      { id: 2, at, actor: 'agent', method: 'token', action: 'sensitive', entity: 'vendor_use', entity_id: PARENT_USE },
    ]);
    expect(logs, 'logs').toHaveLength(2);
    for (const word of [...MARKERS, 'awkward', 'parentco']) expect(JSON.stringify(logs), `${word} in the logs`).not.toContain(word);
  });

  test('every read is recorded, and by the backup sign-in too', async () => {
    for (const as of ['main', 'main', 'backup'] as const) await sensitive('connection', 'awkward-desk', as);
    expect((await events()).map((e) => [e.actor, e.method, e.action])).toEqual([
      ['a@example.com', 'main', 'sensitive'], ['a@example.com', 'main', 'sensitive'],
      ['owner@example.com', 'backup', 'backup-sign-in'], ['owner@example.com', 'backup', 'sensitive'],
    ]);
  });

  const nothingSensitive = async (response: Response) => {
    const body = await response.text();
    expect(response.status).toBe(500);
    expect(JSON.parse(body)).toEqual({ error: 'Something went wrong.', requestId: expect.any(String) });
    expect(logs.at(-1)).toEqual(['error', { route: '/api/sensitive', method: 'POST', status: 500, requestId: expect.any(String), error: expect.any(String) }]);
    for (const word of [...MARKERS, 'awkward', 'INSERT']) expect(body + JSON.stringify(logs), word).not.toContain(word);
  };
  test('if the event cannot be recorded, nothing sensitive is returned', async () => {
    const batch = vi.fn();
    const DB = { prepare: (text: string) => env.DB.prepare(text), batch } as unknown as D1Database;
    await env.DB.exec('DROP TABLE access_event');
    await nothingSensitive(await send('/api/sensitive', access(person()), post(AWKWARD), { DB }));
    expect(batch, 'reads').not.toHaveBeenCalled();
  });
  test('if recording the event takes over 2 seconds, nothing sensitive is returned', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const batch = vi.fn();
      const prepare = vi.fn((_: string) => ({ bind: () => ({ run: () => new Promise(() => {}) }) }));
      let response: Response | undefined;
      const sent = send('/api/sensitive', access(person()), post(AWKWARD), { DB: { prepare, batch } as unknown as D1Database }).then((r) => { response = r; });
      await vi.advanceTimersByTimeAsync(1999);
      expect(response, 'before 2 seconds').toBeUndefined();
      await vi.advanceTimersByTimeAsync(1);
      await sent;
      await nothingSensitive(response!);
      expect(prepare.mock.calls.map(([text]) => text), 'statements').toEqual([expect.stringMatching(/^INSERT INTO access_event /)]);
      expect(batch, 'reads').not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  test.each([
    ['connection', 'nope'], ['vendor_use', 'example-org:nope'], ['vendor', 'parentco'], ['system', 'desk'], ['data_item', 'desk-tickets'], ['credential', 'awkward-desk:1'],
    ['access_event', '1'], ['constructor', 'x'], ['__proto__', 'x'], ['Connection', 'awkward-desk'], ['connection', 'AWKWARD-DESK'], ['connection', 'awkward-desk '],
    ['connection', 'awkward-desk\0'], ['connection', "' OR 1=1 --"], ['connection', 'awkward%2Ddesk'], ['connection', ''], ['', 'awkward-desk'], ['connection', 'x'.repeat(5000)],
  ])('%j %j is not found, and not recorded (%#)', async (entity, id) => {
    const response = await call('/api/sensitive', 'main', post({ entity, id }));
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: 'Not found.' });
    expect(await events()).toEqual([]);
    expect(logs).toEqual([['log', { route: '/api/sensitive', method: 'POST', status: 404, requestId: expect.any(String) }]]);
  });
  test.each<[string, unknown]>([
    ['nothing', ''], ['broken JSON', '{"id":"INPUT-MARKER'], ['null', 'null'], ['a list', [AWKWARD]], ['text', '"INPUT-MARKER"'], ['no ID', { entity: 'connection' }],
    ['no entity', { id: 'awkward-desk' }], ['a number', { entity: 'connection', id: 1 }], ['a list as the ID', { entity: 'connection', id: ['awkward-desk'] }],
    ['another key', { ...AWKWARD, 'INPUT-MARKER': 1 }],
  ])('%s as the body: 400, not repeated and not recorded', async (_, body) => {
    const response = await call('/api/sensitive', 'main', post(body));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'Send entity and id, both as text, and nothing else.' });
    expect(await events()).toEqual([]);
    expect(JSON.stringify(logs)).not.toContain('MARKER');
  });
  test.each<[string, Record<string, string>]>([['no Origin', {}], ['another Origin', { origin: 'https://other.example.com' }], ['"null" as the Origin', { origin: 'null' }]])(
    'a person with %s gets nothing, and no event is recorded', async (_, origin) => {
      const response = await call('/api/sensitive', 'main', { ...post(AWKWARD), headers: { 'content-type': 'application/json', ...origin } });
      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({ error: 'This change did not come from the app. Reload the page and try again.' });
      expect(await events()).toEqual([]);
    });
  test('a form, which another website can send, gets nothing', async () => {
    const response = await call('/api/sensitive', 'main', { ...post(AWKWARD), headers: { 'content-type': 'text/plain', origin: ORIGIN } });
    expect(response.status).toBe(415);
    expect(await events()).toEqual([]);
  });
  test('the agent needs no Origin, and is recorded', async () => {
    const response = await call('/api/sensitive', 'agent', { ...post(AWKWARD), headers: { 'content-type': 'application/json' } });
    expect(response.status).toBe(200);
    expect((await response.json<SensitiveAnswer>()).credentialLocation).toBe('LOCATION-MARKER');
    expect((await events()).map((e) => [e.actor, e.method, e.action, e.entity_id])).toEqual([['agent', 'token', 'sensitive', 'awkward-desk']]);
  });
  test('the ID is never in an address: the one with an ID is not found', async () => {
    for (const init of [{}, post(AWKWARD)]) {
      const response = await call('/api/sensitive/connection/awkward-desk', 'main', init);
      expect(response.status, init.method ?? 'GET').toBe(404);
      expect(await response.json(), init.method ?? 'GET').toEqual({ error: 'Not found.' });
    }
    expect(await events()).toEqual([]);
  });

  test('archived records and archived credentials are included, archived credentials last', async () => {
    await sql("UPDATE connection SET archived = 1 WHERE id = 'awkward-desk'");
    await sql("UPDATE credential SET archived = 1 WHERE id = 'awkward-desk:1'");
    const { credentialLocation, credentials } = await sensitive('connection', 'awkward-desk');
    expect(credentialLocation).toBe('LOCATION-MARKER');
    expect(credentials.map((c) => [c.id, c.archived])).toEqual([['awkward-desk:2', 0], ['awkward-desk:1', 1]]);
  });
  test('an empty location stays empty, and one that is not recorded stays null', async () => {
    await sql("UPDATE connection SET credential_location = '' WHERE id = 'old-desk'");
    expect((await sensitive('connection', 'old-desk')).credentialLocation).toBe('');
    expect((await sensitive('connection', 'docs-reader')).credentialLocation).toBeNull();
  });
  test('an observation of a field that is in neither class counts as sensitive', async () => {
    await observe('connection', 'docs-reader', 'newField', 'x');
    expect((await read<RecordAnswer<'connection'>>('/api/record/connection/docs-reader')).observations.map((o) => o.field), 'record').toEqual(['accessLevel']);
    expect((await sensitive('connection', 'docs-reader')).observations.map((o) => o.field), 'sensitive').toEqual(['newField']);
  });
});

describe('/api/map', () => {
  test('has every record as stored, ordinary fields only', async () => {
    const map = await read<MapAnswer>('/api/map');
    expect(Object.keys(map).sort()).toEqual(['collected', 'connections', 'dataItems', 'notice', 'reports', 'systems', 'vendorUses', 'vendors']);
    expect(map.collected, 'collected').toBe('2026-01-02');
    expect(map.systems, 'systems').toEqual(rows.system);
    expect(map.vendors, 'vendors').toEqual(rows.vendor);
    expect(map.vendorUses, 'vendorUses').toEqual(rows.vendor_use);
    expect(map.connections, 'connections').toEqual(rows.connection.map(({ credentialLocation: _, ...rest }) => rest));
    expect(map.dataItems.map(({ counts: _, ...item }) => item), 'dataItems').toEqual(rows.data_item);
    expect(map.reports, 'reports').toEqual([DOCS_REPORT]);
    // The comparisons above use the fixture, so check that it has the cases that matter.
    expect(map.connections.find((c) => c.id === 'awkward-desk')!.dataTypes, 'a list').toEqual(['tickets', 'contacts; and "notes"']);
    expect(map.connections.find((c) => c.id === 'old-desk')!.flags, 'an empty list').toEqual([]);
    expect(map.vendorUses.find((u) => u.vendorId === 'awkward')!.owner, 'empty text').toBe('');
    expect(map.vendorUses.find((u) => u.vendorId === 'formula')!.owner, 'not recorded').toBeNull();
  });

  test("a person's count and a source's count both come back", async () => {
    const { dataItems } = await read<MapAnswer>('/api/map');
    const counts = Object.fromEntries(dataItems.map((d) => [d.dataType, d.counts]));
    expect(counts.Tickets, 'Tickets').toEqual([
      { id: 2, count: 1350, countedOn: '2026-01-03', source: 'demo-pull', kind: 'source', actor: 'demo-pull', recordedAt: '2026-01-03T06:00:00.000Z' },
      { id: 1, count: 1200, countedOn: '2026-01-02', source: 'Counted by hand', kind: 'person', actor: 'alex@example.com', recordedAt: '2026-01-03T05:00:00.000Z' },
    ]);
    expect(counts.Contacts, 'Contacts').toEqual([]);
  });
  test('only the newest count of each source is used, and the later entry when two have the same date', async () => {
    const add = (count: number, countedOn: string) => sql(`INSERT INTO data_count (data_item_id, count, counted_on, source, kind, actor, recorded_at)
      VALUES ('desk-tickets', ?, ?, 'demo-pull', 'source', 'demo-pull', '2026-01-09T00:00:00.000Z')`, count, countedOn);
    await add(1360, '2026-01-03');
    await add(1100, '2025-12-01'); // entered last, counted earlier
    const expected = [1360, 1200];
    expect((await read<MapAnswer>('/api/map')).dataItems.find((d) => d.id === 'desk-tickets')!.counts.map((c) => c.count), 'map').toEqual(expected);
    expect((await read<RecordAnswer<'data_item'>>('/api/record/data_item/desk-tickets')).counts.map((c) => c.count), 'record').toEqual(expected);
  });

  test('collected comes from the latest import, and is null without one', async () => {
    await sql("INSERT INTO import_run (imported_at, collected, source_sha256, meta) VALUES ('2026-03-01T00:00:00.000Z', '2026-02-28', ?, '{}')", '1'.repeat(64));
    expect((await read<MapAnswer>('/api/map')).collected, 'latest').toBe('2026-02-28');
    await resetDatabase();
    expect(await read<MapAnswer>('/api/map'), 'an empty database').toEqual({ systems: [], vendors: [], vendorUses: [], connections: [], dataItems: [], reports: [], collected: null, notice: null });
  });

  test('the notice comes from the latest import, as text without 1Password links', async () => {
    const insert = (meta: object) => sql("INSERT INTO import_run (imported_at, collected, source_sha256, meta) VALUES ('2026-03-01T00:00:00.000Z', '2026-02-28', ?, ?)", '1'.repeat(64), JSON.stringify(meta));
    await insert({ notice: `Demo data ${ID_LINK}` });
    const { notice } = await read<MapAnswer>('/api/map');
    expect(notice).toMatch(/^Demo data/);
    expect(notice).not.toContain('1password.com');
    await insert({ notice: { text: 'no' } });
    expect((await read<MapAnswer>('/api/map')).notice, 'not text').toBeNull();
  });

  test('archived records are left out of the map but can be opened', async () => {
    const archived = { vendor: 'formula', vendor_use: 'example-org:formula', system: 'docs', connection: 'docs-reader', data_item: 'desk-tickets' } as const;
    for (const [entity, id] of Object.entries(archived)) await sql(`UPDATE ${entity} SET archived = 1 WHERE id = ?`, id);
    const map = await read<MapAnswer>('/api/map');
    const lists = { vendor: map.vendors, vendor_use: map.vendorUses, system: map.systems, connection: map.connections, data_item: map.dataItems };
    for (const [entity, id] of Object.entries(archived) as [keyof typeof archived, string][]) {
      expect(ids(lists[entity]), `${entity} in the map`).toEqual(ids(rows[entity] as { id: string }[]).filter((other) => other !== id));
      expect((await read<RecordAnswer<'vendor'>>(`/api/record/${entity}/${id}`)).record, `${entity} opened`).toMatchObject({ id, archived: 1 });
    }
  });

  test('reads everything in one batch, so that the parts agree', async () => {
    const batch = vi.fn((statements: D1PreparedStatement[]) => env.DB.batch(statements));
    await send('/api/map', access(person()), {}, { DB: { prepare: (text: string) => env.DB.prepare(text), batch } as unknown as D1Database });
    expect(batch).toHaveBeenCalledOnce();
  });
});

describe('/api/record', () => {
  test.each(['vendor', 'vendor_use', 'system', 'connection', 'data_item'] as const)('%s: every field that is not sensitive, as stored', async (entity) => {
    for (const row of rows[entity]) {
      const { record } = await read<RecordAnswer<typeof entity>>(`/api/record/${entity}/${row.id}`);
      const expected = Object.fromEntries(Object.entries(row).filter(([field]) => field !== 'credentialLocation'));
      expect(record, row.id).toEqual(expected);
      expect(Object.keys(record).sort(), `${row.id}, fields`).toEqual([...CLASSES[entity].ordinary].sort());
    }
  });
  test('each answer has its own extra parts and no others', async () => {
    const extra = async (path: string) => {
      const { record: _, observations: __, ...rest } = await read<Record<string, unknown>>(`/api/record/${path}`);
      return rest;
    };
    expect(await extra('vendor/parentco'), 'vendor').toEqual({});
    expect(await extra('system/desk'), 'system').toEqual({});
    expect(await extra('connection/awkward-desk'), 'connection with two').toEqual({ credentialCount: 2 });
    expect(await extra('connection/docs-reader'), 'connection with none').toEqual({ credentialCount: 0 });
    expect(await extra(`vendor_use/${PARENT_USE}`), 'vendor use').toEqual({ credentialCount: 1 });
    expect(await extra('data_item/desk-contacts'), 'data item').toEqual({ counts: [] });
    await sql("UPDATE credential SET archived = 1 WHERE id = 'awkward-desk:1'");
    expect(await extra('connection/awkward-desk'), 'one archived').toEqual({ credentialCount: 1 });
  });
  test('a source that disagrees is shown beside the record', async () => {
    const { record, observations } = await read<RecordAnswer<'connection'>>('/api/record/connection/docs-reader');
    expect(record.accessLevel).toBe('read');
    expect(observations).toEqual([
      { id: 1, field: 'accessLevel', source: 'demo-pull', value: 'write', observedAt: '2026-01-03T06:00:00.000Z', actor: 'demo-pull', recordedAt: '2026-01-03T06:00:00.000Z' },
    ]);
  });
  test('an observation is the latest per field and source, for this record only, with lists as lists', async () => {
    await observe('connection', 'docs-reader', 'accessLevel', 'admin');
    await observe('connection', 'docs-reader', 'accessLevel', 'sign-in', 'other-pull');
    await observe('connection', 'docs-reader', 'dataTypes', '["documents","notes"]');
    await observe('connection', 'docs-reader', 'finding', '["text that looks like a list"]');
    await observe('connection', 'docs-reader', 'owner', null);
    await observe('connection', 'docs-reader', 'notes', '');
    await observe('connection', 'old-desk', 'accessLevel', 'read');
    await observe('system', 'docs-reader', 'name', 'x');
    const { observations } = await read<RecordAnswer<'connection'>>('/api/record/connection/docs-reader');
    expect(observations.map((o) => [o.field, o.source, o.value])).toEqual([
      ['accessLevel', 'demo-pull', 'admin'], ['accessLevel', 'other-pull', 'sign-in'], ['dataTypes', 'demo-pull', ['documents', 'notes']],
      ['finding', 'demo-pull', '["text that looks like a list"]'], ['owner', 'demo-pull', null],
    ]);
  });
  test('an ID with a colon can arrive encoded or not', async () => {
    for (const id of [PARENT_USE, 'example-org%3Aparentco', 'example-org%3aparentco']) {
      expect((await read<RecordAnswer<'vendor_use'>>(`/api/record/vendor_use/${id}`)).record.id, id).toBe(PARENT_USE);
    }
  });
});

describe('/api/history', () => {
  test('is newest first, with the fields of each change', async () => {
    await edit('connection', 'awkward-desk', 2, { owner: [null, ''], dataTypes: ['["tickets"]', '["tickets","notes"]'] });
    // Two digits, and an earlier time than version 2: the version decides the order.
    await edit('connection', 'awkward-desk', 10, { priority: ['0', '1'] }, '2026-01-04T00:00:00.000Z');
    expect(await read<HistoryAnswer>('/api/history/connection/awkward-desk')).toEqual({ changes: [
      { version: 10, action: 'edit', actor: 'alex@example.com', kind: 'person', reason: 'Checked', at: '2026-01-04T00:00:00.000Z', fields: [{ field: 'priority', old: '0', new: '1' }] },
      {
        version: 2, action: 'edit', actor: 'alex@example.com', kind: 'person', reason: 'Checked', at: '2026-01-05T00:00:00.000Z',
        fields: [{ field: 'dataTypes', old: ['tickets'], new: ['tickets', 'notes'] }, { field: 'owner', old: null, new: '' }],
      },
      { version: 1, action: 'create', actor: 'import', kind: 'import', reason: null, at: run.importedAt, fields: [] },
    ] });
  });
  test('a change to a sensitive or unknown field shows that it changed, with both values hidden', async () => {
    await edit('connection', 'awkward-desk', 2, { credentialLocation: [null, 'LOCATION-MARKER'], newField: ['a', 'b'], notes: ['a', 'b'], owner: ['a', 'b'] });
    const { changes } = await read<HistoryAnswer>('/api/history/connection/awkward-desk');
    const hidden = { old: '(hidden)', new: '(hidden)' };
    expect(changes[0]!.fields).toEqual([
      { field: 'credentialLocation', ...hidden }, { field: 'newField', ...hidden }, { field: 'notes', ...hidden }, { field: 'owner', old: 'a', new: 'b' },
    ]);
  });
  test('an archived record keeps its history', async () => {
    await sql("UPDATE system SET archived = 1 WHERE id = 'desk'");
    expect((await read<HistoryAnswer>('/api/history/system/desk')).changes).toHaveLength(1);
  });
});

describe('/api/archived', () => {
  test('has what the map leaves out, in the same form', async () => {
    expect(await read<MapAnswer>('/api/archived'), 'nothing archived').toEqual({ systems: [], vendors: [], vendorUses: [], connections: [], dataItems: [], reports: [], collected: run.collected, notice: null });
    await sql("UPDATE vendor SET archived = 1 WHERE id = 'awkward'");
    await sql("UPDATE vendor_use SET archived = 1 WHERE vendor_id = 'awkward'");
    await sql("UPDATE system SET archived = 1 WHERE id = 'docs'");
    await sql("UPDATE connection SET archived = 1 WHERE id = 'docs-reader'");
    await sql("UPDATE data_item SET archived = 1 WHERE id = 'desk-tickets'");
    const [current, archived] = [await read<MapAnswer>('/api/map'), await read<MapAnswer>('/api/archived')];
    for (const [key, id] of [['vendors', 'awkward'], ['vendorUses', 'example-org:awkward'], ['systems', 'docs'], ['connections', 'docs-reader'], ['dataItems', 'desk-tickets']] as const) {
      expect(ids(archived[key] as { id: string }[]), `archived ${key}`).toEqual([id]);
      expect(archived[key][0]!.archived, `${key} is marked`).toBe(1);
      expect(ids(current[key] as { id: string }[]), `current ${key}`).not.toContain(id);
    }
    expect(archived.dataItems[0]!.counts.map((c) => c.count), 'counts').toEqual([1350, 1200]);
  });
});

describe('what sources report', () => {
  const answerOf = (q: string) => read<LookupAnswer>('/api/lookup', 'main', post({ q }));
  const about = (reports: MapAnswer['reports']) => reports.map((r) => [r.entity, r.entityId, r.field, r.source, r.value]);
  beforeEach(() => sql('UPDATE vendor SET support_contact = ? WHERE id = ?', '555-0100', 'parentco'));
  test('is in the map and the lookup for every field that lists show, with the newest of each source', async () => {
    await observe('connection', 'docs-reader', 'accessLevel', 'admin');
    await observe('connection', 'docs-reader', 'accessLevel', 'sign-in', 'other-pull');
    await observe('connection', 'docs-reader', 'dataTypes', '["documents","notes"]');
    await observe('connection', 'docs-reader', 'turnOff', 'Delete the app.');
    await observe('vendor', 'parentco', 'supportContact', '555-0199');
    const found = [
      ['connection', 'docs-reader', 'accessLevel', 'demo-pull', 'admin'], ['connection', 'docs-reader', 'accessLevel', 'other-pull', 'sign-in'], ['connection', 'docs-reader', 'dataTypes', 'demo-pull', ['documents', 'notes']],
      ['connection', 'docs-reader', 'turnOff', 'demo-pull', 'Delete the app.'], ['vendor', 'parentco', 'supportContact', 'demo-pull', '555-0199'],
    ];
    expect(about((await read<MapAnswer>('/api/map')).reports), 'map').toEqual(found);
    expect(about((await answerOf('parentco')).reports), 'lookup').toEqual(found);
  });
  test('the lookup leaves out what agrees and what is about other records; the map has it, because a page can have a newer record', async () => {
    await observe('connection', 'docs-reader', 'accessLevel', 'read');
    await observe('connection', 'mail-read', 'status', 'disabled');
    expect(about((await answerOf('parentco')).reports)).toEqual([]);
    expect(about((await read<MapAnswer>('/api/map')).reports)).toEqual([['connection', 'docs-reader', 'accessLevel', 'demo-pull', 'read'], ['connection', 'mail-read', 'status', 'demo-pull', 'disabled']]);
  });
  test('is about vendors in archived matches too, and about contracts in the map', async () => {
    await sql("UPDATE vendor SET archived = 1, support_contact = NULL WHERE id = 'level-read'");
    await sql("UPDATE connection SET archived = 1 WHERE id = 'mail-read'");
    await observe('vendor', 'level-read', 'supportContact', '555-0199');
    await observe('connection', 'mail-read', 'status', 'disabled');
    await observe('vendor_use', PARENT_USE, 'status', 'canceled');
    expect(about((await answerOf('level read')).reports)).toEqual([['vendor', 'level-read', 'supportContact', 'demo-pull', '555-0199']]);
    expect(about((await read<MapAnswer>('/api/map')).reports).map(([entity, id]) => [entity, id]), 'current').toEqual([['connection', 'docs-reader'], ['vendor_use', PARENT_USE]]);
    expect(about((await read<MapAnswer>('/api/archived')).reports).map(([entity, id]) => [entity, id]), 'archived').toEqual([['vendor', 'level-read'], ['connection', 'mail-read']]);
  });
  test('nothing sensitive is among it, whatever a source sent', async () => {
    await observe('connection', 'docs-reader', 'credentialLocation', 'LOCATION-MARKER');
    await observe('connection', 'docs-reader', 'madeUpField', 'LOCATION-MARKER');
    await observe('credential', 'docs-reader', 'title', 'TITLE-MARKER');
    await observe('vendor', 'parentco', 'title', 'TITLE-MARKER');
    for (const answer of [await read<MapAnswer>('/api/map'), await read<MapAnswer>('/api/archived'), await answerOf('parentco')]) {
      for (const marker of MARKERS) expect(JSON.stringify(answer), marker).not.toContain(marker);
      expect(answer.reports.length).toBeLessThanOrEqual(1);
    }
    expect(await events(), 'nothing to record').toEqual([]);
  });
  test('a higher level that a source reports puts a connection first, a lower one moves nothing', async () => {
    await observe('connection', 'docs-reader', 'accessLevel', 'admin');
    await observe('connection', 'awkward-desk', 'accessLevel', 'sign-in');
    const [hit] = (await answerOf('parentco')).hits;
    expect(ids(hit!.connections).at(-1), 'the one with write access comes last').toBe('old-desk');
    expect(hit!.connections.find((c) => c.id === 'docs-reader')!.accessLevel, 'as recorded').toBe('read');
  });
  test('a disabled connection that a source reports as enabled may work', async () => {
    await sql("UPDATE connection SET status = 'disabled' WHERE id = 'mail-read'");
    expect((await answerOf('level read')).hits[0]!.vendorTies.connections).toBe('disabled');
    await observe('connection', 'mail-read', 'status', 'enabled');
    expect((await answerOf('level read')).hits[0]!.vendorTies.connections).toBe('yes');
  });
});

describe('/api/lookup', () => {
  test('a parent company includes its systems and disabled connections', async () => {
    const [hit, ...others] = await lookup('PARENTCO');
    expect(others).toEqual([]);
    expect(hit!.title).toBe('ParentCo');
    expect(hit!.end).toEqual({ entity: 'vendor', id: 'parentco', archived: 0 });
    expect(ids(hit!.connections)).toEqual(['awkward-desk', 'old-desk', 'docs-reader']); // admin, write, read
    expect(hit!.connections[1]!.status).toBe('disabled');
    expect(Object.keys(hit!.connections[0]!).sort()).toEqual([...CLASSES.connection.ordinary].sort());
  });
  test('a vendor is found by ID too, and has connections that are its own but end elsewhere', async () => {
    await sql(`INSERT INTO connection (id, org_id, vendor_id, name, from_system_id, to_vendor_id, flow, data_types, access_level, status)
      VALUES ('go-between', 'example-org', 'awkward', 'Go-between', 'mail', 'level-read', 'both', '[]', 'read', 'enabled')`);
    const hits = await lookup('AWKWARD');
    expect(hits.map((h) => [h.end.id, ids(h.connections)])).toEqual([['awkward', ['awkward-desk', 'go-between']]]);
  });
  test('a system is listed on its own only if no matching vendor covers it', async () => {
    expect((await lookup('desk')).map((h) => [h.title, h.end, ids(h.connections)]), 'desk').toEqual([['Desk', { entity: 'system', id: 'desk', archived: 0 }, ['awkward-desk', 'old-desk']]]);
    expect((await lookup('c')).map((h) => h.title), 'c is in ParentCo and Docs').toEqual(['ParentCo']);
    const titles = (await lookup('a')).map((h) => h.title);
    expect(titles, 'a is in ParentCo').toContain('ParentCo');
    expect(titles.at(-1), 'a is in Mail, which has no vendor').toBe('Mail');
  });
  test('a vendor names its own systems that match too, archived ones marked, and lists each connection once', async () => {
    await sql("UPDATE system SET name = 'ParentCo Desk' WHERE id = 'desk'");
    await sql("UPDATE system SET name = 'ParentCo Docs', archived = 1 WHERE id = 'docs'");
    const hits = await lookup('parentco');
    expect(hits.map((h) => h.end.id), 'the systems are not hits of their own').toEqual(['parentco']);
    expect(hits[0]!.matchingSystems).toEqual([{ id: 'desk', name: 'ParentCo Desk', archived: 0 }, { id: 'docs', name: 'ParentCo Docs', archived: 1 }]);
    expect(ids(hits[0]!.connections)).toEqual(['awkward-desk', 'old-desk', 'docs-reader']);
    expect((await lookup('parentco d'))[0]!.end, 'only the systems match').toEqual({ entity: 'system', id: 'desk', archived: 0 });
    await sql("INSERT INTO system (id, name, vendor_id) VALUES ('other', 'ParentCo Other', 'level-read')");
    expect((await lookup('parentco')).map((h) => [h.end.id, h.matchingSystems.map((s) => s.id)]), 'a system of another vendor').toEqual([['parentco', ['desk', 'docs']], ['other', []]]);
  });
  test('only the systems that match are named', async () => {
    expect((await lookup('parentco'))[0]!.matchingSystems, 'none').toEqual([]);
    expect((await lookup('c'))[0]!.matchingSystems.map((s) => s.id), 'one of two').toEqual(['docs']);
  });
  test('a system is found by ID too', async () => {
    await sql("INSERT INTO system (id, name) VALUES ('sys-77', 'Phones')");
    await sql("INSERT INTO system (id, name, vendor_id) VALUES ('parentco-88', 'Wiki', 'parentco')");
    expect((await lookup('SYS-77')).map((h) => [h.title, h.end])).toEqual([['Phones', { entity: 'system', id: 'sys-77', archived: 0 }]]);
    expect((await lookup('parentco'))[0]!.matchingSystems, 'under its vendor').toEqual([{ id: 'parentco-88', name: 'Wiki', archived: 0 }]);
    await sql("UPDATE system SET archived = 1 WHERE id = 'sys-77'");
    expect((await read<LookupAnswer>('/api/lookup', 'main', post({ q: 'sys-77' }))).archived.map((h) => h.end.id), 'archived').toEqual(['sys-77']);
  });
  test('connections are sorted by access level, highest first, then by name', async () => {
    await sql("UPDATE connection SET name = 'Z first', access_level = 'admin' WHERE id = 'mail-sign-in'");
    await sql("UPDATE connection SET name = 'A second', access_level = 'admin' WHERE id = 'mail-user-read'");
    const [mail] = await lookup('mail');
    expect(mail!.connections.map((c) => c.name)).toEqual([
      'A second', 'Level admin to Mail', 'Z first', 'Level write to Mail', 'Level unknown to Mail', 'Level user-write to Mail', 'Level read to Mail',
    ]);
  });
  test('connections with the same access level and name are sorted by ID', async () => {
    const ids3 = ['same-b', 'same-c', 'same-a'];
    for (const id of ids3) await sql(`INSERT INTO connection (id, org_id, vendor_id, name, from_vendor_id, to_system_id, flow, data_types, access_level, status)
      VALUES (?, 'example-org', 'level-read', 'Same', 'level-read', 'mail', 'both', '[]', 'admin', 'enabled')`, id);
    expect(ids((await lookup('level read'))[0]!.connections)).toEqual(['same-a', 'same-b', 'same-c', 'mail-read']);
  });
  test.each(['%', '_', "' OR 1=1 --", '\0', '\ud800', '\\', '*'])('%j is plain text', async (q) => expect(await lookup(q)).toEqual([]));
  test.each(['', '   ', '\n', '\u0301', ' \u0301\u0308 '])('an empty search returns nothing: %j', async (q) => expect(await lookup(q)).toEqual([]));
  test('spaces around the search do not count', async () => expect((await lookup('  parentco ')).map((h) => h.title)).toEqual(['ParentCo']));
  test('accents and case do not count, in the name or in the search', async () => {
    await sql("INSERT INTO vendor (id, name, category) VALUES ('accent', 'Éclair Østers', 'Software'), ('plain', 'Ecole', 'Software')");
    for (const q of ['éclair', 'ÉCLAIR', 'e\u0301clair', 'E\u0301CLAIR', 'eclair', 'ECLAIR', 'èclair', 'østers', 'ØSTERS']) expect((await lookup(q)).map((h) => h.end.id), q).toEqual(['accent']);
    for (const q of ['École', 'ecole', 'e\u0301cole']) expect((await lookup(q)).map((h) => h.end.id), q).toEqual(['plain']);
  });
  test.each([
    ['a letter that has one character only in lower case', 'J\u030Cam', '\u01F0am'], ['a final sigma', 'ΟΔΟΣΑ', 'ΟΔΟΣ'], ['a final sigma in the name', 'ΟΔΟΣ', 'οδοσ'],
    ['a curly apostrophe in the search', "O'Brien Two", 'O’Brien Two'], ['a curly apostrophe in the name', 'O’Brien Two', "o'brien two"], ['an opening quote', "O'Brien Two", 'O‘Brien Two'],
    ['several spaces in the name', 'Two \u00a0 Words', 'two words'], ['several spaces in the search', 'Two Words', 'two \t\n words'],
  ])('%s matches', async (_, name, q) => {
    await sql("INSERT INTO vendor (id, name, category) VALUES ('folded', ?, 'Software')", name);
    expect((await lookup(q)).map((h) => [h.end.id, h.title])).toEqual([['folded', name]]);
  });
  test('a hit says how many archived connections it has, and whether it is archived itself', async () => {
    const summary = async (q: string) => (await lookup(q)).map((h) => [h.end.id, h.end.archived, ids(h.connections), h.archivedConnections]);
    await sql("INSERT INTO vendor (id, name, category) VALUES ('never', 'Never connected', 'Software')");
    await sql("UPDATE connection SET archived = 1 WHERE id IN ('mail-read', 'old-desk')");
    expect(await summary('level read'), 'its only connection is archived').toEqual([['level-read', 0, [], 1]]);
    expect(await summary('never'), 'never had one').toEqual([['never', 0, [], 0]]);
    expect(await summary('desk'), 'a system with one of each').toEqual([['desk', 0, ['awkward-desk'], 1]]);
    await sql("UPDATE vendor SET archived = 1 WHERE id = 'awkward'");
    expect(await summary('awkward'), 'archived, still in use').toEqual([['awkward', 1, ['awkward-desk'], 0]]);
  });
  test('archived connections are left out, and so is an archived vendor or system that has no others', async () => {
    await sql("UPDATE connection SET archived = 1 WHERE id = 'old-desk'");
    expect(ids((await lookup('parentco'))[0]!.connections), 'connection').toEqual(['awkward-desk', 'docs-reader']);
    await sql("UPDATE vendor SET archived = 1 WHERE id = 'level-read'");
    await sql("UPDATE connection SET archived = 1 WHERE id = 'mail-read'");
    expect(await lookup('level read'), 'vendor').toEqual([]);
    await sql("UPDATE connection SET archived = 1");
    await sql("UPDATE system SET archived = 1 WHERE id = 'mail'");
    expect(await lookup('mail'), 'system').toEqual([]);
    expect((await lookup('parentco')).map((h) => h.connections), 'a vendor in use, without connections').toEqual([[]]);
  });
  test('an archived vendor or system without connections is named apart, so that nobody reads the answer as "no match"', async () => {
    const archived = async (q: string) => (await read<LookupAnswer>('/api/lookup', 'main', post({ q }))).archived;
    expect(await archived('level read'), 'in use').toEqual([]);
    expect(await archived(''), 'an empty search').toEqual([]);
    await sql("UPDATE connection SET archived = 1 WHERE id IN ('mail-read', 'docs-reader')");
    await sql("UPDATE vendor SET archived = 1 WHERE id = 'level-read'");
    await sql("UPDATE system SET archived = 1, name = 'Level read docs' WHERE id = 'docs'");
    expect(await archived('LEVEL READ')).toEqual([
      { title: 'Level read', end: { entity: 'vendor', id: 'level-read', archived: 1 }, archivedConnections: 1, vendor: expect.objectContaining({ id: 'level-read' }), vendorTies: { connections: 'no', hasSystem: false, hasContract: true, hasData: false, isDisputed: false, isComplete: true } },
      { title: 'Level read docs', end: { entity: 'system', id: 'docs', archived: 1 }, archivedConnections: 1, vendor: expect.objectContaining({ id: 'parentco' }), vendorTies: { connections: 'yes', hasSystem: true, hasContract: true, hasData: true, isDisputed: false, isComplete: true } },
    ]);
    expect(await archived('parentco'), 'another name').toEqual([]);
    await sql("UPDATE connection SET archived = 0 WHERE id = 'mail-read'");
    expect((await archived('level read')).map((h) => h.end.id), 'a hit is not repeated').toEqual(['docs']);
  });
  test('an archived vendor or system that a connection still uses is found', async () => {
    await sql("UPDATE vendor SET archived = 1 WHERE id = 'parentco'");
    await sql("UPDATE system SET archived = 1 WHERE id = 'desk'");
    expect((await lookup('parentco')).map((h) => ids(h.connections)), 'vendor').toEqual([['awkward-desk', 'old-desk', 'docs-reader']]);
    expect((await lookup('desk')).map((h) => ids(h.connections)), 'system').toEqual([['awkward-desk', 'old-desk']]);
  });
  test('a system can have more connections than D1 allows parameters', async () => {
    await resetDatabase();
    await env.DB.batch(toSql(manyEnds(150), run).map((statement) => env.DB.prepare(statement)));
    const hits = await lookup('hub');
    expect(hits).toHaveLength(1);
    expect(hits[0]!.connections).toHaveLength(150);
    expect((await read<MapAnswer>('/api/map')).connections, 'map').toHaveLength(150);
  });

  test.each<[string, unknown]>([
    ['nothing', ''], ['broken JSON', '{"q":"SEARCH-MARKER'], ['null', 'null'], ['a list', []], ['text', '"SEARCH-MARKER"'], ['no q', {}], ['a number', { q: 1 }],
    ['null as q', { q: null }], ['another key', { q: 'SEARCH-MARKER', other: 1 }], ['201 characters', { q: `SEARCH-MARKER${'x'.repeat(188)}` }],
  ])('%s: 400, and the input is not repeated', async (_, body) => {
    const response = await call('/api/lookup', 'main', post(body));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'Send the text to search for as q, with at most 200 characters.' });
    expect(JSON.stringify(logs)).not.toContain('MARKER');
  });
  test('200 characters are allowed', async () => expect(await lookup('x'.repeat(200))).toEqual([]));
  test('the search text is not logged', async () => {
    await lookup('parentco');
    expect(logs).toEqual([['log', { route: '/api/lookup', method: 'POST', status: 200, requestId: expect.any(String) }]]);
  });
});

describe('addresses that are not a record', () => {
  const bad = [
    'nope/parentco', 'org/example-org', 'access_event/1', 'constructor/x', '__proto__/x', 'toString/x', 'Vendor/parentco',
    'vendor/nope', 'connection/parentco', 'vendor/PARENTCO', 'vendor/a%20b', 'vendor/%20parentco', 'vendor/parentco%00', 'vendor/a%2Fb', "vendor/'%20OR%201=1%20--",
    'vendor/%zz', 'vendor/%E0%A4', `vendor/${'x'.repeat(5000)}`, 'vendor', 'vendor/', 'vendor/parentco/x', '',
  ];
  test.each(['record', 'history'])('/api/%s: 404 with fixed text', async (route) => {
    // A credential's history can be read, with its values hidden. The credential itself comes only from /api/sensitive.
    const paths = [...bad, route === 'record' ? 'credential/awkward-desk:1' : 'credential/nope'];
    for (const path of paths) {
      const response = await call(`/api/${route}/${path}`, 'main');
      expect(response.status, path).toBe(404);
      expect(await response.json(), path).toEqual({ error: 'Not found.' });
    }
    expect(logs).toHaveLength(paths.length);
    for (const word of ['parentco', 'awkward', 'nope', 'xxx', 'OR 1']) expect(JSON.stringify(logs), word).not.toContain(word);
  });
  test('an ID with the wrong form never reaches the database', async () => {
    const DB = { prepare: vi.fn(), batch: vi.fn() };
    for (const [path, init] of [['record/vendor/a%20b'], ['history/vendor/a%2Fb'], ['sensitive', post({ entity: 'connection', id: 'a b' })]] as [string, RequestInit?][]) {
      expect((await send(`/api/${path}`, access(person()), init, { DB: DB as unknown as D1Database })).status, path).toBe(404);
    }
    expect(DB.prepare).not.toHaveBeenCalled();
  });
  test.each([
    ['/api/map', 'POST', 'GET, HEAD'], ['/api/archived', 'POST', 'GET, HEAD'], ['/api/record/vendor/parentco', 'POST', 'GET, HEAD'], ['/api/history/vendor/parentco', 'DELETE', 'GET, HEAD'],
    ['/api/sensitive', 'GET', 'POST'], ['/api/sensitive', 'HEAD', 'POST'], ['/api/sensitive', 'PUT', 'POST'], ['/api/lookup', 'GET', 'POST'], ['/api/lookup', 'PUT', 'POST'],
  ])('%s with %s: 405', async (path, method, allow) => {
    const response = await call(path, 'main', method === 'GET' || method === 'HEAD' ? { method } : { ...post({}), method });
    expect(response.status).toBe(405);
    expect(response.headers.get('allow')).toBe(allow);
    expect(await response.text()).toBe(method === 'HEAD' ? '' : JSON.stringify({ error: 'This address does not accept that method.' }));
    expect(await events()).toEqual([]);
  });
  test('a database error shows and logs no SQL, name or ID', async () => {
    await env.DB.exec('DROP VIEW latest_observation');
    const response = await call('/api/record/vendor/parentco', 'main');
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: 'Something went wrong.', requestId: expect.any(String) });
    expect(logs).toEqual([['error', { route: '/api/record/:entity/:id', method: 'GET', status: 500, requestId: expect.any(String), error: 'Error' }]]);
  });
});
