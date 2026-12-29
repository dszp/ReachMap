import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, closeSync, existsSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { type Server, createServer } from 'node:https';
import { createRequire } from 'node:module';
import { type AddressInfo, connect as tcpConnect, createServer as createTcpServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { connect, localCertificate } from '../../cli/client.ts';
import { type Backup, FORMAT } from '../../src/shared/inventory.ts';
import { start } from '../../tools/dev-server.ts';
import { rows, seed } from '../fixture.ts';
import { MIGRATIONS } from './migrations.ts';

// The tool as a real process, over real HTTPS: first against a server that misbehaves on request,
// then against the local agent server with a real database.

const folder = mkdtempSync(join(tmpdir(), 'vmap-'));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

const ID = 'made-up-client-id.access';
const SECRET = 'made-up-client-secret-value';
type Env = Record<string, string | undefined>;
/** The surrounding settings are left out, so that a real VMAP_URL can never be used here. */
const clean = (env: Env) => ({ PATH: process.env.PATH, HOME: folder, ...env });
const begin = (args: string[], env: Env, input = '') => {
  const child = spawn(process.execPath, ['cli/vmap.ts', ...args], { env: clean(env) as NodeJS.ProcessEnv });
  let out = '';
  let err = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { err += d; });
  child.stdin.on('error', () => {}); // it may exit without reading
  child.stdin.end(input);
  return { child, ended: new Promise<{ code: number | null; out: string; err: string; all: string }>((resolve) => { child.on('close', (code) => resolve({ code, out, err, all: out + err })); }) };
};
const vmap = (args: string[], env: Env = {}, input?: string) => begin(args, env, input).ended;
const path = (name: string) => join(folder, name);

/** The private key that ships with Miniflare in every copy, for a server that only these tests start. It is read, never stored here. */
function localKey(): string {
  const miniflare = createRequire(createRequire(import.meta.url).resolve('wrangler')).resolve('miniflare');
  return /-----BEGIN EC PRIVATE KEY-----[^`]+?-----END EC PRIVATE KEY-----/.exec(readFileSync(miniflare, 'utf8'))![0];
}

describe('against a server that misbehaves', () => {
  let server: Server;
  let port: number;
  let requests: IncomingMessage[];
  let answer: (request: IncomingMessage, response: ServerResponse) => void;
  const reply = (status: number, type: string, body: string, headers = {}) => { answer = (_, response) => response.writeHead(status, { 'content-type': type, ...headers }).end(body); };
  beforeAll(async () => {
    server = createServer({ cert: localCertificate(), key: localKey() }, (request, response) => {
      requests.push(request);
      request.resume().on('end', () => answer(request, response));
    });
    await new Promise<void>((resolve) => { server.listen(0, '0.0.0.0', resolve); });
    port = (server.address() as AddressInfo).port;
  });
  afterAll(() => { server.closeAllConnections(); server.close(); });
  beforeEach(() => {
    requests = [];
    reply(200, 'application/json', '{"hits":[]}');
  });
  const local = () => ({ VMAP_URL: `https://localhost:${port}` });
  const token = { VMAP_CLIENT_ID: ID, VMAP_CLIENT_SECRET: SECRET };
  /**
   * An address that the tool treats as remote but that the certificate covers: a name can end with a
   * dot. The certificate is trusted only through Node's own setting, as a normal certificate is.
   */
  const remote = () => {
    writeFileSync(path('ca.pem'), localCertificate());
    return { VMAP_URL: `https://localhost.:${port}`, NODE_EXTRA_CA_CERTS: path('ca.pem'), ...token };
  };

  test('localhost and 127.0.0.1 are trusted with the local certificate, and never get the token', async () => {
    for (const host of ['localhost', '127.0.0.1']) {
      requests = [];
      const { code, err } = await vmap(['show', 'vendor', 'x'], { VMAP_URL: `https://${host}:${port}`, ...token });
      expect(err, host).toMatch(/not what vmap expects/); // the made-up answer above
      expect(code, host).toBe(6);
      expect(requests, host).toHaveLength(1);
      expect(JSON.stringify(requests[0]!.rawHeaders), host).not.toMatch(/made-up|cf-access/i);
    }
  });
  test('another address gets the token in two headers, and nowhere else', async () => {
    await vmap(['show', 'vendor', 'x'], remote());
    expect(requests).toHaveLength(1);
    const { headers, url } = requests[0]!;
    expect(headers['cf-access-client-id']).toBe(ID);
    expect(headers['cf-access-client-secret']).toBe(SECRET);
    expect(url).toBe('/api/record/vendor/x');
    const others = Object.entries(headers).filter(([name]) => !name.startsWith('cf-access-client-'));
    expect(JSON.stringify(others)).not.toContain('made-up');
  });
  test('the local certificate is not trusted for another address, and nothing is sent', async () => {
    const { code, err } = await vmap(['show', 'vendor', 'x'], { VMAP_URL: `https://127.0.0.2:${port}`, ...token });
    expect(code).toBe(6);
    expect(err).toContain('certificate');
    expect(err).toContain('DEPTH_ZERO_SELF_SIGNED_CERT'); // with the local certificate it would be a different code
    expect(requests).toEqual([]);
  });
  test('a certificate check that is turned off stops it, whatever the address', async () => {
    for (const env of [local(), remote()]) {
      const { code, err } = await vmap(['show', 'vendor', 'x'], { ...env, NODE_TLS_REJECT_UNAUTHORIZED: '0' });
      expect(code).toBe(2);
      expect(err).toContain('NODE_TLS_REJECT_UNAUTHORIZED');
    }
    expect(requests).toEqual([]);
  });

  test.each([301, 302, 303, 307, 308])('a redirect (%i) is not followed', async (status) => {
    reply(status, 'text/html', '', { location: `https://127.0.0.1:${port}/elsewhere` });
    const { code, err } = await vmap(['show', 'vendor', 'x'], remote());
    expect(code).toBe(5);
    expect(err).toMatch(/Check the token/);
    expect(requests.map((r) => r.url)).toEqual(['/api/record/vendor/x']);
  });

  describe('no output has the token', () => {
    const none = ({ all }: { all: string }) => {
      expect(all).not.toContain(ID);
      expect(all).not.toContain(SECRET);
    };
    test('when the server sends it back in an error, a name or JSON', async () => {
      answer = (request, response) => response.writeHead(500, { 'content-type': 'application/json' }).end(JSON.stringify({ error: JSON.stringify(request.headers) }));
      const failed = await vmap(['show', 'vendor', 'x'], remote());
      expect(failed.code).toBe(6);
      none(failed);
      reply(200, 'application/json', JSON.stringify({ record: { id: 'x', version: 1, name: SECRET, category: ID }, observations: [] }));
      for (const extra of [[], ['--json']]) none(await vmap(['show', 'vendor', 'x', ...extra], remote()));
    });
    test("with Node's debug output on", async () => {
      const result = await vmap(['show', 'vendor', 'x'], { ...remote(), NODE_DEBUG: '*' });
      expect(requests).toHaveLength(1);
      expect(result.err.length).toBeGreaterThan(1000);
      none(result);
    });
    test('in --help', async () => none(await vmap(['--help'], remote())));
    test.each([['a line break', `${SECRET}\n`], ['a header of its own', `${SECRET}\r\nx: y`], ['a letter with an accent', `${SECRET}é`], ['a space', `${SECRET} x`], ['a terminal code', `${SECRET}\u001b[2J`]])('when it has %s, and nothing is sent', async (_, value) => {
      for (const name of ['VMAP_CLIENT_ID', 'VMAP_CLIENT_SECRET']) {
        const result = await vmap(['show', 'vendor', 'x'], { ...remote(), [name]: value });
        expect(result.code, name).toBe(5);
        expect(result.err, name).toContain(name);
        none(result);
      }
      expect(requests).toEqual([]);
    });
    test('when the connection fails', async () => none(await vmap(['show', 'vendor', 'x'], { ...remote(), VMAP_URL: 'https://localhost.:1' })));
  });
  test.each(['VMAP_CLIENT_ID', 'VMAP_CLIENT_SECRET'])('another address needs %s', async (name) => {
    for (const value of [undefined, '']) {
      const { code, err } = await vmap(['show', 'vendor', 'x'], { ...remote(), [name]: value });
      expect(code).toBe(5);
      expect(err).toContain(name);
    }
    expect(requests).toEqual([]);
  });

  test.each(['http://localhost:8788', 'http://map.example.com', 'https://map.example.com/app', 'https://map.example.com?x=1', 'https://map.example.com#x', 'https://zzz:pw@map.example.com', 'map.example.com', 'ftp://map.example.com', '', ' ', 'https://', 'https://map.example.com/ '])('the address %j is refused', async (url) => {
    const { code, err } = await vmap(['show', 'vendor', 'x'], { ...token, VMAP_URL: url });
    expect(code).toBe(2);
    expect(err).toBe('Set VMAP_URL to an address that starts with https:// and has nothing after the host and port, such as https://map.example.com.\n');
  });
  test.each([
    ['https://map.example.com:443', 'In VMAP_URL, leave out :443, which is the default.'], ['https://map.example.com:443/', 'In VMAP_URL, leave out :443, which is the default.'],
    ['https://LOCALHOST:8788', 'In VMAP_URL, use small letters only.'], ['HTTPS://map.example.com', 'In VMAP_URL, use small letters only.'],
    ['https://Map.example.com:443', 'In VMAP_URL, leave out :443, which is the default, and use small letters only.'],
    ['https://127.1:8788', 'In VMAP_URL, write the host and port in their usual form, such as 127.0.0.1:8788.'], ['https://localhost:08788', 'In VMAP_URL, write the host and port in their usual form, such as 127.0.0.1:8788.'],
    ['https://[::1]:8788', 'VMAP_URL cannot have an IPv6 address. Use a host name, such as localhost, or an IPv4 address.'], ['https://[2001:db8::1]', 'VMAP_URL cannot have an IPv6 address. Use a host name, such as localhost, or an IPv4 address.'],
  ])('the address %j is refused with what to change', async (url, message) => {
    expect(await vmap(['show', 'vendor', 'x'], { ...token, VMAP_URL: url })).toMatchObject({ code: 2, out: '', err: `${message}\n` });
    expect(requests).toEqual([]);
  });
  test('nothing at the address: 6', async () => {
    const { code, err } = await vmap(['show', 'vendor', 'x'], { VMAP_URL: 'https://localhost:1' });
    expect(code).toBe(6);
    expect(err).toMatch(/ECONNREFUSED.*pnpm dev:agent/s);
  });

  describe('in this process', () => {
    test('an answer that never comes is given up on', async () => {
      answer = () => {};
      await expect(connect(local(), 200).request('GET', '/api/map')).rejects.toMatchObject({ code: 6, message: expect.stringMatching(/time/) });
    });
    test('an answer that stops in the middle is given up on', async () => {
      answer = (_, response) => void response.writeHead(200, { 'content-type': 'application/json' }).write('{"a":');
      await expect(connect(local(), 200).request('GET', '/api/map')).rejects.toMatchObject({ code: 6 });
    });
    test('an answer whose connection drops is an error, not a short answer', async () => {
      answer = (_, response) => { response.writeHead(200, { 'content-type': 'application/json', 'content-length': '100' }); response.write('{}'); setTimeout(() => response.destroy(), 20); };
      await expect(connect(local()).request('GET', '/api/map')).rejects.toMatchObject({ code: 6 });
    });
    test('a write that was sent may have been made; one that was not sent was not', async () => {
      answer = (_, response) => response.destroy();
      await expect(connect(local()).request('POST', '/api/changes', {})).rejects.toMatchObject({ mayBeDone: true });
      await expect(connect({ VMAP_URL: 'https://localhost:1' }).request('POST', '/api/changes', {})).rejects.toMatchObject({ mayBeDone: false });
    });
  });

  test('a TLS error after a write was sent does not say that nothing was sent', async () => {
    // Passes everything on, then breaks the encrypted answer.
    const proxy = createTcpServer((client) => {
      const inner = tcpConnect(port, '127.0.0.1');
      client.on('error', () => {}).pipe(inner);
      inner.on('error', () => {}).pipe(client, { end: false });
      answer = () => { inner.unpipe(client); client.write(Buffer.from('17030300200000000000000000000000000000000000000000000000000000000000000000', 'hex')); };
    });
    await new Promise<void>((resolve) => { proxy.listen(0, '127.0.0.1', resolve); });
    try {
      const error = await connect({ VMAP_URL: `https://localhost:${(proxy.address() as AddressInfo).port}` }).request('POST', '/api/changes', {}).then(() => undefined, (e: Error) => e);
      expect(requests).toHaveLength(1);
      expect(error).toMatchObject({ mayBeDone: true, message: expect.stringMatching(/^The connection failed \(ERR_SSL_\w+\)\.$/) });
    } finally {
      proxy.close();
    }
  });

  describe('when nothing reads the output', () => {
    /** Runs a command whose output is closed at a given moment. */
    const closing = async (args: string[], which: 'stdout' | 'stderr') => {
      const started = begin(args, local());
      return { ...started, close: () => new Promise<void>((resolve) => { started.child[which].once('close', resolve).destroy(); }) };
    };
    test('a command that only reads ends without a fault', async () => {
      const { child, ended, close } = await closing(['show', 'connection', 'x'], 'stdout'); // for a vendor, it asks twice
      answer = (_, response) => void close().then(() => response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ record: { id: 'x', version: 1, name: 'x'.repeat(300_000) }, observations: [] })));
      expect(await ended).toMatchObject({ code: 0, err: '' });
      expect(child.signalCode).toBeNull();
    });
    test('and so does one in a pipe', () => {
      const result = spawnSync('bash', ['-c', `set -o pipefail; for i in 1 2 3; do "${process.execPath}" cli/vmap.ts set --help | head -c 1 >/dev/null || exit 9; done`], { env: clean({}) as NodeJS.ProcessEnv, encoding: 'utf8' });
      expect(result).toMatchObject({ status: 0, stderr: '' });
    });
    test('closed messages do not hide the exit code', async () => {
      const { ended, close } = await closing(['show', 'vendor', 'x'], 'stderr');
      answer = (_, response) => void close().then(() => response.writeHead(404, { 'content-type': 'application/json' }).end('{}'));
      expect((await ended).code).toBe(4);
    });
    test.runIf(existsSync('/dev/full'))('output that cannot be written is an error, also when it fails before the last step', async () => {
      answer = (request, response) => response.writeHead(200, { 'content-type': 'application/json' })
        .end(JSON.stringify(request.method === 'POST' ? { ok: true, id: 'x', version: 2 } : { record: { id: 'x', version: 1, archived: 0 }, observations: [] }));
      const full = openSync('/dev/full', 'w');
      try {
        for (const args of [['--help'], ['archive', 'vendor', 'x', '--reason', 'x']]) {
          const child = spawn(process.execPath, ['cli/vmap.ts', ...args], { env: clean(local()) as NodeJS.ProcessEnv, stdio: ['ignore', full, 'pipe'] });
          let err = '';
          child.stderr!.on('data', (d) => { err += d; });
          expect(await new Promise((resolve) => { child.on('close', resolve); }), args[0]).toBe(1);
          expect(err, args[0]).toBe('The output could not be written (ENOSPC).\n');
        }
      } finally {
        closeSync(full);
      }
    });
    test('apply stops before the next change and says on standard error what was made', async () => {
      writeFileSync(path('three.json'), JSON.stringify({ reason: 'x', changes: ['a', 'b', 'c'].map((id) => ({ action: 'archive', entity: 'vendor', id })) }));
      const args = ['apply', '--file', path('three.json')];
      let beforeSave = async () => {};
      answer = (request, response) => {
        const isSave = request.url === '/api/changes';
        void (isSave ? beforeSave() : Promise.resolve()).then(() => response.writeHead(200, { 'content-type': 'application/json' })
          .end(JSON.stringify(isSave ? { ok: true, id: 'a', version: 2 } : { record: { id: 'a', version: 1, archived: 0 }, observations: [] })));
      };
      const preview = await vmap(args, local());
      expect(preview.code).toBe(7);
      requests = [];
      const { ended, close } = await closing([...args, '--yes', /--yes (\w+)\./.exec(preview.out)![1]!], 'stdout');
      beforeSave = close;
      const { code, err } = await ended;
      expect(err).toBe('Nothing reads the output any more.\nStopped at change 2 of 3.\nMade: 1.\nNot made: 2, 3.\nCorrect the file if you need to, and run it without --yes for a new preview and code. vmap skips what is already so.\n');
      expect(code).toBe(8);
      expect(requests.filter((r) => r.url === '/api/changes')).toHaveLength(1);
    });
  });

  test('a code from one address does not work at another', async () => {
    reply(200, 'application/json', JSON.stringify({ record: { id: 'x', version: 1, archived: 0 }, observations: [] }));
    writeFileSync(path('one.json'), JSON.stringify({ reason: 'x', changes: [{ action: 'archive', entity: 'vendor', id: 'x' }] }));
    const run = async (host: string, extra: string[] = []) => vmap(['apply', '--file', path('one.json'), ...extra], { VMAP_URL: `https://${host}:${port}` });
    const code = /--yes (\w+)\./.exec((await run('localhost')).out)![1]!;
    expect((await run('localhost')).out, 'the same again').toContain(code);
    expect((await run('127.0.0.1', ['--yes', code])).code).toBe(7);
    expect(requests.filter((r) => r.method === 'POST')).toEqual([]);
  });

  describe('the backup file', () => {
    const GOOD = JSON.stringify({ format: FORMAT, incomplete: 'Titles are left out.', orgs: [], rows: {}, counts: [], observations: [], changes: [], importRuns: [] });
    test('is new, for its owner only', async () => {
      reply(200, 'application/json', GOOD);
      const { code } = await vmap(['backup', '--out', path('new.json')], local());
      expect(code).toBe(0);
      expect((statSync(path('new.json')).mode & 0o777).toString(8)).toBe('600');
      expect(JSON.parse(readFileSync(path('new.json'), 'utf8'))).toEqual(JSON.parse(GOOD));
    });
    test('never replaces a file, a link, or what a link points to', async () => {
      reply(200, 'application/json', GOOD);
      writeFileSync(path('taken.json'), 'MINE');
      symlinkSync(path('taken.json'), path('link.json'));
      symlinkSync(path('nowhere.json'), path('dangling.json'));
      for (const name of ['taken.json', 'link.json', 'dangling.json']) {
        const { code, err } = await vmap(['backup', '--out', path(name)], local());
        expect(code, name).toBe(2);
        expect(err, name).toBe('There is already something with that name. Choose another name for --out.\n');
      }
      expect(readFileSync(path('taken.json'), 'utf8')).toBe('MINE');
      expect(lstatSync(path('link.json')).isSymbolicLink()).toBe(true);
      expect(lstatSync(path('dangling.json')).isSymbolicLink()).toBe(true);
      expect(existsSync(path('nowhere.json'))).toBe(false);
      expect(requests, 'and nothing is asked for').toEqual([]);
    });
    test('is removed when the download fails', async () => {
      const cases: [string, typeof answer][] = [
        ['error', (_, r) => r.writeHead(500, { 'content-type': 'application/json' }).end('{"error":"x"}')],
        ['dropped', (_, r) => { r.writeHead(200, { 'content-type': 'application/json', 'content-length': '9999' }); r.write('{"format":1'); setTimeout(() => r.destroy(), 20); }],
        ['login', (_, r) => r.writeHead(302, { location: 'https://login.example.com' }).end()],
      ];
      for (const [name, how] of cases) {
        answer = how;
        expect((await vmap(['backup', '--out', path(`${name}.json`)], local())).code, name).toBeGreaterThan(4);
        expect(existsSync(path(`${name}.json`)), name).toBe(false);
      }
    });
    test('is removed when the tool is stopped', async () => {
      const asked = new Promise<void>((resolve) => { answer = () => resolve(); });
      const { child, ended } = begin(['backup', '--out', path('stopped.json')], local());
      await asked;
      expect(existsSync(path('stopped.json'))).toBe(true);
      child.kill('SIGINT');
      expect((await ended).code).toBe(130);
      expect(existsSync(path('stopped.json'))).toBe(false);
    });
    test.runIf(process.getuid?.() !== 0)('a folder that cannot be used: 2', async () => {
      mkdirSync(path('closed'));
      chmodSync(path('closed'), 0o500);
      for (const name of ['closed/b.json', 'missing/b.json']) expect(await vmap(['backup', '--out', path(name)], local()), name).toMatchObject({ code: 2, err: 'The file cannot be made. Check the folder in --out.\n' });
    });
  });
});

describe('against the local agent server', () => {
  let server: Awaited<ReturnType<typeof start>>;
  let env: Env;
  const state = path('state');
  const wrangler = (to: string, sql: string) => {
    writeFileSync(path('load.sql'), sql);
    const result = spawnSync(process.execPath, ['node_modules/wrangler/bin/wrangler.js', 'd1', 'execute', 'DB', '--local', '--config', 'wrangler.agent.jsonc', '--persist-to', to, '--file', path('load.sql')],
      { encoding: 'utf8', env: { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false', WRANGLER_LOG_PATH: path('logs') } });
    expect(result.status, result.stderr).toBe(0);
  };
  beforeAll(async () => {
    let sql = '';
    await seed({ prepare: (text) => text, batch: async (all: string[]) => { sql = all.map((s) => `${s};\n`).join(''); } });
    wrangler(state, MIGRATIONS + sql);
    server = await start({ agent: true, port: 0, persist: state });
    env = { VMAP_URL: server.url.origin };
  }, 60_000);
  afterAll(async () => server?.stop());

  test('reads, changes and shows a record', async () => {
    expect(await vmap(['find', 'awkward'], env)).toMatchObject({ code: 0, err: '', out: expect.stringContaining('connection awkward-desk') });
    expect(await vmap(['set', 'connection', 'docs-reader', 'owner=Blair Example', '--reason', 'Checked'], env)).toMatchObject({ code: 0, err: '', out: expect.stringContaining('  owner: (not recorded) -> "Blair Example"\nSaved.') });
    expect(await vmap(['history', 'connection', 'docs-reader'], env)).toMatchObject({ code: 0, out: expect.stringMatching(/version 2, edit, \S+, "agent" \(agent\): "Checked"\n  owner: /) });
  });
  test('reads a value from standard input and from a file', async () => {
    writeFileSync(path('purpose.txt'), 'NEW-PURPOSE\n');
    const { code, all } = await vmap(['set', 'credential', 'awkward-desk:1', 'title=-', `purpose=@${path('purpose.txt')}`, '--reason', 'Checked'], env, 'NEW-TITLE\n');
    expect(code).toBe(0);
    expect(all).not.toContain('NEW-');
    const shown = await vmap(['show', 'connection', 'awkward-desk', '--sensitive'], env);
    for (const text of ['title: "NEW-TITLE"', 'purpose: "NEW-PURPOSE"']) expect(shown.out, text).toContain(text);
  });
  test('refuses a file that is not UTF-8, or not there', async () => {
    writeFileSync(path('bad.txt'), Uint8Array.of(0x61, 0xff));
    for (const name of ['bad.txt', 'none.txt']) {
      expect(await vmap(['set', 'connection', 'docs-reader', `owner=@${path(name)}`, '--reason', 'x'], env), name).toMatchObject({ code: 2, err: 'owner: The file cannot be read. It must exist and hold UTF-8 text.\n' });
    }
  });
  test('exit codes', async () => {
    writeFileSync(path('changes.json'), JSON.stringify({ reason: 'x', changes: [{ action: 'set', entity: 'vendor', id: 'parentco', fields: { category: 'New' } }] }));
    const cases: [number, string[]][] = [
      [0, ['--help']], [2, []], [2, ['set', 'vendor', 'parentco', 'category=x']], [4, ['show', 'vendor', 'nope']], [7, ['apply', '--file', path('changes.json')]],
    ];
    for (const [code, args] of cases) expect((await vmap(args, env)).code, args.join(' ')).toBe(code);
  });

  test('apply: a preview, its code, and the change', async () => {
    writeFileSync(path('real.json'), JSON.stringify({ reason: 'x', changes: [{ action: 'set', entity: 'credential', id: 'awkward-desk:2', fields: { title: 'NEW-TITLE-2' } }] }));
    const args = ['apply', '--file', path('real.json')];
    const preview = await vmap(args, env);
    expect(preview.code).toBe(7);
    const { code, all } = await vmap([...args, '--yes', /--yes ([0-9a-f]{16})\./.exec(preview.out)![1]!], env);
    expect(code, all).toBe(0);
    expect(all).not.toContain('NEW-TITLE-2');
    expect((await vmap(['show', 'connection', 'awkward-desk', '--sensitive'], env)).out).toContain('title: "NEW-TITLE-2"');
  });
  const TABS = 'After the restore, close or reload every open tab of the app. An old tab could replace newer data.\n';
  test('a backup restores into an empty database with tools/import.ts', { timeout: 60_000 }, async () => {
    for (const [name, extra] of [['part', []], ['full', ['--with-credentials']]] as const) {
      expect(await vmap(['backup', '--out', path(`${name}.json`), ...extra], env)).toMatchObject({ code: 0, err: '' });
      const text = readFileSync(path(`${name}.json`), 'utf8');
      const backup = JSON.parse(text) as Backup;
      expect('incomplete' in backup, name).toBe(name === 'part');
      const imported = spawnSync(process.execPath, ['tools/import.ts'], { input: text, encoding: 'utf8' });
      expect(imported.status, imported.stderr).toBe(0);
      expect(imported.stderr, name).toBe(name === 'part' ? `${TABS}This backup is incomplete: it was made without password manager details. The restored map will not have them.\n` : TABS);
      wrangler(path(`restored-${name}`), MIGRATIONS + imported.stdout);
      const restored = await start({ agent: true, port: 0, persist: path(`restored-${name}`) });
      try {
        await vmap(['backup', '--out', path(`${name}-again.json`), '--with-credentials'], { VMAP_URL: restored.url.origin });
      } finally {
        await restored.stop();
      }
      const { incomplete: _, ...expected } = backup;
      expect(JSON.parse(readFileSync(path(`${name}-again.json`), 'utf8')), name).toEqual(expected);
      expect(backup.rows.connection).toHaveLength(rows.connection.length);
    }
  });
});
