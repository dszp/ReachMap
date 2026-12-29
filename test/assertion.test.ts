import { describe, expect, test } from 'vitest';
import { authenticate } from '../src/server/auth.ts';
import { access, cfg, person } from './call.ts';
import { TEAM, claims, encodePart as part, keys, now, otherPair as other, sign } from './tokens.ts';

const settings = { ...cfg, ACCESS_TEAM: TEAM };
const ask = (assertion: string | null, o: { env?: object; identity?: unknown; keys?: () => Promise<unknown> } = {}) =>
  authenticate(access(o.identity), { ...settings, ...o.env }, assertion, o.keys ?? (() => keys()));

describe('a service token, for which Access gives no identity', () => {
  test('gets in as the agent', async () =>
    expect(await ask(await sign(claims()))).toEqual({ ok: true, who: { kind: 'agent', role: 'agent', actor: 'agent', method: 'token' } }));
  test('gets in when the audience is a list', async () => expect(await ask(await sign(claims({ aud: ['x', 'aud'] })))).toMatchObject({ ok: true }));

  test.each<[string, object]>([
    ['another service token', { common_name: 'other.access' }],
    ['no service token', { common_name: undefined }],
    ['another app', { aud: 'other' }],
    ['another team', { iss: 'https://other.cloudflareaccess.com' }],
    ['an expired token', { exp: now() - 1 }],
    ['no end time', { exp: undefined }],
    ['a person', { sub: 'some-id', email: 'a@example.com' }],
    ['a person without an email', { sub: 'some-id' }],
    ['an email without a person', { email: 'a@example.com' }],
    ['a team token', { type: 'org' }],
  ])('is refused: %s', async (_, change) => expect(await ask(await sign(claims(change)))).toMatchObject({ ok: false }));

  test('is refused with someone else\'s signature', async () => expect(await ask(await sign(claims(), { pair: other }))).toMatchObject({ ok: false }));
  test('is refused when the claims were changed after signing', async () => {
    const [head, , signature] = (await sign(claims({ common_name: 'other.access' }))).split('.');
    expect(await ask(`${head}.${part(claims())}.${signature}`)).toMatchObject({ ok: false });
  });
  test.each<[string, object]>([['no algorithm', { alg: 'none', kid: 'k1' }], ['another algorithm', { alg: 'HS256', kid: 'k1' }], ['an unknown key', { alg: 'RS256', kid: 'k2' }], ['no key name', { alg: 'RS256' }]])(
    'is refused with %s', async (_, head) => expect(await ask(await sign(claims(), { head }))).toMatchObject({ ok: false }));
  test.each(['', 'a', 'a.b', 'a.b.c', 'a.b.c.d', '..'])('is refused when the header is "%s"', async (text) => expect(await ask(text)).toMatchObject({ ok: false }));
  test('is refused without the header', async () => expect(await ask(null)).toMatchObject({ ok: false }));
  test.each(['ACCESS_TEAM', 'AGENT_TOKEN_ID'])('is refused without the setting %s', async (name) =>
    expect(await ask(await sign(claims()), { env: { [name]: ' ' } })).toMatchObject({ ok: false }));
  test('is refused when the keys can\'t be read', async () =>
    expect(await ask(await sign(claims()), { keys: () => Promise.reject(new Error('down')) })).toEqual({ ok: false, why: 'lookup-failed' }));
  test('is refused for a request that Access gave to another app', async () =>
    expect(await authenticate(access(undefined, 'other'), settings, await sign(claims()), () => keys())).toEqual({ ok: false, why: 'wrong-app' }));
  test('is refused for a request that did not pass Access', async () =>
    expect(await authenticate(undefined, settings, await sign(claims()), () => keys())).toEqual({ ok: false, why: 'no-access' }));
});

test('a person is judged by the identity, whatever the header says', async () => {
  expect(await ask(await sign(claims()), { identity: person({ groups: [] }) })).toMatchObject({ ok: false });
  expect(await ask('a.b.c', { identity: person() })).toMatchObject({ ok: true, who: { method: 'main' } });
});
