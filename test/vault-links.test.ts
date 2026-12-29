import { describe, expect, test } from 'vitest';
import { contactError, parsePatch, textError } from '../src/shared/model.ts';
import { itemLinkError, linkError } from '../src/shared/links.ts';
import { hasPointer, withoutPointers } from '../src/shared/pointers.ts';

const UUID = '00000000-0000-4000-8000-000000000001';
const KEY = 'Ex4mpleEx4mpleEx4mple1';

/** Links to an item, which only people who have the item can open. */
const ITEMS = [
  `https://vault.bitwarden.com/#/vault?itemId=${UUID}`, `https://vault.bitwarden.eu/#/vault?itemId=${UUID}`,
  `https://vault.bitwarden.com/#/organizations/${UUID}/vault?itemId=${UUID}`, `https://passwords.example.com/#/vault?organizationId=${UUID}&cipherId=${UUID}`,
  `https://keepersecurity.com/vault/#detail/${KEY}`, `https://keepersecurity.com.au/vault/#detail/${KEY}`, `https://keepersecurity.com:443/vault/#detail/${KEY}`,
  `https://pass.proton.me/u/0/share-a/item/b`, `https://app.dashlane.com/#/credentials/${UUID}`, `https://app.nordpass.com/passwords/${UUID}`,
  'https://lastpass.com/vault/?item=1', 'https://vault.zoho.com/online/main#/passwords/card/1', 'https://online.roboform.com/item/1',
  `https://cloud.passbolt.com/example/app/passwords/view/${UUID}`, `https://passbolt.example.com/app/passwords/view/${UUID}`,
  'https://example.secretservercloud.com/app/#/secret/1/general',
].map((link): [string, string] => [link, link]);
/** Links that open a copy for anyone who has them. */
const SHARED = [
  `https://send.bitwarden.com/#${KEY}/${KEY}`, `https://vault.bitwarden.com/#/send/${KEY}/${KEY}`, `https://vault.bitwarden.eu/#/${KEY}/${KEY}`,
  `https://passwords.example.com/#/send/${KEY}/${KEY}`, `https://keepersecurity.com/vault/share#${KEY}`, `https://keepersecurity.eu:443/vault/share/#${KEY}`,
  `https://pass.proton.me/s/EXAMPLE#${KEY}`, `https://share.dashlane.com/${UUID}#0f0f`,
  'https://onetimesecret.com/secret/example1', 'https://eu.onetimesecret.com/secret/example1',
  'https://pwpush.com/p/example1', 'https://eu.pwpush.com/en/p/example1', 'https://pwpush.example.com/p/example1',
].map((link): [string, string] => [link, link]);
/** Pages for everyone. Each maker can be a vendor. */
const PUBLIC = ['https://bitwarden.com/help/', 'https://status.bitwarden.com/', 'https://www.keepersecurity.com/security.html', 'https://keepersecurity.com/support', 'https://statuspage.keeper.io/',
  'https://proton.me/pass', 'https://www.dashlane.com/', 'https://nordpass.com/', 'https://www.lastpass.com/', 'https://lastpass.com/support', 'https://status.lastpass.com/', 'https://www.zoho.com/vault/', 'https://pwpush.com/',
  'https://onetimesecret.com/', 'https://www.passbolt.com/', 'https://vault.bitwarden.com/', 'https://docs.example.com/vault?itemId=5', 'https://example.com/share/this-page'];

const encoded = (s: string, times: number): string => (times ? encoded(encodeURIComponent(s), times - 1) : s);
const messages = (patch: Record<string, unknown>) => { const result = parsePatch('credential', patch); return result.ok ? [] : result.errors.map((error) => error.message); };

describe('the link of a credential', () => {
  test.each(ITEMS)('takes a link to an item as it was given: %s', (_, link) => expect(parsePatch('credential', { link })).toEqual({ ok: true, value: { link } }));
  test.each(['https://vault.example.com/secrets/12', 'https://vault.example.com:8443/#!/item/ab-12', 'https://docs.example.com/shared/passwords'])('takes one of a product that it does not know: %s', (link) => expect(itemLinkError(link)).toBeUndefined());
  test.each(SHARED)('refuses a share link: %s', (_, link) => {
    expect(messages({ link })).toEqual(['Remove the share link. It opens for anyone who has it.']);
    expect(itemLinkError(`https://vault.example.com/?to=${encodeURIComponent(link)}`), 'inside another').toBe('Remove the share link. It opens for anyone who has it.');
  });
  test.each(['https://share.example.com/x1', 'https://vault.example.com/share/x1', 'https://vault.example.com/#/send/x1', 'https://vault.example.com/secure-link/x1', 'https://vault.example.com/one-time?x=1', 'https://vault.example.com/%73hare/x1'])('refuses one that says that it is shared: %s', (link) =>
    expect(messages({ link })).toEqual(['This looks like a share link, which opens for anyone who has it. Use the address of the item itself.']));
  test.each([
    ['another page of 1Password', 'https://example.1password.com/vaults/a/allitems/b'], ['its public page', 'https://1password.com/'], ['a look-alike', 'https://start.1password.com.example.com/open/i?a=1'], ['a share link of 1Password', 'https://share.1password.com/s#example'],
    ['an app link', 'onepassword://view-item/?i=1'], ['a reference', 'op://Demo/Item/password'], ['a reference in an address', 'https://vault.example.com/?r=op%3A%2F%2FDemo%2FItem%2Ffield'], ['codes in the site name', 'https://start%2E1password.com/open/i?a=1'],
  ])('takes nothing of 1Password but a private link: %s', (_, link) => expect(messages({ link })).toEqual(['Use Copy Private Link in 1Password. Share links are not allowed.']));
  test.each([
    ['http', 'http://vault.example.com/1'], ['a script', 'javascript:alert(1)'], ['an app', 'keepass://item/1'], ['a file', 'file:///c:/passwords.kdbx'], ['only a name', 'Admin sign-in'], ['nothing', ''], ['a space before it', ' https://vault.example.com/1'],
    ['a line break after it', 'https://vault.example.com/1\n'], ['a user name', 'https://alex@vault.example.com/1'], ['a password in the path', 'https://vault.example.com/alex:pw@host'], ['a look-alike letter', 'https://v\u0430ult.example.com/1'],
    ['a hidden character', 'https://vault.example.com/\u200b1'], ['a token', `https://vault.example.com/?t=ghp_${'A1b2'.repeat(9)}`], ['a long key', `https://vault.example.com/#${'A1b2'.repeat(12)}`], ['too many characters', `https://vault.example.com/${'a-'.repeat(2000)}`],
  ])('refuses %s, and does not repeat it', (_, link) => {
    const found = messages({ link });
    expect(found).toHaveLength(1);
    if (link.trim()) expect(found.join()).not.toContain(link.trim());
  });
});

describe('everywhere else', () => {
  test.each([...ITEMS, ...SHARED])('a link is taken out of text, also behind percent codes: %s', (_, link) => {
    for (const times of [0, 1, 2]) expect(withoutPointers(`See ${encoded(link, times)} now`), `${times} times`).toBe('See (hidden) now');
    expect(withoutPointers(`See ${link.replace('.', '.\u200b')} now`), 'with a hidden character').toBe('See (hidden) now');
    expect(withoutPointers(link.toUpperCase()), 'capitals').toBe('(hidden)');
  });
  test.each(ITEMS)('an item is refused where everyone can see it: %s', (_, link) => {
    expect(linkError(link)).toBe('Remove the link or reference to the password manager.');
    expect(contactError(`See ${link}`)).toBe('Remove the link or reference to the password manager.');
  });
  test.each(SHARED)('a share link is refused in every text: %s', (_, link) => {
    for (const check of [linkError, contactError, textError]) for (const text of [link, encoded(link, 1)]) {
      if (check === linkError && text !== link) continue; // that is no address
      expect(check(text)).toBe('Remove the share link. It opens for anyone who has it.');
    }
  });
  test.each(PUBLIC)('a page for everyone stays: %s', (link) => {
    expect(linkError(link)).toBeUndefined();
    expect(hasPointer(link)).toBe(false);
    expect(textError(`See ${link} for more`)).toBeUndefined();
  });
});

describe('forms that a browser opens as another address', () => {
  /** An empty port, a dot segment, the same behind a code, and one that goes back. */
  const FORMS: [string, (link: string) => string][] = [
    ['an empty port', (link) => link.replace(/^(https:\/\/[^/:]+)(?::\d+)?/, '$1:')], ['a dot', (link) => link.replace(/^(https:\/\/[^/]+)/, '$1/.')],
    ['a dot behind a code', (link) => link.replace(/^(https:\/\/[^/]+)/, '$1/%2e')], ['a step back', (link) => link.replace(/^(https:\/\/[^/]+)/, '$1/x/..')],
  ];
  test.each(FORMS)('%s hides no share link', (_, change) => {
    for (const [name, link] of SHARED) for (const check of [itemLinkError, linkError, contactError]) expect(check(change(link)), name).toBe('Remove the share link. It opens for anyone who has it.');
  });
  test.each(FORMS)('%s hides no item where everyone can see it', (_, change) => {
    for (const [name, link] of ITEMS) {
      expect(linkError(change(link)), name).toBe('Remove the link or reference to the password manager.');
      expect(contactError(change(link)), name).toBeDefined(); // The colon can also read as sign-in details.
    }
  });
  test('slashes as in JSON, an empty port and a hidden character hide nothing in text', () => {
    for (const [name, link] of [...SHARED, ...ITEMS]) for (const form of [link.replaceAll('/', '\\/'), FORMS[0]![1](link)]) expect(withoutPointers(`See ${form} now`), name).toBe('See (hidden) now');
    for (const [name, link] of SHARED) for (const form of [link.replaceAll('/', '\\/'), link.replace('.', '.\u200b')]) {
      expect(textError(form), name).toBe('Remove the share link. It opens for anyone who has it.');
      expect(messages({ purpose: form }), name).toContain('Remove the share link. It opens for anyone who has it.');
    }
  });
});

describe('item links that look like something else', () => {
  const ID = `${'Ab3-x_9Zq'.repeat(10).slice(0, 86)}==`;
  test.each([
    ['two long IDs', `https://pass.proton.me/u/0/share/${ID}/item/${ID}`], ['an item that is shared with you', `https://pass.proton.me/shared-with-me/${ID}/item/${ID}/history`],
    ['a path of plain words after #', 'https://passwords.example.com:7272/Main#/PasswordResourcesView/PasswordAllResourceView/details'], ['the same with #!', 'https://vault.example.com/app#!/unlock/allpasswords/passwords/3000000000012345'],
    ['a folder called share', 'https://vault.example.com:8200/ui/vault/secrets/apps/files/share'], ['a folder called send', 'https://vault.example.com/kv/send/'],
  ])('takes %s', (_, link) => expect(messages({ link })).toEqual([]));
  test.each([
    ['a token after two long IDs', `https://pass.proton.me/u/0/share/${ID}/item/${ID}?t=ghp_${'A1b2'.repeat(9)}`], ['a key after two long IDs', `https://pass.proton.me/share/${ID}/item/${ID}#${'A1b2'.repeat(12)}`],
    ['a key in a path after #', `https://vault.example.com/#/item/${'A1b2'.repeat(12)}`], ['a key before it', `https://vault.example.com/?k=${'A1b2'.repeat(12)}#/item/1`], ['a token in a query after #', `https://vault.example.com/#/item?t=${'A1b2'.repeat(12)}`],
    ['a key between two marks', `https://vault.example.com/#/a#${'A1b2'.repeat(12)}#/b`],
  ])('refuses %s', (_, link) => expect(messages({ link })).toEqual(['Part of this address looks like a password, key or token. Use an address without it.']));
  test('a share link of an unknown product is still refused', () => {
    for (const link of ['https://pass.proton.me/share/x', 'https://vault.example.com/share#x', 'https://vault.example.com/./share/x']) expect(itemLinkError(link)).toMatch(/^This looks like a share link/);
  });
});
