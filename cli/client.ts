import { readFileSync } from 'node:fs';
import { request as httpsRequest } from 'node:https';
import { createRequire } from 'node:module';
import type { Reply } from './commands.ts';
import { EXIT, Failure, usage } from './failure.ts';

// The connection to the server. The token is made into two headers here and goes nowhere else.

const DEFAULT_URL = 'https://localhost:8788';
/** The names that the local certificate covers. */
const LOCAL = ['localhost', '127.0.0.1'];
/** Milliseconds for a whole request. A backup can take a while. */
const WAIT = 60_000;
/** Bytes. Well over what the server puts in a backup. */
const MAX_ANSWER = 64_000_000;

export type Settings = Record<string, string | undefined>;

export function connect(env: Settings, wait = WAIT) {
  if (env.NODE_TLS_REJECT_UNAUTHORIZED === '0') throw usage('NODE_TLS_REJECT_UNAUTHORIZED=0 turns off certificate checks. Unset it, then try again.');
  const url = readUrl(env.VMAP_URL ?? DEFAULT_URL);
  const isLocal = LOCAL.includes(url.hostname);
  const token = isLocal ? {} : { 'cf-access-client-id': readToken(env, 'VMAP_CLIENT_ID'), 'cf-access-client-secret': readToken(env, 'VMAP_CLIENT_SECRET') };
  const ca = isLocal ? localCertificate() : undefined;

  const request = (method: string, path: string, body?: unknown): Promise<Reply> => new Promise((resolve, reject) => {
    let isConnected = false;
    const stop = (error: Error & { code?: unknown }) => reject(new Failure(EXIT.unavailable, explain(error, isConnected), isConnected));
    const sent = httpsRequest({
      host: url.hostname, port: url.port || 443, path, method, ca,
      rejectUnauthorized: true,
      agent: false, // a new connection for each request, and no proxy from the environment
      signal: AbortSignal.timeout(wait),
    }, (response) => {
      const chunks: Buffer[] = [];
      let size = 0;
      response.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > MAX_ANSWER) response.destroy(new Error());
        chunks.push(chunk);
      });
      response.on('error', stop); // also when the connection drops in the middle
      response.on('end', () => resolve({ status: response.statusCode!, type: response.headers['content-type'] ?? '', text: Buffer.concat(chunks).toString('utf8') }));
    });
    sent.on('socket', (socket) => socket.once('secureConnect', () => { isConnected = true; }));
    sent.on('error', stop);
    // Set here and not in the options above, because NODE_DEBUG=https prints those.
    for (const [name, value] of Object.entries(token)) sent.setHeader(name, value);
    if (body === undefined) sent.end();
    else sent.setHeader('content-type', 'application/json').end(JSON.stringify(body));
  });
  return { origin: url.origin, request };
}

/** Compares with the origin as text, so that nothing in the address is dropped or changed without a word. No message repeats it. */
function readUrl(text: string): URL {
  const url = URL.parse(text);
  if (url?.protocol === 'https:' && /^https:\/\/[^\s/\\?#@]+\/?$/i.test(text)) {
    if (url.hostname.startsWith('[')) throw usage('VMAP_URL cannot have an IPv6 address. Use a host name, such as localhost, or an IPv4 address.');
    if (text === url.origin || text === `${url.origin}/`) return url;
    const changes = [...(/:0*443\/?$/.test(text) ? ['leave out :443, which is the default'] : []), ...(/[A-Z]/.test(text) ? ['use small letters only'] : [])];
    throw usage(`In VMAP_URL, ${changes.join(', and ') || 'write the host and port in their usual form, such as 127.0.0.1:8788'}.`);
  }
  throw usage('Set VMAP_URL to an address that starts with https:// and has nothing after the host and port, such as https://map.example.com.');
}

function readToken(env: Settings, name: string): string {
  const value = env[name];
  if (!value) throw new Failure(EXIT.refused, `Set ${name}. Every address but localhost and 127.0.0.1 needs VMAP_CLIENT_ID and VMAP_CLIENT_SECRET.`);
  // No quotes, backslashes or spaces, so that JSON and escaping never change how it looks, and vmap.ts can find it in the output.
  if (!/^[\w.~+/=-]{8,}$/.test(value)) throw new Failure(EXIT.refused, `${name} is too short, or has a space, a line break or another character that a token can't have. Set it again.`);
  return value;
}

/** Only the code of the error, because its message can hold anything. */
function explain({ name, code }: Error & { code?: unknown }, isConnected: boolean): string {
  if (name === 'AbortError' || name === 'TimeoutError') return 'The server did not answer in time.';
  const shown = typeof code === 'string' && /^[A-Z0-9_]+$/.test(code) ? ` (${code})` : '';
  // Later than this, the certificate was accepted and the request may have been sent.
  if (!isConnected && /CERT|TLS|SSL|VERIFY/.test(shown)) return `The server's certificate is not trusted for this address${shown}. Nothing was sent. Check VMAP_URL.`;
  if (/ECONNREFUSED|ENOTFOUND|EAI_AGAIN/.test(shown)) return `Nothing answers at VMAP_URL${shown}. To start the local server, run pnpm dev:agent.`;
  return `The connection failed${shown}.`;
}

/**
 * The certificate that the local server uses. It ships with Miniflare, and so does its private key,
 * so it proves little: trust it only for connections to this machine. Read from the installed
 * package, so that it is always the one the server has.
 */
export function localCertificate(): string {
  try {
    const wrangler = createRequire(import.meta.url).resolve('wrangler');
    const text = readFileSync(createRequire(wrangler).resolve('miniflare'), 'utf8');
    return /-----BEGIN CERTIFICATE-----\n[\w+/=\n]+-----END CERTIFICATE-----/.exec(text)![0];
  } catch {
    throw usage("The local server's certificate was not found. Run pnpm install in the project.");
  }
}
