import { readFileSync, readdirSync } from 'node:fs';
import { experimental_readRawConfig } from 'wrangler';
import { describe, expect, test } from 'vitest';
import { LOCAL_CONFIGS } from '../../tools/dev-server.ts';

type Config = Record<string, any>;
/** Includes the git-ignored config with real IDs, on a machine that has one. */
const configFiles = (names: string[]) => names.filter((name) => /^wrangler.*\.(jsonc?|toml)$/.test(name));
const onlyJson = (names: string[]) => expect(configFiles(names).filter((name) => name.endsWith('.toml')), 'use JSONC').toEqual([]);
const read = (name: string) => experimental_readRawConfig({ config: name }).rawConfig as Config;
const lacks = (config: Config, ...settings: string[]) => {
  for (const setting of settings) expect(config, setting).not.toHaveProperty(setting);
};

/** The configs that sign everyone in, so only this machine may reach their servers. */
const localNames: string[] = Object.values(LOCAL_CONFIGS);
const isLocal = (name: string) => localNames.includes(name);
const PORTS: Record<string, object> = { 'wrangler.dev.jsonc': {}, 'wrangler.agent.jsonc': { port: 8788 } };

const rules = {
  'has no static assets, which would stop Access details from reaching the Worker': (config) => lacks(config, 'assets', 'site'),
  'has no other public address': (config) => {
    expect(config.workers_dev, 'workers_dev').toBe(false);
    expect(config.preview_urls, 'preview_urls').toBe(false);
  },
  'keeps logs in Cloudflare only, without request addresses': (config) => {
    // The whole object, so that a new setting has to be looked at and added here.
    expect(config.observability).toEqual({ enabled: true, redact_query_string: true, logs: { enabled: true, invocation_logs: false } });
    lacks(config, 'streaming_tail_consumers', 'tail_consumers', 'logpush', 'logfwdr');
  },
  'has no cache in front of the Worker, which could answer before the access check': (config) => lacks(config, 'cache'),
  'has no named environments or previews, which could change any of this': (config) => lacks(config, 'env', 'previews'),
  'simulates a sign-in only in the local configs, which only this machine can reach, and over HTTPS': (config, name) => {
    if (isLocal(name)) expect(config.dev).toEqual({ ip: '127.0.0.1', local_protocol: 'https', ...PORTS[name] });
    else lacks(config, 'access');
  },
  'starts the real Worker, or in a local config the one that also checks the Host': (config, name) =>
    expect(config.main).toBe(isLocal(name) ? 'src/hosts/cloudflare/dev.ts' : 'src/hosts/cloudflare/index.ts'),
} satisfies Record<string, (config: Config, name: string) => void>;
type Rule = keyof typeof rules;

const names = readdirSync('.');
test('the three shared configs are checked', () => expect(configFiles(names)).toEqual(expect.arrayContaining(['wrangler.jsonc', 'wrangler.dev.jsonc', 'wrangler.agent.jsonc'])));
test('only these two configs are local', () => expect(localNames.toSorted()).toEqual(['wrangler.agent.jsonc', 'wrangler.dev.jsonc']));
test('the agent config is the dev config with another name, port and sign-in, so both use the same local database', () => {
  const [dev, agent] = [read('wrangler.dev.jsonc'), read('wrangler.agent.jsonc')];
  expect(agent.access.dev).toEqual({ aud: dev.access.dev.aud, identity: { service_token_status: true, service_token_id: dev.vars.AGENT_TOKEN_ID } });
  expect({ ...agent, name: dev.name, access: dev.access, dev: { ...agent.dev, port: undefined } }).toEqual({ ...dev, dev: { ...dev.dev, port: undefined } });
});
test('no config is TOML', () => onlyJson(names));
test.each(['wrangler.toml', 'wrangler.example.toml', 'wrangler-real.toml'])('%s would be noticed', (name) => expect(() => onlyJson([name])).toThrow());
test.each(['wrangler.example.jsonc', 'wrangler.json', 'wrangler-real.jsonc'])('%s would be checked', (name) => expect(configFiles([name])).toEqual([name]));

describe.each(configFiles(names).filter((name) => !name.endsWith('.toml')))('%s', (name) => {
  test.each(Object.keys(rules) as Rule[])('%s', (rule) => rules[rule](read(name), name));
});

describe('a change to a setting is noticed', () => {
  const [assets, address, logs, cache, environments, signIn, main] = Object.keys(rules) as [Rule, Rule, Rule, Rule, Rule, Rule, Rule];
  test.each<[string, Rule, (config: Config) => void, string?]>([
    ['assets', assets, (c) => { c.assets = { directory: 'dist' }; }],
    ['site', assets, (c) => { c.site = { bucket: 'dist' }; }],
    ['workers_dev on', address, (c) => { c.workers_dev = true; }],
    ['workers_dev missing', address, (c) => { delete c.workers_dev; }],
    ['preview_urls on', address, (c) => { c.preview_urls = true; }],
    ['preview_urls missing', address, (c) => { delete c.preview_urls; }],
    ['observability missing', logs, (c) => { delete c.observability; }],
    ['observability off', logs, (c) => { c.observability.enabled = false; }],
    ['observability.head_sampling_rate', logs, (c) => { c.observability.head_sampling_rate = 0; }],
    ['redact_query_string missing', logs, (c) => { delete c.observability.redact_query_string; }],
    ['logs off', logs, (c) => { c.observability.logs.enabled = false; }],
    ['invocation_logs on', logs, (c) => { c.observability.logs.invocation_logs = true; }],
    ['invocation_logs missing', logs, (c) => { delete c.observability.logs.invocation_logs; }],
    ['logs.destinations', logs, (c) => { c.observability.logs.destinations = ['elsewhere']; }],
    ['logs.persist', logs, (c) => { c.observability.logs.persist = false; }],
    ['logs.head_sampling_rate', logs, (c) => { c.observability.logs.head_sampling_rate = 0; }],
    ['traces', logs, (c) => { c.observability.traces = { enabled: true }; }],
    ['streaming_tail_consumers', logs, (c) => { c.streaming_tail_consumers = [{ service: 'other' }]; }],
    ['tail_consumers', logs, (c) => { c.tail_consumers = [{ service: 'other' }]; }],
    ['logpush', logs, (c) => { c.logpush = true; }],
    ['logfwdr', logs, (c) => { c.logfwdr = { bindings: [] }; }],
    ['cache', cache, (c) => { c.cache = { enabled: true }; }],
    ['env', environments, (c) => { c.env = { other: {} }; }],
    ['previews', environments, (c) => { c.previews = {}; }],
    ['access', signIn, (c) => { c.access = { dev: { aud: 'x' } }; }],
    ['main set to dev.ts', main, (c) => { c.main = 'src/hosts/cloudflare/dev.ts'; }],
    ['main missing', main, (c) => { delete c.main; }],
    ...localNames.flatMap((name): [string, Rule, (config: Config) => void, string][] => [
      [`${name}: main set to index.ts`, main, (c) => { c.main = 'src/hosts/cloudflare/index.ts'; }, name],
      [`${name}: dev.local_protocol http`, signIn, (c) => { c.dev.local_protocol = 'http'; }, name],
      [`${name}: dev.local_protocol missing`, signIn, (c) => { delete c.dev.local_protocol; }, name],
      [`${name}: dev.ip missing`, signIn, (c) => { delete c.dev.ip; }, name],
      [`${name}: dev.ip open to the network`, signIn, (c) => { c.dev.ip = '0.0.0.0'; }, name],
      [`${name}: another setting in dev`, signIn, (c) => { c.dev.host = 'map.example.com'; }, name],
    ]),
  ])('%s', (_, rule, change, name = 'wrangler.jsonc') => {
    const config = structuredClone(read(name));
    rules[rule](config, name);
    change(config);
    expect(() => rules[rule](config, name)).toThrow();
  });
});

const { scripts, dependencies, devDependencies } = JSON.parse(readFileSync('package.json', 'utf8'));
test('no tool that adds static assets is installed', () => {
  const installed = Object.keys({ ...dependencies, ...devDependencies });
  expect(installed.filter((n) => n === '@cloudflare/vite-plugin' || n.startsWith('@tanstack/') && n.endsWith('-start'))).toEqual([]);
});
test.each([['dev', ''], ['dev:agent', ' --agent']])("pnpm %s turns off Wrangler's local explorer, which reads the database without the access check, and its traces, which keep every address", (script, option) =>
  expect(scripts[script]).toBe(`node tools/build-client.ts && X_LOCAL_EXPLORER=false X_LOCAL_OBSERVABILITY=false node tools/dev-server.ts${option}`));

describe('dev.ts stays out of the real Worker', () => {
  const mentionsDev = (source: string) => /\bdev\.[cm]?[jt]s\b|['"`][^'"`]*\/dev['"`]/.test(source);
  const sources = readdirSync('src', { recursive: true, encoding: 'utf8' }).filter((name) => /\.[cm]?[jt]sx?$/.test(name) && name !== 'hosts/cloudflare/dev.ts');
  test('the check covers the Worker', () => expect(sources).toEqual(expect.arrayContaining(['hosts/cloudflare/index.ts', 'server/auth.ts', 'server/routes.ts'])));
  test.each(sources)('%s', (name) => expect(mentionsDev(readFileSync(`src/${name}`, 'utf8'))).toBe(false));
  test.each(["import x from './dev.ts'", "import('./dev')", "export * from '../cloudflare/dev.js'", '// see dev.ts'])('%s would be noticed', (source) =>
    expect(mentionsDev(source)).toBe(true));
});
