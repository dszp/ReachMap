import { z } from 'zod';

/**
 * Checks the signed token that Access adds to each request, in the header Cf-Access-Jwt-Assertion.
 * A server of your own needs it for everyone. The Worker needs it for a service token only: Access lets
 * that through, but getIdentity() then returns undefined (seen on a deployed app), and only this
 * token says which service token it was.
 */

/** The team's public keys, as Cloudflare gives them. `kid` is the name of the key that is needed. */
export type Keys = (team: string, kid: string) => Promise<unknown>;

/** Who the token is for. For a person it is only the start: what they are allowed depends on their identity. */
export type Holder = { person: { email: string } } | { serviceToken: string };

const headerSchema = z.object({ alg: z.literal('RS256'), kid: z.string().min(1) });
const keysSchema = z.object({ keys: z.array(z.looseObject({ kid: z.string(), kty: z.literal('RSA'), n: z.string(), e: z.string() })) });
const claimsSchema = z.object({
  type: z.literal('app'),
  iss: z.string(),
  aud: z.union([z.string(), z.array(z.string())]),
  exp: z.number(),
  nbf: z.number().optional(),
});
const holderSchema = z.union([
  z.object({ sub: z.literal(''), email: z.undefined().optional(), common_name: z.string().min(1) }).transform((claims) => ({ serviceToken: claims.common_name })),
  z.object({ sub: z.string().min(1), email: z.string().min(1), common_name: z.undefined().optional() }).transform(({ email }) => ({ person: { email } })),
]);

/** Seconds that this machine's clock may be behind Cloudflare's. A token is used in the second it was made. */
const CLOCK = 30;

const bytes = (part: string) => Uint8Array.from(atob(part.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));
const parse = <T>(schema: z.ZodType<T>, part: string): T | undefined => {
  try {
    return schema.safeParse(JSON.parse(new TextDecoder().decode(bytes(part)))).data;
  } catch {
    return undefined;
  }
};

/** Returns who the token is for, or undefined for anything that isn't a valid token for this app. Throws if the keys can't be read. */
export async function holderOf(assertion: string, team: string, aud: string, keys: Keys): Promise<Holder | undefined> {
  const [, head, body, signature] = /^([\w-]+)\.([\w-]+)\.([\w-]+)$/.exec(assertion) ?? [];
  if (!head || !body || !signature) return undefined;
  const header = parse(headerSchema, head);
  if (!header) return undefined;
  const found = keysSchema.parse(await keys(team, header.kid)).keys.find((key) => key.kid === header.kid);
  if (!found) return undefined;
  const algorithm = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
  const key = await crypto.subtle.importKey('jwk', { kty: 'RSA', n: found.n, e: found.e }, algorithm, false, ['verify']);
  let signed: Uint8Array<ArrayBuffer>;
  try {
    signed = bytes(signature);
  } catch {
    return undefined;
  }
  if (!await crypto.subtle.verify(algorithm, key, signed, new TextEncoder().encode(`${head}.${body}`))) return undefined;
  const claims = parse(claimsSchema, body);
  const now = Date.now() / 1000;
  if (!claims || claims.iss !== team || ![claims.aud].flat().includes(aud) || claims.exp <= now || (claims.nbf ?? 0) > now + CLOCK) return undefined;
  return parse(holderSchema, body);
}
