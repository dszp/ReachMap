/**
 * What the database says when an insert would land on a row that is already recorded, such as
 * a version that another change took first. The triggers in migrations/0001_init.sql use this text.
 */
export const HISTORY_EXISTS = 'append-only: already recorded';
/** The same for a change whose request ID is recorded with another one. */
export const REQUEST_EXISTS = 'append-only: request already recorded';
