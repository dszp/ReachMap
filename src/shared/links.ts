import { isItemLink } from './onepassword.ts';
import { percentDecode, readings } from './percent.ts';
import { hasPointer } from './pointers.ts';
import { hasKnownSecret, looksLikeSecret } from './secrets.ts';
import { hasOtherShareLink, saysShare, withoutKnownItem } from './vault-links.ts';

// Every message is shown in the UI, and none may repeat what was entered: it could be a secret.
export const NO_ADDRESS = 'Enter a full address that starts with https://.';
export const SPACE = 'Remove the spaces and line breaks from the address.';
const USER = 'Remove the user name or password before the site name.';
const USER_AFTER_SITE = 'Remove the user name and password after the site name.';
const UNSEEN = 'Remove the hidden character from the address.';
const PLAIN_HOST = 'Write the site name in plain letters, such as status.example.com. If it has other letters, use its form that starts with xn--.';
export const NO_SHARE_LINKS = 'Remove the share link. It opens for anyone who has it.';
const LOOKS_SHARED = 'This looks like a share link, which opens for anyone who has it. Use the address of the item itself.';
const NOT_PRIVATE = 'Use Copy Private Link in 1Password. Share links are not allowed.';
export const NO_SIGN_IN = 'Remove the user name and password from the address.';
export const NO_POINTERS = 'Remove the link or reference to the password manager.';
export const NO_SECRETS = 'This looks like a password, key or token. Keep it in your password manager.';
/** For an address, where a long ID such as that of a commit looks the same. */
const NO_SECRETS_IN_ADDRESS = 'Part of this address looks like a password, key or token. Use an address without it.';

/** Control characters, those that change the direction of the text, and others that nobody sees. */
export const withoutHidden = (s: string): string => s.replace(/[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}]/gu, '');

/**
 * What is wrong with the form of a web address. A page shows an address as its own link, so what
 * people read must be what opens.
 */
function formError(s: string): string | undefined {
  // Whitespace has a message of its own, although a tab is a control character too.
  const visible = s.replace(/\s/g, '');
  if (withoutHidden(visible) !== visible) return UNSEEN;
  // URL() repairs a missing slash and turns backslashes into slashes, so those are refused first.
  const [, host] = /^\s*https:\/\/([^/?#]+)/.exec(s) ?? [];
  if (!host) return NO_ADDRESS;
  // Before the user name, because "https://example.com or help@example.com" has none.
  if (/\s/.test(s)) return SPACE;
  if (host.includes('@')) return USER;
  if (s.includes('\\') || !URL.canParse(s)) return NO_ADDRESS;
  // URL() also replaces look-alike characters and rewrites numbers. ASCII only, because toLowerCase() replaces a few of those too.
  const written = host.replace(/:\d*$/, '');
  return /^[!-~]+$/.test(written) && written.toLowerCase() === new URL(s).hostname ? undefined : PLAIN_HOST;
}

/** True if the text has a share link of a password manager, which opens a copy of an item for anyone who has it. Also behind one or two layers of percent codes. */
export function hasShareLink(s: string): boolean {
  return hasOtherShareLink(s) || readings(s).some((text) => /(?<![a-z0-9-])share\.1password\.(?:com|ca|eu)(?![a-z0-9-])/i.test(text));
}

/** The address as written, and as a browser opens it: without dot segments such as "/./", for example. */
const asOpened = (link: string): string[] => [link, new URL(link).href];

/** True if the web address leads to something in a password manager, or has a link or reference to it. A private link opens only for some people, but says which item to go for. */
const isPointerLink = (link: string): boolean => [...asOpened(link), `https://${new URL(link).hostname}/`].some(hasPointer);

/** What is wrong with a web address that everyone may see. This is the whole rule: the fields and the links on a page both use it. */
export function linkError(s: string): string | undefined {
  return formError(s) ?? (hasSignInAfterSite(s) ? USER_AFTER_SITE : asOpened(s).some(hasShareLink) ? NO_SHARE_LINKS : isPointerLink(s) ? NO_POINTERS : linkHasSecret(s) ? NO_SECRETS_IN_ADDRESS : undefined);
}

/** Anything that names 1Password's site or its schemes must be exactly the one form that is known to be private. */
const isAbout1Password = (s: string): boolean => readings(s).some((text) => /1password\.|onepassword:|op:\/\//i.test(text));
/**
 * What is wrong with the link of a credential, which only an administrator sees. It can lead to any
 * password manager, also on a server of your own. No rule can tell whether such a link opens for just
 * anyone, so this refuses what is known or looks like a share link, and the form warns about the rest.
 */
export function itemLinkError(s: string): string | undefined {
  if (isAbout1Password(s)) return !isItemLink(s) ? NOT_PRIVATE : looksLikeSecret(s) ? NO_SECRETS : undefined;
  return formError(s) ?? (hasSignInAfterSite(s) ? USER_AFTER_SITE : asOpened(s).some(hasShareLink) ? NO_SHARE_LINKS : asOpened(s).some(saysShare) ? LOOKS_SHARED : itemLinkHasSecret(s) ? NO_SECRETS_IN_ADDRESS : undefined);
}
export const isSafeLink = (s: string): boolean => linkError(s) === undefined;

/** One form for each address, for comparing: `https://example.com` and `https://EXAMPLE.com/` open the same page. */
export const normalized = (address: string): string => (URL.canParse(address) ? new URL(address).href : address);
/** True for the same addresses, in any order. Each side is an address, a list of them, or null. */
export function hasSameLinks(a: unknown, b: unknown): boolean {
  const [one, other] = [a, b].map((value) => new Set([value].flat().map((entry) => (typeof entry === 'string' ? normalized(entry) : entry))));
  return one!.size === other!.size && [...one!].every((entry) => other!.has(entry));
}

/** Up to a space, a bracket or a quote. Without a scheme, it needs a path: a bare site name is no trouble to the checks. */
const LINK_IN_TEXT = /(?:https?:\/\/|(?<![\w.-])(?:[a-z0-9-]+\.)+[a-z]{2,}(?=[/?#]))[^\s<>()[\]{}"']*/gi;
/** Only where a word or an address can start, so that a user name such as "gossip" keeps its colon. */
const CONTACT_SCHEME = /(?<![^\s<([{"',;?#&=])(?:mailto|sips?):/gi;
/** A time or two, up to the end of a word or a comma. The rest of a word that only starts like a time stays, because it can be a password. */
const TIMES = /(?<![^\s,;(])\d{1,2}:\d{2}(?:[ap]m)?(?:[-\u2013]\d{1,2}:\d{2}(?:[ap]m)?)?(?![^\s,;).]|\.\S)/gi;
/** The address of a Teams chat or channel, such as 19:abc@thread.tacv2. Only inside a path or a query: after "//" it is a user name. With another @ right after it, it is the start of a password. */
const TEAMS_CHAT = /(?<=[^\s\\/:]\/|=)\d{1,3}:[\w-]+@(?:thread|unq)(?![\w-]|[\w.-]*@)/gi;
/** `://name@` and its misspellings. */
const USER_IN_ADDRESS = /:[\\/]+[^\s\\/?#]*@/;
/** Stands for a Teams chat. It is not a letter that anyone types, so an @ that was in the text can still be found. */
const CHAT = 'x\ue000';
/** A colon after `://name` that starts no port and ends no sentence. Then the name is a user, whose password can have a slash. */
const COLON_AFTER_NAME = /:[\\/]+[^\s\\/?#:@[]+:(?!\s|$|\d{1,5}(?:[\\/?#&]|[^\w\s]*(?:\s|$)))/g;
/** The same after a name in brackets, such as an IPv6 address. Only the end of it, because a pattern for all of it takes quadratic time. */
const COLON_AFTER_BRACKET = /\]:(?!\s|$|\d{1,5}(?:[\\/?#&]|[^\w\s]*(?:\s|$)))/g;
/** Where the text goes on after each such colon. */
function afterColons(text: string): number[] {
  const ends = [...text.matchAll(COLON_AFTER_NAME)].map(({ index, 0: { length } }) => index + length);
  for (const { index } of text.matchAll(COLON_AFTER_BRACKET)) {
    let start = index;
    while (start > 0 && !/[\s\]]/.test(text[start - 1]!)) start--;
    if (/:[\\/]+\[/.test(text.slice(start, index))) ends.push(index + 2);
  }
  return ends;
}
/** What can also follow a port, written as text or as a code. A password can start like this too, so it only counts with no @ after it. */
const PORT = /^\d{1,5}(?:[,;()[\]{}<>"'|]|%(?:2[1-9a-f]|3[a-f]|5[b-d]))/i;
const AT = /@|%40|\ue000/gi;

/** `isAtLater`: an @ follows the text. */
function hasUserBeforeColon(text: string, isAtLater: boolean): boolean {
  let lastAt = isAtLater ? Infinity : -1;
  if (!isAtLater) for (const { index } of text.matchAll(AT)) lastAt = index;
  return afterColons(text).some((port) => lastAt > port || !PORT.test(text.slice(port, port + 8)));
}

/** True for `name:password@`, in any part between spaces and slashes. Not one regular expression, because that would be slow for many colons. */
const hasPair = (text: string): boolean => text.split(/[\s\\/]+/).some((part) => {
  const colon = part.search(/[^:@]:/);
  return colon >= 0 && part.lastIndexOf('@') > colon;
});

/** Codes for spaces and control characters stay, because a space would end the password. */
const visibleDecode = (s: string): string => s.replace(/%(?:2[1-9a-f]|[3-7][0-9a-f])/gi, percentDecode);

/** True if the text has sign-in details, as it is or behind percent codes. An email address after "mailto:" or "sip:" is none. `isAtLater`: the text is a part, and an @ follows it. */
const hasSignIn = (text: string, isAtLater = false): boolean => hasPlainSignIn(text, isAtLater) || hasPlainSignIn(visibleDecode(text), isAtLater);
function hasPlainSignIn(text: string, isAtLater: boolean): boolean {
  // Every form has a colon. A long query can have very many parts, most of them without one.
  if (!text.includes(':')) return false;
  // Something has to stand for the chat, so that a name:password@ around it stays one.
  const plain = text.replace(TEAMS_CHAT, CHAT).replace(CONTACT_SCHEME, ' ').replace(TIMES, '');
  return USER_IN_ADDRESS.test(plain) || hasUserBeforeColon(plain, isAtLater) || hasPair(plain);
}
/** The same for what follows the site name. Each value is checked apart, because a time in one and an email address in the next are no sign-in details. A letter stands for the site, so that the first slash is one in a path. */
function hasSignInAfterSite(address: string): boolean {
  const tail = address.normalize('NFKC').replace(/^https:\/\/[^/?#]*/, 'x');
  return someValue(tail, hasSignIn) || hasSignInBehindTwo(tail);
}
function someValue(tail: string, check: (value: string, isAtLater: boolean) => boolean): boolean {
  const lastAt = Math.max(tail.lastIndexOf('@'), tail.lastIndexOf('%40'));
  let end = 0;
  return tail.split(/(?=[?#&=])/).some((part) => {
    end += part.length;
    return check(part, lastAt >= end);
  });
}
/** The same with codes read twice. */
const hasSignInBehindTwo = (tail: string): boolean => tail.includes('%25') && hasSignInInside(tail);
/** An address in a value, or in a part of the path, is checked value by value too, one layer of codes at a time. The path as a whole starts with the x, so it is never taken for an address: following one twice would double the time with each layer. */
const hasSignInInside = (tail: string): boolean => someValue(tail, (part, isAtLater) => (/^[?#&=]/.test(part) ? valueHasSignIn(part.slice(1), isAtLater, part[0]!) : valueHasSignIn(part, isAtLater, ''))) || /^[^?#]*/.exec(tail)![0].split('/').some((step) => valueHasSignIn(step, false, 'x/'));
/** `lead` is what is before the value. The check for a Teams chat looks at it. */
function valueHasSignIn(value: string, isAtLater: boolean, lead: string): boolean {
  const once = visibleDecode(value);
  for (const form of [value, once, visibleDecode(once)]) {
    if (isAddress(form)) {
      const [site] = /^https?:\/\/[^/?#]*/i.exec(form)!;
      return hasPlainSignIn(site, false) || hasSignInInside(`x${form.slice(site.length)}`);
    }
    if (hasPlainSignIn(lead + form, isAtLater)) return true;
  }
  return false;
}

/**
 * What is wrong with text that can have web addresses in it. Each is checked as one, because a long
 * path of plain words would read as a secret. The rest is checked as text.
 */
export function textWithLinksError(s: string): string | undefined {
  // As a browser would read it, so that no look-alike character hides anything.
  const plain = withoutHidden(s).normalize('NFKC').replaceAll('\u3002', '.');
  if (hasShareLink(plain)) return NO_SHARE_LINKS;
  if (hasSignIn(plain.replace(LINK_IN_TEXT, withoutHarmlessValues)) || plain.split(/\s+/).some(hasSignInBehindTwo)) return 'Remove the user name and password. If this is a label, put a space after the colon.';
  const toLink = (found: string) => (/^https?:/i.test(found) ? found.replace(/^https?/i, 'https') : `https://${found}`);
  const links: string[] = [];
  const rest = plain.replace(LINK_IN_TEXT, (found) => {
    if (!URL.canParse(toLink(found))) return found;
    links.push(toLink(found));
    return ' ';
  });
  if (links.some((link) => asOpened(link).some(hasShareLink))) return NO_SHARE_LINKS;
  if (hasPointer(plain) || links.some(isPointerLink)) return NO_POINTERS;
  if (looksLikeSecret(rest)) return NO_SECRETS;
  if (links.some(linkHasSecret)) return NO_SECRETS_IN_ADDRESS;
  // The end of a sentence is not part of the address. Only what misleads is refused here: nothing in the text opens.
  const errors = (s.match(LINK_IN_TEXT) ?? []).map((found) => formError(toLink(withoutPunctuation(found))));
  return errors.find((error) => error === PLAIN_HOST || error === UNSEEN);
}

/** Up to the last letter, digit or slash. A loop, because a pattern for "punctuation, then the end" takes quadratic time. */
function withoutPunctuation(s: string): string {
  let end = s.length;
  while (end > 0) {
    const start = /^[\ud800-\udbff][\udc00-\udfff]$/.test(s.slice(Math.max(0, end - 2), end)) ? end - 2 : end - 1;
    if (/[\p{L}\p{N}/]/u.test(s.slice(start, end))) break;
    end = start;
  }
  return s.slice(0, end);
}

/** A whole value of a query or a fragment that is an email address, or a time with or without a date. */
const EMAIL_VALUE = /(?<=[?#&][\w.-]+=)[\w.+-]+(?:@|%40)[\w.-]+(?=[#&]|[,;.!?]{0,3}$)/gi;
const TIME_VALUE = /(?<=[?#&][\w.-]+=)(?:\d{4}-\d\d-\d\dT)?\d{1,2}(?:(?::|%3a)\d\d){1,2}Z?(?=[#&]|[,;.!?]{0,3}$)/gi;
/** A site name, with a port only before a slash. Otherwise it could be a user name with a password. */
const SITE = /^https?:\/\/[\w.-]+(?::\d{1,5}(?=\/)|(?=[/?#]))/i;
/**
 * An address without the email addresses and times in its query, if nothing else in it could be
 * sign-in details. As text, a time in one value and an email address in a later one read as
 * name:password@site. An address in the text is not checked value by value like one in an address
 * field: that would accept a password with an "&" in it.
 */
function withoutHarmlessValues(link: string, at: number, text: string): string {
  // An @ in the same word after the address could belong to it.
  if (!SITE.test(link) || !/^(?:[)\]}>"'][,;.!?]?)?(?:\s|$)/.test(text.slice(at + link.length, at + link.length + 3))) return link;
  const withoutEmail = link.replace(EMAIL_VALUE, '');
  if (withoutEmail === link) return link;
  const rest = withoutEmail.replace(TIME_VALUE, '');
  const others = rest.replace(SITE, '').replace(/https?(?::|%3a)(?:\/|%2f){2}/gi, '');
  return /[:@]|%(?:3a|40|25)/i.test(others) ? link : rest;
}

/**
 * True for `scheme://name:password@site` with any scheme, also behind one or two layers of percent
 * codes. This is for free text, where a colon and an @ are ordinary, so it looks for less than the check
 * of a contact: a port before a path, such as `https://example.com:8443/@team`, is no password.
 */
export function hasPasswordInAddress(s: string): boolean {
  // Any other colon or percent sign than these is outside ASCII, and becomes one below.
  if (/^[\x00-\x7f]*$/.test(s) && !/:|%3a|%25/i.test(s)) return false;
  // Line breaks and tabs stay: without them, two lines would read as one word.
  const visible = s.replace(/(?![\t\r\n])[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}]/gu, '');
  // In the plain form of some characters there is a space, which would end the password. So both are checked.
  return [visible, visible.normalize('NFKC')].some((text) => {
    const once = visibleDecode(text);
    return [text, once, visibleDecode(once)].some((form) => form.replace(CONTACT_SCHEME_ALONE, ' ').replace(TIMES, '').split(/\s+/).some(wordHasPassword));
  });
}
/** Not before a slash: "sip://name:" is the start of an address like any other. */
const CONTACT_SCHEME_ALONE = new RegExp(`${CONTACT_SCHEME.source}(?![\\\\/])`, 'gi');
function wordHasPassword(word: string): boolean {
  const lastAt = word.lastIndexOf('@');
  // From the end of the last colon and slash on, so that no part of the word is read twice.
  return lastAt > 0 && [...word.matchAll(NAME_BEFORE_COLON)].some(({ index, 0: { length }, 1: name }) => {
    const at = index + length;
    // An IPv6 address after a user name has colons of its own: only one after it can start a port or a password.
    const bracket = name!.lastIndexOf('@[') + 1;
    const site = bracket ? /^\[[\da-f:.]*\](:?)/i.exec(word.slice(at + bracket, at + bracket + 50)) : null;
    if (site && !site[1]) return false;
    const password = at + (site ? bracket + site[0].length : name!.length + 1);
    const start = word.slice(password, password + 6);
    return lastAt >= password && !/^\d{1,5}[\\/?#]/.test(start) && !(/^[\\/]/.test(start) && isSchemeOrDrive(name!, start, word.slice(Math.max(0, index - 4), at)));
  });
}
/** `://name:`, where the name can be left out, or be an email address or an IPv6 address. It ends before the name, because the colon can be that of the next scheme. */
const NAME_BEFORE_COLON = /:[\\/]+(?=(\[[\da-f:.]*\]|[^\s\\/?#:]*):)/gi;
/** What can be before `://` in ordinary text, right after another `://`. Another word there is a user name whose password starts with slashes. */
const SCHEMES = /^(?:https?|wss?|s?ftps?|ssh|git|file|op|smtps?|imaps?|ldaps?|sips?|postgres(?:ql)?|mysql|mongodb(?:\+srv)?|rediss?)$/i;
/** True if what is before a colon and a slash is no user name: the scheme of a next address, or a drive as in `file:///c:/notes`. `before` has the end of the scheme in front, and its slashes. */
function isSchemeOrDrive(name: string, after: string, before: string): boolean {
  // After a comma or a bracket, another address or path begins.
  const [last] = /[^,;|()<>"'[\]{}=&]*$/.exec(name.slice(-20))!;
  const isNext = last.length < name.length;
  if (/^[\\/]{2}/.test(after)) return SCHEMES.test(last) || (isNext && /^[a-z][\w+.-]*$/i.test(last));
  return /^[a-z]$/i.test(last) && (isNext || /file:[\\/]+$|[\\/]{3}$/i.test(before));
}

/** These put a document's ID, which has the shape of a long secret, in the path. */
const LONG_ID_HOSTS = ['docs.google.com', 'drive.google.com'];

const isAddress = (s: string): boolean => /^https?:\/\//i.test(s) && URL.canParse(s);
type Check = (s: string) => boolean;

/** The parts of the path, what is wrong with one, and the query and fragment. */
function partsOf(link: string): { steps: string[]; checkStep: Check; tails: string[] } {
  const [, path = '', query = '', fragment = ''] = /^([^?#]*)(\?[^#]*)?(#.*)?$/.exec(link) ?? [];
  return { steps: path.split('/'), checkStep: LONG_ID_HOSTS.includes(new URL(link).host) ? hasKnownSecret : looksLikeSecret, tails: [query, fragment] };
}

/**
 * looksLikeSecret for a web address. A path of plain words reads as one long secret, so each
 * part of the path is checked on its own. The host, query and fragment are checked whole.
 */
function linkHasSecret(link: string): boolean {
  const { steps, checkStep, tails } = partsOf(link);
  const found = (check: Check, part: string) => check(part) || check(percentDecode(part));
  return steps.some((step) => found(checkStep, step)) || tails.some((tail) => found(looksLikeSecret, tail)) || hasSecretInside(link);
}

/**
 * The same for the link of a credential. The web pages of password managers put the place of an item
 * after "#/". That is a path too, so it is read as one: as a whole, a few plain words read as a secret.
 */
function itemLinkHasSecret(link: string): boolean {
  const [front, ...routes] = withoutKnownItem(link).split(/#!?(?=\/)/);
  return hasKnownSecret(link) || [front!, ...routes.map((route) => `https://route.example${route}`)].some(linkHasSecret);
}

/** The same with codes read twice, and each value of a query on its own. */
function hasSecretInside(address: string): boolean {
  const { steps, checkStep, tails } = partsOf(address);
  return hasKnownSecret(address) || steps.some((step) => valueHasSecret(step, checkStep))
    || tails.some((tail) => tail.split(/[?#&=]/).some((value) => valueHasSecret(value, looksLikeSecret)));
}

/**
 * Only a value that is an address itself is split up, because its path would read as one long secret:
 * the page to go to after a sign-in is often encoded twice. Anything else is checked whole, because a
 * key can have slashes and plus signs. One layer of codes at a time, so that those in a key inside
 * the address don't look like the address's own.
 */
function valueHasSecret(value: string, check: Check): boolean {
  const once = percentDecode(value);
  for (const form of [value, once, percentDecode(once)]) {
    if (isAddress(form)) return hasSecretInside(form);
    if (check(form)) return true;
  }
  return false;
}
