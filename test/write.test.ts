import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { AppendResult, ChangeRequest, ChangeResult, HistoryAnswer, Invalid, MapAnswer, SensitiveAnswer } from '../src/shared/api.ts';
import { backupQueries, backupToSql, snake, toBackup } from '../src/shared/inventory.ts';
import { CLASSES, ENTITIES, type Entity, HIDDEN, columns } from '../src/shared/model.ts';
import { PARENTS } from '../src/server/write.ts';
import { type As, ORIGIN, access, call, person, send } from './call.ts';
import { resetDatabase } from './database.ts';
import { rows, seed } from './fixture.ts';

const NOW = '2026-02-03T04:05:06.000Z';
type Record_ = Record<string, unknown>;

/** Every console call. */
let logs: unknown[][];
beforeEach(async () => {
  logs = [];
  for (const level of ['log', 'info', 'debug', 'warn', 'error'] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void logs.push([level, ...args]));
  }
  await resetDatabase();
  await seed(env.DB);
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(NOW) });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const query = async (text: string, ...values: unknown[]) => (await env.DB.prepare(text).bind(...values).all<Record_>()).results;
const stored = async (entity: Entity, id: string) => (await query(`SELECT * FROM ${entity} WHERE id = ?`, id))[0];
const sets = (entity: Entity, id: string, after = 1) => query('SELECT version, action, actor, kind, reason, at FROM change_set WHERE entity = ? AND entity_id = ? AND version > ? ORDER BY version', entity, id, after);
const changedFields = async (entity: Entity, id: string, version: number) => Object.fromEntries(
  (await query('SELECT field, old, new FROM change_field WHERE entity = ? AND entity_id = ? AND version = ?', entity, id, version)).map((f) => [f.field, [f.old, f.new]])) as Record<string, unknown[]>;
const events = () => query('SELECT at, actor, method, action, entity, entity_id FROM access_event ORDER BY id');
/** Every table that a person can edit, and the history. */
const everything = async () => (await env.DB.batch<Record_>([...ENTITIES, 'org', 'change_set', 'change_field', 'data_count', 'observation'].map((table) =>
  env.DB.prepare(`SELECT * FROM ${table}`)))).map((r) => r.results);

const init = (body: unknown): RequestInit => ({
  method: 'POST', headers: { 'content-type': 'application/json', origin: ORIGIN }, body: typeof body === 'string' ? body : JSON.stringify(body),
});
const STATUS = { invalid: 400, 'not-found': 404, conflict: 409 };
/** Reads an answer, and checks that its status fits it. */
const answer = async <T extends ChangeResult | AppendResult>(response: Response): Promise<T> => {
  const result = await response.json<T>();
  expect(response.status, `status of ${JSON.stringify(result)}`).toBe(result.ok ? 200 : STATUS[result.error]);
  return result;
};
const change = async (request: Partial<Record<keyof ChangeRequest, unknown>>, as: As = 'main') =>
  answer<ChangeResult>(await call('/api/changes', as, init(request)));
const edit = (patch: Record_, o: { entity?: Entity; id?: string; version?: number; reason?: string; as?: As } = {}) => {
  const { entity = 'connection', id = 'awkward-desk', version = 1, reason, as } = o;
  return change({ entity, id, version, patch, ...(reason !== undefined && { reason }) }, as);
};
const create = (entity: Entity, patch: Record_, o: { reason?: string; as?: As } = {}) => change({ entity, id: null, version: null, patch, ...(o.reason && { reason: o.reason }) }, o.as);
const created = async (entity: Entity, patch: Record_): Promise<string> => {
  const result = await create(entity, patch);
  if (!result.ok) throw new Error(JSON.stringify(result));
  return result.id;
};
const archive = (entity: Entity, id: string, version = 1, archived = true) => edit({ archived }, { entity, id, version });
const invalid = (...errors: [field: string, message: string][]): Invalid => ({ ok: false, error: 'invalid', errors: errors.map(([field, message]) => ({ field, message })) });
const count = async (body: unknown, as: As = 'main') => answer<AppendResult>(await call('/api/counts', as, init(body)));
const observe = async (items: unknown, o: { as?: As; source?: unknown; observedAt?: unknown } = {}) =>
  answer<AppendResult>(await call('/api/observations', o.as ?? 'agent', init({ source: 'demo-pull', observedAt: '2026-02-03T00:00:00Z', ...o, as: undefined, items })));
const item = (o: Record_ = {}) => ({ entity: 'connection', entityId: 'docs-reader', field: 'owner', value: 'Alex Example', ...o });
const COUNT = { dataItemId: 'desk-tickets', count: 7, countedOn: '2026-02-01', source: 'Counted by hand' };

/** A database that runs `other` once, right before the first batch: after a request's checks and before its write. */
const withRace = (other: () => Promise<unknown>): Partial<Env> => {
  let started = false;
  return { DB: {
    prepare: (text: string) => env.DB.prepare(text),
    batch: async (statements: D1PreparedStatement[]) => {
      if (!started) {
        started = true;
        await other();
      }
      return env.DB.batch(statements);
    },
  } as unknown as D1Database };
};
const raced = async (request: Record_, other: () => Promise<unknown>) =>
  answer<ChangeResult>(await send('/api/changes', access(person()), init(request), withRace(other)));

/** Makes a backup, restores it into an empty database, and compares the two. */
const restores = async (label: string) => {
  const backup = async () => toBackup((await env.DB.batch<Record_>(backupQueries.map((text) => env.DB.prepare(text)))).map((r) => r.results));
  const before = await backup();
  const statements = backupToSql(before);
  await resetDatabase();
  await env.DB.batch(statements.map((text) => env.DB.prepare(text)));
  expect(await backup(), `restored after ${label}`).toEqual(before);
};

const NO_FIELD = 'This field cannot be set here.';
const SECRET = 'This looks like a password, key or token. Keep it in your password manager.';
const NEW_CONNECTION = { orgId: 'example-org', vendorId: 'awkward', name: 'Awkward to Mail', fromVendorId: 'awkward', toSystemId: 'mail', flow: 'forward', dataTypes: ['tickets'], accessLevel: 'read', status: 'enabled' };
const LINK = `https://start.1password.com/open/i?a=${'a'.repeat(26)}&v=${'a'.repeat(26)}&i=${'d'.repeat(26)}&h=example.1password.com`;

describe('an edit', () => {
  test('an edit changes the record, raises its version, and records who, why and both values', async () => {
    const before = await stored('connection', 'awkward-desk');
    const patch = { owner: ' Blair Example ', dataTypes: ['tickets', 'notes "x"'], priority: 3, finding: '' };
    expect(await edit(patch, { reason: ' Asked the owner ' })).toEqual({ ok: true, id: 'awkward-desk', version: 2 });
    expect(await stored('connection', 'awkward-desk'), 'record').toEqual({ ...before, owner: 'Blair Example', data_types: '["tickets","notes \\"x\\""]', priority: 3, finding: null, version: 2 });
    expect(await sets('connection', 'awkward-desk'), 'who, when and why').toEqual([{ version: 2, action: 'edit', actor: 'a@example.com', kind: 'person', reason: 'Asked the owner', at: NOW }]);
    expect(await changedFields('connection', 'awkward-desk', 2), 'both values').toEqual({
      owner: [null, 'Blair Example'], dataTypes: ['["tickets","contacts; and \\"notes\\""]', '["tickets","notes \\"x\\""]'], priority: ['1', '3'], finding: ['FINDING-MARKER', null],
    });
    const { changes } = await (await call('/api/history/connection/awkward-desk', 'main')).json<HistoryAnswer>();
    expect(changes[0]!.fields.find((f) => f.field === 'dataTypes'), 'as the app reads it').toEqual({ field: 'dataTypes', old: ['tickets', 'contacts; and "notes"'], new: ['tickets', 'notes "x"'] });
  });
  test('only the fields that differ are recorded, and no other record changes', async () => {
    const others = () => query("SELECT * FROM connection WHERE id <> 'docs-reader'");
    const before = await others();
    await edit({ name: 'New name', accessLevel: 'read', status: 'enabled' }, { id: 'docs-reader' });
    expect(await changedFields('connection', 'docs-reader', 2)).toEqual({ name: [rows.connection.find((c) => c.id === 'docs-reader')!.name, 'New name'] });
    expect(await others()).toEqual(before);
  });
  test('the backup sign-in is recorded as its own person', async () => {
    await edit({ owner: 'x' }, { as: 'backup' });
    expect((await sets('connection', 'awkward-desk'))[0]).toMatchObject({ actor: 'owner@example.com', kind: 'person' });
  });
  test('the agent\'s edit is marked agent and needs a reason', async () => {
    const needed = invalid(['reason', 'Say why you are making this change.']);
    for (const reason of [undefined, '', '  ']) expect(await edit({ owner: 'x' }, { as: 'agent', reason }), `edit, ${JSON.stringify(reason)}`).toEqual(needed);
    expect(await edit({ archived: true }, { as: 'agent' }), 'archive').toEqual(needed);
    expect(await create('vendor', { name: 'X', category: 'Y' }, { as: 'agent' }), 'create').toEqual(needed);
    expect(await sets('connection', 'awkward-desk'), 'nothing recorded').toEqual([]);
    expect(await edit({ owner: 'x' }, { as: 'agent', reason: 'Settings page' })).toMatchObject({ ok: true, version: 2 });
    expect(await sets('connection', 'awkward-desk')).toEqual([{ version: 2, action: 'edit', actor: 'agent', kind: 'agent', reason: 'Settings page', at: NOW }]);
  });
  test('setting a field to what it already is records nothing', async () => {
    const before = await everything();
    const same: [string, Entity, string, Record_][] = [
      ['text', 'connection', 'awkward-desk', { name: rows.connection[0]!.name }], ['a list', 'connection', 'awkward-desk', { flags: ['over-privileged', 'unused'] }],
      ['null', 'connection', 'awkward-desk', { owner: null }], ['blank for null', 'connection', 'awkward-desk', { owner: ' ' }],
      ['text that was recorded as empty', 'vendor_use', 'example-org:awkward', { owner: '' }], ['archived', 'connection', 'awkward-desk', { archived: false }],
    ];
    for (const [label, entity, id, patch] of same) expect(await edit(patch, { entity, id, reason: 'Checked' }), label).toEqual({ ok: true, id, version: 1 });
    expect(await everything()).toEqual(before);
    expect(await events(), 'no access event either').toEqual([]);
  });
  test('text stored with spaces around it can be sent back as it is', async () => {
    await env.DB.exec("UPDATE connection SET turn_off = ' Ask ' WHERE id = 'awkward-desk'");
    expect(await edit({ turnOff: ' Ask ' })).toMatchObject({ ok: true, version: 1 });
  });
  test('text recorded as empty can be changed to not recorded', async () => {
    expect(await edit({ owner: null }, { entity: 'vendor_use', id: 'example-org:awkward' })).toMatchObject({ ok: true, version: 2 });
    expect(await changedFields('vendor_use', 'example-org:awkward', 2)).toEqual({ owner: ['', null] });
  });
  test('using a source\'s value is an ordinary edit', async () => {
    expect(await edit({ accessLevel: 'write' }, { id: 'docs-reader', reason: 'Used the value from demo-pull' })).toMatchObject({ ok: true, version: 2 });
    expect(await sets('connection', 'docs-reader')).toEqual([{ version: 2, action: 'edit', actor: 'a@example.com', kind: 'person', reason: 'Used the value from demo-pull', at: NOW }]);
    expect(await changedFields('connection', 'docs-reader', 2)).toEqual({ accessLevel: ['read', 'write'] });
  });
  test('an unknown record is not found', async () => {
    for (const id of ['nope', 'a b', '', "' OR 1=1 --", 'x'.repeat(5000)]) expect(await edit({ owner: 'x' }, { id }), id.slice(0, 20)).toEqual({ ok: false, error: 'not-found' });
    expect(await edit({ name: 'x' }, { entity: 'system', id: 'parentco' }), 'the ID of another entity').toEqual({ ok: false, error: 'not-found' });
  });
});

describe('a conflict', () => {
  test('a stale edit is refused, names what changed, and records nothing', async () => {
    await edit({ owner: 'Blair Example', dataTypes: ['documents'], credentialLocation: 'LOCATION-MARKER-2', notes: undefined }, { reason: 'First' });
    const before = await everything();
    const stale = { owner: 'Casey Example', dataTypes: ['tickets'], credentialLocation: 'elsewhere', finding: 'FINDING-MARKER' };
    const result = await edit(stale);
    expect(result).toEqual({ ok: false, error: 'conflict', version: 2, changed: [
      { field: 'dataTypes', theirs: ['documents'] }, { field: 'owner', theirs: 'Blair Example' }, { field: 'credentialLocation', theirs: '(hidden)' },
    ] });
    expect(await everything()).toEqual(before);
  });
  test('a record that was archived shows true', async () => {
    await archive('connection', 'docs-reader');
    expect(await edit({ archived: false }, { id: 'docs-reader' })).toEqual({ ok: false, error: 'conflict', version: 2, changed: [{ field: 'archived', theirs: true }] });
  });
  test('two edits at the same moment: exactly one wins', async () => {
    const edits = [{ owner: 'A' }, { finding: 'B' }];
    const results = await Promise.all(edits.map((patch) => edit(patch)));
    expect(results.filter((r) => r.ok), 'winners').toHaveLength(1);
    expect(results.find((r) => !r.ok), 'the other').toMatchObject({ error: 'conflict', version: 2 });
    expect(await sets('connection', 'awkward-desk'), 'history').toHaveLength(1);
    const won = results.findIndex((r) => r.ok);
    expect(await stored('connection', 'awkward-desk'), 'record').toMatchObject({ version: 2, owner: null, finding: 'FINDING-MARKER', ...edits[won] });
    expect(Object.keys(await changedFields('connection', 'awkward-desk', 2)), 'fields').toEqual(Object.keys(edits[won]!));
  });
  test('an edit that another one overtakes after its check is refused whole', async () => {
    const result = await raced({ entity: 'connection', id: 'awkward-desk', version: 1, patch: { owner: 'A', name: 'A' } }, () => edit({ owner: 'B' }));
    expect(result).toEqual({ ok: false, error: 'conflict', version: 2, changed: [{ field: 'name', theirs: rows.connection[0]!.name }, { field: 'owner', theirs: 'B' }] });
    expect(await stored('connection', 'awkward-desk'), 'record').toMatchObject({ version: 2, owner: 'B', name: rows.connection[0]!.name });
    expect(await changedFields('connection', 'awkward-desk', 2), 'fields').toEqual({ owner: [null, 'B'] });
  });
  test('a version that does not exist yet is refused and records nothing', async () => {
    const before = await everything();
    expect(await edit({ owner: 'x' }, { version: 9 })).toEqual({ ok: false, error: 'conflict', version: 1, changed: [{ field: 'owner', theirs: null }] });
    expect(await everything()).toEqual(before);
  });
  test('only a history entry that exists counts as a conflict. Any other database error is a 500', async () => {
    const fails = async (label: string) => {
      const response = await call('/api/changes', 'main', init({ entity: 'connection', id: 'awkward-desk', version: 1, patch: { owner: 'ERROR-MARKER' } }));
      expect(response.status, label).toBe(500);
      expect(await response.json(), label).toEqual({ error: 'Something went wrong.', requestId: expect.any(String) });
      expect(await stored('connection', 'awkward-desk'), label).toMatchObject({ version: 1, owner: null });
      expect(await sets('connection', 'awkward-desk'), label).toEqual([]);
    };
    await env.DB.prepare("CREATE TRIGGER other BEFORE INSERT ON change_field BEGIN SELECT RAISE(ABORT, 'append-only'); END").run();
    await fails('a trigger with other text');
    await env.DB.exec('DROP TABLE change_field');
    await fails('a missing table');
    expect(JSON.stringify(logs)).not.toContain('MARKER');
  });
  test('a history entry that exists for the next version is a conflict', async () => {
    await env.DB.exec(`INSERT INTO change_set (entity, entity_id, version, action, actor, kind, at) VALUES ('connection', 'awkward-desk', 2, 'edit', 'x', 'person', '${NOW}')`);
    expect(await edit({ owner: 'x' })).toEqual({ ok: false, error: 'conflict', version: 1, changed: [{ field: 'owner', theirs: null }] });
    expect(await stored('connection', 'awkward-desk')).toMatchObject({ version: 1, owner: null });
  });
});

describe('what a request may hold', () => {
  const base = { entity: 'connection', id: 'awkward-desk', version: 1, patch: { owner: 'x' } };
  const VERSION = 'Send the version that you edited, or null for a new record.';
  test.each<[string, unknown, [string, string][]]>([
    ['nothing', '', [['', 'Send an object with named fields.']]], ['broken JSON', '{"id":"MARKER', [['', 'Send an object with named fields.']]], ['a list', [base], [['', 'Send an object with named fields.']]],
    ['an actor', { ...base, actor: 'MARKER' }, [['unknown field', NO_FIELD]]], ['a kind', { ...base, kind: 'agent' }, [['unknown field', NO_FIELD]]], ['a time', { ...base, at: NOW }, [['unknown field', NO_FIELD]]],
    ['an unknown key', { ...base, 'MARKER_1 ': 1 }, [['unknown field', NO_FIELD]]], ['__proto__', '{"entity":"connection","id":"awkward-desk","version":1,"patch":{"owner":"x"},"__proto__":{"kind":"agent"}}', [['unknown field', NO_FIELD]]],
    ['an unknown entity', { ...base, entity: 'MARKER' }, [['entity', `Choose one of: ${ENTITIES.join(', ')}.`]]], ['a table that is not an entity', { ...base, entity: 'access_event' }, [['entity', `Choose one of: ${ENTITIES.join(', ')}.`]]],
    ['a number as the ID', { ...base, id: 1 }, [['id', 'Send the ID, or null for a new record.']]], ['no ID', { ...base, id: undefined }, [['id', 'Send the ID, or null for a new record.']]],
    ['no version', { ...base, version: undefined }, [['version', VERSION]]], ['text as the version', { ...base, version: '1' }, [['version', VERSION]]], ['version 0', { ...base, version: 0 }, [['version', VERSION]]],
    ['a version without an ID', { ...base, id: null }, [['version', VERSION]]], ['an ID without a version', { ...base, version: null }, [['version', VERSION]]],
    ['no patch', { ...base, patch: undefined }, [['patch', 'Send an object with named fields.']]], ['a list as the patch', { ...base, patch: ['MARKER'] }, [['patch', 'Send an object with named fields.']]],
    ['an empty patch', { ...base, patch: {} }, [['', 'Change at least one field.']]],
    ['an unknown field', { ...base, patch: { nope: 'MARKER' } }, [['unknown field', NO_FIELD]]], ['a column of another entity', { ...base, patch: { contents: 'MARKER' } }, [['unknown field', NO_FIELD]]], ['a field with a strange name', { ...base, patch: { 'MARKER; DROP TABLE': 1 } }, [['unknown field', NO_FIELD]]],
    ['__proto__ in the patch', '{"entity":"connection","id":"awkward-desk","version":1,"patch":{"owner":"x","__proto__":1}}', [['unknown field', NO_FIELD]]],
    ['the version in the patch', { ...base, patch: { version: 5 } }, [['version', NO_FIELD]]], ['the ID in the patch', { ...base, patch: { id: 'x' } }, [['id', NO_FIELD]]],
    ['the organization in the patch', { ...base, patch: { orgId: 'example-org' } }, [['orgId', NO_FIELD]]],
    ['a bad value', { ...base, patch: { accessLevel: 'MARKER', priority: 9 } }, [['accessLevel', 'Choose one of: admin, write, unknown, user-write, read, user-read, sign-in.'], ['priority', 'Enter a whole number from 0 to 3.']]],
    ['a secret', { ...base, patch: { finding: `MARKER ghp_${'a'.repeat(36)}` } }, [['finding', SECRET]]],
    ['a secret in the reason', { ...base, reason: `MARKER ghp_${'a'.repeat(36)}` }, [['reason', SECRET]]],
    ['a share link in the reason', { ...base, reason: 'MARKER https://share.1password.com/s#x' }, [['reason', 'Remove the share link. It opens for anyone who has it.']]],
    ['a null character in the reason', { ...base, reason: 'MARKER\0' }, [['reason', 'Remove the character that cannot be stored, such as a null character or half an emoji.']]],
    ['a long reason', { ...base, reason: 'x'.repeat(1001) }, [['reason', 'Use at most 1,000 characters.']]], ['a number as the reason', { ...base, reason: 1 }, [['reason', 'Enter text.']]],
    ['archived with another field', { ...base, patch: { archived: true, owner: 'x' } }, [['archived', 'Archive or restore a record on its own, without other changes.']]],
    ['archived as a number', { ...base, patch: { archived: 1 } }, [['archived', 'Send true to archive or false to restore.']]],
    ['two vendors at one end', { ...base, patch: { fromSystemId: 'mail' } }, [['fromVendorId', 'Choose one vendor or one system for the "from" end.']]],
    ['no end', { ...base, patch: { toSystemId: null } }, [['toVendorId', 'Choose one vendor or one system for the "to" end.']]],
  ])('%s is refused, not repeated and not recorded', async (_, body, errors) => {
    const before = await everything();
    const response = await call('/api/changes', 'main', init(body));
    const text = await response.text();
    expect(response.status).toBe(400);
    expect(JSON.parse(text)).toEqual(invalid(...errors));
    expect(text + JSON.stringify(logs)).not.toContain('MARKER');
    expect(await everything()).toEqual(before);
  });
  test.each(['hunterTwoPassword', 'AlexSmithSecret', 'password'])('a key such as %s is never repeated, whatever the address', async (key) => {
    const requests: [string, string, unknown][] = [
      ['a change', '/api/changes', { ...base, [key]: 1 }], ['a patch', '/api/changes', { ...base, patch: { [key]: 1 } }], ['a new record', '/api/changes', { entity: 'vendor', id: null, version: null, patch: { name: 'x', category: 'x', [key]: 1 }, reason: 'x' }],
      ['a count', '/api/counts', { ...COUNT, [key]: 1 }], ['observations', '/api/observations', { source: 'demo-pull', observedAt: NOW, items: [item()], [key]: 1 }],
      ['an item', '/api/observations', { source: 'demo-pull', observedAt: NOW, items: [{ ...item(), [key]: 1 }] }], ['the field of an item', '/api/observations', { source: 'demo-pull', observedAt: NOW, items: [item({ field: key })] }],
      ['a search', '/api/lookup', { q: 'x', [key]: 1 }], ['sensitive details', '/api/sensitive', { entity: 'connection', id: 'awkward-desk', [key]: 1 }],
    ];
    for (const [label, path, body] of requests) {
      const response = await call(path, 'agent', init(path === '/api/changes' ? { reason: 'x', ...(body as object) } : body));
      expect(response.status, label).toBe(400);
      expect(await response.text(), label).not.toContain(key);
    }
    expect(JSON.stringify(logs), 'logs').not.toContain(key);
  });
  test('an end can move from a vendor to a system, both sent together', async () => {
    expect(await edit({ fromVendorId: null, fromSystemId: 'mail' })).toMatchObject({ ok: true, version: 2 });
  });
  test('a small change that makes the whole record too large is refused', async () => {
    const long = 'é'.repeat(4000);
    const big = Object.fromEntries(['accessDetail', 'signIn', 'turnOff', 'owner'].map((field) => [field, long]));
    expect(await edit(big), '32,000 bytes').toMatchObject({ ok: true, version: 2 });
    expect(await edit({ source: long }, { version: 2 }), '8,000 more').toEqual(invalid(['', 'Use less text in this record. It can hold 40,000 bytes in all.']));
    expect(await stored('connection', 'awkward-desk')).toMatchObject({ version: 2, source: 'Settings page' });
    await restores('a large record');
  });
  test.each(['/api/changes', '/api/counts', '/api/observations', '/api/lookup', '/api/sensitive'])('%s refuses a body that is too large, before reading all of it', async (path) => {
    const declared = await call(path, 'agent', init(`"${'x'.repeat(512_000)}"`));
    expect(declared.status, 'sent whole').toBe(413);
    expect(await declared.json()).toEqual({ error: 'This request is too large. Send less at once.' });
    let sent = 0;
    const endless = new ReadableStream<Uint8Array>({ pull(controller) { sent += 100_000; controller.enqueue(new Uint8Array(100_000).fill(32)); } });
    const streamed = await call(path, 'agent', { ...init(''), body: endless, duplex: 'half' } as RequestInit);
    expect(streamed.status, 'without a length, never ending').toBe(413);
    expect(sent, 'read').toBeLessThan(2_000_000);
    expect(logs.filter(([level]) => level === 'log')).toEqual([1, 2].map(() => ['log', { route: path, method: 'POST', status: 413, requestId: expect.any(String) }]));
  });
  test('a body of 512,000 bytes is read, and bytes that are not UTF-8 are not JSON', async () => {
    expect(await change(`${' '.repeat(512_000 - 2)}{}` as never), 'the largest').toMatchObject({ error: 'invalid' });
    const bytes = new TextEncoder().encode(JSON.stringify({ ...base, reason: 'xx' }));
    bytes[bytes.lastIndexOf(0x78)] = 0xff;
    const response = await call('/api/changes', 'main', { ...init(''), body: bytes });
    expect(await answer(response)).toEqual(invalid(['', 'Send an object with named fields.']));
  });
  test('a log line has only the route, method, status and request ID', async () => {
    await edit({ owner: 'x' });
    expect(logs.filter(([level]) => level === 'log')).toEqual([['log', { route: '/api/changes', method: 'POST', status: 200, requestId: expect.any(String) }]]);
  });
  test('another website cannot make a person write', async () => {
    const before = await everything();
    for (const path of ['/api/changes', '/api/counts']) {
      const response = await call(path, 'main', { ...init(path === '/api/counts' ? COUNT : base), headers: { 'content-type': 'application/json', origin: 'https://other.example.com' } });
      expect(response.status, path).toBe(403);
    }
    expect(await everything()).toEqual(before);
  });
  test('someone whose sign-in name a backup could not hold cannot write', async () => {
    const before = await everything();
    for (const email of [`ghp_${'a'.repeat(36)}@example.com`, `${'x.'.repeat(160)}x@example.com`]) {
      for (const [path, body] of [['/api/changes', base], ['/api/counts', COUNT]] as const) {
        const response = await send(path, access(person({ email })), init(body), { ADMIN_EMAIL: email });
        expect(await answer(response), path).toEqual(invalid(['', 'Your sign-in email is too long or looks like a key, so it cannot be recorded. Use another account.']));
      }
    }
    expect(await everything()).toEqual(before);
  });
});

describe('a request that is sent again', () => {
  const ID = '11111111-1111-4111-8111-111111111111';
  const OTHER = '22222222-2222-4222-8222-222222222222';
  const USED = invalid(['requestId', 'This request ID cannot be used. Send a new one.']);
  const owner = (value: string, o: Record_ = {}) => ({ entity: 'connection', id: 'awkward-desk', version: 1, patch: { owner: value }, requestId: ID, ...o });
  const ids = async () => (await query('SELECT entity, entity_id, version, request_id FROM change_set WHERE request_id IS NOT NULL')).map((c) => [c.entity, c.entity_id, c.version, c.request_id]);

  test('gives the answer of the first one, and writes nothing', async () => {
    const first = await change(owner('Blair Example'));
    expect(first).toEqual({ ok: true, id: 'awkward-desk', version: 2 });
    expect(await ids(), 'the ID is stored with the change').toEqual([['connection', 'awkward-desk', 2, ID]]);
    const before = await everything();
    expect(await change(owner('Blair Example')), 'again').toEqual(first);
    expect(await change(owner('Blair Example', { requestId: ID.toUpperCase() })), 'the same ID in capitals').toEqual(first);
    expect(await everything()).toEqual(before);
  });
  test('gives that answer also after someone else changed the record', async () => {
    await change(owner('Blair Example'));
    await edit({ owner: 'Casey Example' }, { version: 2, as: 'backup' });
    expect(await change(owner('Blair Example'))).toEqual({ ok: true, id: 'awkward-desk', version: 2 });
    expect(await stored('connection', 'awkward-desk'), 'nothing is undone').toMatchObject({ owner: 'Casey Example', version: 3 });
  });
  test('looks for the ID before anything else', async () => {
    await change(owner('Blair Example'));
    await edit({ owner: 'Casey Example' }, { version: 2 });
    // Without the ID, this would change nothing and give version 3.
    expect(await change(owner('Casey Example', { version: 3 }))).toEqual({ ok: true, id: 'awkward-desk', version: 2 });
  });
  test('without an ID, or with a new one, is a conflict as before', async () => {
    await change(owner('Blair Example'));
    expect(await edit({ owner: 'Blair Example' }), 'no ID').toMatchObject({ error: 'conflict', version: 2 });
    expect(await change(owner('Blair Example', { requestId: OTHER })), 'a new ID').toMatchObject({ error: 'conflict', version: 2 });
  });
  test('a new record of every kind is stored once, sent again or twice together', async () => {
    const [first, second] = [await created('vendor', { name: 'Acorn', category: 'x' }), await created('vendor', { name: 'Hazel', category: 'x' })];
    const patches: { [E in Entity]: [again: Record_, together: Record_] } = {
      vendor: [{ name: 'Birch', category: 'x' }, { name: 'Elm', category: 'x' }],
      vendor_use: [{ orgId: 'example-org', vendorId: first, status: 'paid' }, { orgId: 'example-org', vendorId: second, status: 'paid' }],
      system: [{ name: 'Birch Desk' }, { name: 'Elm Desk' }],
      connection: [NEW_CONNECTION, NEW_CONNECTION],
      data_item: [{ orgId: 'example-org', systemId: 'mail', dataType: 'Notes', sensitivity: 'internal' }, { orgId: 'example-org', systemId: 'mail', dataType: 'Notes', sensitivity: 'internal' }],
      credential: [{ connectionId: 'docs-reader', title: 'TITLE-MARKER', purpose: 'x' }, { connectionId: 'docs-reader', title: 'TITLE-MARKER', purpose: 'x' }],
    };
    for (const entity of ENTITIES) {
      const total = async () => (await query(`SELECT count(*) AS n FROM ${entity}`))[0]!.n as number;
      const before = await total();
      const [again, together] = patches[entity].map((patch) => ({ entity, id: null, version: null, patch, requestId: crypto.randomUUID() }));
      const answered = await change(again!);
      expect(answered, entity).toMatchObject({ ok: true, version: 1 });
      expect(await change(again!), `${entity}, again`).toEqual(answered);
      expect(await total(), `${entity}, records after the repeat`).toBe(before + 1);
      const [one, two] = await Promise.all([change(together!), change(together!)]);
      expect(one, `${entity}, together`).toMatchObject({ ok: true, version: 1 });
      expect(two, `${entity}, the other copy`).toEqual(one);
      expect(await total(), `${entity}, records after two copies`).toBe(before + 2);
    }
  });
  test('two copies at the same moment give one change and the same answer', async () => {
    const answers = await Promise.all([1, 2, 3].map(() => change(owner('Blair Example'))));
    for (const [i, answered] of answers.entries()) expect(answered, `copy ${i + 1}`).toEqual({ ok: true, id: 'awkward-desk', version: 2 });
    expect(await sets('connection', 'awkward-desk')).toHaveLength(1);
  });
  test('a copy that is stored between the checks and the write gives the same answer', async () => {
    expect(await raced(owner('Blair Example'), () => change(owner('Blair Example'))), 'an edit').toEqual({ ok: true, id: 'awkward-desk', version: 2 });
    const vendorId = await created('vendor', { name: 'Acorn', category: 'x' });
    for (const [entity, patch] of [['vendor', { name: 'Birch', category: 'x' }], ['connection', NEW_CONNECTION], ['vendor_use', { orgId: 'example-org', vendorId, status: 'paid' }]] as const) {
      const request = { entity, id: null, version: null, patch, requestId: crypto.randomUUID() };
      let first: unknown;
      const second = await raced(request, async () => { first = await change(request); });
      expect(first, entity).toMatchObject({ ok: true, version: 1 });
      expect(second, `${entity}, the other copy`).toEqual(first);
    }
  });
  test('archiving and restoring too', async () => {
    const to = (archived: boolean, version: number, requestId: string) => ({ entity: 'connection', id: 'docs-reader', version, patch: { archived }, requestId });
    for (const label of ['first', 'again']) expect(await change(to(true, 1, ID)), `archive, ${label}`).toEqual({ ok: true, id: 'docs-reader', version: 2 });
    for (const label of ['first', 'again']) expect(await change(to(false, 2, OTHER)), `restore, ${label}`).toEqual({ ok: true, id: 'docs-reader', version: 3 });
    expect(await change(to(true, 1, ID)), 'the first one, once more').toEqual({ ok: true, id: 'docs-reader', version: 2 });
    expect(await stored('connection', 'docs-reader')).toMatchObject({ archived: 0, version: 3 });
  });
  test('an ID that someone else used is refused, without saying whose it is', async () => {
    await change(owner('Blair Example'));
    const before = await everything();
    for (const as of ['backup', 'agent'] as const) {
      expect(await change(owner('Blair Example', { reason: 'x' }), as), `${as}, the same request`).toEqual(USED);
      expect(await change({ entity: 'vendor', id: null, version: null, patch: { name: 'Birch', category: 'x' }, reason: 'x', requestId: ID }, as), `${as}, a new record`).toEqual(USED);
    }
    expect(await everything()).toEqual(before);
  });
  test('the same, if the other one comes between the checks and the write', async () => {
    const other = () => change({ entity: 'vendor', id: null, version: null, patch: { name: 'Birch', category: 'x' }, requestId: ID }, 'backup');
    expect(await raced(owner('Blair Example'), other), 'an edit').toEqual(USED);
    expect(await stored('connection', 'awkward-desk'), 'nothing is stored').toMatchObject({ version: 1 });
    const again = () => change({ entity: 'vendor', id: null, version: null, patch: { name: 'Elm', category: 'x' }, requestId: OTHER }, 'backup');
    expect(await raced({ entity: 'system', id: null, version: null, patch: { name: 'Elm Desk' }, requestId: OTHER }, again), 'a new record').toEqual(USED);
  });
  test('the answer does not depend on the sensitive value that is sent', async () => {
    const request = (secretRef: unknown) => ({ entity: 'credential', id: 'awkward-desk:1', version: 1, patch: { secretRef }, requestId: ID });
    const first = await change(request('op://v/i/new'));
    expect(first).toMatchObject({ ok: true, version: 2 });
    const before = (await events()).length;
    for (const [label, guess] of [['right', 'op://v/i/new'], ['wrong', 'op://v/i/other'], ['none', null]] as const) expect(await change(request(guess)), label).toEqual(first);
    expect(await events(), 'nothing was learned, so nothing is recorded').toHaveLength(before);
    expect(await change({ ...request('op://v/i/other'), requestId: OTHER }), 'a second change from an old tab').toEqual({ ok: false, error: 'conflict', version: 2, changed: [{ field: 'secretRef', theirs: HIDDEN }] });
  });
  test('a refusal is not stored, so the same ID can be sent once it is allowed', async () => {
    const request = { entity: 'system', id: null, version: null, patch: { name: 'Desk' }, requestId: ID };
    expect(await change(request)).toMatchObject({ error: 'invalid' });
    await edit({ name: 'Old Desk' }, { entity: 'system', id: 'desk' });
    expect(await change(request)).toMatchObject({ ok: true, version: 1 });
  });
  test.each<[string, unknown]>([['a word', 'hunterTwoPassword'], ['empty', ''], ['a number', 7], ['null', null], ['a UUID with more behind it', `${ID}0`]])('an ID that is %s is refused, and not repeated', async (_, requestId) => {
    const result = await change(owner('x', { requestId }));
    expect(result).toEqual(invalid(['requestId', 'Send a UUID.']));
  });
  test('the ID is not in the history, the answers or the logs', async () => {
    const texts = [await (await call('/api/changes', 'main', init(owner('Blair Example')))).text(), await (await call('/api/changes', 'main', init(owner('Blair Example')))).text(),
      await (await call('/api/changes', 'backup', init(owner('Blair Example')))).text(), await (await call('/api/history/connection/awkward-desk', 'main')).text(), JSON.stringify(logs)];
    for (const [i, text] of texts.entries()) expect(text, `text ${i}`).not.toContain(ID);
    expect(Object.keys((JSON.parse(texts[3]!) as HistoryAnswer).changes[0]!).sort(), 'what a change in the history has').toEqual(['action', 'actor', 'at', 'fields', 'kind', 'reason', 'version']);
  });
  test('a restored backup still knows the ID', async () => {
    const first = await change(owner('Blair Example'));
    await restores('a change with a request ID');
    expect(await ids()).toEqual([['connection', 'awkward-desk', 2, ID]]);
    expect(await change(owner('Blair Example')), 'after the restore').toEqual(first);
  });
});

describe('creating a record', () => {
  test('gets a readable ID, version 1 and a history entry with its values', async () => {
    const id = await created('vendor', { name: ' Éclair & Söhne  GmbH ', category: 'Software' });
    expect(id).toMatch(/^eclair-sohne-gmbh-[a-z0-9]{6}$/);
    expect(await stored('vendor', id)).toEqual({ id, name: 'Éclair & Söhne  GmbH', category: 'Software', internal: 'unknown', internal_evidence: null, sold_to_clients: 'unknown', sold_evidence: null, clients_use: 'unknown', clients_use_evidence: null, is_connected: 'unknown', connected_evidence: null, holds_data: 'unknown', holds_evidence: null, can_access: 'unknown', access_evidence: null, if_down: 'unknown', what_stops: null, if_down_evidence: null, top_call: 'points', top_reason: null, website: null, status_pages: '[]', security_page: null, security_contact: null, support_contact: null, no_status_page: null, no_security_page: null, no_security_contact: null, no_support_contact: null, version: 1, archived: 0 });
    expect(await sets('vendor', id, 0)).toEqual([{ version: 1, action: 'create', actor: 'a@example.com', kind: 'person', reason: null, at: NOW }]);
    expect(await changedFields('vendor', id, 1)).toEqual({ name: [null, 'Éclair & Söhne  GmbH'], category: [null, 'Software'], internal: [null, 'unknown'], soldToClients: [null, 'unknown'], clientsUse: [null, 'unknown'], isConnected: [null, 'unknown'], holdsData: [null, 'unknown'], canAccess: [null, 'unknown'], ifDown: [null, 'unknown'], topCall: [null, 'points'], statusPages: [null, '[]'] });
  });
  test('the history of a new record has every value that the record has, also what nobody entered', async () => {
    const connection = await created('connection', NEW_CONNECTION);
    const added: [Entity, string][] = [
      ['connection', connection], ['vendor', await created('vendor', { name: 'Acorn', category: 'Software', internal: 'no', internalEvidence: 'Asked the team' })], ['system', await created('system', { name: 'Acorn Desk' })],
      ['data_item', await created('data_item', { orgId: 'example-org', systemId: 'desk', dataType: 'Notes', sensitivity: 'internal' })],
    ];
    for (const [entity, id] of added) {
      const record = (await stored(entity, id))!;
      const values = columns[entity].filter((field) => !['id', 'version', 'archived'].includes(field) && record[snake(field)] !== null)
        .map((field) => [field, [null, String(record[snake(field)])]]);
      expect(await changedFields(entity, id, 1), entity).toEqual(Object.fromEntries(values));
    }
    expect(await changedFields('connection', connection, 1), 'a connection').toMatchObject({ priority: [null, '0'], flags: [null, '[]'] });
  });
  test('every entity can be created, by the agent too', async () => {
    const ids: Partial<Record<Entity, string>> = {};
    const make = async (entity: Entity, patch: Record_, form: RegExp) => {
      const result = await create(entity, patch, { as: 'agent', reason: 'New' });
      expect(result, entity).toMatchObject({ ok: true, version: 1, id: expect.stringMatching(form) });
      ids[entity] = (result as { id: string }).id;
      expect(await sets(entity, ids[entity]!, 0), entity).toEqual([{ version: 1, action: 'create', actor: 'agent', kind: 'agent', reason: 'New', at: NOW }]);
    };
    await make('vendor', { name: 'Acorn', category: 'Software' }, /^acorn-\w{6}$/);
    await make('vendor_use', { orgId: 'example-org', vendorId: ids.vendor, status: 'paid' }, new RegExp(`^example-org:${ids.vendor}$`));
    await make('system', { name: 'Acorn Desk', vendorId: ids.vendor }, /^acorn-desk-\w{6}$/);
    await make('connection', { ...NEW_CONNECTION, vendorId: ids.vendor, fromVendorId: null, fromSystemId: ids.system }, /^awkward-to-mail-\w{6}$/);
    await make('data_item', { orgId: 'example-org', systemId: ids.system, dataType: 'Tickets', sensitivity: 'internal' }, /^tickets-\w{6}$/);
    await make('credential', { connectionId: ids.connection, title: 'TITLE-MARKER', purpose: 'API key' }, new RegExp(`^${ids.connection}:\\w{6}$`));
    expect(await stored('connection', ids.connection!), 'defaults').toMatchObject({ flags: '[]', priority: 0, data_types: '["tickets"]' });
    await restores('creating every entity');
  });
  test.each([
    ['a name that would look like a key in an ID', 'SK Example Holdings International', /^vendor-\w{6}$/], ['a name without Latin letters', '漢字', /^vendor-\w{6}$/],
    ['a long name', 'Long name '.repeat(20), /^(long-name-){6}\w{6}$/],
  ])('%s still gives an ID that a backup can hold', async (_, name, form) => {
    expect(await created('vendor', { name, category: 'Software' })).toMatch(form);
    await restores(name);
  });
  test('a sensitive title is not in the ID', async () => {
    expect(await created('credential', { vendorUseId: 'example-org:parentco', title: 'TITLE-MARKER', purpose: 'x' })).toMatch(/^example-org:parentco:[a-z0-9]{6}$/);
  });
  test('if the random part is taken, another one is used', async () => {
    let calls = 0;
    vi.spyOn(crypto, 'getRandomValues').mockImplementation((array) => (array as unknown as Uint8Array).fill(++calls <= 2 ? 0 : 1) as never);
    const first = await created('connection', NEW_CONNECTION);
    const second = await created('connection', { ...NEW_CONNECTION, owner: 'Second' });
    expect(second).not.toBe(first);
    expect(await stored('connection', first), 'first').toMatchObject({ version: 1, owner: null });
    expect(await stored('connection', second), 'second').toMatchObject({ version: 1, owner: 'Second' });
    expect(await sets('connection', second, 0)).toHaveLength(1);
  });
  test('a second record for the same vendor and organization is refused', async () => {
    const message = 'This organization already has a record for this vendor. If it is archived, restore it.';
    const use = { orgId: 'example-org', vendorId: 'parentco', status: 'paid' };
    expect(await create('vendor_use', use)).toEqual(invalid(['vendorId', message]));
    const vendorId = await created('vendor', { name: 'Acorn', category: 'Software' });
    const results = await Promise.all([1, 2].map(() => create('vendor_use', { ...use, vendorId })));
    expect(results.filter((r) => r.ok), 'at the same moment').toHaveLength(1);
    expect(results.find((r) => !r.ok), 'the other').toEqual(invalid(['vendorId', message]));
  });
  test('a name that is taken is refused, for a new record and for an edit, and also at the same moment', async () => {
    const taken = (what: string) => invalid(['name', `Another ${what} has this name. It may be archived.`]);
    expect(await create('vendor', { name: 'ParentCo', category: 'x' }), 'vendor').toEqual(taken('vendor'));
    expect(await create('system', { name: 'Desk' }), 'system').toEqual(taken('system'));
    expect(await edit({ name: 'Mail' }, { entity: 'system', id: 'desk' }), 'edit').toEqual(taken('system'));
    const results = await Promise.all([1, 2].map(() => create('system', { name: 'Twin' })));
    expect(results.filter((r) => r.ok), 'at the same moment').toHaveLength(1);
    expect(results.find((r) => !r.ok), 'the other').toEqual(taken('system'));
  });
  test('what is missing or cannot be set is named', async () => {
    expect(await create('vendor', { name: 'X' }), 'missing').toEqual(invalid(['category', 'Enter text.']));
    for (const field of ['id', 'version', 'archived']) expect(await create('vendor', { name: 'X', category: 'Y', [field]: 1 }), field).toEqual(invalid([field, NO_FIELD]));
    expect(await create('data_item', { orgId: 'example-org', dataType: 'x', sensitivity: 'internal' }), 'no parent').toEqual(invalid(['vendorId', 'Choose one vendor or one system.']));
  });
});

describe('parents', () => {
  const missing = (noun: string) => `Choose a ${noun} that exists and is not archived.`;
  test('the list of parents has every foreign key', async () => {
    for (const entity of ENTITIES) {
      const keys = await query(`SELECT "from" AS field, "table" AS parent FROM pragma_foreign_key_list('${entity}')`);
      const listed = Object.entries(PARENTS[entity]).map(([field, parent]) => ({ field: snake(field), parent }));
      const sorted = (list: Record_[]) => list.map((k) => `${k.field} ${k.parent}`).sort();
      expect(sorted(listed), entity).toEqual(sorted(keys));
    }
  });
  test('an ID that no record has is refused, and the field is named', async () => {
    expect(await create('connection', { ...NEW_CONNECTION, orgId: 'nope', vendorId: 'nope', fromVendorId: 'nope', toSystemId: 'nope' })).toEqual(invalid(
      ['orgId', 'Choose an organization that exists.'], ['vendorId', missing('vendor')], ['fromVendorId', missing('vendor')], ['toSystemId', missing('system')]));
    expect(await create('credential', { connectionId: 'nope', title: 'x', purpose: 'x' }), 'credential').toEqual(invalid(['connectionId', missing('connection')]));
    expect(await create('credential', { vendorUseId: 'nope', title: 'x', purpose: 'x' }), 'credential').toEqual(invalid(['vendorUseId', missing('contract')]));
    expect(await edit({ vendorId: 'nope' }, { entity: 'system', id: 'mail' }), 'edit').toEqual(invalid(['vendorId', missing('vendor')]));
  });
  test('nothing can be created under an archived parent or moved to one', async () => {
    await env.DB.exec("UPDATE vendor SET archived = 1 WHERE id = 'level-read'");
    await env.DB.exec("UPDATE system SET archived = 1 WHERE id = 'docs'");
    await env.DB.exec("UPDATE connection SET archived = 1 WHERE id = 'old-desk'");
    await env.DB.exec("UPDATE vendor_use SET archived = 1 WHERE id = 'example-org:formula'");
    const cases: [string, Promise<ChangeResult>, string, string][] = [
      ['system, new', create('system', { name: 'x', vendorId: 'level-read' }), 'vendorId', 'vendor'], ['system, moved', edit({ vendorId: 'level-read' }, { entity: 'system', id: 'mail' }), 'vendorId', 'vendor'],
      ['vendor use', create('vendor_use', { orgId: 'example-org', vendorId: 'level-read', status: 'x' }), 'vendorId', 'vendor'],
      ['connection, vendor', edit({ vendorId: 'level-read' }), 'vendorId', 'vendor'], ['connection, from', edit({ fromVendorId: 'level-read' }), 'fromVendorId', 'vendor'],
      ['connection, to', edit({ toSystemId: 'docs' }), 'toSystemId', 'system'], ['data item', create('data_item', { orgId: 'example-org', systemId: 'docs', dataType: 'x', sensitivity: 'internal' }), 'systemId', 'system'],
      ['credential of a connection', create('credential', { connectionId: 'old-desk', title: 'x', purpose: 'x' }), 'connectionId', 'connection'],
      ['credential of a vendor use', create('credential', { vendorUseId: 'example-org:formula', title: 'x', purpose: 'x' }), 'vendorUseId', 'contract'],
    ];
    for (const [label, result, field, noun] of cases) {
      const answered = await result;
      expect(!answered.ok && answered.error === 'invalid' && answered.errors, label).toContainEqual({ field, message: missing(noun) });
    }
  });
});

describe('archiving', () => {
  const state = async (entity: Entity, id: string) => (await stored(entity, id))!.archived;
  test('archive and restore keep the record and its history', async () => {
    const before = await stored('connection', 'docs-reader');
    expect(await edit({ archived: true }, { id: 'docs-reader', reason: 'Not used' })).toEqual({ ok: true, id: 'docs-reader', version: 2 });
    expect(await stored('connection', 'docs-reader'), 'archived').toEqual({ ...before, archived: 1, version: 2 });
    const map = await (await call('/api/map', 'main')).json<MapAnswer>();
    expect(map.connections.map((c) => c.id), 'map').not.toContain('docs-reader');
    expect(await archive('connection', 'docs-reader', 2, false)).toEqual({ ok: true, id: 'docs-reader', version: 3 });
    expect(await stored('connection', 'docs-reader'), 'restored').toEqual({ ...before, archived: 0, version: 3 });
    expect((await sets('connection', 'docs-reader', 0)).map((s) => [s.version, s.action, s.reason]), 'history').toEqual([[1, 'create', null], [2, 'archive', 'Not used'], [3, 'restore', null]]);
    expect(await changedFields('connection', 'docs-reader', 2), 'no fields').toEqual({});
  });
  test('a vendor or system with live connections cannot be archived', async () => {
    const connections = (n: number) => ({ field: 'archived', message: n === 1 ? 'First archive the 1 connection that refers to this.' : `First archive the ${n} connections that refer to this.` });
    const errors = async (entity: Entity, id: string) => {
      const result = await archive(entity, id);
      return !result.ok && result.error === 'invalid' ? result.errors : result;
    };
    expect(await errors('system', 'desk'), 'system at the to end').toContainEqual(connections(2));
    expect(await errors('system', 'docs'), 'system at the from end').toEqual([connections(1)]);
    expect(await errors('vendor', 'formula'), 'vendor').toContainEqual(connections(2));
    // A vendor in each place on its own.
    for (const [field, other] of [['vendorId', { fromVendorId: 'awkward', toSystemId: 'mail' }], ['fromVendorId', { vendorId: 'awkward', toSystemId: 'mail' }], ['toVendorId', { vendorId: 'awkward', fromSystemId: 'mail' }]] as const) {
      const id = await created('vendor', { name: `Only as ${field}`, category: 'x' });
      const connection = await created('connection', { ...NEW_CONNECTION, vendorId: undefined, fromVendorId: undefined, toSystemId: undefined, ...other, [field]: id });
      expect(await errors('vendor', id), field).toEqual([connections(1)]);
      await archive('connection', connection);
      expect(await archive('vendor', id), `${field}, connection archived`).toMatchObject({ ok: true });
    }
    expect(await state('system', 'desk'), 'nothing changed').toBe(0);
    expect(await sets('system', 'desk')).toEqual([]);
  });
  test('every other kind of child counts too, each with its own number', async () => {
    expect(await archive('vendor', 'parentco'), 'vendor').toEqual(invalid(
      ['archived', 'First archive the 1 contract that refers to this.'], ['archived', 'First archive the 2 systems that refer to this.']));
    expect(await archive('connection', 'awkward-desk'), 'connection').toEqual(invalid(['archived', 'First archive the 2 credentials that refer to this.']));
    expect(await archive('vendor_use', 'example-org:parentco'), 'vendor use').toEqual(invalid(['archived', 'First archive the 1 credential that refers to this.']));
    const [system, vendor] = [await created('system', { name: 'Holder' }), await created('vendor', { name: 'Holder', category: 'x' })];
    for (const parent of [{ systemId: system }, { vendorId: vendor }]) await created('data_item', { orgId: 'example-org', dataType: 'x', sensitivity: 'internal', ...parent });
    expect(await archive('system', system), 'data item in a system').toEqual(invalid(['archived', 'First archive the 1 kind of data that refers to this.']));
    expect(await archive('vendor', vendor), 'data item at a vendor').toEqual(invalid(['archived', 'First archive the 1 kind of data that refers to this.']));
    expect(await archive('data_item', 'desk-tickets'), 'a data item with counts').toMatchObject({ ok: true });
  });
  test('a record cannot be restored while a parent is archived', async () => {
    await archive('connection', 'docs-reader');
    expect(await archive('system', 'docs'), 'its system').toMatchObject({ ok: true });
    expect(await archive('connection', 'docs-reader', 2, false)).toEqual(invalid(['archived', 'First restore the system that this refers to.']));
    await env.DB.exec("UPDATE vendor SET archived = 1 WHERE id = 'formula'");
    expect(await archive('connection', 'docs-reader', 2, false), 'a vendor that is named twice').toEqual(invalid(
      ['archived', 'First restore the vendor that this refers to.'], ['archived', 'First restore the system that this refers to.']));
    await env.DB.exec("UPDATE vendor SET archived = 0 WHERE id = 'formula'");
    expect(await archive('system', 'docs', 2, false), 'system').toMatchObject({ ok: true });
    expect(await archive('connection', 'docs-reader', 2, false), 'then the connection').toMatchObject({ ok: true, version: 3 });
  });

  /** Whether something that is not archived belongs to something that is. */
  const orphans = async () => (await env.DB.batch(ENTITIES.flatMap((entity) => Object.entries(PARENTS[entity]).filter(([, parent]) => parent !== 'org').map(([field, parent]) =>
    env.DB.prepare(`SELECT c.id FROM ${entity} c JOIN ${parent} p ON p.id = c.${snake(field)} WHERE c.archived = 0 AND p.archived = 1`))))).flatMap((r) => r.results);
  test('archiving a parent and adding a child at the same moment never both succeed', async () => {
    for (let i = 0; i < 6; i++) {
      const id = await created('vendor', { name: `Racer ${i}`, category: 'x' });
      const requests = [() => archive('vendor', id), () => create('system', { name: `Raced ${i}`, vendorId: id })];
      if (i % 2) requests.reverse();
      const results = await Promise.all(requests.map((r) => r()));
      expect(results.filter((r) => r.ok), `round ${i}`).toHaveLength(1);
      expect(results.find((r) => !r.ok), `round ${i}, the other`).toMatchObject({ error: 'invalid' });
      expect(await orphans(), `round ${i}, orphans`).toEqual([]);
    }
  });
  test('a child added after the check stops the archiving, and the message has the number', async () => {
    const id = await created('vendor', { name: 'Racer', category: 'x' });
    const result = await raced({ entity: 'vendor', id, version: 1, patch: { archived: true } }, () => create('system', { name: 'Raced', vendorId: id }));
    expect(result).toEqual(invalid(['archived', 'First archive the 1 system that refers to this.']));
    expect(await state('vendor', id)).toBe(0);
    expect(await sets('vendor', id)).toEqual([]);
  });
  test('a parent archived after the check stops a new child, a move and a restore', async () => {
    const [id, child] = [await created('vendor', { name: 'Racer', category: 'x' }), await created('system', { name: 'Raced' })];
    const message = 'Choose a vendor that exists and is not archived.';
    expect(await raced({ entity: 'system', id: null, version: null, patch: { name: 'New', vendorId: id } }, () => archive('vendor', id)), 'new').toEqual(invalid(['vendorId', message]));
    expect(await query("SELECT id FROM system WHERE name = 'New'"), 'nothing stored').toEqual([]);
    await archive('vendor', id, 2, false);
    expect(await raced({ entity: 'system', id: child, version: 1, patch: { vendorId: id } }, () => archive('vendor', id, 3)), 'move').toEqual(invalid(['vendorId', message]));
    await archive('vendor', id, 4, false);
    await edit({ vendorId: id }, { entity: 'system', id: child });
    await archive('system', child, 2);
    expect(await raced({ entity: 'system', id: child, version: 3, patch: { archived: false } }, () => archive('vendor', id, 5)), 'restore').toEqual(invalid(['archived', 'First restore the vendor that this refers to.']));
    expect(await orphans()).toEqual([]);
  });
});

describe('history of sensitive fields', () => {
  test('history hides links, references, titles and credential locations', async () => {
    const MARKERS = ['MARKER', '1password.com', 'op://'];
    const id = await created('credential', { connectionId: 'docs-reader', title: 'TITLE-MARKER-1', link: LINK, secretRef: 'op://REF-MARKER/item/password', purpose: 'PURPOSE-MARKER', lastRotated: '2026-01-01' });
    const connection = await created('connection', { ...NEW_CONNECTION, credentialLocation: 'LOCATION-MARKER-1' });
    await edit({ title: 'TITLE-MARKER-2', link: null, secretRef: 'op://REF-MARKER/item/key' }, { entity: 'credential', id });
    await edit({ credentialLocation: 'LOCATION-MARKER-2' }, { id: connection });
    await edit({ credentialLocation: null }, { id: connection, version: 2 });
    const H = '(hidden)';
    expect(await changedFields('credential', id, 1), 'credential created').toEqual({
      connectionId: [null, 'docs-reader'], title: [null, H], link: [null, H], secretRef: [null, H], purpose: [null, H], lastRotated: [null, H],
    });
    expect(await changedFields('credential', id, 2), 'credential edited').toEqual({ title: [H, H], link: [H, null], secretRef: [H, H] });
    expect((await changedFields('connection', connection, 1)).credentialLocation, 'location created').toEqual([null, H]);
    expect(await changedFields('connection', connection, 2), 'location edited').toEqual({ credentialLocation: [H, H] });
    expect(await changedFields('connection', connection, 3), 'location cleared').toEqual({ credentialLocation: [H, null] });
    const history = JSON.stringify(await query('SELECT * FROM change_field')) + JSON.stringify(await query('SELECT * FROM change_set'));
    for (const marker of MARKERS) expect(history, marker).not.toContain(marker);
    expect(await stored('credential', id), 'the record has them').toMatchObject({ title: 'TITLE-MARKER-2', secret_ref: 'op://REF-MARKER/item/key' });
    expect(JSON.stringify(logs), 'logs').not.toContain('MARKER');
  });
  test('every sensitive column is hidden, whichever it is', async () => {
    const id = await created('credential', { connectionId: 'docs-reader', title: 'x', purpose: 'x' });
    const values: Record_ = { title: 'y', link: LINK, secretRef: 'op://v/i/f', purpose: 'y', lastRotated: '2026-01-01' };
    expect(Object.keys(values).sort()).toEqual([...CLASSES.credential.sensitive].sort());
    await edit(values, { entity: 'credential', id });
    for (const [field, [, after]] of Object.entries(await changedFields('credential', id, 2))) expect(after, field).toBe('(hidden)');
  });
  test('the history of a credential can be read, with hidden values only', async () => {
    const id = await created('credential', { connectionId: 'docs-reader', title: 'TITLE-MARKER', purpose: 'x' });
    // As if something had written the real value.
    await env.DB.exec(`INSERT INTO change_set (entity, entity_id, version, action, actor, kind, at) VALUES ('credential', '${id}', 2, 'edit', 'x', 'person', '${NOW}')`);
    await env.DB.exec(`INSERT INTO change_field (entity, entity_id, version, field, old, new) VALUES ('credential', '${id}', 2, 'title', 'TITLE-MARKER', 'TITLE-MARKER')`);
    const response = await call(`/api/history/credential/${id}`, 'main');
    expect(response.status).toBe(200);
    const { changes } = await response.json<HistoryAnswer>();
    const hidden = { old: '(hidden)', new: '(hidden)' };
    expect(changes.map((c) => c.fields)).toEqual([[{ field: 'title', ...hidden }], [{ field: 'connectionId', old: null, new: 'docs-reader' }, { field: 'purpose', ...hidden }, { field: 'title', ...hidden }]]);
    expect((await call('/api/history/credential/nope', 'main')).status, 'unknown').toBe(404);
  });
});

describe('a guess at a sensitive value', () => {
  const [credential] = rows.credential;
  /** Each sensitive field that has a value, with a wrong one of the same kind. */
  const GUESSES: [Entity, string, string, unknown, unknown][] = [
    ['connection', 'awkward-desk', 'credentialLocation', 'LOCATION-MARKER', 'elsewhere'],
    ['credential', credential!.id!, 'title', credential!.title, 'other'], ['credential', credential!.id!, 'link', credential!.link, LINK],
    ['credential', credential!.id!, 'secretRef', credential!.secretRef, 'op://v/i/f'], ['credential', credential!.id!, 'purpose', credential!.purpose, 'other'],
    ['credential', credential!.id!, 'lastRotated', credential!.lastRotated, '2020-01-01'],
  ];
  test('the list has every sensitive field', () => {
    expect(GUESSES.map(([entity, , field]) => `${entity} ${field}`).sort()).toEqual(ENTITIES.flatMap((entity) => CLASSES[entity].sensitive.map((field) => `${entity} ${field}`)).sort());
  });
  test.each(GUESSES)('%s %s %s: a conflict is the same for a right guess, a wrong one and null', async (entity, id, field, right, wrong) => {
    const ordinary = entity === 'connection' ? { owner: 'x' } : {};
    const answers = [];
    for (const value of [right, wrong, ...(['title', 'purpose'].includes(field) ? [] : [null])]) {
      const response = await call('/api/changes', 'main', init({ entity, id, version: 9, patch: { [field]: value, ...ordinary } }));
      answers.push([response.status, await response.text()]);
    }
    for (const answered of answers) expect(answered).toEqual(answers[0]);
    expect(JSON.parse(answers[0]![1] as string).changed).toContainEqual({ field, theirs: '(hidden)' });
    // The same when nothing is recorded.
    if (field === 'credentialLocation') {
      for (const value of [null, 'x']) expect(await edit({ [field]: value }, { id: 'docs-reader', version: 9 }), `not recorded, ${value}`).toMatchObject({ changed: [{ field, theirs: '(hidden)' }] });
    }
  });
  test.each(GUESSES)('%s %s %s: a right guess at the current version is recorded, a wrong one is a change', async (entity, id, field, right, wrong) => {
    const before = await everything();
    expect(await edit({ [field]: right }, { entity, id }), 'right').toEqual({ ok: true, id, version: 1 });
    expect(await events(), 'the event').toEqual([{ at: NOW, actor: 'a@example.com', method: 'main', action: 'sensitive', entity, entity_id: id }]);
    expect(await everything(), 'nothing else').toEqual(before);
    expect(await edit({ [field]: wrong }, { entity, id }), 'wrong').toEqual({ ok: true, id, version: 2 });
    expect(await changedFields(entity, id, 2), 'its history').toEqual({ [field]: ['(hidden)', '(hidden)'] });
    expect(await events(), 'no second event').toHaveLength(1);
  });
  test('a right guess is also recorded beside a real change, whose history does not mention it', async () => {
    expect(await edit({ credentialLocation: 'LOCATION-MARKER', owner: 'x' }), 'beside an ordinary field').toMatchObject({ ok: true, version: 2 });
    expect(await changedFields('connection', 'awkward-desk', 2)).toEqual({ owner: [null, 'x'] });
    expect(await events()).toHaveLength(1);
    const { id, title } = credential!;
    expect(await edit({ title, purpose: 'other' }, { entity: 'credential', id: id!, as: 'agent', reason: 'x' }), 'beside a sensitive one').toMatchObject({ ok: true, version: 2 });
    expect((await events()).slice(1)).toEqual([{ at: NOW, actor: 'agent', method: 'token', action: 'sensitive', entity: 'credential', entity_id: id }]);
  });
  test('that nothing is recorded in the field counts as a right guess too', async () => {
    expect(await edit({ credentialLocation: null }, { id: 'docs-reader' })).toMatchObject({ ok: true, version: 1 });
    expect(await events()).toHaveLength(1);
  });
  test('if the event cannot be recorded, the answer is an error and nothing changes', async () => {
    const before = await everything();
    await env.DB.exec('DROP TABLE access_event');
    for (const patch of [{ credentialLocation: 'LOCATION-MARKER' }, { credentialLocation: 'LOCATION-MARKER', owner: 'x' }]) {
      const response = await call('/api/changes', 'main', init({ entity: 'connection', id: 'awkward-desk', version: 1, patch }));
      expect(response.status).toBe(500);
      expect(await response.json()).toEqual({ error: 'Something went wrong.', requestId: expect.any(String) });
    }
    expect(await everything()).toEqual(before);
  });
  test('no other refusal depends on the guess, and none of them is recorded', async () => {
    const id = await created('vendor', { name: 'Archived', category: 'x' });
    await archive('vendor', id);
    const long = 'é'.repeat(4000);
    const refusals: [string, (guess: string) => Record_][] = [
      ['a bad field', (credentialLocation) => ({ patch: { credentialLocation, priority: 9 } })], ['an unknown field', (credentialLocation) => ({ patch: { credentialLocation, nope: 1 } })],
      ['an end that is not valid', (credentialLocation) => ({ patch: { credentialLocation, toSystemId: null } })], ['an archived parent', (credentialLocation) => ({ patch: { credentialLocation, vendorId: id } })],
      ['a parent that does not exist', (credentialLocation) => ({ patch: { credentialLocation, vendorId: 'nope' } })], ['archived as well', (credentialLocation) => ({ patch: { credentialLocation, archived: true } })],
      ['too much text', (credentialLocation) => ({ patch: { credentialLocation, accessDetail: long, signIn: long, turnOff: long, owner: long, source: long } })],
      ['an unknown record', (credentialLocation) => ({ id: 'nope', patch: { credentialLocation } })], ['no version', (credentialLocation) => ({ version: null, patch: { credentialLocation } })],
      ['a create with an ID', (credentialLocation) => ({ id: null, version: null, patch: { ...NEW_CONNECTION, id: 'awkward-desk', credentialLocation } })],
    ];
    for (const [label, request] of refusals) {
      const [right, wrong] = await Promise.all(['LOCATION-MARKER', 'elsewhere'].map((guess) => change({ entity: 'connection', id: 'awkward-desk', version: 1, ...request(guess) })));
      expect(right, label).toEqual(wrong);
      expect(right!.ok, `${label}, refused`).toBe(false);
    }
    expect(await events()).toEqual([]);
  });
});

describe('counts', () => {
  const all = () => query('SELECT * FROM data_count WHERE id > 2 ORDER BY id');
  const row = { data_item_id: 'desk-tickets', count: 7, counted_on: '2026-02-01', source: 'Counted by hand', recorded_at: NOW };
  test('a count for a person keeps earlier counts', async () => {
    const before = await query('SELECT * FROM data_count');
    expect(await count(COUNT)).toEqual({ ok: true });
    expect(await count({ ...COUNT, count: 0, source: ' Again ' })).toEqual({ ok: true });
    expect(await query('SELECT * FROM data_count WHERE id <= 2'), 'earlier').toEqual(before);
    expect(await all(), 'added').toEqual([
      { ...row, id: 3, kind: 'person', actor: 'a@example.com' }, { ...row, id: 4, count: 0, source: 'Again', kind: 'person', actor: 'a@example.com' },
    ]);
  });
  test('the agent\'s count is agent, or source if it is automatic', async () => {
    for (const [i, automatic] of [undefined, false, true].entries()) expect(await count({ ...COUNT, count: i, automatic }, 'agent'), String(automatic)).toEqual({ ok: true });
    expect((await all()).map((c) => [c.kind, c.actor])).toEqual([['agent', 'agent'], ['agent', 'agent'], ['source', 'agent']]);
  });
  const WHOLE = 'Enter a whole number from 0 up.';
  const ITEM = 'Choose a kind of data that exists and is not archived.';
  test.each<[string, Record_, [string, string][]]>([
    ['automatic from a person', { automatic: true }, [['automatic', 'Only the agent can send this.']]], ['automatic: false from a person', { automatic: false }, [['automatic', 'Only the agent can send this.']]],
    ['a negative count', { count: -1 }, [['count', WHOLE]]], ['a fraction', { count: 1.5 }, [['count', WHOLE]]], ['text', { count: '7' }, [['count', WHOLE]]], ['nothing', { count: null }, [['count', WHOLE]]],
    ['a number that is not exact', { count: 2 ** 53 }, [['count', WHOLE]]], ['not a date', { countedOn: '2026-02-30' }, [['countedOn', 'Enter a date as YYYY-MM-DD.']]],
    ['a time', { countedOn: NOW }, [['countedOn', 'Enter a date as YYYY-MM-DD.']]], ['no source', { source: ' ' }, [['source', 'Enter text.']]], ['a long source', { source: 'x'.repeat(201) }, [['source', 'Use at most 200 characters.']]],
    ['a secret as the source', { source: `ghp_${'a'.repeat(36)}` }, [['source', SECRET]]], ['a kind', { kind: 'source' }, [['unknown field', NO_FIELD]]], ['an actor', { actor: 'MARKER' }, [['unknown field', NO_FIELD]]],
    ['a date before 2000', { countedOn: '1999-12-31' }, [['countedOn', 'Enter a date from 2000-01-01 on.']]],
    ['an unknown data item', { dataItemId: 'nope' }, [['dataItemId', ITEM]]], ['an ID with the wrong form', { dataItemId: "' OR 1=1 --" }, [['dataItemId', ITEM]]], ['a number as the ID', { dataItemId: 1 }, [['dataItemId', ITEM]]],
  ])('%s is refused', async (_, o, errors) => {
    expect(await count({ ...COUNT, ...o })).toEqual(invalid(...errors));
    expect(await all()).toEqual([]);
  });
  test('a repeated count is stored once, with the same answer each time', async () => {
    const counts = async () => (await all()).map((c) => [c.kind, c.source, c.counted_on, c.count]);
    for (const label of ['first', 'again']) expect(await count(COUNT), label).toEqual({ ok: true });
    expect(await all(), 'repeated').toHaveLength(1);
    // The count changes last: before that, only the date, source or data item tells the rows apart.
    for (const o of [{ countedOn: '2026-02-02' }, { source: 'Other' }, { dataItemId: 'desk-contacts' }, { count: 8 }]) {
      const before = (await all()).length;
      for (const label of ['new', 'repeated']) expect(await count({ ...COUNT, ...o }), `${JSON.stringify(o)}, ${label}`).toEqual({ ok: true });
      expect(await all(), JSON.stringify(o)).toHaveLength(before + 1);
    }
    await count(COUNT, 'agent');
    await count({ ...COUNT, automatic: true }, 'agent');
    expect((await counts()).slice(-2).map(([kind]) => kind), 'another kind').toEqual(['agent', 'source']);
  });
  test('a count can be corrected and then corrected back', async () => {
    for (const n of [5, 7, 5]) await count({ ...COUNT, count: n });
    expect((await all()).map((c) => c.count)).toEqual([5, 7, 5]);
    const { dataItems } = await (await call('/api/map', 'main')).json<MapAnswer>();
    expect(dataItems.find((d) => d.id === 'desk-tickets')!.counts.find((c) => c.source === COUNT.source && c.countedOn === COUNT.countedOn)!.count, 'what the app shows').toBe(5);
  });
  test('the same count twice at the same moment is stored once', async () => {
    expect(await Promise.all([count(COUNT), count(COUNT)])).toEqual([{ ok: true }, { ok: true }]);
    expect(await all()).toHaveLength(1);
  });
  test('2000-01-01 is allowed', async () => expect(await count({ ...COUNT, countedOn: '2000-01-01' })).toEqual({ ok: true }));
  test('minus zero is zero', async () => {
    expect(await answer(await call('/api/counts', 'main', init(JSON.stringify(COUNT).replace('7', '-0'))))).toEqual({ ok: true });
    expect((await all()).map((c) => c.count)).toEqual([0]);
  });
  test('an archived data item is refused', async () => {
    await archive('data_item', 'desk-tickets');
    expect(await count(COUNT)).toEqual(invalid(['dataItemId', ITEM]));
    expect(await all()).toEqual([]);
  });
  test('a date is not in the future if it has begun anywhere', async () => {
    const FUTURE = invalid(['countedOn', 'Enter a date that is not in the future.']);
    vi.setSystemTime('2026-02-03T09:59:59.000Z');
    expect(await count({ ...COUNT, countedOn: '2026-02-03' }), 'today').toEqual({ ok: true });
    expect(await count({ ...COUNT, countedOn: '2026-02-04' }), 'a second before').toEqual(FUTURE);
    vi.setSystemTime('2026-02-03T10:00:00.000Z');
    expect(await count({ ...COUNT, countedOn: '2026-02-04' }), 'it is the 4th at UTC+14').toEqual({ ok: true });
    expect(await count({ ...COUNT, countedOn: '2026-02-05' }), 'two days ahead').toEqual(FUTURE);
  });
});

describe('observations', () => {
  const added = () => query('SELECT * FROM observation WHERE id > 1 ORDER BY id');
  test('are recorded in order, each value as history keeps it', async () => {
    const items = [
      item(), item({ field: 'dataTypes', value: ['a', 'b "c"'] }), item({ field: 'priority', value: 2 }), item({ field: 'owner', value: null }), item({ field: 'finding', value: '["x"]' }),
      item({ entity: 'vendor_use', entityId: 'example-org:parentco', field: 'contractLink', value: 'https://docs.example.com/x' }), item({ entity: 'vendor', entityId: 'parentco', field: 'name', value: 'Parent' }),
      item({ entity: 'system', entityId: 'desk', field: 'notes', value: '  123  ' }), item({ entity: 'data_item', entityId: 'desk-tickets', field: 'sensitivity', value: 'public' }),
    ];
    expect(await observe(items, { source: ' demo-pull ', observedAt: '2026-02-03T05:00:00+02:00' })).toEqual({ ok: true });
    const result = await added();
    expect(result.map((o) => [o.entity, o.entity_id, o.field, o.value])).toEqual([
      ['connection', 'docs-reader', 'owner', 'Alex Example'], ['connection', 'docs-reader', 'dataTypes', '["a","b \\"c\\""]'], ['connection', 'docs-reader', 'priority', '2'],
      ['connection', 'docs-reader', 'owner', null], ['connection', 'docs-reader', 'finding', '["x"]'], ['vendor_use', 'example-org:parentco', 'contractLink', 'https://docs.example.com/x'],
      ['vendor', 'parentco', 'name', 'Parent'], ['system', 'desk', 'notes', '123'], ['data_item', 'desk-tickets', 'sensitivity', 'public'],
    ]);
    for (const o of result) expect(o, String(o.id)).toMatchObject({ source: 'demo-pull', observed_at: '2026-02-03T03:00:00.000Z', actor: 'agent', recorded_at: NOW });
  });
  test('a person cannot send them', async () => {
    for (const as of ['main', 'backup'] as const) {
      const response = await call('/api/observations', as, init({ source: 'demo-pull', observedAt: NOW, items: [item()] }));
      expect(response.status, as).toBe(403);
      expect(await response.json(), as).toEqual({ error: "Your role doesn't allow this." });
    }
    expect(await added()).toEqual([]);
  });
  const FIELD = 'This field cannot be reported.';
  const NO_FIELD = 'This record has no such field.';
  test('an observation can report only known fields, never sensitive ones', async () => {
    const refused: [Entity, string, string][] = [
      ['connection', 'docs-reader', 'credentialLocation'],
      ...(['id', 'version', 'archived', 'orgId'].map((field) => ['connection', 'docs-reader', field]) as [Entity, string, string][]),
      ['vendor_use', 'example-org:parentco', 'vendorId'], ['data_item', 'desk-tickets', 'systemId'],
      ...columns.credential.map((field) => ['credential', 'awkward-desk:1', field] as [Entity, string, string]),
    ];
    for (const [entity, entityId, field] of refused) expect(await observe([item({ entity, entityId, field, value: 'x' })]), `${entity} ${field}`).toEqual(invalid(['items', `Item 1: ${FIELD}`]));
    // The last three are fields of another kind of record, and the name of a column in the database.
    const unknown: [Entity, string, string][] = [
      ...['nope', 'constructor', '__proto__', '', 'contents', 'website', 'access_level'].map((field) => ['connection', 'docs-reader', field] as [Entity, string, string]), ['credential', 'awkward-desk:1', 'nope'],
    ];
    for (const [entity, entityId, field] of unknown) expect(await observe([item({ entity, entityId, field, value: 'x' })]), `${entity} ${field}`).toEqual(invalid(['items', `Item 1: ${NO_FIELD}`]));
    expect(await added()).toEqual([]);
  });
  test('an observation cannot smuggle a secret', async () => {
    const secret = `ghp_${'a'.repeat(36)}`;
    const tries: [string, Record_, string][] = [
      ['text', { value: `MARKER ${secret}` }, SECRET], ['a list', { field: 'dataTypes', value: ['MARKER', secret] }, `Entry 2: ${SECRET}`],
      ['a link', { entity: 'vendor_use', entityId: 'example-org:parentco', field: 'contractLink', value: `https://docs.example.com/?MARKER=${secret}` }, 'Part of this address looks like a password, key or token. Use an address without it.'],
      ['a share link', { value: 'MARKER https://share.1password.com/s#x' }, 'Remove the share link. It opens for anyone who has it.'],
      ['an object', { value: { MARKER: secret } }, 'Enter text.'], ['a list in a text field', { value: [secret] }, 'Enter text.'], ['another key', { note: secret }, 'Send entity, entityId, field and value, and nothing else.'],
      ['the field name', { field: secret }, NO_FIELD], ['the ID', { entityId: secret }, 'There is no such record.'],
    ];
    for (const [label, o, message] of tries) expect(await observe([item(o)]), label).toEqual(invalid(['items', `Item 1: ${message}`]));
    expect(await observe([item()], { source: secret }), 'the source').toEqual(invalid(['source', SECRET]));
    expect(await added()).toEqual([]);
    expect(JSON.stringify(logs)).not.toMatch(/MARKER|ghp_/);
  });
  test('all are stored or none, and each bad item is named by its number', async () => {
    const items = [item(), item({ field: 'accessLevel', value: 'root' }), item({ entityId: 'nope' }), item({ entity: 'nope' }), item({ value: undefined }), item({ entity: 'system' }), 'x', item({ field: 'name', value: null })];
    expect(await observe(items), 'what can be seen without the database').toEqual(invalid(
      ['items', 'Item 2: Choose one of: admin, write, unknown, user-write, read, user-read, sign-in.'], ['items', 'Item 4: Send entity, entityId, field and value, and nothing else.'],
      ['items', 'Item 5: Send entity, entityId, field and value, and nothing else.'], ['items', `Item 6: ${NO_FIELD}`],
      ['items', 'Item 7: Send entity, entityId, field and value, and nothing else.'], ['items', 'Item 8: Enter text.']));
    const missing = [item(), item({ entityId: 'nope' }), item({ entity: 'vendor', entityId: 'docs-reader', field: 'name' })];
    expect(await observe(missing), 'records that do not exist').toEqual(invalid(['items', 'Item 2: There is no such record.'], ['items', 'Item 3: There is no such record.']));
    expect(await added()).toEqual([]);
  });
  test('500 fit in one request, 501 and none do not', async () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => item({ value: `"${i}" ${'é'.repeat(100)}` }));
    const SIZE = invalid(['items', 'Send 1 to 500 items.']);
    expect(await observe(many(501)), '501').toEqual(SIZE);
    expect(await observe([]), 'none').toEqual(SIZE);
    expect(await observe({ length: 1 }), 'not a list').toEqual(SIZE);
    expect(await added(), 'nothing stored').toEqual([]);
    expect(await observe(many(500)), '500').toEqual({ ok: true });
    expect(await added()).toHaveLength(500);
  });
  test('a repeated request adds nothing, and one with a new value, time or source adds only what is new', async () => {
    const items = [item(), item({ value: null, field: 'finding' }), item({ field: 'dataTypes', value: ['a'] })];
    for (const label of ['first', 'again']) expect(await observe(items), label).toEqual({ ok: true });
    expect(await added(), 'repeated').toHaveLength(3);
    expect(await observe([item(), item({ value: 'Changed', field: 'finding' }), item({ field: 'dataTypes', value: ['a'] })]), 'one changed').toEqual({ ok: true });
    expect((await added()).map((o) => o.value), 'one changed').toEqual(['Alex Example', null, '["a"]', 'Changed']);
    await observe(items, { observedAt: '2026-02-03T00:00:01Z' });
    expect(await added(), 'another time').toHaveLength(7);
    await observe(items, { source: 'other-pull' });
    expect(await added(), 'another source').toHaveLength(10);
    await observe([item({ entityId: 'old-desk' })]);
    expect(await added(), 'another record').toHaveLength(11);
  });
  test('the same request twice at the same moment is stored once', async () => {
    const items = [item(), item({ field: 'finding', value: null })];
    expect(await Promise.all([observe(items), observe(items)])).toEqual([{ ok: true }, { ok: true }]);
    expect(await added()).toHaveLength(2);
  });
  test('the same value for another field, or for a record of another kind with the same ID, is not a repeat', async () => {
    await env.DB.prepare("INSERT INTO vendor (id, name, category) VALUES ('docs-reader', 'Example', 'Software')").run();
    const items = [item({ field: 'name', value: 'Same' }), item({ field: 'owner', value: 'Same' }), item({ entity: 'vendor', field: 'name', value: 'Same' })];
    for (const [i, one] of items.entries()) {
      await observe([one]);
      expect(await added(), `item ${i + 1}`).toHaveLength(i + 1);
    }
  });
  test('an item that is in one request twice is stored once, at its last place', async () => {
    const items = ['A', 'B', 'A'].map((value) => item({ value }));
    for (const label of ['first', 'again']) {
      expect(await observe(items), label).toEqual({ ok: true });
      expect((await added()).map((o) => o.value), label).toEqual(['B', 'A']);
    }
  });
  test('a time before 2000 is refused, by its value in UTC', async () => {
    const EARLY = invalid(['observedAt', 'Enter a time from 2000-01-01 on.']);
    for (const observedAt of ['1999-12-31T23:59:59Z', '2000-01-01T00:00:00+02:00', '0000-01-01T00:00:00+14:00']) expect(await observe([item()], { observedAt }), observedAt).toEqual(EARLY);
    expect(await observe([item()], { observedAt: '9999-12-31T23:59:59-14:00' }), 'a year of five digits in UTC').toEqual(invalid(['observedAt', 'Enter a time that is not in the future.']));
    expect(await observe([item()], { observedAt: '1999-12-31T23:00:00-05:00' }), '2000 in UTC').toEqual({ ok: true });
  });
  test('the time must be exact and not in the future', async () => {
    const TIME = 'Enter a date and time with a time zone, such as 2026-01-02T03:04:05Z.';
    for (const observedAt of ['2026-02-03', '2026-02-03T00:00:00', 'yesterday', '2026-02-30T00:00:00Z', 5, null]) expect(await observe([item()], { observedAt }), String(observedAt)).toEqual(invalid(['observedAt', TIME]));
    expect(await observe([item()], { observedAt: '2026-02-03T04:10:07Z' }), 'over 5 minutes ahead').toEqual(invalid(['observedAt', 'Enter a time that is not in the future.']));
    expect(await observe([item()], { observedAt: '2026-02-03T04:10:06Z' }), 'a clock that is 5 minutes fast').toEqual({ ok: true });
  });
  test('an archived record can still be observed', async () => {
    await archive('connection', 'docs-reader');
    expect(await observe([item()])).toEqual({ ok: true });
  });
});

test('a pull never changes a record', async () => {
  const editable = async () => (await everything()).slice(0, ENTITIES.length + 3); // the six entities, org and the history
  const before = await editable();
  const statements: string[] = [];
  const settings = { DB: {
    prepare: (text: string) => {
      statements.push(text);
      return env.DB.prepare(text);
    },
    batch: (list: D1PreparedStatement[]) => env.DB.batch(list),
  } as unknown as D1Database };
  const agent = access({ service_token_status: true, service_token_id: 'agent.access' });
  const items = [item({ field: 'accessLevel', value: 'admin' }), item({ entity: 'vendor', entityId: 'parentco', field: 'name', value: 'Other' })];
  expect(await answer(await send('/api/observations', agent, init({ source: 'demo-pull', observedAt: NOW, items }), settings)), 'observations').toEqual({ ok: true });
  expect(await answer(await send('/api/counts', agent, init({ ...COUNT, automatic: true }), settings)), 'count').toEqual({ ok: true });
  expect(await editable()).toEqual(before);
  expect(statements.length, 'statements').toBeGreaterThan(0);
  for (const text of statements) {
    expect(text, 'only these two tables').toMatch(/^(SELECT|INSERT INTO (data_count|observation)) /);
    expect(text, 'nothing that changes a row').not.toMatch(/\b(UPDATE|DELETE|REPLACE|UPSERT|ON CONFLICT)\b/i);
  }
});

test('after each kind of write, a backup restores to the same data', { timeout: 60_000 }, async () => {
  const tricky = `It's "odd"; -- BEGIN TRANSACTION\nnext /* line */ \\ é 漢 🙂 \u2028 \u0001`;
  const ok = async (label: string, result: Promise<ChangeResult | AppendResult>) => {
    const answered = await result;
    expect(answered, label).toMatchObject({ ok: true });
    await restores(label);
    return (answered as { id: string }).id;
  };
  const vendorId = await ok('a new vendor', create('vendor', { name: tricky, category: tricky }, { reason: tricky }));
  const use = await ok('a new vendor use', create('vendor_use', { orgId: 'example-org', vendorId, status: 'paid', contractLink: 'https://docs.example.com/a', cost: tricky }));
  const systemId = await ok('a new system', create('system', { name: tricky, vendorId }));
  const connection = await ok('a new connection', create('connection', { ...NEW_CONNECTION, vendorId, dataTypes: [tricky, 'a\nb', '"'], flags: [tricky], credentialLocation: tricky }));
  await ok('a new data item', create('data_item', { orgId: 'example-org', systemId, dataType: tricky, sensitivity: 'internal' }));
  const credential = await ok('a new credential', create('credential', { vendorUseId: use, title: tricky, purpose: 'x', link: LINK, secretRef: 'op://v/i/f' }));
  await ok('an edit of lists', edit({ dataTypes: Array.from({ length: 50 }, () => '"'.repeat(150)), flags: [] }, { id: connection }));
  await ok('an edit of long text with quotes', edit(Object.fromEntries(['accessDetail', 'signIn', 'turnOff', 'owner', 'finding'].map((f) => [f, "'".repeat(3999)])), { id: connection, version: 2, reason: "'".repeat(1000) }));
  await ok('an edit of sensitive fields', edit({ title: 'other', link: null, secretRef: 'op://v/i/g' }, { entity: 'credential', id: credential }));
  await ok('an edit of a link', edit({ contractLink: 'https://docs.example.com/b' }, { entity: 'vendor_use', id: use }));
  await ok('an edit by the agent', edit({ notes: tricky }, { entity: 'system', id: systemId, as: 'agent', reason: tricky }));
  await ok('archiving', archive('credential', credential, 2));
  await ok('restoring', archive('credential', credential, 3, false));
  await ok('a count', count({ ...COUNT, count: Number.MAX_SAFE_INTEGER, source: tricky }));
  await ok('an automatic count', count({ ...COUNT, automatic: true }, 'agent'));
  await ok('observations', observe([
    item({ value: tricky }), item({ value: null }), item({ field: 'dataTypes', value: [tricky, 'a\nb'] }), item({ field: 'flags', value: [] }), item({ field: 'priority', value: 0 }),
    item({ entity: 'vendor_use', entityId: use, field: 'contractLink', value: 'https://docs.example.com/c' }), item({ field: 'lastReviewed', value: '2026-01-01' }),
  ], { source: tricky }));
});

test('no answer to a write has a sensitive value', async () => {
  await edit({ credentialLocation: 'LOCATION-MARKER-2' });
  const id = await created('credential', { connectionId: 'awkward-desk', title: 'TITLE-MARKER', purpose: 'x' });
  await edit({ title: 'TITLE-MARKER-2' }, { entity: 'credential', id });
  const bodies: [string, Record_][] = [
    ['a stale location', { entity: 'connection', id: 'awkward-desk', version: 1, patch: { credentialLocation: 'x' } }], ['a stale credential', { entity: 'credential', id, version: 1, patch: { title: 'x', link: LINK, purpose: 'y' } }],
    ['a refused credential', { entity: 'credential', id, version: 2, patch: { link: 'SENT-MARKER' } }], ['an edit', { entity: 'credential', id, version: 2, patch: { title: 'SENT-MARKER' } }],
  ];
  for (const [label, body] of bodies) expect(await (await call('/api/changes', 'main', init(body))).text(), label).not.toMatch(/MARKER|1password/);
  const { credentials } = await (await call('/api/sensitive', 'main', init({ entity: 'connection', id: 'awkward-desk' }))).json<SensitiveAnswer>();
  expect(credentials.find((c) => c.id === id)!.title, 'the marker was there to find').toBe('SENT-MARKER');
});
