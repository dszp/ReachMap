import type { AddressInfo } from 'node:net';
import { connect } from 'node:net';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { toServer } from '../../src/hosts/node/server.ts';
import type { Database } from '../../src/server/database.ts';
import type { SignIn } from '../../src/server/handle.ts';
import { seed } from '../fixture.ts';
import { env } from './cloudflare.ts';

const PUBLIC = 'https://map.example.com';
const signIn: SignIn = async ({ headers }) => (headers.get('x-test') === 'yes' ? { ok: true, who: { kind: 'person', role: 'admin', actor: 'a@example.com', method: 'main' } } : { ok: false, why: 'no-access' });
const server = toServer({ db: env.DB as Database, signIn }, PUBLIC);
let port: number;
beforeAll(async () => {
  for (const level of ['log', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => {});
  await seed(env.DB);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as AddressInfo).port;
});
afterAll(() => { server.closeAllConnections(); server.close(); });
const ask = (path: string, init: RequestInit & { headers?: Record<string, string> } = {}, isIn = true) =>
  fetch(`http://127.0.0.1:${port}${path}`, { ...init, headers: { ...(isIn && { 'x-test': 'yes' }), ...init.headers } });
/** Exactly these bytes, which fetch would not send. */
const raw = (text: string) => new Promise<string>((resolve, reject) => {
  let answer = '';
  const socket = connect(port, '127.0.0.1', () => socket.write(text));
  socket.setTimeout(3000, () => { socket.destroy(); reject(new Error('The connection stays open')); });
  socket.on('data', (data) => { answer += data; }).on('close', () => resolve(answer)).on('error', () => resolve(answer));
});

test('health is the only answer without a sign-in, and says nothing more', async () => {
  const response = await ask('/health', {}, false);
  expect([response.status, await response.text()]).toEqual([200, 'ok']);
  for (const path of ['/', '/api/map', '/health/', '/health?x', '//health', '/assets/x.js', '/HEALTH']) expect((await ask(path, {}, false)).status, path).toBe(403);
  expect((await ask('/health', { method: 'POST' }, false)).status, 'POST').toBe(403);
});
test('the page and the data', async () => {
  const page = await ask('/');
  expect([page.status, page.headers.get('content-type')]).toEqual([200, 'text/html; charset=utf-8']);
  expect(page.headers.get('content-security-policy')).toContain("default-src 'none'");
  expect((await (await ask('/api/map')).json() as { vendors: unknown[] }).vendors.length).toBeGreaterThan(0);
  const head = await ask('/api/map', { method: 'HEAD' });
  expect([head.status, await head.text()]).toEqual([200, '']);
});
describe('a change', () => {
  const change = (headers: Record<string, string>) => ask('/api/lookup', { method: 'POST', body: '{"q":"x"}', headers: { 'content-type': 'application/json', ...headers } });
  test('is taken from the app\'s own address', async () => expect((await change({ origin: PUBLIC })).status).toBe(200));
  test.each<[string, Record<string, string>]>([
    ['no address', {}], ['another website', { origin: 'https://evil.example' }], ['the address that the server listens on', { origin: 'http://127.0.0.1' }],
    ['another website that says it is the app', { origin: 'https://evil.example', 'x-forwarded-host': 'evil.example', 'x-forwarded-proto': 'https', forwarded: 'host=evil.example' }],
  ])('is refused from %s', async (_, headers) => expect((await change(headers)).status).toBe(403));
  test('is refused if the Host header is the other website', async () =>
    expect(await raw('POST /api/lookup HTTP/1.1\r\nHost: evil.example\r\nX-Test: yes\r\nOrigin: https://evil.example\r\nContent-Type: application/json\r\nContent-Length: 9\r\nConnection: close\r\n\r\n{"q":"x"}')).toMatch(/^HTTP\/1\.1 403 /));
});
test('a body that is too large is refused', async () =>
  expect((await ask('/api/lookup', { method: 'POST', body: JSON.stringify({ q: 'x'.repeat(600_000) }), headers: { origin: PUBLIC, 'content-type': 'application/json' } })).status).toBe(413));
test('someone who is refused is not waited for', async () => {
  const answer = await raw(`POST /api/lookup HTTP/1.1\r\nHost: a\r\nContent-Length: 100000\r\n\r\nstart`);
  expect(answer).toMatch(/^HTTP\/1\.1 403 /);
  expect(answer.toLowerCase()).toContain('connection: close');
});
test.each(['GET http://evil.example/ HTTP/1.1', 'TRACE / HTTP/1.1', 'OPTIONS * HTTP/1.1'])('%s is refused', async (line) =>
  expect(await raw(`${line}\r\nHost: a\r\nX-Test: yes\r\nConnection: close\r\n\r\n`)).toMatch(/^HTTP\/1\.1 4\d\d /));
test('requests that are sent without waiting for an answer end the connection', async () => {
  const answer = await raw('GET /health HTTP/1.1\r\nHost: a\r\n\r\n'.repeat(500));
  expect(answer.match(/HTTP\/1\.1/g)?.length ?? 0).toBeLessThan(5);
  expect((await ask('/health', {}, false)).status, 'others are still answered').toBe(200);
});
test('a request with two lengths is refused', async () =>
  expect(await raw('POST / HTTP/1.1\r\nHost: a\r\nContent-Length: 1\r\nTransfer-Encoding: chunked\r\n\r\n0\r\n\r\n')).toMatch(/^HTTP\/1\.1 400 /));
test('a long token fits', async () => expect((await ask('/api/me', { headers: { cookie: 'x'.repeat(40_000) } })).status).toBe(200));
