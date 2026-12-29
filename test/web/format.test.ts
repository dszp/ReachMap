import { describe as group, expect, test } from 'vitest';
import { fields } from '../../src/shared/model.ts';
import { ACCESS_LEVELS, ENTITIES } from '../../src/shared/values.ts';
import { ACCESS_LABELS, ACTION_LABELS, countOf, describe, formatDate, formatDay, formatMoment } from '../../src/shared/format.ts';

group('a value', () => {
  test.each<[string, string, string | number | string[] | null, string]>([
    ['nothing recorded', 'owner', null, 'Not recorded'], ['nothing recorded in a list', 'dataTypes', null, 'Not recorded'],
    ['empty text', 'owner', '', 'Recorded as empty'], ['only spaces', 'owner', '  ', 'Recorded as empty'],
    ['an empty list', 'dataTypes', [], 'None'], ['a list', 'dataTypes', ['tickets', 'contacts'], 'tickets, contacts'],
    ['zero', 'priority', 0, '0 (no priority)'], ['zero in history', 'priority', '0', '0 (no priority)'], ['the highest priority', 'priority', 1, '1 (highest)'],
    ['the word unknown', 'owner', 'unknown', 'unknown'], ['the word none', 'owner', 'none', 'none'],
    ['unknown rights', 'accessLevel', 'unknown', 'Rights not confirmed'], ['an unknown status', 'status', 'unknown', 'Unknown'],
    ['a level that does not exist', 'accessLevel', 'toString', 'toString'], ['a date', 'lastUsed', '2025-12-31', '31 Dec 2025'], ['words in place of a date', 'lastUsed', 'no record', 'No record'],
    ['no use', 'lastUsed', 'none recorded', 'None recorded'], ['an unknown last use', 'lastUsed', 'unknown', 'Unknown'],
    ['a connected vendor', 'status', 'connected', 'Connected'], ['a disconnected vendor', 'status', 'disconnected', 'Disconnected'],
    ['a vendor status', 'status', 'paid', 'Paid'], ['a vendor status in other words', 'status', 'paid until May', 'paid until May'],
    ['a confidence', 'confidence', 'high', 'High'], ['a confidence in other words', 'confidence', 'high, see notes', 'high, see notes'], ['the same word elsewhere', 'owner', 'high', 'high'],
    ['a name like a date', 'name', '2026-01-02', '2026-01-02'], ['an ID like a date', 'id', '2026-01-02', '2026-01-02'], ['notes like a date', 'notes', '2026-01-02', '2026-01-02'],
  ])('%s', (_, field, value, text) => expect(describe(field, value)).toBe(text));

  test.each(ENTITIES)('every date field of %s is written as a date, and no other field but lastUsed', (entity) => {
    for (const [field, schema] of Object.entries(fields[entity].shape)) {
      const accepts = (value: string) => schema.safeParse(value).success;
      const isDate = field === 'lastUsed' || (accepts('2026-01-02') && !accepts('some-words'));
      expect(describe(field, '2026-01-02'), field).toBe(isDate ? '2 Jan 2026' : '2026-01-02');
    }
  });
  test('every access level has its own words', () => expect(new Set(ACCESS_LEVELS.map((level) => ACCESS_LABELS[level])).size).toBe(ACCESS_LEVELS.length));
});

test('the words of history are with the other labels', () => expect(ACTION_LABELS).toEqual({ create: 'Added', edit: 'Changed', archive: 'Archived', restore: 'Restored' }));
test('dates and moments', () => {
  expect(formatDate('2026-01-02'), 'date').toBe('2 Jan 2026');
  expect(formatDate('2026-13-02'), 'no such month').toBe('2026-13-02');
  // vitest.config.ts puts the reader in New York.
  expect(formatMoment('2026-01-03T03:05:06.000Z'), 'the day before, there').toBe('2 Jan 2026, 22:05 EST');
  expect(formatMoment('2026-07-03T04:05:06.000Z'), 'in summer, just after midnight').toBe('3 Jul 2026, 00:05 EDT');
  expect(formatDay('2026-01-03T03:05:06.000Z'), 'its day alone').toBe('2 Jan 2026');
});
test('numbers and nouns agree', () => expect([0, 1, 2, 1350].map((n) => countOf(n, 'vendor'))).toEqual(['0 vendors', '1 vendor', '2 vendors', '1,350 vendors']));
