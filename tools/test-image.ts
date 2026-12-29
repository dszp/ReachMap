import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TEAM, claims, keys, otherPair, sign } from '../test/tokens.ts';

// Runs the built image as docker/compose.yaml does, with the demo's data. A small server with its own certificate stands
// in for the team's address at Cloudflare, so the test needs no account. Everything it makes has a name of its own and is
// removed at the end. Usage: node tools/test-image.ts [image]. CONTAINER_TOOL chooses podman or docker.

const tool = process.env.CONTAINER_TOOL ?? 'podman';
const image = process.argv[2] ?? 'reachmap:local';
const name = `reachmap-test-${process.pid}`;
const [app, team, volume, network, inner] = ['app', 'team', 'data', 'net', 'inner'].map((part) => `${name}-${part}`) as [string, string, string, string, string];
const PUBLIC = 'https://map.example.com';
const folder = mkdtempSync(join(tmpdir(), 'reachmap-image-'));
const run = (...args: string[]) => execFileSync(tool, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const attempt = (args: string[], input?: string) => {
  const { status, stdout, stderr } = spawnSync(tool, args, { encoding: 'utf8', input: input ?? '' });
  return { status, text: stdout + stderr };
};
let failed = 0;
const check = (what: string, ok: boolean, detail: unknown = '') => {
  console.log(`${ok ? 'ok    ' : 'FAILED'} ${what}`);
  if (!ok) { failed++; console.log(detail); }
};

const GROUP = '00000000-0000-4000-8000-000000000001';
const MAIN = '00000000-0000-4000-8000-000000000002';
const settings = {
  PUBLIC_URL: PUBLIC, ACCESS_TEAM: TEAM, ACCESS_AUD: '0'.repeat(64), MAIN_IDP_ID: MAIN, ADMIN_GROUP_ID: GROUP, ADMIN_EMAIL: 'alex@example.com',
  AGENT_TOKEN_ID: 'agent.access', IDENTITY_CACHE_SECONDS: '0',
};
const flags = (env: Record<string, string>) => Object.entries(env).flatMap(([key, value]) => ['--env', `${key}=${value}`]);
/** What docker/compose.yaml sets. */
const LOCKED = ['--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--tmpfs', '/tmp:size=64m,mode=1777', '--memory', '512m', '--pids-limit', '100', '--volume', `${volume}:/data`];
const trust = ['--volume', `${folder}/ca.pem:/ca.pem:ro,Z`, '--env', 'NODE_EXTRA_CA_CERTS=/ca.pem'];

/** Gives the keys, and for a token the identity of the person in it. */
const teamServer = `
const { readFileSync } = require('node:fs');
require('node:https').createServer({ key: readFileSync('/team/key.pem'), cert: readFileSync('/team/ca.pem') }, (request, response) => {
  const token = /CF_Authorization=([^;]+)/.exec(request.headers.cookie ?? '')?.[1];
  const isKeys = request.url === '/cdn-cgi/access/certs';
  if (!isKeys && !(token && request.url === '/cdn-cgi/access/get-identity')) { response.writeHead(404).end(); return; }
  const person = token && JSON.parse(Buffer.from(token.split('.')[1], 'base64url'));
  response.setHeader('content-type', 'application/json');
  response.end(isKeys ? readFileSync('/team/keys.json') : JSON.stringify({ email: person.email, idp: { id: '${MAIN}', type: 'azureAD' }, groups: person.test_groups.map((id) => ({ id, name: 'x' })) }));
}).listen(443);
process.on('SIGTERM', () => process.exit());`;

try {
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=test', '-addext', `subjectAltName=DNS:${new URL(TEAM).hostname}`, '-keyout', join(folder, 'key.pem'), '-out', join(folder, 'ca.pem')], { stdio: 'ignore' });
  writeFileSync(join(folder, 'keys.json'), JSON.stringify(await keys()));
  writeFileSync(join(folder, 'server.js'), teamServer);
  run('network', 'create', network);
  run('network', 'create', '--internal', inner);
  run('volume', 'create', volume);

  // Before the team can be reached
  const start = (env: Record<string, string>, ...args: string[]) => attempt(['run', '--rm', '-i', '--network', inner, ...LOCKED, ...trust, ...flags(env), image, ...args]);
  const bad = start({ ...settings, ACCESS_AUD: 'secret-value', ADMIN_EMAIL: '' });
  check('wrong settings stop the start, by name and without their values', bad.status === 1 && /ACCESS_AUD:/.test(bad.text) && /ADMIN_EMAIL:/.test(bad.text) && !bad.text.includes('secret-value'), bad.text);
  const alone = start(settings);
  check('the first start stops if the team can\'t be reached', alone.status === 1 && alone.text.includes('ACCESS_TEAM:'), alone.text);

  // The same image has Node, so nothing else is downloaded.
  run('run', '--detach', '--name', team, '--network', inner, '--network-alias', new URL(TEAM).hostname, '--user', '0', '--volume', `${folder}:/team:ro,z`, '--entrypoint', 'node', image, '/team/server.js');
  const demo = execFileSync(process.execPath, ['tools/demo.ts', '--backup'], { encoding: 'utf8', maxBuffer: 1e8 });
  const restoreDemo = () => attempt(['run', '--rm', '-i', '--network', 'none', ...LOCKED, ...flags(settings), image, 'restore'], demo);
  const first = restoreDemo();
  check('restore puts the demo into an empty database', first.status === 0 && /^Restored \d+ vendors/m.test(first.text), first.text);
  const again = restoreDemo();
  check('restore refuses a database with records', again.status === 1 && again.text.includes('already has records'), again.text);

  run('run', '--detach', '--name', app, '--network', inner, '--network', network, '--publish', '127.0.0.1::8787', ...LOCKED, ...trust, ...flags(settings), image);
  let port = '';
  const ready = async () => {
    port = run('port', app, '8787/tcp').split(':').at(-1)!;
    for (let i = 0; i < 100; i++) {
      if (await fetch(`http://127.0.0.1:${port}/health`).then(({ ok }) => ok, () => false)) return;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error(`The app did not start.\n${attempt(['logs', app]).text}`);
  };
  await ready();
  const ask = (path: string, token?: string, init: RequestInit = {}) => fetch(`http://127.0.0.1:${port}${path}`, { ...init, headers: { ...(token && { 'cf-access-jwt-assertion': token }), ...init.headers as Record<string, string> } });
  const aud = settings.ACCESS_AUD;
  const person = (o: object = {}) => claims({ aud, sub: 'user-1', email: 'alex@example.com', common_name: undefined, test_groups: [GROUP], ...o });
  const alex = await sign(person());

  check('the health check passes', attempt(['exec', app, 'node', 'server.js', 'health']).status === 0);
  const vendorsOf = async () => (await (await ask('/api/map', alex)).json() as { vendors: { id: string }[] }).vendors;
  const vendors = (await vendorsOf()).length;
  check('the administrator gets the page and the demo\'s vendors', (await ask('/', alex)).status === 200 && vendors > 20, vendors);
  const agent = await sign(claims({ aud }));
  check('the agent gets in with its service token', (await ask('/api/map', agent)).status === 200);
  const refused: [string, string | undefined, Record<string, string>?][] = [
    ['no token', undefined], ['only plain headers and the cookie', undefined, { 'cf-access-authenticated-user-email': 'alex@example.com', cookie: `CF_Authorization=${alex}` }],
    ['a token that someone else signed', await sign(person(), { pair: otherPair })], ['another app', await sign(person({ aud: 'f'.repeat(64) }))], ['an expired token', await sign(person({ exp: 1 }))],
    ['no signature', await sign(person(), { head: { alg: 'none', kid: 'k1' } })], ['someone else', await sign(person({ email: 'blair@example.com' }))], ['someone outside the group', await sign(person({ test_groups: [] }))],
    ['another service token', await sign(claims({ aud, common_name: 'other.access' }))],
  ];
  for (const [who, token, headers] of refused) {
    const all = await Promise.all(['/', '/api/map', '/api/backup'].map((path) => ask(path, token, { headers })));
    check(`refused: ${who}`, all.every(({ status }) => status === 403), all.map(({ status }) => status));
  }

  const { version } = (await (await ask('/api/record/vendor/acronis', alex)).json() as { record: { version: number } }).record;
  const edit = (origin: string) => ask('/api/changes', alex, { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ entity: 'vendor', id: 'acronis', version, patch: { category: 'Changed in the container test' } }) });
  check('a change from another website is refused', (await edit('https://evil.example')).status === 403);
  const saved = await edit(PUBLIC);
  check('a change from the app is saved', saved.status === 200, await saved.text());
  const workbook = await ask('/api/export', alex, { method: 'POST', headers: { origin: PUBLIC, 'content-type': 'application/json' }, body: '{}' });
  check('the workbook is made', workbook.status === 200 && Buffer.from(await workbook.arrayBuffer()).subarray(0, 2).toString() === 'PK', workbook.status);

  const inside = (script: string) => attempt(['exec', app, 'sh', '-c', script]).text.trim();
  check('it runs as a user without rights', inside('id -u; grep CapEff /proc/self/status | tr -d "\\t "; grep NoNewPrivs /proc/self/status | tr -d "\\t "') === '1000\nCapEff:0000000000000000\nNoNewPrivs:1', inside('id; cat /proc/self/status'));
  check('it can\'t write outside /data and /tmp', ['/app', '/', '/home/node', '/usr/local/bin'].every((path) => inside(`touch ${path}/x 2>&1 || echo no`).endsWith('no')));
  check('its files are private', inside('stat -c %a /data /data/reachmap.db /data/copies; stat -c %a /data/copies/* | sort -u') === '700\n600\n700\n600', inside('ls -laR /data'));
  check('it has no package manager', inside('ls /usr/local/bin /usr/local/lib/node_modules 2>/dev/null | grep -E "npm|npx|yarn|corepack|pnpm"; echo end') === 'end');
  check('the licenses are in it', inside('grep -c "^react 19" /app/LICENSES.txt') === '1');
  const second = attempt(['run', '--rm', '--network', inner, ...LOCKED, ...trust, ...flags(settings), image]);
  check('a second app can\'t open the same database', second.status === 1 && second.text.includes('Another process has the database open'), second.text);

  const before = Date.now();
  run('stop', '--time', '15', app);
  check('it stops cleanly', run('inspect', app, '--format', '{{.State.ExitCode}}') === '0' && Date.now() - before < 13_000, run('inspect', app, '--format', '{{.State.ExitCode}}'));
  run('start', app);
  await ready();
  const kept = await (await ask('/api/record/vendor/acronis', alex)).json() as { record: { category: string } };
  check('the change is still there after a restart', kept.record.category === 'Changed in the container test' && (await vendorsOf()).length === vendors);
  run('stop', '--time', '1', team);
  check('without Cloudflare, nobody gets in', (await ask('/api/map', alex)).status === 403);
  run('restart', app);
  await ready();
  check('after a restart without Cloudflare, it runs and refuses everyone', (await ask('/api/map', agent)).status === 403);
  const logs = attempt(['logs', app]).text;
  check('the logs name no person, record or token', !/alex|acronis|example\.com|eyJ|Changed in/.test(logs) && logs.includes('/api/map'), logs);
} catch (error) {
  failed++;
  console.error((error as Error).message);
} finally {
  attempt(['rm', '--force', app, team]);
  attempt(['volume', 'rm', '--force', volume]);
  attempt(['network', 'rm', network, inner]);
  rmSync(folder, { recursive: true, force: true });
}
console.log(failed ? `${failed} FAILED` : 'All passed');
process.exitCode = failed ? 1 : 0;
