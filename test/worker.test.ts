import { createExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { AccessContext } from '../src/server/auth.ts';
import { files } from '../src/server/client.gen.ts';
import worker from '../src/hosts/cloudflare/index.ts';
import { routes } from '../src/server/routes.ts';
import { type As, ORIGIN, access, call, cfg, person, send } from './call.ts';
import { resetDatabase } from './database.ts';

const CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'";
const REFUSED = "You don't have access to this app.";
const json = { 'content-type': 'application/json' };
const change = { method: 'POST', headers: { ...json, origin: ORIGIN }, body: '{}' };

/** Every console call, as [level, ...arguments]. */
let logs: unknown[][];
beforeEach(() => {
  logs = [];
  for (const level of ['log', 'info', 'debug', 'warn', 'error'] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void logs.push([level, ...args]));
  }
  files['/app.js'] = { type: 'text/javascript; charset=utf-8', body: 'APP-MARKER' };
  files['/pixel.png'] = { type: 'image/png', body: 'AP+A', base64: true };
});
afterEach(() => {
  delete files['/app.js'];
  delete files['/pixel.png'];
  vi.restoreAllMocks();
});
const route = (pattern: string) => routes.find((r) => r.pattern === pattern)!;

describe('someone without a rule', () => {
  const stranger = () => access(person({ email: 'stranger@example.com', groups: [] }));
  const paths = ['/', '/app.js', '/index.html', '/pixel.png', '/api/me', '/api/nope', '/api', '/vendors/parentco', '//api/me', '/api/%zz', '/favicon.ico', '/cdn-cgi/x'];
  const refused = async (response: Response, body = REFUSED) => {
    expect(response.status, 'status').toBe(403);
    expect(await response.text(), 'body').toBe(body);
    expect(Object.fromEntries(response.headers), 'headers').toEqual({
      'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer',
      'x-content-type-options': 'nosniff', 'cross-origin-opener-policy': 'same-origin', 'content-security-policy': CSP,
    });
  };

  test.each(paths)('%s refuses when Access did not run', async (p) => refused(await call(p, 'none')));
  test.each(paths)('%s refuses a signed-in stranger', async (p) => refused(await send(p, stranger())));
  test.each(['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'])('%s refuses before it looks at the path', async (method) => {
    for (const p of ['/', '/api/me', '/api/nope']) await refused(await send(p, stranger(), { method, headers: change.headers }));
  });
  test('HEAD refuses, with no body', async () => refused(await call('/api/me', 'none', { method: 'HEAD' }), ''));

  test.each(routes.map(({ method, pattern }) => [method, pattern] as const))('%s %s refuses them, and does not run', async (method, pattern) => {
    const handle = vi.spyOn(routes.find((r) => r.method === method && r.pattern === pattern)!, 'handle');
    const init = method === 'GET' ? {} : { ...change, method };
    const path = pattern.replace(':entity', 'vendor').replace(':id', 'parentco');
    await refused(await call(path, 'none', init));
    await refused(await send(path, stranger(), init));
    expect(handle).not.toHaveBeenCalled();
  });
  test('every cause gives the same answer, and logs only its own word', async () => {
    const causes = {
      'not-configured': send('/api/me', access(person()), {}, { ACCESS_AUD: '' }),
      'no-access': send('/api/me', undefined),
      'wrong-app': send('/api/me', access(person(), 'other')),
      'lookup-failed': send('/api/me', access(null)),
      'no-rule-matched': send('/api/me', stranger()),
    };
    for (const response of Object.values(causes)) await refused(await response);
    expect(logs).toHaveLength(5);
    for (const why of Object.keys(causes)) expect(logs, why).toContainEqual(['warn', why]);
  });

  describe('an Access context that throws when read', () => {
    const throwing = (name: string, rest: object = {}) => Object.defineProperty({ ...rest }, name, { enumerable: true, get() { throw new Error('ERROR-MARKER'); } });
    test.each<[string, unknown]>([
      ['aud', throwing('aud', access(person()))], ['idp', access(throwing('idp', person()))],
      ['groups', access(throwing('groups', person()))], ["a group's ID", access(person({ groups: [throwing('id')] }))],
    ])('%s', async (_, context) => {
      await refused(await send('/', context as AccessContext));
      expect(logs).toEqual([['warn', 'lookup-failed']]);
    });
    test('ctx.access itself', async () => {
      const ctx = Object.defineProperty(createExecutionContext(), 'access', { get() { throw new TypeError('ERROR-MARKER'); } });
      await refused(await worker.fetch(new Request<unknown, IncomingRequestCfProperties>(ORIGIN), { ...env, ...cfg }, ctx));
      expect(logs).toEqual([['error', { event: 'access-check-failed', error: 'TypeError' }]]);
    });
  });

  test('headers cannot stand in for Access', async () => {
    const headers = { 'cf-access-authenticated-user-email': 'owner@example.com', 'cf-access-jwt-assertion': 'x.y.z', 'cf-access-client-id': cfg.AGENT_TOKEN_ID, cookie: 'CF_Authorization=x.y.z' };
    await refused(await call('/api/me', 'none', { headers }));
  });

  test('no route handler runs', async () => {
    const handle = vi.spyOn(route('/api/me'), 'handle');
    await call('/api/me', 'none');
    expect(handle).not.toHaveBeenCalled();
  });
});

describe('/api/me', () => {
  test.each<[As, object]>([
    ['main', { kind: 'person', role: 'admin', actor: 'a@example.com', method: 'main' }],
    ['backup', { kind: 'person', role: 'admin', actor: 'owner@example.com', method: 'backup' }],
    ['agent', { kind: 'agent', role: 'agent', actor: 'agent', method: 'token' }],
  ])('says who %s is and nothing more', async (as, who) => {
    const response = await call('/api/me', as);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toMatch(/^application\/json/);
    expect(await response.json()).toEqual(who);
  });
});

describe('files and paths', () => {
  const page = files['/index.html']!.body;

  test.each(['/', '/index.html', '/vendors/parentco', '/constructor', '/__proto__', '/apis'])('%s returns the app', async (p) => {
    const response = await call(p, 'main');
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(await response.text()).toBe(page);
  });
  test('a text file is returned as it is', async () => {
    const response = await call('/app.js', 'main');
    expect(response.headers.get('content-type')).toBe('text/javascript; charset=utf-8');
    expect(await response.text()).toBe('APP-MARKER');
  });
  test('a binary file is decoded', async () => {
    const response = await call('/pixel.png', 'main');
    expect(response.headers.get('content-type')).toBe('image/png');
    expect([...new Uint8Array(await response.arrayBuffer())]).toEqual([0, 255, 128]);
  });
  test.each(['/api', '/api/', '/api/nope', '/api/me/x', '/api/%zz', '/api/__proto__'])('%s returns 404 JSON', async (p) => {
    const response = await call(p, 'main');
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: 'Not found.' });
  });
  test.each([['/', 200], ['/api/me', 200], ['/api/nope', 404]])('HEAD %s returns %i and no body', async (p, status) => {
    const response = await call(p, 'main', { method: 'HEAD' });
    expect(response.status).toBe(status);
    expect(await response.text()).toBe('');
  });
  test.each(['/', '/api/me', '/vendors/parentco'])('a method that %s does not have returns 405', async (p) => {
    const response = await call(p, 'main', change);
    expect(response.status).toBe(405);
    expect(response.headers.get('allow')).toBe('GET, HEAD');
    expect(await response.json()).toEqual({ error: 'This address does not accept that method.' });
  });
});

describe('a route with a parameter', () => {
  beforeEach(() => void routes.push(
    { method: 'GET', pattern: '/api/things/:id', needs: 'read', handle: ({ params }) => Response.json(params) },
    { method: 'PATCH', pattern: '/api/things/:id', needs: 'read', handle: ({ params, who }) => Response.json({ ...params, by: who.actor }) },
  ));
  afterEach(() => void routes.splice(-2));

  test('gets the decoded value, and the log has only the pattern', async () => {
    expect(await (await call('/api/things/a%3Ab?x=1', 'main')).json()).toEqual({ id: 'a:b' });
    expect(logs).toEqual([['log', { route: '/api/things/:id', method: 'GET', status: 200, requestId: expect.any(String) }]]);
  });
  test('is chosen by method, and gets who made the request', async () =>
    expect(await (await call('/api/things/a', 'main', { ...change, method: 'PATCH' })).json()).toEqual({ id: 'a', by: 'a@example.com' }));
  test('says which methods the path has', async () =>
    expect((await call('/api/things/a', 'main', { ...change, method: 'DELETE' })).headers.get('allow')).toBe('GET, HEAD, PATCH'));
  test.each(['/api/things/', '/api/things/%zz', '/api/things/a/b', '/api/things'])('%s does not match', async (p) =>
    expect((await call(p, 'main')).status).toBe(404));
});

describe('security headers', () => {
  const sent = async (response: Response, status: number) => {
    expect(response.status, 'status').toBe(status);
    for (const [name, value] of Object.entries({
      'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff',
      'cross-origin-opener-policy': 'same-origin', 'content-security-policy': CSP,
    })) expect(response.headers.get(name), name).toBe(value);
    expect(response.headers.get('access-control-allow-origin'), 'CORS').toBeNull();
  };
  test.each([['/', 200], ['/app.js', 200], ['/api/me', 200], ['/vendors/parentco', 200], ['/api/nope', 404]])('%s sends the security headers', async (p, status) =>
    sent(await call(p, 'main'), status));
  test('403 for a stranger', async () => sent(await call('/', 'none'), 403));
  test('403 for another Origin', async () => sent(await call('/api/me', 'main', { ...change, headers: json }), 403));
  test('405', async () => sent(await call('/api/me', 'main', change), 405));
  test('415', async () => sent(await call('/api/me', 'main', { method: 'POST', headers: { origin: ORIGIN } }), 415));
  test('500', async () => {
    vi.spyOn(route('/api/me'), 'handle').mockRejectedValue(new Error('x'));
    await sent(await call('/api/me', 'main'), 500);
  });
  test('a handler cannot weaken them', async () => {
    vi.spyOn(route('/api/me'), 'handle').mockResolvedValue(new Response('', { headers: { 'cache-control': 'public', 'content-security-policy': "default-src *" } }));
    await sent(await call('/api/me', 'main'), 200);
  });
});

describe("a browser change needs the app's own Origin and JSON", () => {
  // 405 comes after both checks, so it means that the request passed them.
  const PASSED = 405;
  const post = (as: As, headers: Record<string, string> | [string, string][], method = 'POST') => call('/api/me', as, { method, headers });

  test.each<[string, string | undefined]>([
    ['no Origin', undefined], ['another Origin', 'https://other.example.com'], ['"null"', 'null'], ['an empty Origin', ''],
    ['another scheme', 'http://map.example.com'], ['another port', 'https://map.example.com:8443'],
    ['a longer host', 'https://map.example.com.other.example'], ['a trailing slash', `${ORIGIN}/`], ['capitals', 'https://MAP.example.com'],
    ['a path', `${ORIGIN}/x`], ['two in one header', `${ORIGIN}, ${ORIGIN}`], ['not a URL', 'map.example.com'],
  ])('%s: 403', async (_, origin) => {
    const response = await post('main', origin === undefined ? json : { ...json, origin });
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: 'This change did not come from the app. Reload the page and try again.' });
  });
  test('two Origin headers: 403', async () => {
    expect((await post('main', [['content-type', 'application/json'], ['origin', ORIGIN], ['origin', 'https://other.example.com']])).status).toBe(403);
    expect((await post('main', [['content-type', 'application/json'], ['origin', ORIGIN], ['origin', ORIGIN]])).status).toBe(403);
  });
  test.each(['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'])('%s is checked', async (method) => {
    expect((await post('main', json, method)).status, 'without Origin').toBe(403);
    expect((await post('main', { ...json, origin: ORIGIN }, method)).status, 'with Origin').toBe(PASSED);
  });
  test('the backup sign-in is checked too', async () => {
    expect((await post('backup', json)).status).toBe(403);
    expect((await post('backup', { ...json, origin: ORIGIN })).status).toBe(PASSED);
  });
  test.each(['GET', 'HEAD'])('%s needs neither', async (method) => expect((await post('main', {}, method)).status).toBe(200));

  test.each<[string, string | undefined]>([
    ['none', undefined], ['text/plain', 'text/plain'], ['a form', 'application/x-www-form-urlencoded'], ['JSON named inside another type', 'text/plain; x=application/json'],
    ['a longer name', 'application/jsonp'], ['two types', 'application/json, text/plain'],
  ])('content type %s: 415, for a person and for the agent', async (_, type) => {
    const headers: Record<string, string> = type === undefined ? {} : { 'content-type': type };
    const response = await post('main', { ...headers, origin: ORIGIN });
    expect(response.status, 'person').toBe(415);
    expect(await response.json()).toEqual({ error: 'Send JSON.' });
    expect((await post('agent', headers)).status, 'agent').toBe(415);
  });
  test.each(['application/json', 'application/json; charset=utf-8', 'Application/JSON;charset=UTF-8'])('content type %s passes', async (type) =>
    expect((await post('main', { origin: ORIGIN, 'content-type': type })).status).toBe(PASSED));
  test('the agent needs no Origin', async () => expect((await post('agent', json)).status).toBe(PASSED));
});

describe('logs', () => {
  test('an error shows and logs no details', async () => {
    vi.spyOn(route('/api/me'), 'handle').mockRejectedValue(new TypeError('ERROR-MARKER'));
    const response = await call('/api/me?q=QUERY-MARKER', 'main', { headers: { 'x-test': 'HEADER-MARKER' } });
    expect(response.status).toBe(500);
    const body = await response.json<{ requestId: string }>();
    expect(body).toEqual({ error: 'Something went wrong.', requestId: expect.stringMatching(/^[0-9a-f-]{36}$/) });
    expect(logs).toEqual([['error', { route: '/api/me', method: 'GET', status: 500, requestId: body.requestId, error: 'TypeError' }]]);
  });
  test.each<[string, unknown]>([
    ['text', 'ERROR-MARKER'], ['nothing', undefined], ['null', null],
    ['an error without a constructor', Object.defineProperty(new Error('ERROR-MARKER'), 'constructor', { value: undefined })],
    ['an error whose constructor is data', Object.defineProperty(new Error('x'), 'constructor', { value: { name: 'ERROR-MARKER' } })],
    ['an error whose class name is an object', Object.defineProperty(new Error('x'), 'constructor', { value: Object.defineProperty(class {}, 'name', { value: { text: 'ERROR-MARKER' } }) })],
    ['an error whose class name is a sentence', Object.defineProperty(new Error('x'), 'constructor', { value: Object.defineProperty(class {}, 'name', { value: 'no such ERROR-MARKER' }) })],
    ['an error whose class name has a line after it', Object.defineProperty(new Error('x'), 'constructor', { value: Object.defineProperty(class {}, 'name', { value: 'Error\nERROR-MARKER' }) })],
    ['an error whose constructor throws', Object.defineProperty(new Error('x'), 'constructor', { get() { throw new Error('ERROR-MARKER'); } })], ['an error with a made-up name', Object.assign(new Error('x'), { name: 'ERROR-MARKER' })],
    ['an object without a prototype', Object.create(null)],
  ])('a thrown value that is %s is not repeated', async (_, thrown) => {
    vi.spyOn(route('/api/me'), 'handle').mockRejectedValue(thrown);
    const response = await call('/api/me', 'main');
    expect(response.status).toBe(500);
    expect(await response.text() + JSON.stringify(logs)).not.toContain('MARKER');
    expect(logs).toEqual([['error', expect.objectContaining({ status: 500, error: expect.stringMatching(/^(unknown|Error)$/) })]]);
  });
  test.each([
    ['/api/me?q=QUERY', '/api/me', 200], ['/api/secretpath', '/api/*', 404], ['/vendors/secretpath', '/*', 200], ['/app.js', '/*', 200],
  ])('%s is logged as %s', async (p, pattern, status) => {
    await call(p, 'main');
    expect(logs).toEqual([['log', { route: pattern, method: 'GET', status, requestId: expect.any(String) }]]);
  });
});

describe('access_event', () => {
  beforeEach(resetDatabase);
  const events = async () => (await env.DB.prepare('SELECT * FROM access_event ORDER BY id').all()).results;

  test('a backup sign-in is recorded once per hour per person', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-01-02T03:04:05.000Z') });
    try {
      const first = { id: 1, at: '2026-01-02T03:04:05.000Z', actor: 'owner@example.com', method: 'backup', action: 'backup-sign-in', entity: null, entity_id: null };
      await call('/', 'backup');
      expect(await events(), 'first request').toEqual([first]);
      await Promise.all(['/', '/api/me', '/app.js', '/api/nope'].map((p) => call(p, 'backup')));
      vi.setSystemTime(new Date('2026-01-02T04:04:04.999Z'));
      await call('/', 'backup');
      expect(await events(), 'within the hour').toEqual([first]);
      vi.setSystemTime(new Date('2026-01-02T04:04:05.000Z'));
      await call('/', 'backup');
      const second = { ...first, id: 2, at: '2026-01-02T04:04:05.000Z' };
      expect(await events(), 'an hour later').toEqual([first, second]);
      await send('/', access({ email: 'other@example.com', idp: { id: 'idp-backup' } }), {}, { BACKUP_ADMIN_EMAIL: 'other@example.com' });
      expect(await events(), 'another person').toEqual([first, second, { ...second, id: 3, actor: 'other@example.com' }]);
    } finally {
      vi.useRealTimers();
    }
  });
  test('several first requests at once record one row', async () => {
    await Promise.all(Array.from({ length: 8 }, () => call('/', 'backup')));
    expect(await events()).toHaveLength(1);
  });
  test('another action by the same person does not hide the sign-in', async () => {
    await env.DB.prepare("INSERT INTO access_event (at, actor, method, action) VALUES (?, 'owner@example.com', 'backup', 'export')").bind(new Date().toISOString()).run();
    await call('/', 'backup');
    expect((await events()).map((e) => e.action)).toEqual(['export', 'backup-sign-in']);
  });
  test('the main sign-in, the agent and a refused person are not recorded', async () => {
    await call('/', 'main');
    await call('/', 'agent');
    await send('/', access({ email: 'a@example.com', idp: { id: 'idp-backup' } }));
    expect(await events()).toEqual([]);
  });
  test('when it cannot be recorded, the person gets in and the failure is logged', async () => {
    await env.DB.exec('DROP TABLE access_event');
    const response = await call('/api/me', 'backup');
    expect(response.status).toBe(200);
    expect(logs).toEqual([
      ['error', { event: 'backup-sign-in-not-recorded', requestId: expect.any(String), error: 'Error' }],
      ['log', { route: '/api/me', method: 'GET', status: 200, requestId: expect.any(String) }],
    ]);
  });

  test('when the database never answers, the person gets in after 2 seconds', async () => {
    const unhandled = vi.fn((event: Event) => event.preventDefault());
    addEventListener('unhandledrejection', unhandled);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const { promise, reject } = Promise.withResolvers<never>();
      const DB = { prepare: () => ({ bind: () => ({ run: () => promise }) }) } as unknown as D1Database;
      let response: Response | undefined;
      const sent = send('/api/me', access({ email: 'owner@example.com', idp: { id: 'idp-backup' } }), {}, { DB }).then((r) => { response = r; });
      await vi.advanceTimersByTimeAsync(1999);
      expect(response, 'before 2 seconds').toBeUndefined();
      await vi.advanceTimersByTimeAsync(1);
      await sent;
      expect(response?.status, 'after 2 seconds').toBe(200);
      expect(logs[0]).toEqual(['error', { event: 'backup-sign-in-not-recorded', requestId: expect.any(String), error: 'TimedOut' }]);
      vi.useRealTimers();
      reject(new Error('late'));
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(unhandled, 'late rejection').not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
      removeEventListener('unhandledrejection', unhandled);
    }
  });
  test('the 2 second timer is cleared once the sign-in is recorded', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const run = vi.fn(async () => ({}));
      const DB = { prepare: () => ({ bind: () => ({ run }) }) } as unknown as D1Database;
      await send('/', access({ email: 'owner@example.com', idp: { id: 'idp-backup' } }), {}, { DB });
      expect(run).toHaveBeenCalledOnce();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});
