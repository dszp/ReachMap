import type { Keys } from '../../server/assertion.ts';

/** The team's public keys. Cloudflare changes them now and then, so the copy is kept for an hour at most. */
export const fetchKeys: Keys = async (team) => {
  const response = await fetch(`${team}/cdn-cgi/access/certs`, { redirect: 'manual', signal: AbortSignal.timeout(3000), cf: { cacheTtl: 3600, cacheEverything: true } });
  if (!response.ok) throw new Error('No keys');
  return response.json();
};
