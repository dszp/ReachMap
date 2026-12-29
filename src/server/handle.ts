import type { Who } from '../shared/api.ts';
import { may } from '../shared/roles.ts';
import type { Refusal } from './auth.ts';
import { files } from './client.gen.ts';
import type { Database } from './database.ts';
import { withinLimit } from './limit.ts';
import { finish, notFound, problem, refusal } from './refusal.ts';
import { type Route, routes } from './routes.ts';

const HOUR = 60 * 60 * 1000;
/** Bytes. Room for 500 observations of 1,000 bytes, or for a full record (40,000 bytes) in the longest way to write JSON. */
const MAX_BODY = 512_000;

/** Says who sent a request, or why they may not use the app. */
export type SignIn = (request: Request) => Promise<{ ok: true; who: Who } | { ok: false; why: Refusal }>;
/** What the app gets from where it runs. The address in a request must be the app's own, whatever the sender wrote. */
export interface Services { db: Database; signIn: SignIn }

/** Answers every request, wherever the app runs. */
export async function handle(request: Request, { db, signIn }: Services): Promise<Response> {
  try {
    // First, before the path is looked at. Files are part of the server's code, so this covers them too.
    const access = await signIn(request);
    if (access.ok) return await answer(request, db, access.who);
    console.warn(access.why);
  } catch (error) {
    // Neither call should throw. If one does, the caller learns no more than anyone who is refused.
    console.error({ event: 'access-check-failed', error: errorClass(error) });
  }
  return refusal(request);
}

/** Answers someone who passed the access check. */
async function answer(request: Request, db: Database, who: Who): Promise<Response> {
  const requestId = crypto.randomUUID();
  if (who.method === 'backup') await recordBackupSignIn(db, who.actor, requestId);

  // Logs hold only what is listed here. An address, a header or an error's message can name a record or a person.
  const { pathname, origin } = new URL(request.url);
  const target = find(pathname, request.method === 'HEAD' ? 'GET' : request.method);
  const entry = { route: target.pattern, method: request.method };
  try {
    const response = finish(request, checkChange(request, origin, who) ?? await respond(target, request, db, who));
    console.log({ ...entry, status: response.status, requestId });
    return response;
  } catch (error) {
    console.error({ ...entry, status: 500, requestId, error: errorClass(error) });
    return finish(request, problem(500, { error: 'Something went wrong.', requestId }));
  }
}

/**
 * Stops another website from making a change with a signed-in person's cookie. The agent sends a
 * token that no website has, so it needs no Origin. Two Origin headers arrive joined by a comma
 * and match nothing.
 */
function checkChange(request: Request, origin: string, who: Who): Response | undefined {
  if (request.method === 'GET' || request.method === 'HEAD') return undefined;
  if (who.kind !== 'agent' && request.headers.get('origin') !== origin) {
    return problem(403, { error: 'This change did not come from the app. Reload the page and try again.' });
  }
  if (!/^application\/json(\s*;\s*charset=utf-8)?$/i.test(request.headers.get('content-type') ?? '')) {
    return problem(415, { error: 'Send JSON.' });
  }
  return undefined;
}

type Target = { pattern: string } & (
  | { file: { type: string; body: string; base64?: true } | undefined }
  | { route: Route; params: Record<string, string> }
  | { allow: string[] } // the path exists, but not with this method
  | { missing: true }
);

/** Matches a path to a route or a file. The pattern is what logs show. */
function find(pathname: string, method: string): Target {
  if (pathname !== '/api' && !pathname.startsWith('/api/')) {
    if (method !== 'GET') return { pattern: '/*', allow: ['GET'] };
    // The app reads the address itself, so any address that isn't a file gets the page.
    return { pattern: '/*', file: files[pathname] ?? files['/index.html'] };
  }
  const matches = routes.flatMap((route) => {
    const params = match(route.pattern, pathname);
    return params ? [{ pattern: route.pattern, route, params }] : [];
  });
  const exact = matches.find(({ route }) => route.method === method);
  if (exact) return exact;
  return matches[0] ? { pattern: matches[0].pattern, allow: matches.map(({ route }) => route.method) } : { pattern: '/api/*', missing: true };
}

function match(pattern: string, pathname: string): Record<string, string> | undefined {
  const names = pattern.split('/');
  const parts = pathname.split('/');
  if (names.length !== parts.length) return undefined;
  const params: Record<string, string> = {};
  for (const [i, name] of names.entries()) {
    const part = parts[i]!;
    if (!name.startsWith(':')) {
      if (name !== part) return undefined;
      continue;
    }
    try {
      params[name.slice(1)] = decodeURIComponent(part);
    } catch {
      return undefined;
    }
    if (!part) return undefined;
  }
  return params;
}

async function respond(target: Target, request: Request, db: Database, who: Who): Promise<Response> {
  if ('route' in target) {
    if (!may(who.role, target.route.needs)) return problem(403, { error: "Your role doesn't allow this." });
    const bytes = await readBytes(request);
    if (!bytes) return problem(413, { error: 'This request is too large. Send less at once.' });
    return target.route.handle({ body: parseJson(bytes), db, who, params: target.params });
  }
  if ('allow' in target) {
    const allow = target.allow.flatMap((method) => (method === 'GET' ? ['GET', 'HEAD'] : [method])).join(', ');
    return problem(405, { error: 'This address does not accept that method.' }, { allow });
  }
  if ('missing' in target) return notFound();
  if (!target.file) throw new Error('The build has no index.html');
  const { type, body, base64 } = target.file;
  return new Response(base64 ? Uint8Array.from(atob(body), (c) => c.charCodeAt(0)) : body, { headers: { 'content-type': type } });
}

/** The body, or undefined if it is over the limit. It counts what arrives, because a request need not say how long it is. */
async function readBytes(request: Request): Promise<ArrayBuffer | undefined> {
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  for await (const chunk of request.body ?? []) {
    size += chunk.length;
    if (size > MAX_BODY) return undefined;
    chunks.push(chunk as Uint8Array<ArrayBuffer>);
  }
  return new Blob(chunks).arrayBuffer();
}

function parseJson(bytes: ArrayBuffer): unknown {
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    return undefined;
  }
}

/**
 * Records a backup sign-in unless one was recorded for this person in the past hour. One statement,
 * so that requests at the same time add one row. If it fails or takes over 2 seconds, the person
 * still gets in: the backup is for when other things are broken. The log is then the only sure trace.
 */
async function recordBackupSignIn(db: Database, actor: string, requestId: string): Promise<void> {
  try {
    const now = Date.now();
    await withinLimit(db.prepare(`INSERT INTO access_event (at, actor, method, action)
      SELECT ?1, ?2, 'backup', 'backup-sign-in'
      WHERE NOT EXISTS (SELECT 1 FROM access_event WHERE action = 'backup-sign-in' AND actor = ?2 AND at > ?3)`)
      .bind(new Date(now).toISOString(), actor, new Date(now - HOUR).toISOString()).run());
  } catch (error) {
    console.error({ event: 'backup-sign-in-not-recorded', requestId, error: errorClass(error) });
  }
}

/** The class only, if its name looks like one. An error's message and its name property can hold data. Never throws, whatever was thrown. */
function errorClass(error: unknown): string {
  try {
    const type: unknown = error instanceof Error ? error.constructor : undefined;
    const name: unknown = typeof type === 'function' ? type.name : undefined;
    return typeof name === 'string' && /^[A-Za-z_$][\w$]{0,63}$/.test(name) ? name : 'unknown';
  } catch {
    return 'unknown';
  }
}
