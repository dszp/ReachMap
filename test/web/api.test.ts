import { expect, test, vi } from 'vitest';
import { type ApiProblem, getMap, getRecord, postLookup } from '../../src/web/lib/api.ts';
import { broken, json, mapAnswer, redirected, refused, unreachable } from './open.tsx';

const html = (status: number) => new Response('<!doctype html><title>Sign in</title>', { status, headers: { 'content-type': 'text/html' } });

test.each<[string, () => Response, string]>([
  ['a redirect that was not followed', redirected, 'signed-out'],
  ['a redirect with its status', () => new Response(null, { status: 302, headers: { location: 'https://login.example.com/' } }), 'signed-out'],
  ['401', () => json({ error: 'x' }, 401), 'signed-out'],
  ['a sign-in page in place of JSON', () => html(200), 'signed-out'],
  ["the Worker's refusal", refused, 'no-access'],
  ["Cloudflare's own refusal", () => html(403), 'no-access'],
  ['a refusal of this request only', () => json({ error: 'This change did not come from the app.' }, 403), 'failed'],
  ['no such record', () => json({ error: 'Not found.' }, 404), 'not-found'],
  ['a server error', broken, 'failed'],
  ['a server error page', () => html(502), 'failed'],
  ['no network', unreachable, 'offline'],
  ['an answer that is cut off', () => new Response('{"systems":[', { headers: { 'content-type': 'application/json' } }), 'offline'],
])('%s', async (_, answer, kind) => {
  vi.stubGlobal('fetch', async () => answer());
  const problem = await getMap().then(() => undefined, (error: ApiProblem) => error);
  expect(problem?.kind).toBe(kind);
  expect(problem?.requestId, 'request ID').toBe(answer === broken ? 'request-1' : undefined);
});

test('an answer arrives as it was sent, and redirects are never followed', async () => {
  const fetch = vi.fn(async (_path: string, _init?: RequestInit) => json(mapAnswer()));
  vi.stubGlobal('fetch', fetch);
  expect(await getMap()).toEqual(mapAnswer());
  expect(fetch.mock.calls[0]![1], 'redirect').toMatchObject({ method: 'GET', redirect: 'manual' });
});
test('IDs are escaped, and search text is in the body only', async () => {
  const fetch = vi.fn(async (_path: string, _init?: RequestInit) => json({}));
  vi.stubGlobal('fetch', fetch);
  await getRecord('vendor_use', 'example-org:a/b');
  await postLookup({ q: 'secret name' });
  expect(fetch.mock.calls.map(([path]) => path)).toEqual(['/api/record/vendor_use/example-org%3Aa%2Fb', '/api/lookup']);
  expect(fetch.mock.calls[1]![1]!.body).toBe('{"q":"secret name"}');
});
