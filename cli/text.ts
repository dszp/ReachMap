import { type Entity, HIDDEN, readableInHistory } from '../src/shared/model.ts';

// Everything that is printed. Names and notes come from vendors and other people, so they are data:
// they must not move the cursor, change the direction of the text, or look like a line of the tool.

/** Characters that a terminal acts on or doesn't show: controls, direction marks, line separators and other format characters. */
const UNSEEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Co}\p{Cs}]/gu;
const escape = (character: string) => Array.from({ length: character.length }, (_, i) => `\\u${character.charCodeAt(i).toString(16).padStart(4, '0')}`).join('');

/** JSON that is safe to print and still gives the exact value when it is parsed. The only raw line breaks are those that `indent` adds. */
export const json = (value: unknown, indent?: number): string => withoutUnseen(JSON.stringify(value, null, indent));

/** Escapes everything but line breaks. */
export const withoutUnseen = (text: string): string => text.replace(UNSEEN, (c) => (c === '\n' ? c : escape(c)));

/** A message from the server, on one line. */
export const oneLine = (text: string): string => text.replace(UNSEEN, escape);

/** An ID, a field name or a time as it is, or in quotes if it is not one word. */
export const word = (text: string): string => (/^[\w.:+-]+$/.test(text) ? text : json(text));

/** Text is always in quotes, so it can't be taken for "(not recorded)" or "(hidden)". */
export const shown = (value: unknown): string => (value === null || value === undefined ? '(not recorded)' : json(value));

/** The same for a field that may be sensitive, or that only history still has. */
export const shownField = (entity: Entity, field: string, value: unknown): string => (readableInHistory(entity).includes(field) ? shown(value) : HIDDEN);
