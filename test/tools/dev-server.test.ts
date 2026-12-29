import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { get } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { start } from '../../tools/dev-server.ts';

describe.each([
  ['pnpm dev', false, { kind: 'person', role: 'admin', actor: 'alex@example.com', method: 'main' }],
  ['pnpm dev:agent', true, { kind: 'agent', role: 'agent', actor: 'agent', method: 'token' }],
])('%s', (_name, agent, who) => {
  let server: Awaited<ReturnType<typeof start>>;
  const folder = mkdtempSync(join(tmpdir(), 'dev-server-'));

  beforeAll(async () => {
    // As when the file is started directly, without the settings that `pnpm dev` adds.
    delete process.env.X_LOCAL_OBSERVABILITY;
    delete process.env.X_LOCAL_EXPLORER;
    server = await start({ agent, port: 0, persist: join(folder, 'first') });
  }, 30_000);
  afterAll(async () => {
    await server?.stop();
    rmSync(folder, { recursive: true, force: true });
  });

  test('has no debugger port, which any website could connect to', () => expect(server.inspectorUrl).toBeUndefined());
  test('listens on this machine only, over HTTPS', () => {
    expect(server.url.protocol).toBe('https:');
    expect(server.url.hostname).toBe('127.0.0.1');
  });
  test('signs in who its config names', async () => expect(JSON.parse(await read('/api/me'))).toEqual(who));

  /** The dev server's certificate is self-signed. Only this request, to this machine, skips the check. */
  const read = (path: string) => new Promise<string>((resolve, reject) => {
    get(new URL(path, server.url), { rejectUnauthorized: false }, async (response) => resolve((await response.toArray()).join(''))).on('error', reject);
  });
  test("Wrangler's local explorer is off: its addresses reach the app", async () => {
    const page = await read('/');
    expect(page).toContain('<title>ReachMap</title>');
    for (const path of ['/cdn-cgi/local/explorer', '/cdn-cgi/local/explorer/api/d1/database', '/cdn-cgi/explorer/api/d1/database']) expect(await read(path), path).toBe(page);
  });
  test('no traces are stored, which would hold every address', async () => {
    await read('/vendors/example');
    const stored = readdirSync(join(folder, 'first', 'v3'));
    expect(stored).toContain('d1'); // so this is the folder that Wrangler writes to
    expect(stored).not.toContain('observability');
  });
  test('says so when the port is in use, instead of waiting forever', async () => {
    await expect(start({ agent, port: Number(server.url.port), persist: join(folder, 'second') })).rejects.toThrow(/already in use/);
  });
});
