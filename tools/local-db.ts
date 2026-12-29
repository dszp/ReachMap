import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

// Local databases with invented data, for the browser tests and the demo. Nothing here can reach a database at Cloudflare.

/** The SQL of every migration, in order. */
export const MIGRATIONS = readdirSync('migrations').filter((name) => name.endsWith('.sql')).sort().map((name) => `${readFileSync(`migrations/${name}`, 'utf8')}\n`).join('');

/** Makes a database in a folder that is new or empty, and fills it. */
export function createDatabase(state: string, sql: string): void {
  // Checked first: the tables would be changed before the SQL finds out that there are records.
  if (existsSync(state) && readdirSync(state).length) throw new Error('This folder is not empty, so nothing was changed. Choose a new one.');
  const folder = mkdtempSync(join(tmpdir(), 'reachmap-load-'));
  try {
    const file = join(folder, 'load.sql');
    writeFileSync(file, `${MIGRATIONS}${sql}`);
    const load = spawnSync(process.execPath, ['node_modules/wrangler/bin/wrangler.js', 'd1', 'execute', 'DB', '--local', '--config', 'wrangler.dev.jsonc', '--persist-to', state, '--file', file],
      { encoding: 'utf8', env: { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false' } });
    if (load.status) throw new Error(load.stderr);
  } finally {
    rmSync(folder, { recursive: true });
  }
}

/** Starts a server for browser tests, with a new database that is deleted afterwards. Sets E2E_URL, and returns what stops it. */
export async function serveCopy(sql: string, log = 'test-results/server.log'): Promise<() => Promise<void>> {
  const folder = mkdtempSync(join(tmpdir(), 'reachmap-e2e-'));
  const state = join(folder, 'state');
  createDatabase(state, sql);
  // In its own process, so that its log, a line or more for each request, goes to a file.
  mkdirSync('test-results', { recursive: true });
  const output = openSync(log, 'w');
  const server = spawn(process.execPath, ['tools/dev-server.ts', '--port', '0', '--persist-to', state], {
    stdio: ['ignore', output, output], env: { ...process.env, NO_COLOR: '1', X_LOCAL_EXPLORER: 'false', X_LOCAL_OBSERVABILITY: 'false' },
  });
  closeSync(output);
  const stop = async () => {
    if (server.exitCode === null && server.kill()) await once(server, 'exit');
    rmSync(folder, { recursive: true });
  };
  for (let i = 0; i < 300 && server.exitCode === null; i++) {
    const url = /Ready on (https:\/\/127\.0\.0\.1:\d+)/.exec(readFileSync(log, 'utf8'))?.[1];
    if (url) {
      process.env.E2E_URL = url;
      return stop;
    }
    await wait(100);
  }
  await stop();
  throw new Error(`The server didn't start. See ${log}.`);
}
