import { z } from 'zod';
import type { CountRequest } from './api.ts';
import { BAD_DATE, SOURCE_NAME, idError, isDate } from './model.ts';

/** Before this, a date is a mistake. It also keeps every time in the form that compares as text. */
export const EARLIEST = '2000-01-01';
export const NO_DATA_ITEM = 'Choose a kind of data that exists and is not archived.';
const NOT_A_COUNT = 'Enter a whole number from 0 up.';

/** The rules of a count. `latest` gives the last date that is allowed: today, where the one who asks is. */
export const countRules = (latest: () => string) => z.strictObject({
  dataItemId: z.string({ error: NO_DATA_ITEM }).refine((id) => !idError(id), { error: NO_DATA_ITEM }),
  count: z.int({ error: NOT_A_COUNT }).min(0, { error: NOT_A_COUNT }),
  countedOn: z.string({ error: BAD_DATE }).refine(isDate, { error: BAD_DATE, abort: true })
    .refine((date) => date >= EARLIEST, { error: `Enter a date from ${EARLIEST} on.` })
    .refine((date) => date <= latest(), { error: 'Enter a date that is not in the future.' }),
  source: SOURCE_NAME,
  automatic: z.boolean({ error: 'Send true or false.' }).optional(),
}) satisfies z.ZodType<CountRequest>;
