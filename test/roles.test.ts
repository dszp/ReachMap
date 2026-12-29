import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { routes } from '../src/server/routes.ts';
import type { HistoryAnswer, LookupAnswer, MapAnswer, RecordAnswer } from '../src/shared/api.ts';
import { FINDINGS } from '../src/shared/model.ts';
import { type Role, PERSON_ROLES } from '../src/shared/roles.ts';
import { ORIGIN, access, call, send } from './call.ts';
import { resetDatabase } from './database.ts';
import { seed } from './fixture.ts';

const EMAILS = { INCIDENT_EMAILS: 'incident@partner.example.com', READER_EMAILS: 'reader@partner.example.com', LIMITED_EMAILS: 'limited@partner.example.com', EMAIL_IDP_ID: 'idp-pin' };
/** A request with one role, through the real Worker. */
const as = (role: Role, path: string, init?: RequestInit) => (role === 'admin' ? call(path, 'main', init) : role === 'agent' ? call(path, 'agent', init)
  : send(path, access({ email: `${role}@partner.example.com`, idp: { id: 'idp-pin' } }), init, EMAILS));
const post = (body: unknown): RequestInit => ({ method: 'POST', headers: { origin: ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify(body) });

beforeEach(async () => {
  for (const level of ['log', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => {});
  await resetDatabase();
  await seed(env.DB);
});

afterEach(() => void vi.restoreAllMocks());

// Written out, and not worked out from shared/roles.ts, so that a mistake there fails here. Every route has to be in it.
const ALLOWED: Record<string, Role[]> = {
  'GET /api/me': ['limited', 'reader', 'incident', 'admin', 'agent'],
  'GET /api/map': ['limited', 'reader', 'incident', 'admin', 'agent'],
  'GET /api/archived': ['limited', 'reader', 'incident', 'admin', 'agent'],
  'GET /api/record/:entity/:id': ['limited', 'reader', 'incident', 'admin', 'agent'],
  'POST /api/lookup': ['reader', 'incident', 'admin', 'agent'],
  'GET /api/history/:entity/:id': ['reader', 'incident', 'admin', 'agent'],
  'POST /api/sensitive': ['incident', 'admin', 'agent'],
  'POST /api/export': ['incident', 'admin'],
  'POST /api/export/flowchart': ['incident', 'admin'],
  'POST /api/changes': ['admin', 'agent'],
  'POST /api/counts': ['admin', 'agent'],
  'POST /api/backup': ['admin', 'agent'],
  'POST /api/observations': ['agent'],
};

describe('each route', () => {
  test('is in the table', () => expect(routes.map(({ method, pattern }) => `${method} ${pattern}`).sort()).toEqual(Object.keys(ALLOWED).sort()));
  test.each(routes.flatMap((route) => ([...PERSON_ROLES, 'agent'] as Role[]).map((role) => [`${route.method} ${route.pattern}`, role, route] as const)))('%s for %s', async (name, role, route) => {
    const handle = vi.spyOn(route, 'handle').mockImplementation(() => Response.json({ ran: true }));
    const response = await as(role, route.pattern.replace(':entity', 'vendor').replace(':id', 'parentco'), route.method === 'GET' ? {} : post({}));
    const isAllowed = ALLOWED[name]!.includes(role);
    expect(response.status).toBe(isAllowed ? 200 : 403);
    expect(handle).toHaveBeenCalledTimes(isAllowed ? 1 : 0);
    if (!isAllowed) expect(await response.json()).toEqual({ error: "Your role doesn't allow this." });
  });
  test('HEAD is refused like GET', async () => expect((await as('limited', '/api/history/vendor/parentco', { method: 'HEAD' })).status).toBe(403));
  test('/api/me says the role', async () => expect(await (await as('reader', '/api/me')).json()).toEqual({ kind: 'person', role: 'reader', actor: 'reader@partner.example.com', method: 'email' }));
});

describe('findings', () => {
  const SECRET = 'Nobody knows who made this key';
  const ID = 'awkward-desk';
  beforeEach(async () => {
    const change = async (patch: object, reason: string) => {
      const { record } = await (await as('admin', `/api/record/connection/${ID}`)).json<RecordAnswer<'connection'>>();
      expect((await as('admin', '/api/changes', post({ entity: 'connection', id: ID, version: record.version, patch, reason, requestId: crypto.randomUUID() }))).status).toBe(200);
    };
    await change({ finding: SECRET, flags: ['weak-flag'], priority: 1 }, `Noted: ${SECRET}`);
    await change({ finding: `${SECRET}, still`, owner: 'Alex Example' }, `New owner, because: ${SECRET}`);
    await change({ owner: 'Blair Example' }, 'Another owner');
    const sent = await as('agent', '/api/observations', post({ source: 'demo-pull', observedAt: '2026-01-05T06:00:00.000Z', items: [{ entity: 'connection', entityId: ID, field: 'finding', value: `${SECRET}, says a source` }] }));
    expect(sent.status).toBe(200);
  });
  const read = async (role: Role) => ({
    map: await (await as(role, '/api/map')).text(),
    record: await (await as(role, `/api/record/connection/${ID}`)).text(),
    ...(role !== 'limited' && { lookup: await (await as(role, '/api/lookup', post({ q: 'parentco' }))).text(), history: await (await as(role, `/api/history/connection/${ID}`)).text() }),
  });

  test.each(['limited', 'reader'] as const)('%s gets none, anywhere', async (role) => {
    for (const [name, text] of Object.entries(await read(role))) {
      expect(text, name).toContain(ID === 'awkward-desk' && name !== 'history' ? ID : 'changes');
      expect(text, name).not.toContain(SECRET);
      expect(text, name).not.toContain('weak-flag');
      for (const field of FINDINGS) expect(text, name).not.toContain(`"${field}"`);
    }
  });
  test.each(['incident', 'admin', 'agent'] as const)('%s gets them everywhere', async (role) => {
    for (const [name, text] of Object.entries(await read(role))) expect(text, name).toContain(SECRET);
  });
  test('a reader gets a change that was also about a finding without its reason, and none that was only about one', async () => {
    const { changes } = await (await as('reader', `/api/history/connection/${ID}`)).json<HistoryAnswer>();
    expect(changes[0]).toMatchObject({ reason: 'Another owner', fields: [{ field: 'owner', new: 'Blair Example' }] });
    expect(changes[1]).toMatchObject({ reason: '(hidden)', fields: [{ field: 'owner', new: 'Alex Example' }] });
    const all = (await (await as('admin', `/api/history/connection/${ID}`)).json<HistoryAnswer>()).changes;
    expect(changes).toHaveLength(all.length - 1);
  });
  test('the rest is the same for a reader and an administrator', async () => {
    const [reader, admin] = await Promise.all((['reader', 'admin'] as const).map(async (role) => (await as(role, '/api/map')).json<MapAnswer>()));
    const without = (map: MapAnswer) => ({ ...map, connections: map.connections.map((c) => Object.fromEntries(Object.entries(c).filter(([field]) => !(FINDINGS as readonly string[]).includes(field)))) });
    expect(reader).toEqual(without(admin!));
    const [one, other] = await Promise.all((['reader', 'admin'] as const).map(async (role) => (await as(role, '/api/lookup', post({ q: 'parentco' }))).json<LookupAnswer>()));
    expect(one!.hits.map(({ connections }) => connections.map(({ id }) => id))).toEqual(other!.hits.map(({ connections }) => connections.map(({ id }) => id)));
  });
});
