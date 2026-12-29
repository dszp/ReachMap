/**
 * Text that XML can hold. Do this before anything looks for password manager references: dropping a character
 * afterwards could put one together again.
 */
export const xmlText = (text: string): string => text.toWellFormed().replace(/[\0-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g, '');
