import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import type { AccessContext } from '../src/server/auth.ts';
import worker from '../src/hosts/cloudflare/index.ts';
import { cfg, person } from './people.ts';

export { G, cfg, person } from './people.ts';

// Apart from fixture.ts, which browser and Node tests also use and which cannot import a Worker.

export const ORIGIN = 'https://map.example.com';
/** What Cloudflare Access passes to the Worker as ctx.access. */
export const access = (identity: unknown, aud: unknown = 'aud') =>
  ({ aud, getIdentity: async () => identity }) as AccessContext;

export type As = 'main' | 'backup' | 'agent' | 'none';
const identities: { [A in Exclude<As, 'none'>]: unknown } = {
  main: person(),
  backup: { email: 'Owner@Example.com', idp: { id: 'idp-backup' } },
  agent: { service_token_status: true, service_token_id: 'agent.access' },
};

/** Sends a request through the real Worker entry. Nothing is added to `init`: a change needs its own Origin and JSON type. */
export const call = (path: string, as: As, init?: RequestInit): Promise<Response> =>
  send(path, as === 'none' ? undefined : access(identities[as]), init);

/** Like `call`, with any Access context and any settings. */
export async function send(path: string, context: AccessContext | undefined, init?: RequestInit, settings: Partial<Env> = {}): Promise<Response> {
  const ctx = createExecutionContext();
  Object.defineProperty(ctx, 'access', { value: context });
  const request = new Request<unknown, IncomingRequestCfProperties>(ORIGIN + path, init as RequestInit<IncomingRequestCfProperties>);
  const response = await worker.fetch(request, { ...env, ...cfg, ...settings }, ctx);
  await waitOnExecutionContext(ctx);
  return response;
}
