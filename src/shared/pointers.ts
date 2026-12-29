import { isVaultLink } from './vault-links.ts';

// Finds links and references to items in a password manager in any text, and takes them out.

/**
 * What nobody sees in a text: control characters but for tabs and ordinary line breaks, the line and
 * paragraph separators of Unicode, the empty Braille pattern, the stand-in for an object, zero-width characters, marks of
 * direction, soft hyphens and the like, and what is no character at all. An export drops some of them, so they
 * must not break up a reference or a link here.
 */
const UNSEEN = String.raw`[\0-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u2028\u2029\u2800\ufffc\p{Cf}\p{Cs}\p{Default_Ignorable_Code_Point}\p{Noncharacter_Code_Point}]`;
const EACH_UNSEEN = new RegExp(UNSEEN, 'gu');
/** The characters of a pattern, with any that nobody sees between them. */
const spread = (...characters: string[]) => characters.join(`${UNSEEN}*`);
const SLASH = String.raw`(?:\\?/|%2f)`;
const SPREAD_SLASH = `(?:(?:${spread(String.raw`\\`, '')})?/|${spread('%', '2', 'f')})`;
/**
 * Also as it is written inside JSON or a web address, or with characters in it that nobody sees.
 * Three more characters, so that what replaces it is never longer.
 */
const REF_TO_END = new RegExp(`${spread('o', 'p', `(?::|${spread('%', '3', 'a')})`, SPREAD_SLASH, SPREAD_SLASH)}[^\\r\\n]{3,}`, 'giu');
/** Like the pattern above, it needs a slash, a percent sign or the like, which no ID can have. So an ID such as `onepassword:1` stays. */
const LINK_IN_WORD = new RegExp(String.raw`1password(?:\.|%2e)(?:com|ca|eu)(?:\.|%2e)?(?::\d+)?[/?#\\%]|onepassword(?::|%3a)${SLASH}`, 'i');

/** The pages that 1Password has for everyone. They name no item, and 1Password can be a vendor like any other. */
const PUBLIC_PAGE = /(?<![^\s(<])https:\/\/(?:(?:www|status|support)\.)?1password\.com(?=[/?#])/gi;
/** True if the text has a 1Password reference, a link to anything at 1Password but its public pages, or a link to an item in another password manager. */
export const hasPointer = (text: string): boolean => pointersIn(text.replace(PUBLIC_PAGE, '')).length > 0;

/**
 * Puts "(hidden)" in place of references and links to a password manager in free text. It hides too much rather
 * than too little. A name in a reference can have spaces, so nothing shows where a reference ends:
 * the rest of its line goes. A link has no spaces, so its whole word goes, and that is for every
 * address at 1Password and each form in vault-links.ts. The result is never longer than the text, unless `mark` gives something
 * else to put there.
 */
export function withoutPointers(text: string, mark = () => '(hidden)'): string {
  let [rest, end] = ['', 0];
  for (const [from, to] of pointersIn(text)) {
    rest += text.slice(end, from) + mark();
    end = to;
  }
  return rest + text.slice(end);
}

type Range = [from: number, to: number];
/** Where the references and links are, in order and apart from each other. Those behind one or two layers of percent codes count too. */
function pointersIn(text: string): Range[] {
  const found = findPointers(text);
  if (text.includes('%')) {
    let layer = withoutUnseen(text);
    for (let i = 0; i < 2; i++) {
      layer = decodeOnce(layer);
      const { places } = layer;
      for (const [from, to] of findPointers(layer.text)) found.push([places[from]!, places[to]!]);
    }
  }
  const apart: Range[] = [];
  for (const [from, to] of found.sort((a, b) => a[0] - b[0])) {
    const last = apart.at(-1);
    if (last && from < last[1]) last[1] = Math.max(last[1], to);
    else apart.push([from, to]);
  }
  return apart;
}
function findPointers(text: string): Range[] {
  const rangeOf = ({ index, 0: { length } }: RegExpExecArray): Range => [index, index + length];
  return [
    ...[...text.matchAll(REF_TO_END)].map(rangeOf),
    // \S leaves out these, which nobody sees either.
    ...[...text.matchAll(/[\S\ufeff\x0b\x0c\u2028\u2029]+/g)].filter(([found]) => { const word = found.replace(EACH_UNSEEN, ''); return LINK_IN_WORD.test(word) || isVaultLink(word); }).map(rangeOf),
  ];
}

/** Text that was made from another one: for each character, and for the end, where it was there. */
type Placed = { text: string; places: number[] };
/** Without what `pattern` finds, or with one character in place of each. */
function replaceEach({ text, places }: Placed, pattern: RegExp, characterFor: (found: string) => string): Placed {
  const result: Placed = { text: '', places: [] };
  const keep = (from: number, to: number) => {
    result.text += text.slice(from, to);
    for (let i = from; i < to; i++) result.places.push(places[i]!);
  };
  let end = 0;
  for (const { index, 0: found } of text.matchAll(pattern)) {
    keep(end, index);
    const character = characterFor(found);
    result.text += character;
    if (character) result.places.push(places[index]!);
    end = index + found.length;
  }
  keep(end, text.length);
  result.places.push(places[text.length]!);
  return result;
}
const withoutUnseen = (text: string): Placed => replaceEach({ text, places: Array.from({ length: text.length + 1 }, (_, i) => i) }, EACH_UNSEEN, () => '');
/** Codes for spaces and control characters stay, because a space would end a link and a line break a reference. */
const decodeOnce = (placed: Placed): Placed => replaceEach(placed, /%(?:2[1-9a-f]|[3-7][0-9a-f])/gi, (code) => String.fromCharCode(Number.parseInt(code.slice(1), 16)));
