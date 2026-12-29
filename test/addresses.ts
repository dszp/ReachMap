// Web addresses that every place must judge in the same way: the field rules, the link that a page shows, and each way to write.

const ID = 'a'.repeat(26);
export const ITEM = `https://start.1password.com/open/i?a=${ID}&v=${ID}&i=${ID}&h=example.1password.com`;
export const ADDRESS = 'Enter a full address that starts with https://.';
export const SPACE = 'Remove the spaces and line breaks from the address.';
export const USER = 'Remove the user name or password before the site name.';
export const TAIL = 'Remove the user name and password after the site name.';
export const SIGN_IN = 'Remove the user name and password. If this is a label, put a space after the colon.';
export const UNSEEN = 'Remove the hidden character from the address.';
export const PLAIN_HOST = 'Write the site name in plain letters, such as status.example.com. If it has other letters, use its form that starts with xn--.';
export const POINTER = 'Remove the link or reference to the password manager.';
export const SHARE = 'Remove the share link. It opens for anyone who has it.';
export const SECRET = 'This looks like a password, key or token. Keep it in your password manager.';
export const SECRET_IN_ADDRESS = 'Part of this address looks like a password, key or token. Use an address without it.';
export const PASSWORD_IN_ADDRESS = 'Remove the user name and password from the address.';

/** Made-up keys in base64. No piece between slashes or plus signs is long enough to be a secret by itself. */
const KEYS: [name: string, key: string][] = [
  ['a key with slashes', 'A1b2/'.repeat(10)], ['a key with plus signs', 'A1b2+'.repeat(10)], ['a key with both and an equals sign', `${'A1b2/A1b2+'.repeat(5)}A1b2=`],
];
const encoded = (text: string, times: number): string => (times ? encoded(encodeURIComponent(text), times - 1) : text);
const KEY_IN_ADDRESS: [name: string, address: string][] = KEYS.flatMap(([name, key]): [string, string][] => [
  ...[1, 2].flatMap((times): [string, string][] => [
    [`${name}, encoded ${times} times, in the query`, `https://a.example.com/x?a=b&key=${encoded(key, times)}`], [`${name}, encoded ${times} times, in the fragment`, `https://a.example.com/x#${encoded(key, times)}`],
    [`${name}, encoded ${times} times, in the path`, `https://a.example.com/x/${encoded(key, times)}/y`],
  ]),
  // Each address inside another adds one more layer to the key.
  ...[0, 1, 2].map((times): [string, string] => [`${name}, encoded ${times} times, in the query of an address that is encoded twice`, `https://a.example.com/x?next=${encoded(`https://b.example.com/y?key=${encoded(key, times)}`, 2)}`]),
  [`${name}, in the path of an address that is encoded twice`, `https://a.example.com/x?next=${encoded(`https://b.example.com/y/${encoded(key, 1)}/z`, 2)}`],
  [`${name}, in an address in an address`, `https://a.example.com/x?next=${encoded(`https://b.example.com/y?next=${encoded(`https://c.example.com/z?key=${encoded(key, 1)}`, 1)}`, 1)}`],
  [`${name}, encoded twice in an address that is not`, `https://a.example.com/x?next=https://b.example.com/y/${encoded(key, 2)}`],
]);
/** The page to go to after a sign-in. Its path is over 40 letters and slashes long. */
const RETURN = 'https://c.example.com/legal/contracts/2026/vendors/example/final';
const RETURNS: [name: string, address: string][] = [
  ['a return address, encoded twice', `https://a.example.com/x?next=${encoded(RETURN, 2)}`], ['a return address with a query, encoded twice', `https://a.example.com/x?next=${encoded(`${RETURN}?view=all&region=eu#top`, 2)}`],
  ['a return address after two sign-in pages', `https://a.example.com/x?next=${encoded(`https://b.example.com/y?next=${encoded(RETURN, 1)}`, 1)}`], ['a return address in the path, encoded twice', `https://a.example.com/x/${encoded(RETURN, 2)}`],
  ['a return address with http, encoded twice, after another value', `https://a.example.com/x?a=b&next=${encoded(RETURN.replace('https', 'http'), 2)}&c=d`],
  ['a short search, encoded twice', `https://a.example.com/x?next=${encoded('https://c.example.com/?q=how+to+report+an+incident', 2)}`], ['a short path, encoded twice', `https://a.example.com/x?next=${encoded('/legal/contracts/2026', 2)}`],
];

/** 1Password links and references behind percent codes. The last three have codes for letters too. */
export const POINTERS_ENCODED: [name: string, text: string, message: string][] = [
  ...[1, 2].flatMap((times): [string, string, string][] => [
    [`a reference, encoded ${times} times`, encoded('op://Demo/Item/field', times), POINTER], [`an item link, encoded ${times} times`, encoded(ITEM, times), POINTER], [`a share link, encoded ${times} times`, encoded('https://share.1password.com/s#example', times), SHARE],
    [`an app link, encoded ${times} times`, encoded('onepassword://view-item/?i=a', times), POINTER],
  ]),
  ['a reference with a code for a letter', '%6fp://Demo/Item/field', POINTER], ['a reference with codes in codes', '%256Fp%253A//Demo/Item/field', POINTER], ['a share link with codes for dots, encoded twice', 'share%252E1password%252Ecom/s', SHARE],
];

/** Characters that end the part before the path, or a value in a query. A password can have them too. */
const PASSWORDS: [name: string, password: string][] = [
  ['a question mark', 'p?w'], ['a number sign', 'p#w'], ['an ampersand', 'p&w'], ['an equals sign', 'p=w'], ['digits, then a comma', '123,w'], ['digits, then a semicolon', '123;w'], ['digits, then a bracket', '123(w'],
  ['digits, a comma and an ampersand', '123,p&w'], ['digits, a bracket and a question mark', '1)p?w'], ['six digits and a comma', '123456,w'], ['digits, a comma and a slash', '123,p/w'],
];
const siteOf = (password: string) => `https://alex:${password}@b.example.com`;
/** Sign-in details after the site name. Neither an address field nor a contact takes them. */
const SIGN_IN_AFTER_SITE: [name: string, address: string][] = [
  ['in the path', 'https://a.example.com/alex:pw@b.example.com'], ['in the path, after a site name without a dot', 'https://portal/alex:pw@host.example.com'], ['deeper in the path', 'https://a.example.com/x/y/alex:pw@b.example.com/z'],
  ['an address in the path', 'https://a.example.com/x/https://alex:pw@b.example.com/'], ['an address with only a user name in the path', 'https://a.example.com/x/https://alex@b.example.com/'],
  ['an address in the query', 'https://a.example.com/x?u=https://alex:pw@b.example.com/'], ['in the query', 'https://a.example.com/login?next=alex:pw@b.example.com'], ['in a query without a name', 'https://a.example.com/login?alex:pw@b.example.com'],
  ['after &', 'https://a.example.com/login?a=b&alex:pw@b.example.com'], ['in the second value', 'https://a.example.com/login?a=b&c=alex:pw@b.example.com'], ['in a query without a path', 'https://a.example.com?u=alex:pw@b.example.com'],
  ['in the fragment', 'https://a.example.com/login#alex:pw@b.example.com'], ['in a value in the fragment', 'https://a.example.com/#u=alex:pw@b.example.com'], ['in the path of the fragment', 'https://a.example.com/#/x/alex:pw@b.example.com'],
  ['an encoded address in the query', `https://a.example.com/x?u=${encodeURIComponent('https://alex:pw@b.example.com/')}`], ['encoded in the query', 'https://a.example.com/x?u=alex%3Apw%40b.example.com'], ['encoded in small letters', 'https://a.example.com/x?u=alex%3apw%40b.example.com'],
  ['only the colon encoded', 'https://a.example.com/x?u=alex%3Apw@b.example.com'], ['only the @ encoded', 'https://a.example.com/x?u=alex:pw%40b.example.com'], ['encoded in the path', 'https://a.example.com/alex%3Apw%40b.example.com'], ['encoded in the fragment', 'https://a.example.com/#alex%3Apw%40b.example.com'],
  ['encoded beside a code that means nothing', 'https://a.example.com/x?u=%zz%alex%3Apw%40b.example.com'], ['encoded beside a broken letter', 'https://a.example.com/x?u=%C3alex%3Apw%40b.example.com'], ['an encoded password with a space', 'https://a.example.com/x?u=alex%3Ap%20w%40b.example.com'],
  ['a password with an encoded slash', 'https://a.example.com/x?u=alex:p%2Fw@b.example.com'], ['a password with a slash, in the query', 'https://a.example.com/x?u=https://alex:p/w@b.example.com'], ['a password with a slash, encoded', `https://a.example.com/x?u=${encodeURIComponent('https://alex:p/w@b.example.com')}`],
  ...PASSWORDS.flatMap(([name, password]): [string, string][] => [
    [`a password with ${name}, in the query`, `https://a.example.com/x?u=${siteOf(password)}`], [`a password with ${name}, encoded in the query`, `https://a.example.com/x?u=${encodeURIComponent(siteOf(password))}`],
  ]),
  ['a password with an encoded space, in the query', `https://a.example.com/x?u=${encodeURIComponent(siteOf('p w'))}`], ['a password of digits and an encoded slash, all encoded', 'https://a.example.com/x?u=https://alex:123%2Fw%40b.example.com'],
  ['a password of digits and a comma, before a Teams channel', 'https://a.example.com/x?u=https://alex:123,p/19:abc@thread.v2'],
  ['after a Teams ID', 'https://a.example.com/19:x@thread:pw@host.example.com'], ['after a Teams ID with a dot', 'https://a.example.com/19:x@thread.tacv2:pw@host.example.com'], ['a password that ends like a Teams ID', 'https://a.example.com/19:x@thread@host.example.com'], ['after a Teams ID in the query', 'https://a.example.com/x?u=19:x@thread:pw@host.example.com'],
  ['a full-width @ in the query', 'https://a.example.com/x?u=alex:pw\uff20b.example.com'], ['almost a Teams channel', 'https://a.example.com/x/19:pw@threads.example.com'], ['four digits before the colon', 'https://a.example.com/x/1900:pw@thread.tacv2'],
];
/** These have a colon and an @ after the site name, but no sign-in details. */
const COLON_AND_AT: [name: string, address: string][] = [
  ['a Teams channel', 'https://teams.example.com/l/channel/19:abc_D-1@thread.tacv2/General?groupId=a&tenantId=b'], ['an encoded Teams channel', 'https://teams.example.com/l/channel/19%3Aabc%40thread.tacv2/General?groupId=a'], ['a Teams meeting', 'https://teams.example.com/l/meetup-join/19%3ameeting_Ab1%40thread.v2/0?context=%7b%22Tid%22%3a%22a%22%7d'],
  ['a Teams channel right after the site name', 'https://teams.example.com/19:abc@thread.tacv2'], ['a Teams chat', 'https://teams.example.com/l/chat/19:a_b@unq.gbl.spaces/conversations'], ['a Teams channel in the query', 'https://teams.example.com/x?threadId=19:abc@thread.v2'],
  ['an address with a port in the query', 'https://a.example.com/x?u=https://b.example.com:8443/now'], ['an address with a port and a comma in the query', 'https://a.example.com/x?u=https://b.example.com:8443,x'], ['a port before an encoded slash', 'https://a.example.com/x?u=https://b.example.com:8443%2Fnow'],
  ['an address with a port, all encoded', `https://a.example.com/x?u=${encodeURIComponent('https://b.example.com:8443/now')}`], ['a port and a comma, all encoded', `https://a.example.com/x?u=${encodeURIComponent('https://b.example.com:8443,x')}`],
  ['an account in the fragment', 'https://a.example.com/#/@name:host'], ['an account in the path', 'https://a.example.com/@status'], ['a mailto link in the query', 'https://a.example.com/x?to=mailto:help@example.com'], ['an encoded mailto link', 'https://a.example.com/x?to=mailto%3Ahelp%40example.com'],
];

/** A colon in one value of a query and an email address in a later one. */
const TIME_AND_EMAIL: [name: string, address: string][] = [
  ['an address, then an email address', 'https://a.example.com/x?url=https://b.example.com&email=help@example.com'], ['a time, then an email address', 'https://a.example.com/x?t=9:00&to=a@example.com'], ['a date and time, then an email address', 'https://a.example.com/x?from=2026-01-01T09:00:00&by=a@example.com'],
  ['a time in the second value, then an email address', 'https://a.example.com:8443/x?a=b&time=10:30&mail=help@example.com#top'], ['the same, encoded', 'https://a.example.com/x?time=10%3A30&mail=help%40example.com'],
];

export const GOOD: [name: string, address: string][] = [
  ['plain', 'https://status.example.com/'], ['no path', 'https://status.example.com'], ['an odd port', 'https://status.example.com:8443/now'], ['the usual port', 'https://status.example.com:443/'],
  ['a path with accents', 'https://status.example.com/état/größe'], ['a path in another script', 'https://status.example.com/статус/状態'],
  ['a query', 'https://status.example.com/?region=eu&view=all'], ['a query without a path', 'https://status.example.com?region=eu'], ['a fragment', 'https://status.example.com/#incidents'], ['a fragment without a path', 'https://status.example.com#now'],
  ['capitals in the host', 'https://Status.Example.COM/Now'], ['an xn-- host', 'https://xn--bcher-kva.example/status'], ['a dot at the end of the host', 'https://status.example.com./'],
  ['an IPv4 address', 'https://192.0.2.10/'], ['an IPv6 address', 'https://[2001:db8::1]:8443/'], ['an @ in the path', 'https://social.example.com/@status'], ['a public page of 1Password', 'https://status.1password.com/'],
  ...RETURNS,
  ...COLON_AND_AT, ...TIME_AND_EMAIL, ['a code that means nothing', 'https://a.example.com/100%/x?a=%zz%'],
];
export const BAD: [name: string, address: string, message: string][] = [
  ['a fraction slash in the host', 'https://status.example.com\u2044path.evil.example/', PLAIN_HOST], ['a division slash in the host', 'https://status.example.com\u2215path.evil.example/', PLAIN_HOST],
  ['a Cyrillic letter in the host', 'https://st\u0430tus.example.com/', PLAIN_HOST], ['a full-width letter in the host', 'https://\uff53tatus.example.com/', PLAIN_HOST], ['a Kelvin sign in the host', 'https://\u212aiosk.example.com/', PLAIN_HOST],
  ['an ideographic full stop in the host', 'https://status\u3002example.com/', PLAIN_HOST], ['a percent code in the host', 'https://status%2Eexample.com/', PLAIN_HOST], ['a number as the host', 'https://2130706433/', PLAIN_HOST], ['a host in hexadecimal', 'https://0x7f000001/', PLAIN_HOST],
  ['a soft hyphen in the host', 'https://sta\u00adtus.example.com/', UNSEEN], ['a change of direction in the path', 'https://status.example.com/\u202egro.elpmaxe', UNSEEN], ['a zero-width space in the path', 'https://status.example.com/a\u200bb', UNSEEN],
  ['a mark for notes between lines', 'https://status.example.com/a\ufff9b', UNSEEN],
  ['a filler that nobody sees', 'https://status.example.com/a\u3164b', UNSEEN], ['a bell', 'https://status.example.com/\u0007', UNSEEN], ['an escape character', 'https://status.example.com/\u001b[31m', UNSEEN], ['a C1 control character', 'https://status.example.com/\u009b1m', UNSEEN],
  ['a hidden character in the query', 'https://status.example.com/?a=\u2066b', UNSEEN],
  ['http', 'http://status.example.com/', ADDRESS], ['a script', 'javascript:alert(1)', ADDRESS], ['sign-in details', 'https://alex:pw@status.example.com/', USER], ['a user name', 'https://alex@status.example.com/', USER],
  ['a space', 'https://status.example.com/ now', SPACE], ['a space in the host', 'https://status. example.com/', SPACE], ['a line break', 'https://status.example.com/\nnow', SPACE], ['a space, then an email address', 'https://status.example.com or help@example.com', SPACE],
  ['a share link', 'https://share.1password.com/s#example', SHARE], ['an item link', ITEM, POINTER], ['an item link inside another', `https://status.example.com/?to=${encodeURIComponent(ITEM)}`, POINTER], ['a reference', 'https://status.example.com/?to=op://a/b/c', POINTER],
  ...PASSWORDS.flatMap(([name, password]): [string, string, string][] => [
    [`a password with ${name}`, siteOf(password), /[/?#]/.test(password) ? ADDRESS : USER], [`a password with ${name}, encoded`, encodeURIComponent(siteOf(password)), ADDRESS],
  ]), ['a password with a space', siteOf('p w'), SPACE],
  ['a token', `https://status.example.com/?key=${'A1b2'.repeat(12)}`, SECRET_IN_ADDRESS], ['the ID of a commit in the path', `https://code.example.com/team/app/commit/${'a1b2'.repeat(10)}`, SECRET_IN_ADDRESS],
  ...POINTERS_ENCODED.map(([name, text, message]): [string, string, string] => [name, `https://status.example.com/x?to=${text}`, message]),
  ...KEY_IN_ADDRESS.map(([name, address]): [string, string, string] => [name, address, SECRET_IN_ADDRESS]),
  ...SIGN_IN_AFTER_SITE.map(([name, address]): [string, string, string] => [name, address, TAIL]), ['a search for a sender', 'https://a.example.com/x?q=from:alex@example.com', TAIL],
];

// The same for text that says whom to call, which can have an address in it.
const FORM = 'parentco.example.com/trust/security/advisories/report/incident/form';
export const CONTACT_GOOD: [name: string, text: string][] = [
  ['an email address', 'security@example.com'], ['a name and a number', 'Sam Example: 555-0100'], ['a name, a colon and an email address', 'Security: security@example.com'], ['a number without a space', 'phone:555-0100'],
  ['mailto', 'mailto:security@example.com'], ['two email addresses', 'a@example.com,b@example.com'], ['a time', 'Call 9:00-17:00, or write to help@example.com'],
  ['a time beside an email address', 'Mon-Fri 9:00-17:00,security@example.com'], ['times with am and pm', '9:00am-5:00pm;security@example.com'], ['a time in brackets', '(9:00),security@example.com'],
  ['sip', 'sip:support@example.com'], ['sips after a label', 'Phone: SIPS:support@example.com'], ['a Teams channel after text', 'Chat (teams.example.com/l/channel/19:abc@thread.tacv2/General)'],
  ['a long form address', `https://${FORM}`], ['in brackets', `The form (https://${FORM})`], ['after a colon', `Form:https://${FORM}`], ['with http', `http://${FORM}`], ['without a scheme', `Form: ${FORM}`],
  ['at the end of a sentence', 'お問い合わせ https://example.com。'], ['in angle brackets, with a full stop', `See <https://${FORM}>.`], ['an email address and a form', `security@example.com or https://${FORM}, day and night`], ['a page of 1Password', 'Form: https://support.1password.com/contact/'],
  ['a Teams channel with a query', 'https://teams.example.com/l/channel/19:abc@thread.tacv2/General?groupId=a&tenantId=b'], ['an address with a port', 'https://a.example.com:8443/x/19:abc@thread'], ['a mailto link in a query', 'https://a.example.com/x?to=mailto:help@example.com'],
  ['an address, a comma and an email address', `https://${FORM},security@example.com`],
  ...RETURNS,
  ...COLON_AND_AT, ['a Teams channel after a label', 'Chat:https://teams.example.com/l/channel/19:abc@thread.tacv2/General'], ['a colon after an address', 'https://a.example.com: write to help@example.com'], ['a port at the end of a sentence', 'See https://a.example.com:8443. Or write to help@example.com'],
  ['a port, a comma and a number', 'https://a.example.com:8443,555-0100'], ['a port and a word in brackets', 'See https://a.example.com:8443(day)'], ['an email address, then a port and a comma', 'help@example.com or https://a.example.com:8443,555-0100'],
  ['a Teams channel before a colon', 'https://teams.example.com/l/channel/19:abc@thread.tacv2: write to help@example.com'],
  ...TIME_AND_EMAIL, ['a time and an email address in a query, at the end of a sentence', 'See https://a.example.com/x?time=10:30&mail=help@example.com, or call.'],
  ['a percent sign', '100% of the time: help@example.com'], ['an IPv6 address', 'https://[2001:db8::1]:8443/form'],
];
export const CONTACT_BAD: [name: string, text: string, message: string][] = [
  ['one slash', 'https:/alex:pw@example.com/form', SIGN_IN], ['backslashes', 'https:\\\\alex:pw@example.com/form', SIGN_IN], ['no slash', 'https:alex:pw@example.com/form', SIGN_IN], ['another scheme', 'sftp://alex:pw@example.com', SIGN_IN],
  ['no scheme', 'alex:pw@example.com/form', SIGN_IN], ['no scheme and no path', 'alex:pw@example.com', SIGN_IN], ['in brackets', '(https://alex:pw@example.com/)', SIGN_IN], ['a full-width @', 'https://alex:pw\uff20example.com/', SIGN_IN], ['only a user name', 'ftp://alex@example.com', SIGN_IN],
  ['no scheme, two slashes', '//alex:pw@example.com', SIGN_IN], ['a password with a comma', 'alex:p,w@example.com', SIGN_IN], ['a password that is a time', 'alex:12:30@example.com', SIGN_IN], ['a password that starts as a time', '12:30-pw@example.com', SIGN_IN], ['after a time', '9:00,alex:pw@example.com', SIGN_IN], ['a password that is a time with a dot', '9:00.pw@example.com', SIGN_IN],
  ['after another address', 'https://a.example.com/form,alex:pw@example.com', SIGN_IN], ['in the query of another address', 'https://a.example.com/?to=https://alex:pw@example.com', SIGN_IN],
  ['sip', 'sip:alex:pw@example.com', SIGN_IN], ['a user name that ends in sip', 'gossip:pw@example.com', SIGN_IN], ['the user name sip', 'https://sip:pw@example.com', SIGN_IN], ['the user name mailto', 'https://mailto:pw@example.com', SIGN_IN], ['the user name sip, without a slash', 'https:sip:pw@example.com', SIGN_IN],
  ['a share link', '(https://share.1password.com/s#example)', SHARE], ['a share link with full-width dots', '(https://share\uff0e1password\uff0ecom/s#example)', SHARE], ['with ideographic full stops', 'Form:https://share\u30021password\u3002com/s#example', SHARE], ['a share link with a hidden character', 'https://sha\u00adre.1password.com/s#x', SHARE],
  ['an item link', `(${ITEM})`, POINTER], ['an item link with full-width dots', `(${ITEM.replaceAll('.', '\uff0e')})`, POINTER], ['a reference', 'See op://a/b/c', POINTER],
  ['a host that reads as another', 'Form: https://status.example.com\u2044path.evil.example/', PLAIN_HOST],
  ['a token in an address', `Form:https://example.com/?key=${'A1b2'.repeat(12)}`, SECRET_IN_ADDRESS], ['a token beside an address', `https://example.com/form ${'A1b2'.repeat(12)}`, SECRET], ['a token after an address and a comma', `example.com,${'A1b2'.repeat(12)}`, SECRET],
  ...KEY_IN_ADDRESS.map(([name, address]): [string, string, string] => [name, address, SECRET_IN_ADDRESS]),
  ['a known kind in a path', `example.com/ghp_${'A1b2'.repeat(9)}`, SECRET_IN_ADDRESS],
  ...POINTERS_ENCODED.map(([name, text, message]): [string, string, string] => [name, `Form: https://status.example.com/x?to=${text}`, message]),
  ['an ampersand in a password in the query', 'https://a.example.com/x?u=alex:p&w@b.example.com', SIGN_IN], ['a name and a value in a password in the query', 'https://a.example.com/x?u=alex:p&m=w@b.example.com', SIGN_IN],
  ['a password of digits, before a query', 'https://alex:123?m=w@b.example.com', SIGN_IN], ['a time beside a password', 'https://a.example.com/x?t=10:30&u=alex:p&m=w@b.example.com', SIGN_IN],
  ['a word and a slash', 'Portal/alex:pw@host.example.com', SIGN_IN], ['two words and slashes', 'Portal/Admin/alex:pw@host.example.com', SIGN_IN], ['a word and a backslash', 'PORTAL\\alex:pw@host.example.com', SIGN_IN],
  ['in an address after ?', 'https://a.example.com/login?alex:pw@b.example.com', SIGN_IN], ['after ?, without a scheme', 'a.example.com/login?alex:pw@b.example.com', SIGN_IN],
  ['in an address after #', 'https://a.example.com/login#alex:pw@b.example.com', SIGN_IN], ['after #, without a scheme', 'a.example.com/login#alex:pw@b.example.com', SIGN_IN],
  ['in an address after &', 'https://a.example.com/login?a=b&alex:pw@b.example.com', SIGN_IN], ['after &, without a scheme', 'a.example.com/login?a=b&alex:pw@b.example.com', SIGN_IN],
  ['in an address after =', 'https://a.example.com/login?next=alex:pw@b.example.com', SIGN_IN], ['after =, without a scheme', 'a.example.com/login?next=alex:pw@b.example.com', SIGN_IN],
  ...SIGN_IN_AFTER_SITE.map(([name, address]): [string, string, string] => [name, address, SIGN_IN]),
  ['in a path without a scheme', 'a.example.com/alex:pw@host.example.com', SIGN_IN], ['after a name with a dot and a slash', 'alex.smith/x:pw@host.example.com', SIGN_IN], ['in the path of a local site', 'portal.local/alex:hunter2@10.0.0.1', SIGN_IN],
  ['a password with a slash', 'https://alex:p/w@host.example.com', SIGN_IN], ['a password with a slash, after digits', 'https://alex:12p/w@host.example.com', SIGN_IN], ['a password with a slash, after another scheme', 'sftp://alex:p/w@host.example.com', SIGN_IN], ['a password with a question mark', 'https://alex:p?w@host.example.com', SIGN_IN],
  ...[...PASSWORDS, ['a space', 'p w'], ['digits, a comma and a space', '123,p w']].flatMap(([name, password]): [string, string, string][] => [
    [`a password with ${name}`, siteOf(password!), SIGN_IN], [`a password with ${name}, encoded`, encodeURIComponent(siteOf(password!)), SIGN_IN],
  ]),
  ['a password with a space, in the query', `https://a.example.com/x?u=${siteOf('p w')}`, SIGN_IN], ['a port and a comma, then an email address', 'https://a.example.com:8443,555-0100 or help@example.com', SIGN_IN],
  ['encoded, without an address', 'alex%3Apw%40host.example.com', SIGN_IN], ['a whole address, encoded', encodeURIComponent('https://alex:pw@host.example.com'), SIGN_IN], ['a user name of digits before a host named thread', 'https://19:pw@thread.example.com/', SIGN_IN], ['the same without a slash', '19:pw@thread.example.com', SIGN_IN],
  ['a user name with a dot', 'alex.example:pw@b.example.com/x', SIGN_IN], ['a site name after a user name', 'alex:pw@a.example.com/x/y', SIGN_IN],
];

/** Text of any other kind, such as a note. An @ and a colon are ordinary there. */
export const TEXT_GOOD: [name: string, text: string][] = [
  ['an address with an account in its path', 'ask alex: see https://example.com/@team'], ['a port, then an account in the path', 'https://example.com:8443/@team'], ['the same behind codes', `https://a.example.com/x?u=${encodeURIComponent('https://example.com:8443/@team')}`],
  ['an IPv6 address and a port', 'https://[2001:db8::1]:8443/@team'], ['only a user name', 'ssh://git@code.example.com:22/team/app'], ['an address on one line and a label on the next', 'https://example.com\nsecurity:help@example.com'],
  ['a name, a colon and an email address', 'Security:help@example.com'], ['an address, then a sentence', 'Open https://example.com: it asks for help@example.com'], ['an address in Markdown', '[https://example.com](mailto:help@example.com)'],
  ['a time after an address', 'https://example.com,9:00-17:00,help@example.com'], ['a drive', 'file:///c:/notes/@team'], ['a reference', 'op://Demo/Item/field'], ['a reference before an email address', 'op://Demo/Item/field: ask help@example.com'],
  ['an item link', ITEM], ['a percent sign', '100%: ask help@example.com'], ['a Teams channel', 'https://teams.example.com/l/channel/19:abc@thread.tacv2/General'], ['a port and a comma', 'https://example.com:8443, or ask help@example.com'],
  ['a contact scheme', 'sip:support@example.com or mailto:help@example.com'], ['a contact scheme with slashes', 'mailto://help@example.com, sip://support@example.com:5060'], ['a port, then an email address', 'http://example.com:80/ and mail alex@example.com'],
  ['a colon in a path, then an email address', 'see https://example.com/a:b then write to alex@example.com'], ['two addresses with a comma', 'https://example.com,https://b.example.com/@team'], ['an email address between two addresses', 'https://example.com,help@example.com,https://b.example.com/@team'],
  ['an address, then a reference', 'https://example.com,op://Demo/Item/alex@example.com'], ['an address with two schemes', 'https://https://example.com/@team'], ['a drive with backslashes', 'file:\\\\\\c:\\notes\\@team'], ['a drive after an address', 'https://example.com,c:/notes/@team'],
  ['a user name and an IPv6 address', 'ssh://git@[2001:db8::1]/srv/@team'], ['a user name, an IPv6 address and a port', 'ssh://git@[2001:db8::1]:22/srv/@team'], ['a user name and a port', 'ssh://git@code.example.com:22/@team'],
];
const SIGN_IN_TEXTS: [name: string, text: string][] = [
  ['https', 'https://alex:pw@host.example.com'], ['another scheme', 'postgres://alex:pw@db.example.com/app'], ['a scheme with a plus sign', 'mongodb+srv://alex:pw@db.example.com'], ['capitals', 'HTTPS://ALEX:PW@HOST.EXAMPLE.COM'], ['no user name', 'redis://:pw@cache.example.com:6379'],
  ['a password with a slash', 'https://alex:p/w@host.example.com'], ['a password with an @', 'https://alex:p@w@host.example.com'], ['a password with a colon', 'https://alex:p:w@host.example.com'], ['a password of digits', 'https://alex:12345@host.example.com'],
  ['backslashes', 'https:\\\\alex:pw@host.example.com'], ['slashes as in JSON', '"https:\\/\\/alex:pw@host.example.com"'], ['an address in an address', 'https://a.example.com/x?u=https://alex:pw@host.example.com'], ['after another address', 'https://a.example.com,https://alex:pw@host.example.com'],
  ...['smtp', 'https', 'postgres'].map((scheme): [string, string] => [`an email address as user name, ${scheme}`, `${scheme}://alex@example.com:pw@host.example.com:587`]), ...['sip', 'sips', 'mailto', 'SIP'].map((scheme): [string, string] => [`${scheme} with slashes`, `${scheme}://alex:pw@pbx.example.com`]),
  ['a password that starts with a slash', 'postgres://alex:/Abc123@db.example.com'], ['a password that starts with two slashes', 'postgres://alex://Abc123@db.example.com'], ['one that starts with a slash, and no user name', 'redis://:/pw@cache.example.com'], ['one that starts with a slash, and a user name of one letter', 'postgres://a:/pw@db.example.com/alex'],
  ['an email address and a password with a slash', 'smtp://alex@example.com:p/w@host.example.com'], ['an email address and a password that starts with a slash', 'smtp://alex@example.com:/pw@host.example.com'], ['an email address and a password with an @', 'smtp://alex@example.com:p@w@host.example.com'],
  ['a password that starts with a question mark', 'https://alex:?pw@host.example.com'], ['a password that starts with a number sign', 'https://alex:#pw@host.example.com'], ['after two schemes', 'https://https://alex:pw@host.example.com'], ['a user name and an IPv6 address', 'https://alex@[2001:db8::1]:pw@host.example.com'],
  ...PASSWORDS.filter(([name]) => name !== 'digits, a comma and a slash').map(([name, password]): [string, string] => [`a password with ${name}`, siteOf(password)]),
];
export const TEXT_BAD: [name: string, text: string][] = [
  ...SIGN_IN_TEXTS.flatMap(([name, text]): [string, string][] => [[name, `See ${text} for this`], ...[1, 2].map((times): [string, string] => [`${name}, encoded ${times} times`, `See ${encoded(text, times)} for this`])]),
  ['full-width colons', 'https\uff1a//alex\uff1apw@host.example.com'], ['a full-width @', 'https://alex:pw\uff20host.example.com'], ['a hidden character', 'https:/\u200b/alex:pw@host.example.com'], ['a character whose plain form has a space', 'https://alex:p\u00b4w@host.example.com'],
  ['a code for a space', 'https%3A%2F%2Falex%3Ap%20w%40host.example.com'],
];
