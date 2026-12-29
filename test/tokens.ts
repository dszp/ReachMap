// Signed tokens like those of Cloudflare Access, with keys that exist only while the tests run.

export const TEAM = 'https://example.cloudflareaccess.com';
const algorithm = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
export const now = () => Math.floor(Date.now() / 1000);
/** Those of a service token. */
export const claims = (o: object = {}) => ({ type: 'app', iss: TEAM, aud: 'aud', iat: now(), exp: now() + 3600, sub: '', common_name: 'agent.access', ...o });

type Pair = { privateKey: CryptoKey; publicKey: CryptoKey };
const make = () => crypto.subtle.generateKey({ ...algorithm, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, true, ['sign', 'verify']) as Promise<Pair>;
export const [ourPair, otherPair] = await Promise.all([make(), make()]);

const encode = (data: Uint8Array) => btoa(String.fromCharCode(...data)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
export const encodePart = (value: unknown) => encode(new TextEncoder().encode(JSON.stringify(value)));
export async function sign(body: unknown, { pair = ourPair, head = { alg: 'RS256', kid: 'k1' } as object } = {}) {
  const text = `${encodePart(head)}.${encodePart(body)}`;
  return `${text}.${encode(new Uint8Array(await crypto.subtle.sign(algorithm.name, pair.privateKey, new TextEncoder().encode(text))))}`;
}
/** What the team's address gives for the keys. */
export const keys = async (kid = 'k1', pair = ourPair) => ({ keys: [{ kid, alg: 'RS256', use: 'sig', ...await crypto.subtle.exportKey('jwk', pair.publicKey) as object }] });
