import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { toAccess } from '../../src/hosts/node/access.ts';
import { cfg, person } from '../people.ts';
import { TEAM, claims, encodePart, keys, now, otherPair, sign } from '../tokens.ts';

const auth = { ...cfg, ACCESS_TEAM: TEAM };
const personal = (o: object = {}) => claims({ sub: 'user-1', email: 'a@example.com', common_name: undefined, ...o });

/** Stands in for the team's address. Each answer is JSON, a Response or an error. */
function team({ identity = person() as unknown, certs = () => keys() as Promise<unknown> | unknown } = {}) {
  const now = { identity, certs };
  const asked: { path: string; init: RequestInit }[] = [];
  const ask = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    expect(url.origin).toBe(TEAM);
    asked.push({ path: url.pathname, init: init! });
    const answer = url.pathname.endsWith('/certs') ? await now.certs() : now.identity;
    if (answer instanceof Error) throw answer;
    return answer instanceof Response ? answer.clone() : Response.json(answer);
  });
  const count = (name: string) => asked.filter(({ path }) => path === `/cdn-cgi/access/${name}`).length;
  return { now, asked, ask: ask as typeof fetch, count };
}
const from = (assertion?: string, headers: Record<string, string> = {}) =>
  new Request('https://map.example.com/', { headers: { ...(assertion !== undefined && { 'cf-access-jwt-assertion': assertion }), ...headers } });
const start = (t = team(), identitySeconds = 60) => ({ t, ...toAccess({ auth, identitySeconds }, t.ask) });

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date', 'performance'] }); });
afterEach(() => { vi.useRealTimers(); });

describe('who gets in', () => {
  test('a person whose identity fits the rules', async () => {
    const { t, signIn } = start();
    const assertion = await sign(personal());
    expect(await signIn(from(assertion))).toEqual({ ok: true, who: { kind: 'person', role: 'admin', actor: 'a@example.com', method: 'main' } });
    const question = t.asked.find(({ path }) => path.endsWith('get-identity'))!;
    expect(question.init.headers).toEqual({ cookie: `CF_Authorization=${assertion}` });
    expect(question.init.redirect).toBe('manual');
    expect(question.init.signal).toBeInstanceOf(AbortSignal);
  });
  test('the agent, without a question about an identity', async () => {
    const { t, signIn } = start();
    expect(await signIn(from(await sign(claims())))).toMatchObject({ ok: true, who: { kind: 'agent' } });
    expect(t.count('get-identity')).toBe(0);
  });
});

describe('who does not', () => {
  const refused = async (request: Request, t = team()) => expect(await start(t).signIn(request)).toMatchObject({ ok: false });

  test('someone without the token, whatever else they send', async () => {
    const t = team();
    await refused(from(undefined, { 'cf-access-authenticated-user-email': 'a@example.com', cookie: `CF_Authorization=${await sign(personal())}` }), t);
    expect(t.asked, 'nothing was asked').toEqual([]);
  });
  test('two tokens, also if both are valid', async () => {
    const request = from(await sign(personal()));
    request.headers.append('cf-access-jwt-assertion', await sign(personal()));
    await refused(request);
  });
  test.each<[string, object]>([
    ['another app', { aud: 'other' }], ['another team', { iss: 'https://other.cloudflareaccess.com' }],
    ['an expired token', { exp: now() - 1 }], ['no end time', { exp: undefined }], ['a token for later', { nbf: now() + 120 }],
    ['a team token', { type: 'org' }], ['no email', { email: undefined }], ['an email in a list', { email: ['a@example.com'] }],
    ['a person who is also a service token', { common_name: 'agent.access' }], ['no ID', { sub: '' }],
  ])('%s', async (_, change) => {
    const t = team();
    await refused(from(await sign(personal(change))), t);
    expect(t.count('get-identity'), 'no question with a token that is not valid').toBe(0);
  });
  test('someone else\'s signature', async () => refused(from(await sign(personal(), { pair: otherPair }))));
  test.each<[string, object]>([['no algorithm', { alg: 'none', kid: 'k1' }], ['HS256', { alg: 'HS256', kid: 'k1' }], ['no key name', { alg: 'RS256' }]])('%s', async (_, head) =>
    refused(from(await sign(personal(), { head }))));
  test('claims that were changed after signing', async () => {
    const [head, , signature] = (await sign(personal({ email: 'other@example.com' }))).split('.');
    await refused(from(`${head}.${encodePart(personal())}.${signature}`));
  });
  test.each(['', 'a', 'a.b.c', '..', 'a.b.c.d'])('the header "%s"', async (text) => refused(from(text)));

  test.each<[string, unknown]>([
    ['is of someone else', person({ email: 'other@example.com' })], ['has no email', person({ email: undefined })], ['is empty', {}], ['is null', null],
    ['is a list', [person()]], ['is an error', new Error('down')], ['is a refusal', new Response('no', { status: 401 })],
    ['is a redirect', new Response(null, { status: 302, headers: { location: 'https://evil.example' } })], ['is not JSON', new Response('<html>')],
    ['has no groups', person({ groups: undefined })], ['has another group', person({ groups: [{ id: 'other' }] })], ['has another provider', person({ idp: { id: 'other' } })],
    ['is of a service token', { email: 'a@example.com', service_token_status: true, service_token_id: 'agent.access' }],
  ])('a person whose identity %s', async (_, identity) => refused(from(await sign(personal())), team({ identity })));
  test.each<[string, unknown]>([['an error', new Error('down')], ['a refusal', new Response('', { status: 500 })], ['no keys', { keys: [] }], ['something else', 'x']])(
    'everyone, while the keys are %s', async (_, answer) => refused(from(await sign(claims())), team({ certs: () => answer })));
});

describe('how long answers are kept', () => {
  const later = (seconds: number) => vi.advanceTimersByTime(seconds * 1000);

  test('an identity for the time in the settings, so a removed person is out after it', async () => {
    const { t, signIn } = start();
    const request = from(await sign(personal()));
    await signIn(request);
    t.now.identity = person({ groups: [] });
    later(59);
    expect(await signIn(request)).toMatchObject({ ok: true });
    expect(t.count('get-identity')).toBe(1);
    later(1);
    expect(await signIn(request)).toMatchObject({ ok: false });
  });
  test('an identity no longer if the time of day is set back', async () => {
    const { t, signIn } = start();
    const request = from(await sign(personal({ iat: now() - 90_000 })));
    await signIn(request);
    t.now.identity = person({ groups: [] });
    vi.setSystemTime(Date.now() - 12 * 3_600_000);
    later(60);
    expect(await signIn(request)).toMatchObject({ ok: false });
  });
  test('an identity not at all with 0', async () => {
    const { t, signIn } = start(team(), 0);
    const request = from(await sign(personal()));
    await signIn(request);
    t.now.identity = person({ groups: [] });
    expect(await signIn(request)).toMatchObject({ ok: false });
  });
  test('an identity only for its own token', async () => {
    const { t, signIn } = start();
    await signIn(from(await sign(personal())));
    await signIn(from(await sign(personal({ jti: 'another' }))));
    expect(t.count('get-identity')).toBe(2);
  });
  test('an identity never longer than the token', async () => {
    const { signIn } = start(team(), 300);
    const request = from(await sign(personal({ exp: now() + 10 })));
    expect(await signIn(request)).toMatchObject({ ok: true });
    later(11);
    expect(await signIn(request)).toMatchObject({ ok: false });
  });
  test('a failure not at all', async () => {
    const { t, signIn } = start(team({ identity: new Error('down') }));
    const request = from(await sign(personal()));
    expect(await signIn(request)).toMatchObject({ ok: false });
    t.now.identity = person();
    expect(await signIn(request)).toMatchObject({ ok: true });
  });
  test('requests at the same moment share one question', async () => {
    const { t, signIn } = start();
    const assertion = await sign(personal());
    expect(await Promise.all(Array.from({ length: 20 }, () => signIn(from(assertion))))).toHaveLength(20);
    expect([t.count('certs'), t.count('get-identity')]).toEqual([1, 1]);
  });

  test('the keys: a new one is found, and made-up names cause one download a minute at most', async () => {
    const { t, signIn, checkTeam } = start();
    await checkTeam();
    t.now.certs = () => keys('k2', otherPair);
    const request = from(await sign(claims(), { pair: otherPair, head: { alg: 'RS256', kid: 'k2' } }));
    for (let i = 0; i < 5; i++) expect(await signIn(request)).toMatchObject({ ok: false });
    expect(t.count('certs')).toBe(1);
    later(60);
    expect(await signIn(request)).toMatchObject({ ok: true });
    expect(await signIn(from(await sign(claims()))), 'the old key is gone').toMatchObject({ ok: false });
    expect(t.count('certs')).toBe(2);
  });
  test('the keys: an hour, and then nobody gets in without them', async () => {
    const { t, signIn } = start();
    const request = async () => from(await sign(claims()));
    expect(await signIn(await request())).toMatchObject({ ok: true });
    t.now.certs = () => new Error('down');
    later(3599);
    expect(await signIn(await request())).toMatchObject({ ok: true });
    later(1);
    expect(await signIn(await request())).toEqual({ ok: false, why: 'lookup-failed' });
    t.now.certs = () => keys();
    later(5);
    expect(await signIn(await request())).toMatchObject({ ok: true });
  });
});
