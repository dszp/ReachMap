import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import dev from '../src/hosts/cloudflare/dev.ts';
import worker from '../src/hosts/cloudflare/index.ts';
import { call } from './call.ts';

const ctx = { access: undefined } as unknown as ExecutionContext;
let real: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  real = vi.spyOn(worker, 'fetch').mockImplementation(async () => new Response('REAL'));
});
afterEach(() => void vi.restoreAllMocks());

/** A request as the dev server passes it on. The Request class would tidy the address, so this holds the exact text. */
const ask = (url: string, host: string | null, init: { method?: string; headers?: Record<string, string> } = {}) => {
  const headers = new Headers(init.headers);
  if (host !== null) headers.set('host', host);
  return { url, method: init.method ?? 'GET', headers } as Parameters<typeof dev.fetch>[0];
};

test.each([
  ['http://localhost:8787/', 'localhost:8787'], ['http://127.0.0.1:8787/api/me?x=1', '127.0.0.1:8787'],
  ['http://localhost/', 'localhost'], ['http://127.0.0.1/', '127.0.0.1'], ['http://localhost:1/', 'localhost:1'],
])('%s with Host %s reaches the real Worker unchanged', async (url, host) => {
  const request = ask(url, host);
  expect(await (await dev.fetch(request, env, ctx)).text()).toBe('REAL');
  expect(real).toHaveBeenCalledOnce();
  const [passed, passedEnv, passedCtx] = real.mock.calls[0]!;
  expect(passed, 'request').toBe(request);
  expect(passedEnv, 'env').toBe(env);
  expect(passedCtx, 'ctx').toBe(ctx);
});

describe('refused, with the same answer as the app', () => {
  const both = (host: string): [string, string, string] => [host, `http://${host}/`, host];
  test.each<[string, string, string | null]>([
    ...[
      'evil.example:8787', 'localhost.', 'localhost.:8787', '127.0.0.1.', 'LOCALHOST', 'Localhost:8787', 'localhost.evil.example', '127.0.0.1.evil.example',
      'evil-localhost', 'xlocalhost', 'app.localhost', '127.0.0.2', '127.1', '2130706433', '0x7f.0.0.1', '0177.0.0.1', '0.0.0.0', '[::1]:8787', '[::ffff:127.0.0.1]',
      'localhost@evil.example', 'localhost:8787@evil.example', 'evil.example@localhost', 'localhost#.evil.example', 'localhost/.evil.example', 'localhost\\.evil.example',
    ].map(both),
    ['a foreign Host with a local address', 'http://localhost:8787/', 'evil.example:8787'],
    ['a local Host with a foreign address', 'http://evil.example:8787/', 'localhost:8787'],
    ['two local names that disagree', 'http://localhost:8787/', '127.0.0.1:8787'],
    ['ports that disagree', 'http://localhost:8787/', 'localhost:9999'],
    ['a short spelling that the address hides', 'http://127.0.0.1:8787/', '127.1:8787'],
    ['capitals that the address hides', 'http://localhost:8787/', 'LOCALHOST:8787'],
    ['a user name before a local address', 'http://evil.example@localhost:8787/', 'localhost:8787'],
    ['a password before a local address', 'http://:x@localhost:8787/', 'localhost:8787'],
    ['no Host', 'http://localhost:8787/', null], ['an empty Host', 'http://localhost:8787/', ''],
    ['two Hosts', 'http://localhost:8787/', 'localhost:8787, localhost:8787'],
    ['a port that is not a number', 'http://localhost:8787/', 'localhost:x'], ['an empty port', 'http://localhost/', 'localhost:'],
    ['an address that is not a URL', 'localhost:8787', 'localhost:8787'], ['no address', '', 'localhost:8787'],
  ])('%s', async (_, url, host) => {
    const normal = await refusal();
    const response = await dev.fetch(ask(url, host), env, ctx);
    expect(response.status).toBe(403);
    expect(await response.text()).toBe("You don't have access to this app.");
    expect([...response.headers]).toEqual([...normal.headers]);
    expect(real).not.toHaveBeenCalled();
  });

  test.each(['HEAD', 'POST', 'OPTIONS'])('%s, even with a matching foreign Origin', async (method) => {
    const response = await dev.fetch(ask('http://evil.example:8787/api/me', 'evil.example:8787', {
      method, headers: { origin: 'http://evil.example:8787', 'content-type': 'application/json' },
    }), env, ctx);
    expect(response.status).toBe(403);
    expect(real).not.toHaveBeenCalled();
  });
  test('a WebSocket upgrade', async () => {
    const response = await dev.fetch(ask('http://evil.example:8787/', 'evil.example:8787', { headers: { upgrade: 'websocket', connection: 'Upgrade' } }), env, ctx);
    expect(response.status).toBe(403);
    expect(real).not.toHaveBeenCalled();
  });
});

/** The real Worker's own refusal, to compare with. */
async function refusal(): Promise<Response> {
  real.mockRestore();
  const response = await call('/', 'none');
  real = vi.spyOn(worker, 'fetch').mockImplementation(async () => new Response('REAL'));
  return response;
}
