import { isItemId, isSecretRef } from './onepassword.ts';

// Not \b, which sees no boundary between an underscore and a letter, as in KEY_<token>.
const KNOWN = new RegExp([
  String.raw`-----BEGIN`,
  String.raw`eyJ[\w-]{20,}`, // JWT
  String.raw`(?<![A-Za-z0-9])(?:sk|gh[opusr]|github_pat|xox[a-z])[-_][\w-]{16,}`, // API keys, GitHub, Slack
  String.raw`(?<![A-Za-z0-9])(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])`, // AWS
  String.raw`[\w.~-]{3}\dQ~[\w.~-]{31,34}`, // Entra client secret
].join('|'));
const LONG = /[A-Za-z0-9+/]{40,}/; // unbroken base64 or hex; a path of plain words also matches

/** True if any part of the text has the shape of a password, key or token. */
export function looksLikeSecret(s: string): boolean {
  return hasKnownSecret(s) || LONG.test(withoutReferenceIds(s));
}

/** Only the patterns that identify a kind of secret. */
export function hasKnownSecret(s: string): boolean {
  return KNOWN.test(s);
}

/**
 * Blanks the item and vault IDs in 1Password references, which otherwise read as one long secret.
 * Everything else stays, slashes included, because a secret can contain slashes and still fit
 * the shape of a reference. The cost: a reference made of long unbroken names looks like a secret.
 */
function withoutReferenceIds(s: string): string {
  return s
    .replace(/op:\/\/\S+/g, (word) => {
      const end = lengthWithoutPunctuation(word);
      return blankIds(word.slice(0, end)) + word.slice(end);
    })
    // Then references with spaces. The words after one count as part of its last name.
    .replace(/op:\/\/[\w .-]+(?:\/[\w .-]+)+/g, blankIds);
}

function blankIds(ref: string): string {
  if (!isSecretRef(ref.trimEnd())) return ref;
  return `op: ${ref.slice('op://'.length).split('/').map((part) => (isItemId(part) ? ' ' : part)).join('/')}`;
}

/** A loop, because a pattern for "punctuation, then the end" takes quadratic time. */
function lengthWithoutPunctuation(s: string): number {
  let end = s.length;
  while (end > 0 && '.,;:!?\'"`)]}>*'.includes(s[end - 1]!)) end--;
  return end;
}
