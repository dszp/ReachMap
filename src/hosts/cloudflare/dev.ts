import worker from './index.ts';
import { refusal } from '../../server/refusal.ts';

/**
 * The entry for `pnpm dev` and `pnpm dev:agent` only. There, everyone who reaches the server counts
 * as signed in, and Wrangler checks the Host only under /cdn-cgi/. Without this check, a website
 * open in a browser on this machine could point its own name at 127.0.0.1 and read the app (DNS
 * rebinding).
 *
 * It does not stop every such website: Wrangler lets a request replace its own address and Host
 * with an MF-Original-URL header, and removes that header before this code runs. HTTPS, set in
 * the two local configs, stops them unless someone clicks past the browser's certificate warning.
 */
export default {
  async fetch(request, env, ctx): Promise<Response> {
    if (isLocal(request)) return worker.fetch(request, env, ctx);
    console.warn('not-local');
    return refusal(request);
  },
} satisfies ExportedHandler<Env>;

/** Compares the Host as it was sent, because parsing would turn other spellings into these two. */
function isLocal(request: Request): boolean {
  const host = request.headers.get('host') ?? '';
  const url = URL.parse(request.url);
  return /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host) && url?.host === host && !url.username && !url.password;
}
