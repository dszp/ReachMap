import { createHash } from 'node:crypto';
import { z } from 'zod';
import { type Holder, type Keys, holderOf } from '../../server/assertion.ts';
import { authenticate } from '../../server/auth.ts';
import type { SignIn } from '../../server/handle.ts';
import type { Settings } from './settings.ts';

// Does for a server of your own what Cloudflare does for a Worker with ctx.access: it finds out who Access let in.
// The rules for who may use the app are the same ones, in server/auth.ts.

const SECOND = 1000;
/** Only ever goes forward, unlike the time of day. If that is corrected, old answers must not last longer. */
const clock = () => performance.now();
/** Each question to Cloudflare. */
const LIMIT = 3 * SECOND;
const KEYS_LAST = 60 * 60 * SECOND;
/** The shortest time between two downloads of the keys, so that made-up tokens can't cause one each. */
const AFTER_KEYS = 60 * SECOND;
const AFTER_FAILURE = 5 * SECOND;
const MOST_IDENTITIES = 1000;

const keysSchema = z.object({ keys: z.array(z.looseObject({ kid: z.string() })).min(1) });
const emailSchema = z.looseObject({ email: z.string() });

export interface Access {
  signIn: SignIn;
  /** Throws if the team's keys can't be read. */
  checkTeam(): Promise<void>;
}

/** `ask` is fetch, and a test gives its own. */
export function toAccess({ auth, identitySeconds }: Pick<Settings, 'auth' | 'identitySeconds'>, ask: typeof fetch = fetch): Access {
  const { ACCESS_TEAM: team, ACCESS_AUD: aud } = auth;

  const read = async (path: string, headers: Record<string, string> = {}): Promise<unknown> => {
    const response = await ask(`${team}/cdn-cgi/access/${path}`, { headers, redirect: 'manual', signal: AbortSignal.timeout(LIMIT) });
    if (!response.ok) throw new Error('Cloudflare Access refused the question');
    return response.json();
  };

  let keys: z.infer<typeof keysSchema> | undefined;
  let readAt = -Infinity;
  let nextAt = -Infinity;
  let reading: Promise<void> | undefined;
  const readKeys = () => reading ??= (async () => {
    nextAt = clock() + AFTER_FAILURE;
    try {
      keys = keysSchema.parse(await read('certs'));
      readAt = clock();
      nextAt = readAt + AFTER_KEYS;
    } finally {
      reading = undefined;
    }
  })();
  /** Cloudflare changes the keys now and then. A new one is not in the copy yet, so a name that isn't there causes a download. */
  const keysFor: Keys = async (_, kid) => {
    const isMissing = clock() - readAt >= KEYS_LAST || !keys?.keys.some((key) => key.kid === kid);
    if (isMissing && (reading || clock() >= nextAt)) await readKeys();
    if (!keys || clock() - readAt >= KEYS_LAST) throw new Error('No keys');
    return keys;
  };

  // By the hash of the token, so that the tokens themselves are not kept.
  const identities = new Map<string, { until: number; identity: Promise<unknown> }>();
  /** What Access knows about the person now. Groups are only here: the token may lack them. */
  const identityOf = (assertion: string, email: string): Promise<unknown> => {
    const find = async () => {
      const identity = await read('get-identity', { cookie: `CF_Authorization=${assertion}` });
      if (emailSchema.parse(identity).email.toLowerCase() !== email.toLowerCase()) throw new Error('This is the identity of someone else');
      return identity;
    };
    if (!identitySeconds) return find();
    const id = createHash('sha256').update(assertion).digest('base64');
    const known = identities.get(id);
    if (known && clock() < known.until) return known.identity;
    for (const [other, { until }] of identities) if (clock() >= until) identities.delete(other);
    if (identities.size >= MOST_IDENTITIES) identities.clear();
    const entry = { until: clock() + identitySeconds * SECOND, identity: find() };
    identities.set(id, entry);
    // A failure is not kept, so the next request asks again.
    entry.identity.catch(() => { if (identities.get(id) === entry) identities.delete(id); });
    return entry.identity;
  };

  const signIn: SignIn = async ({ headers }) => {
    const assertion = headers.get('cf-access-jwt-assertion');
    if (!assertion) return { ok: false, why: 'no-access' };
    let holder: Holder | undefined;
    try {
      holder = await holderOf(assertion, team, aud, keysFor);
    } catch {
      return { ok: false, why: 'lookup-failed' };
    }
    if (!holder) return { ok: false, why: 'no-access' };
    return authenticate({
      aud, // holderOf() has checked it
      getIdentity: async () => ('serviceToken' in holder ? { service_token_status: true, service_token_id: holder.serviceToken } : identityOf(assertion, holder.person.email)),
    }, auth);
  };
  return { signIn, checkTeam: readKeys };
}
