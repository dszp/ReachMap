import { readings } from './percent.ts';

// The addresses that password managers other than 1Password use for their items, and for shared copies.
// Only forms that name an item are here. Their public sites stay ordinary addresses, because the maker
// of a password manager can be a vendor like any other. A server with a name of its own is known only
// by the form of its paths, so a form that isn't here is not recognized in text.

const START = String.raw`(?<![a-z0-9-])`;
/** A browser drops a port that is empty, so a colon alone hides nothing. */
const PORT = String.raw`\.?(?::\d*)?`;
const KEEPER = String.raw`keepersecurity\.(?:com\.au|com|eu|us|ca|jp)${PORT}/+vault`;

/** Links to a copy that opens for anyone who has them. The key is often in the link itself. */
const SHARED = new RegExp([
  String.raw`${START}send\.bitwarden\.com${PORT}/\S`,
  String.raw`#/send/[\w-]+/[\w-]{10}`, // Bitwarden, also on a server of your own
  String.raw`${START}vault\.bitwarden\.(?:com|eu)${PORT}/+#/[\w-]{20,64}/[\w-]{20}`,
  String.raw`${START}${KEEPER}/share(?![\w-])`,
  String.raw`${START}pass\.proton\.me${PORT}/s/\S`,
  String.raw`${START}share\.dashlane\.com${PORT}/\S`,
  String.raw`${START}onetimesecret\.com${PORT}/secret/\S`,
  String.raw`${START}pwpush\.[a-z0-9.-]{2,100}(?::\d*)?/(?:[a-z]{2}(?:-[a-z]{2})?/)?[pfr]/\S`,
].join('|'), 'i');

/** Links to an item, or to a page of the vault itself. */
const ITEM = new RegExp([
  String.raw`${START}(?:${[
    String.raw`vault\.bitwarden\.(?:com|eu)`, String.raw`pass\.proton\.me`, String.raw`app\.dashlane\.com`, String.raw`app\.nordpass\.com`,
    String.raw`vault\.zoho\.(?:com\.au|com|eu|in|jp)`, String.raw`online\.roboform\.com`, String.raw`cloud\.passbolt\.com`, String.raw`secretservercloud\.(?:com\.au|com|eu|ca)`,
  ].join('|')})${PORT}[/?#\\]+[^\s/?#\\]`,
  String.raw`${START}${KEEPER}(?![\w-])`,
  String.raw`${START}lastpass\.(?:com|eu)${PORT}/+vault(?![\w-])`,
  String.raw`/app/passwords/view/[0-9a-f]{8}-`, // Passbolt, on any server
].join('|'), 'i');
/** Bitwarden on any server: `#/vault?itemId=`, also for an organization. */
const isBitwardenItem = (word: string): boolean => /#\/[^#?\s]*vault\?/i.test(word) && /[?&](?:itemid|cipherid)=[0-9a-f]{8}-/i.test(word);

/** As it is written inside JSON, too. */
const withPlainSlashes = (s: string): string => s.replaceAll('\\/', '/');

/** For one word without spaces. */
export function isVaultLink(word: string): boolean {
  const plain = withPlainSlashes(word);
  return SHARED.test(plain) || ITEM.test(plain) || isBitwardenItem(plain);
}

/** True if the text has a share link of a known form, also behind one or two layers of percent codes. */
export const hasOtherShareLink = (s: string): boolean => readings(s).some((text) => SHARED.test(withPlainSlashes(text)));

/** A part of the site name or of the path that says "share", with something after it. At the end, it is the name of a folder: a share link has its code there. Too common a word for text. */
const SAYS_SHARE = /[/.#](?:share|send|share-?link|secure-?link|one-?time)(?=[/.?#]+[^\s/.?#])/i;
/** An item at pass.proton.me: its address says "share", and its two IDs have the shape of a secret. The names come from the routes of that web app. */
const PROTON_ITEM = /^https:\/\/pass\.proton\.me\/(?:u\/\d+\/)?(?:share|shared-with-me|shared-by-me)\/[\w-]{1,100}={0,2}\/item\/[\w-]{1,100}={0,2}(?=[/?#]|$)/i;
/** The address without the part that is known to be harmless, for the checks that would misread it. */
export const withoutKnownItem = (address: string): string => address.replace(PROTON_ITEM, 'https://pass.proton.me/item');

/** True if an address looks like a share link of a product that isn't in the list. */
export const saysShare = (address: string): boolean => readings(withoutKnownItem(address)).some((text) => SAYS_SHARE.test(text));
