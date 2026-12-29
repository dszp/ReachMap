import { expect, test } from 'vitest';
import { type Entity, parsePatch } from '../../src/shared/model.ts';
import { hasPasswordInAddress, isSafeLink, itemLinkError, textWithLinksError } from '../../src/shared/links.ts';
import { isItemLink, isSecretRef } from '../../src/shared/onepassword.ts';
import { withoutPointers } from '../../src/shared/pointers.ts';
import { looksLikeSecret } from '../../src/shared/secrets.ts';

// This runs here, not in the `workers` project, because regular expressions that take minutes in
// Node finish at once in the test Worker, so a slow one would go unnoticed there.

const milliseconds = (run: () => unknown) => {
  const start = performance.now();
  run();
  return performance.now() - start;
};
const LIMIT = 2000; // Each check takes a few milliseconds; the slow versions took minutes.
const repeat = (part: string, length: number) => part.repeat(Math.ceil(length / part.length)).slice(0, length);

test.each<[string, (n: number) => string]>([
  ['punctuation after a reference start', (n) => 'op://' + repeat(',', n) + 'é'],
  ['punctuation, then a letter', (n) => 'op://' + repeat(')', n) + 'x'],
  ['repeated reference starts', (n) => repeat('op://', n)],
  ['repeated short references', (n) => repeat('op://a b/', n)],
  ['a long segment', (n) => 'op://' + repeat('a ', n) + '!'],
  ['spaces inside a reference', (n) => 'op://a/b/c' + repeat(' ', n) + '!'],
  ['many segments', (n) => 'op://' + repeat('a/', n) + '!'],
  ['almost-long runs', (n) => repeat('a'.repeat(39) + '-', n)],
  ['repeated token starts', (n) => repeat('sk-eyJ', n)],
  ['percent signs', (n) => 'https://docs.example.com/?' + repeat('%4', n)],
  ['link parameters', (n) => 'https://start.1password.com/open/i?' + repeat('a=&', n)],
  ['share link starts', (n) => repeat('share.1password.', n)],
  ['other share link starts', (n) => repeat('#/send/a-', n)], ['item link starts', (n) => repeat('#/vault', n)], ['site names of vaults', (n) => repeat('vault.zoho.com:1', n)], ['push links', (n) => repeat('pwpush.a', n)],
  ['share words', (n) => 'https://a.b/' + repeat('/share-', n)],
  ['site names', (n) => repeat('a.', n)],
  ['addresses in a row', (n) => repeat('https://a.b', n)],
  ['sign-in starts', (n) => repeat('a:/', n)],
  ['names with a colon', (n) => repeat('a:', n)],
  ['sip starts', (n) => repeat('sip:', n)],
  ['commas and colons', (n) => repeat('a,:', n)],
  ['times', (n) => repeat('9:00-', n)],
  ['times in a row', (n) => repeat('9:00am-5:00pm,', n)],
  ['spaces and slashes', (n) => repeat(' /', n)],
  ['parts of an address', (n) => repeat('https://a.example.com/x?', n)],
  ['site names after a comma', (n) => repeat(',a.b', n)],
  ['colons after an equals sign', (n) => repeat('=a:', n)],
  ['the tail of an address, names with a colon', (n) => 'https://a.example.com/' + repeat('a:', n - 30)],
  ['the tail of an address, digits with a colon', (n) => 'https://a.example.com/' + repeat('/1:', n - 30)],
  ['the tail of an address, encoded colons', (n) => 'https://a.example.com/?a=' + repeat('a%3A', n - 30)],
  ['the tail of an address, ports', (n) => 'https://a.example.com/' + repeat('://a:1:', n - 30)],
  ['ports and commas', (n) => repeat('://a:1,', n)],
  ['the tail of an address, ports and commas', (n) => 'https://a.example.com/' + repeat('://a:1,', n - 30)],
  ['the tail of an address, ports in many values', (n) => 'https://a.example.com/?' + repeat('=://a:1,&', n - 30)],
  ['the tail of an address, encoded slashes after ports', (n) => 'https://a.example.com/' + repeat('://a:1%2F', n - 30)],
  ['the tail of an address, punctuation after a port', (n) => 'https://a.example.com/://a:1' + repeat('.:', n - 40) + 'a'],
  ['the tail of an address, equals signs', (n) => 'https://a.example.com/?' + repeat('=', n - 30)],
  ['the tail of an address, times', (n) => 'https://a.example.com/?a=' + repeat(',9:00', n - 30)],
  ['slashes', (n) => repeat('/', n) + 'a:b'],
  ['a space in a long address', (n) => 'https://a.example.com/' + repeat('a@', n - 40) + ' '.repeat(10) + 'x'],
  ['ends of sentences', (n) => repeat('https://a.b/' + '.'.repeat(3000), n)],
  ['hidden characters after an address', (n) => 'https://a.b/' + repeat('\u200b', n - 20) + 'x'],
  ['punctuation after an address', (n) => 'https://a.b/' + repeat('.', n - 20) + 'x'],
  ['emoji after an address', (n) => 'https://a.b/' + '🙂'.repeat((n - 20) / 2) + 'x'],
  ['brackets after a scheme', (n) => repeat(':/[', n)],
  ['names after a scheme', (n) => repeat('://a:b', n) + '/@'],
  ['ports after a scheme', (n) => repeat('://a:1/', n) + '@'],
  ['email addresses after a scheme', (n) => repeat('://a@:/', n) + '@'],
  ['user names and IPv6 addresses', (n) => repeat('://a@[::1]:/', n) + '@'],
  ['encoded percent signs', (n) => repeat('%2525', n)],
  ['references encoded twice', (n) => repeat('op%253A%252F', n)],
  ['email addresses in a query', (n) => 'https://a.b/?' + repeat('a=b@c.d&', n)],
  ['times in a query', (n) => 'https://a.b/?' + repeat('a=1:00&', n) + 'b=c@d.e'],
  ['almost an email address in a query', (n) => 'https://a.b/?a=1:00&b=' + repeat('a.', n) + '@c.d!'],
  ['spaces around text', (n) => repeat(' ', n) + 'x' + repeat(' ', n)],
])('long input is checked quickly: %s', (_name, build) => {
  const big = build(1_000_000);
  for (const check of [looksLikeSecret, isSecretRef, isItemLink, isSafeLink, itemLinkError, textWithLinksError, hasPasswordInAddress, (text: string) => withoutPointers(text)]) {
    expect(milliseconds(() => check(big)), `${check.name || 'withoutPointers'}, 1,000,000`).toBeLessThan(LIMIT);
  }
  const patches: [Entity, string][] = [['vendor', 'name'], ['vendor', 'website'], ['vendor', 'supportContact'], ['vendor_use', 'notes'], ['vendor_use', 'contractLink'],
    ['vendor_use', 'renewalDate'], ['system', 'vendorId'], ['credential', 'link'], ['credential', 'secretRef']];
  for (const [entity, field] of patches) {
    for (const input of [big, build(3900), build(4000).slice(0, 4000)]) {
      expect(milliseconds(() => parsePatch(entity, { [field]: input })), `${field}, ${input.length}`).toBeLessThan(LIMIT);
    }
  }
});
