import { z } from 'zod';
import type { AppendResult } from '../shared/api.ts';
import { EARLIEST, NO_DATA_ITEM, countRules } from '../shared/counts.ts';
import { ENTITIES, type Entity, type FieldError, SOURCE_NAME, columns, fields, idError, isOrdinary, messageOf, parse } from '../shared/model.ts';
import { actorErrors, toText } from './record.ts';
import { invalid } from './refusal.ts';
import type { Route, RouteContext } from './routes.ts';

// Counts and observations: what a person or a source says it saw. The statements here only add
// rows to these two tables, so a pull cannot change a record. Edits are in write.ts.

const done = () => Response.json({ ok: true } satisfies AppendResult);

/** Today's date where the day starts first, UTC+14. The server doesn't know the sender's time zone, so any date that has begun somewhere is allowed. */
const latestToday = () => new Date(Date.now() + 14 * 60 * 60 * 1000).toISOString().slice(0, 10);

const countSchema = countRules(latestToday);

async function addCount({ db, body, who }: RouteContext): Promise<Response> {
  const input = parse(countSchema, body);
  if (!input.ok) return invalid(input.errors);
  const { dataItemId, count, countedOn, source, automatic } = input.value;
  const errors = actorErrors(who);
  if (who.kind === 'person' && automatic !== undefined) errors.push({ field: 'automatic', message: 'Only the agent can send this.' });
  if (errors.length) return invalid(errors);

  // A request that is sent again adds nothing. It is compared with the newest count for the same
  // date, not with every one, so that a count can be corrected and then corrected back. One batch,
  // so that both statements see the same data item.
  const [items] = await db.batch([
    db.prepare('SELECT id FROM data_item WHERE id = ? AND archived = 0').bind(dataItemId),
    db.prepare(`INSERT INTO data_count (data_item_id, count, counted_on, source, kind, actor, recorded_at)
      SELECT id, ?2, ?3, ?4, ?5, ?6, ?7 FROM data_item WHERE id = ?1 AND archived = 0 AND ?2 IS NOT (
        SELECT count FROM data_count WHERE data_item_id = ?1 AND counted_on = ?3 AND source = ?4 AND kind = ?5 ORDER BY id DESC LIMIT 1)`)
      .bind(dataItemId, count, countedOn, source, automatic ? 'source' : who.kind, who.actor, new Date().toISOString()),
  ]);
  return items!.results.length ? done() : invalid([{ field: 'dataItemId', message: NO_DATA_ITEM }]);
}

const MAX_ITEMS = 500;
/** How far ahead of the server's clock a source's clock may be. */
const CLOCK_ERROR = 5 * 60 * 1000;
const NOT_A_TIME = 'Enter a date and time with a time zone, such as 2026-01-02T03:04:05Z.';
const ITEM_COUNT = `Send 1 to ${MAX_ITEMS} items.`;
const observationsSchema = z.strictObject({
  source: SOURCE_NAME,
  // Stored in one form, because the newest is found by comparing text. A time in the future would stay the newest.
  observedAt: z.iso.datetime({ offset: true, error: NOT_A_TIME, abort: true }).transform((time) => new Date(time).toISOString())
    .refine((time) => Date.parse(time) >= Date.parse(EARLIEST), { error: `Enter a time from ${EARLIEST} on.` })
    .refine((time) => Date.parse(time) <= Date.now() + CLOCK_ERROR, { error: 'Enter a time that is not in the future.' }),
  items: z.array(z.unknown(), { error: ITEM_COUNT }).min(1, { error: ITEM_COUNT }).max(MAX_ITEMS, { error: ITEM_COUNT }),
});
const itemSchema = z.strictObject({ entity: z.enum(ENTITIES), entityId: z.string(), field: z.string(), value: z.unknown() });

type Item = { entity: Entity; entityId: string; field: string; value: string | null };
const NO_RECORD = 'There is no such record.';

/** The item as it is stored, or what is wrong with it. */
function checkItem(input: unknown): Item | string {
  const item = itemSchema.safeParse(input);
  if (!item.success || item.data.value === undefined) return 'Send entity, entityId, field and value, and nothing else.';
  const { entity, entityId, field } = item.data;
  const rules = fields[entity].shape;
  if (!columns[entity].includes(field)) return 'This record has no such field.';
  if (!Object.hasOwn(rules, field) || !isOrdinary(entity, field)) return 'This field cannot be reported.';
  if (idError(entityId)) return NO_RECORD;
  const value = rules[field]!.safeParse(item.data.value);
  if (value.success) return { entity, entityId, field, value: toText(value.data) };
  const { message, path } = value.error.issues[0]!;
  return messageOf(message, path[0]);
}

const itemError = (index: number, message: string): FieldError => ({ field: 'items', message: `Item ${index + 1}: ${message}` });

/** The positions of the items in ?1 whose record does not exist. */
const MISSING = `SELECT key FROM json_each(?1) WHERE NOT CASE value ->> '$.entity' ${
  ENTITIES.map((entity) => `WHEN '${entity}' THEN EXISTS (SELECT 1 FROM ${entity} WHERE id = value ->> '$.entityId')`).join(' ')} END`;

async function addObservations({ db, body, who }: RouteContext): Promise<Response> {
  const input = parse(observationsSchema, body);
  if (!input.ok) return invalid(input.errors);
  const { source, observedAt, items } = input.value;
  const checked = items.map(checkItem);
  const errors = checked.flatMap((item, i) => (typeof item === 'string' ? [itemError(i, item)] : []));
  if (errors.length) return invalid(errors);

  // The items are one parameter, because D1 allows 100. One batch, so both statements see the same
  // records. An item that is stored already is skipped, so a request that is sent again adds nothing.
  // Of equal items in one request only the last is stored, because the last one is the newest.
  const lastPlace = new Map(checked.map((item, i) => [JSON.stringify(item), i]));
  const list = JSON.stringify(checked.map((item, i) => ({ ...(item as Item), last: lastPlace.get(JSON.stringify(item)) === i })));
  const [missing] = await db.batch<{ key: number }>([
    db.prepare(`${MISSING} ORDER BY key`).bind(list),
    db.prepare(`INSERT INTO observation (entity, entity_id, field, source, value, observed_at, actor, recorded_at)
      SELECT item.value ->> '$.entity', item.value ->> '$.entityId', item.value ->> '$.field', ?2, item.value ->> '$.value', ?3, ?4, ?5
      FROM json_each(?1) AS item WHERE item.value ->> '$.last' AND NOT EXISTS (${MISSING}) AND NOT EXISTS (
        SELECT 1 FROM observation AS o WHERE o.entity = item.value ->> '$.entity' AND o.entity_id = item.value ->> '$.entityId'
          AND o.field = item.value ->> '$.field' AND o.source = ?2 AND o.observed_at = ?3 AND o.value IS item.value ->> '$.value')
      ORDER BY item.key`)
      .bind(list, source, observedAt, who.actor, new Date().toISOString()),
  ]);
  return missing!.results.length ? invalid(missing!.results.map(({ key }) => itemError(key, NO_RECORD))) : done();
}

export const appendRoutes: Route[] = [
  { method: 'POST', pattern: '/api/counts', needs: 'edit', handle: addCount },
  { method: 'POST', pattern: '/api/observations', needs: 'send-readings', handle: addObservations },
];
