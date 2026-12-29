import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { inspect } from 'node:util';
import { toAccess } from './access.ts';
import { saveCopy, saveDaily } from './copies.ts';
import { migrate, readMigrations } from './migrate.ts';
import { restore } from './restore.ts';
import { toServer } from './server.ts';
import { readSettings } from './settings.ts';
import { openDatabase, toDatabase } from './sqlite.ts';

const USAGE = `Usage:
  node server.js             Start the app
  node server.js restore     Put a backup from standard input into an empty database
  node server.js health      Ask the running app if it answers`;

const HOUR = 60 * 60 * 1000;
/** Longer than any request should take, and shorter than the time that a container gets to stop. */
const STOP = 10_000;

/** Opens the database with its newest tables. */
function open(folder: string) {
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  if (statSync(folder).mode & 0o077) throw new Error('DATA_DIR: Other users can read this folder. Set its mode to 0700.');
  const db = openDatabase(join(folder, 'reachmap.db'));
  try {
    migrate(db, readMigrations(join(import.meta.dirname, 'migrations')), () => saveCopy(db, join(folder, 'copies'), 'before-migration'));
  } catch (error) {
    db.close();
    throw error;
  }
  return db;
}

async function serve() {
  const settings = readSettings(process.env);
  const { signIn, checkTeam } = toAccess(settings);
  const isNew = !existsSync(join(settings.dataFolder, 'reachmap.db'));
  try {
    await checkTeam();
  } catch {
    // The first time, it is probably a mistake in the name. Later, Cloudflare may be down: the app then refuses everyone until it is back.
    if (isNew) throw new Error("ACCESS_TEAM: The keys of this team can't be read. Check the address, and that this machine can reach it.");
    console.error({ event: 'team-keys-not-read' });
  }
  const db = open(settings.dataFolder);
  const daily = () => {
    try {
      if (saveDaily(db, join(settings.dataFolder, 'copies'), settings.keepCopies)) console.log({ event: 'copy-saved' });
    } catch {
      console.error({ event: 'copy-failed' });
    }
  };
  daily();
  const timer = setInterval(daily, HOUR);

  const server = toServer({ db: toDatabase(db), signIn }, settings.publicUrl);
  const stop = () => {
    clearInterval(timer);
    setTimeout(() => server.closeAllConnections(), STOP).unref();
    server.close(() => db.close());
    server.closeIdleConnections();
  };
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, stop);
  server.on('error', () => {
    console.error("HOST, PORT: The app can't listen there. Another program may use the port.");
    process.exit(1);
  });
  server.listen(settings.port, settings.host, () => console.log({ event: 'started', port: settings.port }));
}

async function main([command, ...rest]: string[]) {
  if (rest.length) throw new Error(USAGE);
  if (command === undefined) return serve();
  if (command === 'restore') {
    const db = open(readSettings(process.env).dataFolder);
    try {
      console.log(restore(db, readFileSync(0, 'utf8')));
    } finally {
      db.close();
    }
    return;
  }
  if (command === 'health') {
    const response = await fetch(`http://127.0.0.1:${process.env.PORT?.trim() || 8787}/health`, { signal: AbortSignal.timeout(3000) });
    if (!response.ok) throw new Error('The app does not answer.');
    return;
  }
  throw new Error(USAGE);
}

// One line for each entry.
inspect.defaultOptions.breakLength = Infinity;
inspect.defaultOptions.compact = true;
try {
  await main(process.argv.slice(2));
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 1;
}
