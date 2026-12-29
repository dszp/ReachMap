// What is true only of 1Password. Both kinds of pointer name an item there. Neither contains a secret value.

const ID = /^[A-Za-z0-9]{26}$/;
const HOST = /^[a-z0-9-]+\.1password\.(?:com|ca|eu)$/;
const LINK_START = 'https://start.1password.com/open/i?';

/**
 * True for a private link (item > Copy Private Link), which only opens for people who already
 * have the item. Share links open a copy for anyone who has them, so they are refused.
 *
 * Works on the raw text: URL() would first repair things that should be refused, such as
 * stray spaces.
 */
export function isItemLink(s: string): boolean {
  if (!s.startsWith(LINK_START)) return false;
  const pairs = s.slice(LINK_START.length).split('&').map((pair) => pair.split('='));
  if (pairs.some((pair) => pair.length !== 2) || pairs.map(([key]) => key).sort().join() !== 'a,h,i,v') return false;
  return pairs.every(([key, value]) => (key === 'h' ? HOST : ID).test(value!));
}

/** Letters, digits, `-`, `_`, `.` and inner spaces. 1Password needs an ID in place of any other name. */
const SEGMENT = /^[\w.-](?:[\w .-]*[\w.-])?$/;

/** True for `op://vault/item/field` or `op://vault/item/section/field`. */
export function isSecretRef(s: string): boolean {
  if (!s.startsWith('op://')) return false;
  const segments = s.slice('op://'.length).split('/');
  return (segments.length === 3 || segments.length === 4) && segments.every((segment) => SEGMENT.test(segment));
}

/** True for the form 1Password gives item and vault IDs in references. */
export function isItemId(s: string): boolean {
  return /^[a-z0-9]{26}$/.test(s);
}

export function itemLink(p: { account: string; vault: string; item: string; host: string }): string {
  const link = `${LINK_START}a=${p.account}&v=${p.vault}&i=${p.item}&h=${p.host}`;
  if (!isItemLink(link)) throw new Error('Not a 1Password item');
  return link;
}
