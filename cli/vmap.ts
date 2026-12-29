#!/usr/bin/env node
import { closeSync, openSync, rmSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { buffer } from 'node:stream/consumers';
import { connect } from './client.ts';
import { type NewFile, run } from './commands.ts';
import { EXIT, usage } from './failure.ts';
import { seal } from './seal.ts';

// Starts the tool. The commands are in commands.ts; this file has what needs Node.

const { env } = process;
/** The last defense: the token never reaches the screen, whatever a server or a fault puts in a message. */
const secrets = [env.VMAP_CLIENT_ID, env.VMAP_CLIENT_SECRET].flatMap((s) => (s && s.trim().length >= 8 ? [s.trim()] : []));
const withoutToken = (text: string) => secrets.reduce((t, secret) => t.replaceAll(secret, '(hidden)'), text);

/** Makes a file that only its owner can read. `wx` fails if there is anything with that name, a link included. */
function create(name: string): NewFile {
  let file: number;
  try {
    file = openSync(name, 'wx', 0o600);
  } catch (error) {
    throw usage((error as NodeJS.ErrnoException).code === 'EEXIST'
      ? 'There is already something with that name. Choose another name for --out.' : 'The file cannot be made. Check the folder in --out.');
  }
  const remove = () => rmSync(name, { force: true });
  const signals = { SIGINT: 130, SIGTERM: 143, SIGHUP: 129 };
  const stops = Object.entries(signals).map(([signal, code]) => [signal, () => { remove(); process.exit(code); }] as const);
  for (const [signal, stop] of stops) process.once(signal, stop);
  const finish = () => {
    closeSync(file);
    for (const [signal, stop] of stops) process.off(signal, stop);
  };
  return {
    write(text) { writeFileSync(file, text); finish(); },
    remove() { remove(); finish(); },
  };
}

// Without these, output that is closed early, as in `vmap find x | head -1`, ends the process with a stack trace.
let isRead = true;
process.stderr.on('error', () => {});
process.stdout.on('error', ({ code }: NodeJS.ErrnoException) => {
  if (isRead && code !== 'EPIPE') {
    process.stderr.write(`The output could not be written (${code}).\n`);
    process.exitCode = EXIT.fault;
  }
  isRead = false;
});

let connection: ReturnType<typeof connect> | undefined;
const server = () => (connection ??= connect(env));
const code = await run(process.argv.slice(2), {
  request: async (...args) => server().request(...args),
  read: async (name) => new TextDecoder('utf-8', { fatal: true }).decode(name === '-' ? await buffer(process.stdin) : await readFile(name)),
  create,
  // The address is part of what is confirmed: another map can have the same records.
  seal: async (text, isPrivate) => seal(JSON.stringify([server().origin, text]), isPrivate),
  // The error of a write comes after the write, so this waits until all of it is done.
  isRead: () => new Promise((resolve) => { process.stdout.write('', () => setImmediate(() => resolve(isRead))); }),
  out: (text) => { if (isRead) process.stdout.write(withoutToken(text)); },
  err: (text) => void process.stderr.write(withoutToken(text)),
});
if (code) process.exitCode = code; // or it stays what the handler above made it
