/** Lower case, without accents. NFKD splits a letter from its accents, which are marks (\p{M}). */
export const plain = (s: string) => s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();

/**
 * How names are compared, in the Worker and in the browser. Not in SQL, whose lower() changes only
 * A to Z. Greek writes a sigma at the end of a word differently, and an apostrophe is often typed as
 * a quote. The result is empty if the text held only spaces or accents.
 */
export const fold = (s: string) => plain(s).replaceAll('ς', 'σ').replace(/[‘’]/g, "'").replace(/\s+/g, ' ').trim();
