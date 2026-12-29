import type { Who } from '../shared/api.ts';
import { type FieldError, textError } from '../shared/model.ts';

// What every write that is kept in a backup needs. Nothing here uses the database.

/** A value as history and observations keep it. A list is written as textList reads it. */
export const toText = (value: unknown): string | null =>
  value === null ? null : Array.isArray(value) ? JSON.stringify(value) : String(value);

const MAX_ACTOR = 320;
/** The actor is stored with every write. A backup refuses text with the shape of a key, so an email like that cannot be recorded. */
export const actorErrors = ({ actor }: Who): FieldError[] => (actor.length > MAX_ACTOR || textError(actor)
  ? [{ field: '', message: 'Your sign-in email is too long or looks like a key, so it cannot be recorded. Use another account.' }] : []);
