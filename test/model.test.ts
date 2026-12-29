import { describe, expect, test } from 'vitest';
import { isIdColumn } from '../src/shared/inventory.ts';
import { ACCESS_LEVELS, ENTITIES, type Entity, FLOWS, LISTS, type ParseResult, SENSITIVITIES, columns, fields, idError, parseNew, parsePatch, sizeErrors, textError } from '../src/shared/model.ts';
import { isItemLink, isSecretRef, itemLink } from '../src/shared/onepassword.ts';
import { withoutPointers } from '../src/shared/pointers.ts';
import { looksLikeSecret } from '../src/shared/secrets.ts';

const id = 'a'.repeat(26);
const good = `https://start.1password.com/open/i?a=${id.toUpperCase()}&v=${id}&i=${id}&h=example.1password.com`;
const goodRef = `op://${id}/${id}/password`;
// Assembled here so that no secret-shaped text is in the file.
const secret = 'ghp_' + 'A1b2'.repeat(9);

const errorFields = (r: ParseResult) => (r.ok ? [] : r.errors.map((e) => e.field));

describe('1Password item links', () => {
  test('accepts a private link', () => expect(isItemLink(good)).toBe(true));
  test.each([
    good.replace('https:', 'http:'),
    good.replace('1password.com/open', '1password.com.evil.test/open'),
    good.replace('h=example.1password.com', 'h=evil.test'),
    good + '&x=1',
    good + '#f',
    good + `&a=${id}`,
    'https://share.1password.com/s#abc',
    `onepassword://open/i?a=${id}`,
    'javascript:alert(1)',
    '',
    good.replace('https://', 'https://user@'),
    good.replace('start.1password.com', 'start.1password.com:8443'),
    good.replace('h=example.1password.com', 'h=example.1password.com.evil.test'),
    good.replace(`&i=${id}`, ''),
    good.replace(`&i=${id}`, `&i=${id}a`),
    ` ${good}`,
    `${good}\n`,
  ])('rejects link %j', (s) => expect(isItemLink(s)).toBe(false));

  const parts = { account: id.toUpperCase(), vault: id, item: id, host: 'example.1password.com' };
  test('builds the link it accepts', () => {
    expect(itemLink(parts)).toBe(good);
    expect(isItemLink(itemLink(parts))).toBe(true);
  });
  test('refuses to build a link from bad parts', () => {
    expect(() => itemLink({ ...parts, host: 'evil.test' })).toThrow('Not a 1Password item');
  });
});

describe('1Password secret references', () => {
  test.each([goodRef, 'op://Shared Vault/Example item/Section/API key'])('accepts reference %j', (s) =>
    expect(isSecretRef(s)).toBe(true));
  test.each([
    'op://a/b', 'op://a//c', 'op://a/b/c/d/e', 'op://a/b/c\nd', 'op://a/b/c?x=1', 'https://a/b/c', '',
    'op://a/b/c\n', 'op://a/ /c', ' op://a/b/c',
  ])('rejects reference %j', (s) => expect(isSecretRef(s)).toBe(false));
});

describe('text without references and links', () => {
  test.each<[string, string, string]>([
    ['a reference', goodRef, '(hidden)'], ['spaces in it, to the end of the line', 'Use op://Demo Vault/Admin sign-in/password for this.\nNext line', 'Use (hidden)\nNext line'],
    ['characters that a reference cannot have', 'op://Demo/Key (old), é/password', '(hidden)'], ['another line break', 'op://a/b/c\r\nNext', '(hidden)\r\nNext'],
    ['capitals', 'OP://a/b/c', '(hidden)'], ['one that is not finished', 'op://Demo Vault', '(hidden)'], ['one in an encoded address', 'https://x.example.com/?r=op%3A%2F%2FDemo%20Vault%2Fb%2Fc', 'https://x.example.com/?r=(hidden)'],
    ['one with escaped slashes', String.raw`"op:\/\/Demo Vault\/b\/c"`, '"(hidden)'], ['two lines', 'op://a/b/c\nop://d/e/f', '(hidden)\n(hidden)'],
    ['a private link', `See ${good}, then`, 'See (hidden) then'], ['a link in brackets', `(${good})`, '(hidden)'], ['an address of an item in the browser', 'https://example.1password.com/vaults/abc/allitems/def x', '(hidden) x'],
    ['the EU and Canada', 'https://example.1password.eu/vaults/a https://example.1password.ca/vaults/b', '(hidden) (hidden)'], ['capitals in a link', 'HTTPS://START.1PASSWORD.COM/open/i?a=b', '(hidden)'],
    ['an app link', 'onepassword://view-item/?i=abc x', '(hidden) x'], ['an encoded link', `https://x.example.com/?u=${encodeURIComponent(good)}`, '(hidden)'],
    ['zero-width characters in a reference', 'x \u200bo\u200bp\u2060:\ufeff/\u200d/Demo Vault/b/c', 'x \u200b(hidden)'], ['zero-width characters in a link', 'https://start.1pass\u200bword\ufeff.com/open/i?a=b x', '(hidden) x'],
    ...['\0', '\u0001', '\x0b', '\x0c', '\x7f', '\x85', '\u00ad', '\u034f', '\u200e', '\u202e', '\u3164', '\ufe0f', '\ufffe', '\u2028', '\u2029', '\u2800', '\ufffc'].flatMap((char): [string, string, string][] => {
      const code = `U+${char.charCodeAt(0).toString(16)}`;
      return [[`${code} in a reference`, `x o${char}p:/${char}/Demo Vault/b`, 'x (hidden)'], [`${code} in an encoded reference`, `x op%${char}3a%2${char}f%2fDemo`, 'x (hidden)'], [`${code} in a link`, `x https://start.1pass${char}word.com/open/i?a=b y`, 'x (hidden) y'], [`${code} in an app link`, `x one${char}password:/${char}/view-item y`, 'x (hidden) y']];
    }),
    ['a dot after the host', 'https://start.1password.com./open/i?a=b x', '(hidden) x'], ['encoded dots', 'https://start%2E1password%2ecom%2E/open/i?a=b x', '(hidden) x'],
    ['a reference encoded twice', 'https://x.example.com/?u=op%253A%252F%252FDemo%2520Vault%252Fb%252Fc&x=1\nNext', 'https://x.example.com/?u=(hidden)\nNext'], ['a reference with codes for letters', 'See %6Fp%3a//Demo Vault/b', 'See (hidden)'],
    ['a link encoded twice', `See https://x.example.com/?u=${encodeURIComponent(encodeURIComponent(good))} now`, 'See (hidden) now'], ['an app link encoded twice', 'x onepassword%253A%252F%252Fview-item y', 'x (hidden) y'], ['a share link with codes in codes', 'x share%252E1password%252Ecom%252Fs y', 'x (hidden) y'],
    ['zero-width characters in a reference encoded twice', 'x op%2\u200b53A%252F\u2060%252FDemo', 'x (hidden)'], ['two references, one encoded', 'op://a/b/c\nand op%253A%252F%252Fa%252Fb%252Fc', '(hidden)\nand (hidden)'],
    ['a port', 'https://example.1password.com:443/vaults/a x', '(hidden) x'], ['a dot and a port', 'https://example.1password.com.:443/vaults/a x', '(hidden) x'],
  ])('%s', (_, before, after) => expect(withoutPointers(before)).toBe(after));
  test.each(['', 'op', 'op://', 'Stop: it is in 1Password.', 'billing@1password.com', 'https://docs.example.com/a?b=c', 'shop / drop', 'It is at 1password.com. Ask.', '100% of op%25', 'https://x.example.com/?a=%2541%zz', 'shop%252F%252F'])('keeps %j', (s) => expect(withoutPointers(s)).toBe(s));
  test.each(['example-org:onepassword:1', 'onepassword:1', 'onepassword', '1password.com:1', 'org:1password.com:12', '1password', 'a.onepassword'])('keeps the ID %j', (s) => {
    expect(idError(s), 'it is an ID').toBeUndefined();
    expect(withoutPointers(s)).toBe(s);
  });
  test('no ID can hold a reference or a link, in any column that names a record', () => {
    for (const bad of [goodRef, good, 'op%3A%2F%2Fa%2Fb%2Fc', 'onepassword://view-item', 'o\u200bp://a/b/c', 'example.1password.com/vaults', 'start%2e1password.com./x']) {
      expect(withoutPointers(bad), bad).toBe('(hidden)');
      expect(idError(bad), bad).toBeDefined();
      for (const entity of ENTITIES) for (const column of columns[entity].filter(isIdColumn)) expect(errorFields(parseNew(entity, { [column]: bad })), `${entity} ${column} ${bad}`).toContain(column);
    }
  });
  test('keeps every value that has a fixed form', () => {
    const words = [...ENTITIES, ...ACCESS_LEVELS, ...FLOWS, ...SENSITIVITIES, 'enabled', 'disabled', 'create', 'edit', 'archive', 'restore', 'person', 'agent', 'import', 'source', ...ENTITIES.flatMap((entity) => columns[entity])];
    for (const s of [...words, '2026-01-02', '2026-01-02T03:04:05.000Z', '0f'.repeat(32), 'alex@example.com']) expect(withoutPointers(s), s).toBe(s);
  });
  // Not in the table above: a test that fails can't report text with half a pair in it.
  test('half a surrogate pair breaks nothing up', () => {
    for (const [name, bad] of [['a reference', 'o\ud800p:/\udc00/Demo Vault/b'], ['a link', 'https://start.1pass\ud800word.com/open/i?a=b']] as const) expect(withoutPointers(bad) === '(hidden)', name).toBe(true);
  });
  test('is never longer, so that it still fits its field', () => {
    for (const s of ['op://', 'op://a', 'op://ab', 'op://abc', '1password.com/', 'onepassword://', 'op%253A//a', 'op%253A//abc']) for (const n of [1, 500]) {
      const all = `${s}\n`.repeat(n);
      expect(withoutPointers(all).length, `${s} ${n} times`).toBeLessThanOrEqual(all.length);
    }
  });
  test('takes little time for a long text without spaces', () => {
    const start = performance.now();
    withoutPointers(`${'op:/1password'.repeat(80_000)}`);
    withoutPointers('op%253A%252F1password'.repeat(20_000));
    for (const char of ['\u200b', '\u2028']) for (const start of ['o', 'op:', 'op:/', 'op:\\', 'op%2']) withoutPointers(start + char.repeat(200_000));
    expect(performance.now() - start).toBeLessThan(1000);
  });
});

describe('secret detection', () => {
  test.each([
    ['private key', '-----BEGIN ' + 'PRIVATE KEY-----'],
    ['JWT', 'eyJ' + 'a1'.repeat(12)],
    ['sk key', 'sk-' + 'a1'.repeat(10)],
    ['GitHub token', secret],
    ['GitHub fine-grained token', 'github_pat_' + 'a1'.repeat(10)],
    ['Slack token', 'xoxb-' + '1'.repeat(20)],
    ['AWS key ID', 'AKIA' + 'A1B2'.repeat(4)],
    ['Entra client secret', 'abc8Q~' + 'x'.repeat(34)],
    ['long base64', 'Ab1+'.repeat(11) + '=='],
  ])('spots a %s inside other text', (_name, s) => expect(looksLikeSecret(`before ${s} after`)).toBe(true));
  test.each([
    ['GitHub token', 'KEY_' + secret],
    ['sk key', 'KEY_sk-' + 'a1'.repeat(10)],
    ['Slack token', 'KEY_xoxb-' + '1'.repeat(20)],
    ['AWS key ID', 'KEY_AKIA' + 'A1B2'.repeat(4) + '_x'],
    ['Entra client secret', 'KEYabc8Q~' + 'x'.repeat(34)],
  ])('spots a %s joined to other text', (_name, s) => expect(looksLikeSecret(s)).toBe(true));
  test.each(['task-' + 'force'.repeat(4), 'XAKIA' + 'A1B2'.repeat(4), 'AKIA' + 'A1B2'.repeat(4) + 'C'])(
    'a letter or digit beside it makes it another word: %#', (s) => expect(looksLikeSecret(s)).toBe(false));
  test.each(['', 'Rotated in March by the example team.', 'risk-assessment-for-example-vendor',
    '123e4567-e89b-12d3-a456-426614174000', good])('leaves ordinary text alone: %j', (s) =>
    expect(looksLikeSecret(s)).toBe(false));

  const longSecret = 'Ab1' + 'Cd2'.repeat(6) + '/' + 'Ef3'.repeat(8); // 46 characters, one slash
  const twoSlashes = ['Ab1'.repeat(4), 'Cd2'.repeat(4), 'Ef3'.repeat(4) + 'Gh'].join('/'); // 40 characters
  const hex = 'a1b2c3d4'.repeat(8);
  test.each([
    goodRef,
    `op://${id}/${id}/${id}`,
    `op://${id}/${id}/${id}/${id}`,
    `See ${goodRef}.`,
    `(${goodRef}), "${goodRef}"; ${goodRef}`,
    `Stored at ${goodRef} and rotated each year`,
    `op://${id}/${id}/Section/password, and/or ask the owner`,
    `op://Shared Vault/${id}/${id}/password`,
    `Stored at op://Shared Vault/${id}/${id}/API key. Ask first.`,
  ])('allows a 1Password reference in text: %j', (s) => expect(looksLikeSecret(s)).toBe(false));
  test.each([
    ['after a reference', `${goodRef} ${secret}`],
    ['before a reference', `${secret} ${goodRef}`],
    ['long, after a reference', `${goodRef} ${longSecret}`],
    ['long, after a reference with spaces', `op://Shared Vault/${id}/API key ${longSecret}`],
    ['long, joined to a reference by a comma', `${goodRef},${longSecret}`],
    ['as the field of a reference', `op://vault/item/${secret}`],
    ['long, as the field of a reference', `op://vault/item/${'Ab1'.repeat(14)}`],
    ['with one slash, as the end of a reference', `op://Vault/Item/${longSecret}`],
    ['with one slash, after two IDs', `op://${id}/${id}/${longSecret}`],
    ['with one slash, in a reference with spaces', `op://Shared Vault/${longSecret}`],
    ['with two slashes, as a whole reference', `op://${twoSlashes}`],
    ['after an underscore', `API_KEY_${hex}`],
    ['before an underscore', `${hex}_old`],
    ['in a reference with too many parts', `op://a/b/c/${longSecret}`],
    ['in a reference with too few parts', `op://${longSecret}`],
    ['in the query of a reference', `${goodRef}?x=${secret}`],
    ['after text that only starts like a reference', `op://my note ${longSecret}`],
  ])('still spots a secret %s', (_name, s) => expect(looksLikeSecret(s)).toBe(true));
});

const connection = {
  orgId: 'example-org', vendorId: 'example-vendor', name: 'Example sync', fromVendorId: 'example-vendor', toSystemId: 'example-crm',
  flow: 'forward', dataTypes: ['contacts'], accessLevel: 'read', status: 'enabled',
};
/** The least each kind of record can be created with. */
const minimal: { [E in Entity]: Record<string, unknown> } = {
  vendor: { name: 'Example Vendor', category: 'Software' },
  vendor_use: { orgId: 'example-org', vendorId: 'example-vendor', status: 'active' },
  system: { name: 'Example CRM' },
  connection,
  data_item: { orgId: 'example-org', vendorId: 'example-vendor', dataType: 'contacts', sensitivity: 'internal' },
  credential: { vendorUseId: 'example-org:example-vendor', title: 'Example key', purpose: 'Nightly sync' },
};

describe('creating a record', () => {
  test.each(ENTITIES)('%s: accepts the least it needs and adds nothing', (entity) =>
    expect(parseNew(entity, minimal[entity])).toEqual({ ok: true, value: minimal[entity] }));

  // Parent fields are left out: they come in pairs, which has its own test below.
  const required = ENTITIES.flatMap((entity) => Object.keys(minimal[entity])
    .filter((f) => !(/^(from|to)/.test(f) || (entity === 'data_item' && f === 'vendorId') || f === 'vendorUseId'))
    .map((field) => [entity, field] as const));
  test.each(required)('%s: needs %s', (entity, field) => {
    const { [field]: _, ...rest } = minimal[entity];
    expect(errorFields(parseNew(entity, rest))).toEqual([field]);
  });

  test.each<[string, Entity, Record<string, unknown>, string]>([
    ['connection with two "from" ends', 'connection', { ...connection, fromSystemId: 'example-crm' }, 'fromVendorId'],
    ['connection with no "from" end', 'connection', { ...connection, fromVendorId: null }, 'fromVendorId'],
    ['connection with two "to" ends', 'connection', { ...connection, toVendorId: 'example-vendor' }, 'toVendorId'],
    ['connection with no "to" end', 'connection', { ...connection, toSystemId: null }, 'toVendorId'],
    ['data item with two parents', 'data_item', { ...minimal.data_item, systemId: 'example-crm' }, 'vendorId'],
    ['data item with no parent', 'data_item', { ...minimal.data_item, vendorId: null }, 'vendorId'],
    ['credential with two parents', 'credential', { ...minimal.credential, connectionId: 'example-sync' }, 'vendorUseId'],
    ['credential with no parent', 'credential', { ...minimal.credential, vendorUseId: null }, 'vendorUseId'],
  ])('refuses a %s', (_name, entity, input, field) => expect(errorFields(parseNew(entity, input))).toEqual([field]));

  test('takes an ID', () => expect(parseNew('vendor', { id: 'example-vendor', ...minimal.vendor }).ok).toBe(true));
  test.each(['', 'has space', 'a/b', 'a:b'])('refuses vendor ID %j', (bad) =>
    expect(errorFields(parseNew('vendor', { id: bad, ...minimal.vendor }))).toEqual(['id']));
  test("a vendor use's ID is its organization and vendor", () => {
    expect(parseNew('vendor_use', { id: 'example-org:example-vendor', ...minimal.vendor_use }).ok).toBe(true);
    expect(errorFields(parseNew('vendor_use', { id: 'example-org:other', ...minimal.vendor_use }))).toEqual(['id']);
  });
  test.each(['version', 'archived'])('refuses %s, which the database sets', (field) =>
    expect(errorFields(parseNew('vendor', { ...minimal.vendor, [field]: 1 }))).toEqual([field]));
});

describe('changing a record', () => {
  test('returns only what was sent', () => {
    expect(parsePatch('connection', { priority: 2 })).toEqual({ ok: true, value: { priority: 2 } });
    expect(parsePatch('vendor_use', { notes: null })).toEqual({ ok: true, value: { notes: null } });
  });
  test.each([[{}], [{ notes: undefined }], [null], ['text'], [[]]])('refuses %j, which has no changes', (input) =>
    expect(parsePatch('vendor_use', input).ok).toBe(false));

  test.each([{ id: 'x' }, { version: 9 }, { archived: 1 }])('a column that cannot be set here is refused, and named: %j', (input) =>
    expect(errorFields(parsePatch('vendor', input))).toEqual(Object.keys(input)));
  test.each<[Entity, string]>([
    ['vendor_use', 'orgId'], ['vendor_use', 'vendorId'], ['connection', 'orgId'],
    ['data_item', 'orgId'], ['data_item', 'vendorId'], ['data_item', 'systemId'],
    ['credential', 'vendorUseId'], ['credential', 'connectionId'],
  ])('%s: %s cannot be changed', (entity, field) =>
    expect(errorFields(parsePatch(entity, { [field]: 'example' }))).toEqual([field]));

  test('a connection end can move from a vendor to a system', () => {
    expect(parsePatch('connection', { fromVendorId: null, fromSystemId: 'example-crm' }).ok).toBe(true);
    expect(errorFields(parsePatch('connection', { fromVendorId: 'a', fromSystemId: 'b' }))).toEqual(['fromVendorId']);
    expect(errorFields(parsePatch('connection', { toVendorId: null, toSystemId: null }))).toEqual(['toVendorId']);
  });
});

describe('field rules', () => {
  test('a secret in any text field is refused and not repeated', () => {
    const r = parsePatch('vendor_use', { notes: `key is ${secret}` });
    expect(r.ok).toBe(false);
    expect(JSON.stringify(r)).not.toContain(secret);
  });
  const everyField = ENTITIES.flatMap((entity) => Object.keys(fields[entity].shape).map((field) => [entity, field] as const));
  test.each(everyField)('%s.%s refuses a secret without repeating it', (entity, field) => {
    const value = LISTS.includes(field) ? [secret] : secret;
    const r = parsePatch(entity, { [field]: value });
    expect(errorFields(r)).toEqual([field]);
    expect(JSON.stringify(r)).not.toContain(secret);
  });
  test('a name that is not a column of the record is never repeated', () => {
    for (const key of ['nope', 'hunterTwoPassword', 'AlexSmithSecret', 'contents', 'constructor', secret, 'b'.repeat(25), 'hunter2', 'snake_case', 'two words', '', 'AKIA' + 'ABCD'.repeat(4)]) {
      expect(errorFields(parsePatch('vendor', { [key]: 1 })), JSON.stringify(key)).toEqual(['unknown field']);
      expect(errorFields(parseNew('vendor', { name: 'x', category: 'x', [key]: 1 })), `${JSON.stringify(key)}, new`).toEqual(['unknown field']);
    }
  });

  test.each(everyField)('%s.%s refuses a character that cannot be stored, without repeating the text', (entity, field) => {
    const start = /Link$/.test(field) ? 'https://docs.example.com/zzz' : field === 'link' ? good : field === 'secretRef' ? goodRef : 'zzz';
    for (const [name, character] of Object.entries({ NUL: '\0', 'first half of a pair': '\ud83d', 'second half of a pair': '\ude42' })) {
      const text = `${start}${character}a`;
      for (const r of [parsePatch(entity, { [field]: LISTS.includes(field) ? ['fine', text] : text }),
        parseNew(entity, { ...minimal[entity], [field]: LISTS.includes(field) ? ['fine', text] : text })]) {
        expect(errorFields(r), name).toContain(field);
        expect(JSON.stringify(r), name).not.toContain('zzz');
      }
    }
  });
  test('text without a field rule is checked too', () => {
    const problem = 'Remove the character that cannot be stored, such as a null character or half an emoji.';
    for (const bad of ['a\0b', 'a\ud83d', '\ude42b']) {
      expect(textError(bad), JSON.stringify(bad)).toBe(problem);
      expect(parsePatch('vendor_use', { notes: bad }), JSON.stringify(bad)).toEqual({ ok: false, errors: [{ field: 'notes', message: problem }] });
      expect(parsePatch('vendor_use', { contractLink: `https://docs.example.com/${bad}` }).ok, JSON.stringify(bad)).toBe(false);
    }
    for (const fine of ['', '🙂 é 漢', 'line\nline\r\n\ttab', '\u0001']) expect(textError(fine), JSON.stringify(fine)).toBeUndefined();
  });

  test('over-long input gets only the length message', () => {
    const r = parsePatch('vendor_use', { notes: `${secret} ${'a '.repeat(3000)}` });
    expect(r).toEqual({ ok: false, errors: [{ field: 'notes', message: 'Use at most 4,000 characters.' }] });
  });

  test('a good link and reference are accepted', () =>
    expect(parsePatch('credential', { link: good, secretRef: goodRef })).toEqual({ ok: true, value: { link: good, secretRef: goodRef } }));
  test.each([
    ['link', 'https://share.1password.com/s#example-bad'],
    ['secretRef', 'op://example-bad/item'],
    ['secretRef', `op://vault/item/${secret}`],
  ])('a bad %s is refused and not repeated: %#', (field, value) => {
    const r = parsePatch('credential', { [field]: value });
    expect(errorFields(r)).toEqual([field]);
    expect(JSON.stringify(r)).not.toContain(value);
    expect(JSON.stringify(r)).not.toContain('example-bad');
  });

  const dates: [Entity, string][] = [['vendor_use', 'lastReviewed'], ['vendor_use', 'renewalDate'],
    ['vendor_use', 'diligenceReviewDate'], ['connection', 'lastReviewed'], ['credential', 'lastRotated']];
  test.each(dates)('%s.%s is a real date or null', (entity, field) => {
    for (const ok of ['2028-02-29', null]) expect(parsePatch(entity, { [field]: ok }).ok, String(ok)).toBe(true);
    for (const bad of ['2027-02-29', '1/2/2027', '2027-1-2', '2027-01-02T00:00:00Z', 'no record', 20270102]) {
      expect(errorFields(parsePatch(entity, { [field]: bad })), String(bad)).toEqual([field]);
    }
  });
  test('last used also takes short text', () => {
    for (const ok of ['2027-01-02', 'no record', null]) expect(parsePatch('connection', { lastUsed: ok }).ok, String(ok)).toBe(true);
    expect(errorFields(parsePatch('connection', { lastUsed: 'x '.repeat(101) + 'x' }))).toEqual(['lastUsed']);
  });

  const WEB_ADDRESSES: [string, Entity][] = [['contractLink', 'vendor_use'], ['diligenceLink', 'vendor_use'], ['website', 'vendor'], ['securityPage', 'vendor']];
  test.each(WEB_ADDRESSES)('%s must be a plain https address', (field, entity) => {
    expect(parsePatch(entity, { [field]: 'https://docs.example.com/contract?id=1' }).ok).toBe(true);
    for (const bad of ['http://docs.example.com/', 'javascript:alert(1)', 'docs.example.com', 'https://', 'https://user:pass@docs.example.com/',
      'https://docs.example.com/ x', 'https:docs.example.com', 'https:/docs.example.com', 'https:///docs.example.com',
      'https:\\\\docs.example.com', 'https://docs.example.com\\contract']) {
      expect(errorFields(parsePatch(entity, { [field]: bad })), JSON.stringify(bad)).toEqual([field]);
    }
  });

  test.each(WEB_ADDRESSES)('%s may have a long path, but no known kind of secret', (field, entity) => {
    const address = 'https://docs.example.com/legal/contracts/2026/vendors/example/final';
    expect(parsePatch(entity, { [field]: address })).toEqual({ ok: true, value: { [field]: address } });
    for (const [name, value] of Object.entries({
      GitHub: secret, AWS: 'AKIA' + 'A1B2'.repeat(4), JWT: 'eyJ' + 'a1'.repeat(12), sk: 'sk-' + 'a1'.repeat(10),
      Entra: 'abc8Q~' + 'x'.repeat(34), 'private key': '-----BEGIN',
    })) {
      const r = parsePatch(entity, { [field]: `${address}?key=${value}` });
      expect(errorFields(r), name).toEqual([field]);
      expect(JSON.stringify(r), name).not.toContain(value);
    }
  });
  test.each(WEB_ADDRESSES)('%s refuses a long token outside the path as a whole', (field, entity) => {
    const hex = 'a1b2c3d4'.repeat(5);
    const encoded = [...hex].map((c) => `%${c.charCodeAt(0).toString(16)}`).join('');
    const start = 'https://docs.example.com/legal';
    for (const [name, value] of Object.entries({
      query: `${start}?token=${hex}`, fragment: `${start}#${hex}`, 'path segment': `${start}/${hex}/final`, host: `https://${hex}.example.com/`,
      'encoded query': `${start}?token=${encoded}`, 'encoded fragment': `${start}#${encoded}`, 'encoded path segment': `${start}/${encoded}`,
      'encoded query beside a malformed code': `${start}?a=%zz&token=${encoded}%`,
      'encoded GitHub token': `${start}?token=${secret.replace('_', '%5F')}`,
      'query encoded twice': `${start}?token=${encoded.replaceAll('%', '%25')}`, 'GitHub token encoded twice': `${start}?token=${secret.replace('_', '%255F')}`,
      'GitHub token in an address encoded twice': `${start}?next=${encodeURIComponent(encodeURIComponent(`https://b.example.com/x?key=${secret}`))}`,
      'path segment encoded twice': `${start}/${encoded.replaceAll('%', '%25')}`,
    })) {
      const r = parsePatch(entity, { [field]: value });
      expect(errorFields(r), name).toEqual([field]);
      expect(JSON.stringify(r), name).not.toContain(hex);
    }
    // The page to go to after two sign-in pages, and a search in one.
    // A longer search is refused, as it is in a plain address.
    const nested = ['https://c.example.com/legal/contracts/2026/vendors/example/final', 'https://c.example.com/?q=how+to+report+an+incident'].map((page) => `${start}?next=${encodeURIComponent(`https://b.example.com/?next=${encodeURIComponent(page)}`)}`);
    for (const ok of [`${start}?note=100%`, `${start}?a=%zz#%`, `${start}/a%20b?id=12345`, ...nested, `https://docs.google.com/document/d/${'A1b2'.repeat(11)}/edit?title=a%20b`]) {
      expect(parsePatch(entity, { [field]: ok }).ok, ok).toBe(true);
    }
  });

  test.each(WEB_ADDRESSES)('%s allows a long document ID, in the path of a Google address only', (field, entity) => {
    const documentId = 'Ab1'.repeat(14) + 'Cd'; // 44 characters, like a real one
    for (const ok of [`https://docs.google.com/document/d/${documentId}/edit?tab=t.0#heading=h.example`, `https://drive.google.com/file/d/${documentId}/view`]) {
      expect(parsePatch(entity, { [field]: ok }), ok).toEqual({ ok: true, value: { [field]: ok } });
    }
    const doc = `https://docs.google.com/document/d/${documentId}/edit`;
    for (const [name, value] of Object.entries({
      'another host': `https://docs.example.com/document/d/${documentId}/edit`,
      'a host that only ends the same': `https://evil-docs.google.com/document/d/${documentId}/edit`,
      'a host that only starts the same': `https://docs.google.com.example.com/document/d/${documentId}/edit`,
      'another port': `https://docs.google.com:8443/document/d/${documentId}/edit`,
      'the query': `${doc}?token=${documentId}`,
      'the fragment': `${doc}#${documentId}`,
      'a known kind in the path': `https://docs.google.com/document/d/${secret}/edit`,
      'an encoded known kind in the path': `https://docs.google.com/document/d/${secret.replace('_', '%5F')}/edit`,
    })) {
      const r = parsePatch(entity, { [field]: value });
      expect(errorFields(r), name).toEqual([field]);
      expect(JSON.stringify(r), name).not.toContain(documentId);
    }
  });

  const pieces = 'Ab1' + 'Cd2'.repeat(6) + '/' + 'Ef3'.repeat(8);
  test.each<[Entity, string]>([['credential', 'secretRef'], ['vendor_use', 'notes'], ['connection', 'credentialLocation']])(
    '%s.%s takes a reference made of IDs, and refuses one that holds a secret', (entity, field) => {
      for (const ok of [goodRef, `op://${id}/${id}/${id}`, `op://${id}/${id}/${id}/${id}`, `op://Shared Vault/${id}/${id}/API key`]) {
        expect(parsePatch(entity, { [field]: ok }), ok).toEqual({ ok: true, value: { [field]: ok } });
      }
      for (const [name, value] of Object.entries({
        'no slash': 'Ab1'.repeat(14), 'one slash': pieces, 'known kind': secret,
      })) {
        const r = parsePatch(entity, { [field]: `op://vault/item/${value}` });
        expect(errorFields(r), name).toEqual([field]);
        expect(JSON.stringify(r), name).not.toContain(value);
      }
      const twoSlashes = ['Ab1'.repeat(4), 'Cd2'.repeat(4), 'Ef3'.repeat(4) + 'Gh'].join('/');
      expect(errorFields(parsePatch(entity, { [field]: `op://${twoSlashes}` })), 'two slashes').toEqual([field]);
    });

  const share = 'https://share.1password.com/s#example';
  test.each(WEB_ADDRESSES)('%s refuses a share link', (field, entity) => {
    for (const bad of [share, 'https://SHARE.1Password.com/s#example', 'https://share.1password.com./s#example',
      'https://share%2E1password.com/s#example', `https://docs.example.com/?to=${share}`, `https://docs.example.com/?to=${encodeURIComponent(share)}`]) {
      const r = parsePatch(entity, { [field]: bad });
      expect(errorFields(r), bad).toEqual([field]);
      expect(JSON.stringify(r), bad).not.toMatch(/share\.1password/i);
    }
  });
  test.each<[Entity, string]>([['vendor', 'name'], ['vendor', 'securityContact'], ['vendor_use', 'notes'], ['connection', 'credentialLocation'],
    ['connection', 'lastUsed'], ['credential', 'title'], ['credential', 'purpose']])('%s.%s refuses a share link in the text', (entity, field) => {
    for (const bad of [share, `See ${share}, please`, 'SHARE.1PASSWORD.COM/s#example', 'http://share.1password.com./s#example',
      '_share.1password.com/s#abc_', '__share.1password.com__']) {
      const r = parsePatch(entity, { [field]: bad });
      expect(errorFields(r), bad).toEqual([field]);
      expect(JSON.stringify(r), bad).not.toMatch(/share\.1password/i);
    }
  });

  // Spaces keep these from looking like one long secret.
  const long = (n: number) => 'ab '.repeat(n).slice(0, n - 1) + 'c';
  test('names stop at 200 characters and text at 4,000', () => {
    expect(parsePatch('vendor', { name: long(200) }).ok, 'name 200').toBe(true);
    expect(errorFields(parsePatch('vendor', { name: long(201) })), 'name 201').toEqual(['name']);
    expect(parsePatch('system', { notes: long(4000) }).ok, 'notes 4000').toBe(true);
    expect(errorFields(parsePatch('system', { notes: long(4001) })), 'notes 4001').toEqual(['notes']);
  });
  test('lists stop at 50 entries of 200 characters, and at 16,000 bytes in all', () => {
    const entries = (n: number, entry: string) => ({ dataTypes: Array(n).fill(entry), flags: Array(n).fill(entry) });
    const refused = ['dataTypes', 'flags'];
    expect(parsePatch('connection', entries(50, long(200))).ok, '50 of 200').toBe(true);
    expect(errorFields(parsePatch('connection', entries(51, 'a'))), '51').toEqual(refused);
    expect(errorFields(parsePatch('connection', entries(1, long(201)))), '201').toEqual(refused);
    // As JSON: 600 bytes, two quotes and a comma for each entry, and a bracket at each end.
    expect(parsePatch('connection', entries(26, '漢'.repeat(200))).ok, '15,731 bytes').toBe(true);
    expect(errorFields(parsePatch('connection', entries(27, '漢'.repeat(200)))), '16,282 bytes').toEqual(refused);
  });
  test('a whole record stops at 40,000 bytes, however it is written', () => {
    const texts = (n: number) => ({ owner: '漢'.repeat(4000), notes: '漢'.repeat(4000), cost: '漢'.repeat(4000), contractTerm: long(n) });
    const record = { ...minimal.vendor_use, ...texts(3800) };
    expect(parseNew('vendor_use', record).ok, 'under').toBe(true);
    expect(parseNew('vendor_use', { ...minimal.vendor_use, ...texts(4000) })).toEqual(
      { ok: false, errors: [{ field: '', message: 'Use less text in this record. It can hold 40,000 bytes in all.' }] });
    // What the database adds to a record does not count, or a record could be accepted and its backup refused.
    const exact = { ...minimal.vendor_use, ...texts(1) };
    const spare = 40_000 - new TextEncoder().encode(JSON.stringify({ status: 'active', hasContract: 'unknown', ...exact, orgId: undefined, vendorId: undefined })).length;
    const full = { ...exact, contractTerm: long(1 + spare) };
    const stored = { ...full, id: 'example-org:example-vendor', noticePeriod: null, paymentEvidence: '', hasContract: 'unknown', version: 9, archived: 1 };
    expect(sizeErrors('vendor_use', full), 'new').toEqual([]);
    expect(sizeErrors('vendor_use', stored), 'stored').toEqual([]);
    expect(sizeErrors('vendor_use', { ...stored, contractTerm: long(2 + spare) }), 'one byte more').toHaveLength(1);
  });
  test('text is trimmed; blank text is not recorded, and a blank name is refused', () => {
    expect(parsePatch('system', { name: ' Example CRM ', notes: '  ' })).toEqual({ ok: true, value: { name: 'Example CRM', notes: null } });
    expect(errorFields(parsePatch('system', { name: '  ' }))).toEqual(['name']);
  });

  test.each<[Entity, string, unknown[]]>([
    ['connection', 'flow', ['sideways', null]],
    ['connection', 'accessLevel', ['owner', null]],
    ['connection', 'status', ['active', null]],
    ['connection', 'priority', [-1, 4, 1.5, '1', null]],
    ['connection', 'dataTypes', ['contacts', [1], [''], null]],
    ['connection', 'flags', ['unused', [1], [''], null]],
    ['data_item', 'sensitivity', ['secret', null]],
  ])('%s.%s refuses values outside its list or range', (entity, field, bad) => {
    for (const value of bad) expect(errorFields(parsePatch(entity, { [field]: value })), JSON.stringify(value)).toEqual([field]);
  });

  test('messages are short sentences', () => {
    const bad = { name: '', flow: 'sideways', accessLevel: 1, status: null, priority: 9, dataTypes: 'x', lastReviewed: 'soon', orgId: 'x' };
    const r = parsePatch('connection', bad);
    if (r.ok) throw new Error('expected errors');
    expect(r.errors.map((e) => e.field).sort()).toEqual(Object.keys(bad).sort());
    for (const e of r.errors) {
      expect(e.message, e.field).toMatch(/^[A-Z].{5,100}\.$/);
      expect(e.message, e.field).not.toContain('Invalid');
    }
  });
});
