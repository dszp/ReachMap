import type { ApiError, Invalid } from '../shared/api.ts';
import type { FieldError } from '../shared/model.ts';

const SECURITY_HEADERS = {
  'cache-control': 'no-store',
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
  'cross-origin-opener-policy': 'same-origin',
  'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
};

/** Every response passes through here. It sets the headers last, so a route cannot weaken them. */
export function finish(request: Request, response: Response): Response {
  const final = new Response(request.method === 'HEAD' ? null : response.body, response);
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) final.headers.set(name, value);
  return final;
}

/** The one answer for everyone who may not use the app, whatever the reason. */
export const refusal = (request: Request): Response =>
  finish(request, new Response("You don't have access to this app.", { status: 403, headers: { 'content-type': 'text/plain; charset=utf-8' } }));

/** An answer that isn't a success, for someone who may use the app. The text is fixed: it never repeats what was sent. */
export const problem = (status: number, body: ApiError, headers?: Record<string, string>): Response => Response.json(body, { status, headers });
/** A write that breaks a rule. Each message says what to do, and none repeats what was sent. */
export const invalid = (errors: FieldError[]): Response => Response.json({ ok: false, error: 'invalid', errors } satisfies Invalid, { status: 400 });
export const notFound = (): Response => problem(404, { error: 'Not found.' });
