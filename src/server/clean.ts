import { CONTACTS, WEB_LINKS } from '../shared/model.ts';
import { hasPointer, withoutPointers } from '../shared/pointers.ts';

// Takes references and links to a password manager out of what leaves the app. Backups and exports both use it.

/** The fields that take a web address. The public pages of 1Password stay in them, as the field rules accept those. */
const keepsPublic = (field: string) => WEB_LINKS.includes(field) || CONTACTS.includes(field);

/** The text of a field without references and links to a password manager. `mark` gives what stands in place of each. */
export const cleanText = (field: string, text: string, mark?: () => string): string => (keepsPublic(field) && !hasPointer(text) ? text : withoutPointers(text, mark));
