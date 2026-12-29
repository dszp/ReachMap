import { z } from 'zod';
import type { ChangeRequest, ChangeResult, Who } from '../shared/api.ts';
import { HISTORY_EXISTS, REQUEST_EXISTS } from '../shared/history.ts';
import { snake } from '../shared/inventory.ts';
import { NOT_A_UUID, isUuid } from '../shared/uuid.ts';
import { NOUNS } from '../shared/values.ts';
import {
  ENTITIES, type Entity, type FieldError, HIDDEN, NO_REASON, REASON, columns, defaultOf, fields, idError, isOrdinary, parse, parseAdded, parsePatch, recordErrors,
} from '../shared/model.ts';
import { plain } from '../shared/search.ts';
import type { Database, Statement } from './database.ts';
import { recordAccess, select, toRows } from './read.ts';
import { actorErrors, toText } from './record.ts';
import { invalid } from './refusal.ts';
import type { Route, RouteContext } from './routes.ts';

// Every change to a record. A record and its history are written in one batch, which D1 runs as
// one transaction: all of it is stored or none. Names of tables and columns come from the lists in
// model.ts and below; everything else is a bound parameter.

type Values = Record<string, unknown>;
type Parent = Entity | 'org';

/** The fields of each entity that name another record. A test compares this with the foreign keys. */
export const PARENTS: { [E in Entity]: Record<string, Parent> } = {
  vendor: {},
  vendor_use: { orgId: 'org', vendorId: 'vendor' },
  system: { vendorId: 'vendor' },
  connection: { orgId: 'org', vendorId: 'vendor', fromVendorId: 'vendor', fromSystemId: 'system', toVendorId: 'vendor', toSystemId: 'system' },
  data_item: { orgId: 'org', vendorId: 'vendor', systemId: 'system' },
  credential: { vendorUseId: 'vendor_use', connectionId: 'connection' },
};
const nounOf = (entity: Entity, n: number) => (n === 1 ? NOUNS[entity] : entity === 'data_item' ? 'kinds of data' : `${NOUNS[entity]}s`);

/**
 * A condition on other records. `broken` is SQL that gives 0 if it holds. It is checked twice:
 * before the write, for the message, and inside the write, because another request can come between.
 */
interface Rule { broken: string; values: unknown[]; field: string; message: (n: number) => string }

/** Each parent that the values name must exist, and must not be archived. */
const parentRules = (entity: Entity, values: Values): Rule[] => Object.entries(PARENTS[entity])
  .filter(([field]) => values[field] != null)
  .map(([field, parent]) => ({
    broken: `(SELECT count(*) = 0 FROM ${parent} WHERE id = ?${parent === 'org' ? '' : ' AND archived = 0'})`,
    values: [values[field]],
    field,
    message: () => (parent === 'org' ? 'Choose an organization that exists.' : `Choose a ${NOUNS[parent]} that exists and is not archived.`),
  }));

/** The same for a record that is restored, where nobody chooses the parents. One message for each kind of parent. */
const restoreRules = (entity: Entity, record: Values): Rule[] => [...Map.groupBy(
  Object.entries(PARENTS[entity]).filter(([field, parent]) => parent !== 'org' && record[field] != null), ([, parent]) => parent as Entity,
)].map(([parent, named]) => ({
  broken: `(SELECT count(*) FROM ${parent} WHERE archived = 1 AND id IN (${named.map(() => '?').join(', ')}))`,
  values: named.map(([field]) => record[field]),
  field: 'archived',
  message: (n) => `First restore the ${n === 1 ? '' : `${n} `}${nounOf(parent, n)} that this refers to.`,
}));

/** Nothing that is not archived may refer to a record that is. */
const childRules = (entity: Entity, id: string): Rule[] => ENTITIES.flatMap((child) => {
  const named = Object.entries(PARENTS[child]).filter(([, parent]) => parent === entity).map(([field]) => `${snake(field)} = ?`);
  return named.length ? [{
    broken: `(SELECT count(*) FROM ${child} WHERE archived = 0 AND (${named.join(' OR ')}))`,
    values: named.map(() => id),
    field: 'archived',
    message: (n) => `First archive the ${n} ${nounOf(child, n)} that ${n === 1 ? 'refers' : 'refer'} to this.`,
  }] : [];
});

/** The names that the database keeps unique. */
const uniqueRules = (entity: Entity, id: string, values: Values): Rule[] => ((entity === 'vendor' || entity === 'system') && 'name' in values ? [{
  broken: `(SELECT count(*) FROM ${entity} WHERE name = ? AND id <> ?)`,
  values: [values.name, id],
  field: 'name',
  message: () => `Another ${entity} has this name. It may be archived.`,
}] : []);

/** The ID of a vendor use says what it is for, so a second one for the same pair cannot get another ID. */
const useRules = (entity: Entity, id: string): Rule[] => (entity === 'vendor_use' ? [{
  broken: '(SELECT count(*) FROM vendor_use WHERE id = ?)',
  values: [id],
  field: 'vendorId',
  message: () => 'This organization already has a record for this vendor. If it is archived, restore it.',
}] : []);

async function brokenRules(db: Database, rules: Rule[]): Promise<FieldError[]> {
  if (!rules.length) return [];
  const row = await db.prepare(`SELECT ${rules.map((rule, i) => `${rule.broken} AS r${i}`).join(', ')}`).bind(...rules.flatMap((rule) => rule.values)).first<Record<string, number>>();
  return rules.flatMap(({ field, message }, i) => (row![`r${i}`] ? [{ field, message: message(row![`r${i}`]!) }] : []));
}

type Action = 'create' | 'edit' | 'archive' | 'restore';
type Difference = { field: string; old: unknown; new: unknown };
/** Who made the change, when and why. Only the reason and the request ID come from the request. */
type Stamp = { who: Who; at: string; reason: string | null; requestId: string | null };
type Change = { entity: Entity; id: string; version: number; action: Action; rules: Rule[]; stamp: Stamp; differences: Difference[] };

/** What the database says when RULE_BROKEN below stops a write. */
const RULE_BROKEN = 'NOT NULL constraint failed: change_set.action';

/**
 * Writes the history of a change, then the change. The history comes first because it is the lock:
 * the second of two changes to the same version fails with HISTORY_EXISTS. If a rule is broken, the
 * action is NULL, which the table refuses. A request ID that is recorded already fails too. Each time
 * the whole batch is undone. Returns which of them happened, and throws anything else.
 */
async function write(db: Database, { entity, id, version, action, rules, stamp, differences }: Change, statement: Statement): Promise<'written' | 'taken' | 'request-taken' | 'rule-broken'> {
  const conditions = rules.map((rule) => `${rule.broken} = 0`).join(' AND ') || '1';
  const hide = (field: string, value: unknown) => (value === null || isOrdinary(entity, field) ? toText(value) : HIDDEN);
  try {
    await db.batch([
      db.prepare(`INSERT INTO change_set (entity, entity_id, version, action, actor, kind, reason, at, request_id)
        SELECT ?, ?, ?, CASE WHEN ${conditions} THEN ? END, ?, ?, ?, ?, ?`)
        .bind(entity, id, version, ...rules.flatMap((rule) => rule.values), action, stamp.who.actor, stamp.who.kind, stamp.reason, stamp.at, stamp.requestId),
      statement,
      // The fields are one parameter, because D1 allows 100.
      db.prepare(`INSERT INTO change_field (entity, entity_id, version, field, old, new)
        SELECT ?, ?, ?, value ->> '$.field', value ->> '$.old', value ->> '$.new' FROM json_each(?)`)
        .bind(entity, id, version, JSON.stringify(differences.map((d) => ({ field: d.field, old: hide(d.field, d.old), new: hide(d.field, d.new) })))),
    ]);
    return 'written';
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    if (message.includes(HISTORY_EXISTS)) return 'taken';
    if (message.includes(REQUEST_EXISTS)) return 'request-taken';
    if (message.includes(RULE_BROKEN)) return 'rule-broken';
    throw error;
  }
}

/** A rule that is broken only during the write is checked again, for its message. More than a few times in a row is not a coincidence. */
const ATTEMPTS = 5;

/** A value as its column holds it. */
const toColumn = (value: unknown) => (Array.isArray(value) ? JSON.stringify(value) : value);

const ALPHABET = 'abcdefghijkmnpqrstuvwxyz23456789'; // 32, so every byte gives each one equally often
const randomPart = () => [...crypto.getRandomValues(new Uint8Array(6))].map((byte) => ALPHABET[byte % ALPHABET.length]).join('');

/** A readable ID. It can appear anywhere, so a credential's comes from what it belongs to and not from its title, which is sensitive. */
function newId(entity: Entity, values: Values): string {
  if (entity === 'vendor_use') return `${values.orgId}:${values.vendorId}`;
  const random = randomPart();
  const words = plain(String(entity === 'data_item' ? values.dataType : values.name))
    .replace(/[^a-z0-9]+/g, '-').slice(0, 60).replace(/^-|-$/g, '');
  const id = entity === 'credential' ? `${values.vendorUseId ?? values.connectionId}:${random}` : `${words}-${random}`;
  // Hyphens can give a harmless name the shape of a key, such as one that starts with "SK".
  return words && !idError(id) ? id : `${entity}-${random}`;
}

async function create(db: Database, entity: Entity, patch: Values, stamp: Stamp): Promise<ChangeResult> {
  const input = parseAdded(entity, patch);
  if (!input.ok) return refused(input.errors);
  // The database would fill these in too, but then the history of the new record would not have them.
  const defaults = Object.keys(fields[entity].shape).map((field) => [field, defaultOf(field)] as const).filter(([, value]) => value !== null);
  const value: Values = { ...Object.fromEntries(defaults), ...input.value };
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const id = newId(entity, value);
    const rules = [...parentRules(entity, value), ...uniqueRules(entity, id, value), ...useRules(entity, id)];
    const errors = await brokenRules(db, rules);
    if (errors.length) return refused(errors);
    const row = Object.entries({ id, ...value });
    const insert = db.prepare(`INSERT INTO ${entity} (${row.map(([field]) => snake(field)).join(', ')}) VALUES (${row.map(() => '?').join(', ')})`)
      .bind(...row.map(([, v]) => toColumn(v)));
    const differences = Object.entries(value).filter(([, v]) => v !== null).map(([field, v]) => ({ field, old: null, new: v }));
    const result = await write(db, { entity, id, version: 1, action: 'create', rules, stamp, differences }, insert);
    if (result === 'written') return { ok: true, id, version: 1 };
    if (result === 'request-taken') return REQUEST_TAKEN;
    // If the record's ID is taken, the next attempt has another one.
  }
  throw new Error('Every attempt to create the record failed');
}

const ARCHIVE_ALONE = 'Archive or restore a record on its own, without other changes.';

/** The new values, as they are stored. */
function checkPatch(entity: Entity, patch: Values): ReturnType<typeof parsePatch> {
  if (!Object.hasOwn(patch, 'archived')) return parsePatch(entity, patch);
  const message = Object.keys(patch).length > 1 ? ARCHIVE_ALONE : typeof patch.archived !== 'boolean' ? 'Send true to archive or false to restore.' : undefined;
  return message ? { ok: false, errors: [{ field: 'archived', message }] } : { ok: true, value: { archived: patch.archived ? 1 : 0 } };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

async function edit(db: Database, entity: Entity, id: string, version: number, patch: Values, stamp: Stamp): Promise<ChangeResult> {
  const input = checkPatch(entity, patch);
  if (!input.ok) return refused(input.errors);
  if (idError(id)) return { ok: false, error: 'not-found' };

  const read = async () => toRows<Values & { version: number }>(await db.prepare(`${select(columns[entity], entity)} WHERE id = ?`).bind(id).run())[0];
  // The import keeps text as it was, with spaces around it or empty, and the field rules change both.
  // So a value that is sent back as it was read is compared before the rules too.
  const isStored = (record: Values, field: string) => same(input.value[field], record[field]) || same(patch[field], record[field]);
  const sent = Object.keys(input.value);
  const sensitive = sent.filter((field) => !isOrdinary(entity, field));
  // Lists every sensitive field that was sent. Leaving out those that are equal would confirm a guess.
  const conflict = (record: Values & { version: number }): ChangeResult => ({
    ok: false, error: 'conflict', version: record.version,
    changed: sent.filter((field) => sensitive.includes(field) || !isStored(record, field)).map((field) => ({
      field, theirs: sensitive.includes(field) ? HIDDEN : field === 'archived' ? record[field] === 1 : record[field],
    })),
  });
  // A sensitive value that is equal is not in the history of the change, so the answer or the
  // history confirms a right guess. That is a way of reading it, and is recorded like one.
  const recordMatches = async (record: Values) => {
    if (sensitive.some((field) => isStored(record, field))) await recordAccess(db, stamp.who, entity, id);
  };

  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const record = await read();
    if (!record) return { ok: false, error: 'not-found' };
    if (record.version !== version) return conflict(record);
    const differences = sent.filter((field) => !isStored(record, field)).map((field) => ({ field, old: record[field], new: input.value[field] }));
    if (!differences.length) {
      await recordMatches(record);
      return { ok: true, id, version };
    }

    const changes = Object.fromEntries(differences.map((d) => [d.field, d.new]));
    const problems = recordErrors(entity, { ...record, ...changes });
    if (problems.length) return refused(problems);
    const action = !('archived' in changes) ? 'edit' : changes.archived ? 'archive' : 'restore';
    const rules = action === 'archive' ? childRules(entity, id)
      : action === 'restore' ? restoreRules(entity, record)
        : [...parentRules(entity, changes), ...uniqueRules(entity, id, changes)];
    const errors = await brokenRules(db, rules);
    if (errors.length) return refused(errors);

    await recordMatches(record);
    const update = db.prepare(`UPDATE ${entity} SET ${differences.map((d) => `${snake(d.field)} = ?`).join(', ')}, version = version + 1 WHERE id = ? AND version = ?`)
      .bind(...differences.map((d) => toColumn(d.new)), id, version);
    const result = await write(db, { entity, id, version: version + 1, action, rules, stamp, differences: action === 'edit' ? differences : [] }, update);
    if (result === 'written') return { ok: true, id, version: version + 1 };
    if (result === 'taken') return conflict((await read())!);
    if (result === 'request-taken') return REQUEST_TAKEN;
  }
  throw new Error('Every attempt to change the record failed');
}

const refused = (errors: FieldError[]): ChangeResult => ({ ok: false, error: 'invalid', errors });
/** Doesn't say whose it is, or that someone used it. */
const REQUEST_TAKEN = refused([{ field: 'requestId', message: 'This request ID cannot be used. Send a new one.' }]);

/**
 * The answer to a request whose change is stored already, or undefined. It never looks at what the
 * request would change: an answer that depended on that would confirm a guess at a sensitive value.
 */
async function answerOf(db: Database, { who, requestId }: Stamp): Promise<ChangeResult | undefined> {
  if (requestId === null) return undefined;
  const found = await db.prepare('SELECT entity_id AS id, version, actor = ? AND kind = ? AS isTheirs FROM change_set WHERE request_id = ?')
    .bind(who.actor, who.kind, requestId).first<{ id: string; version: number; isTheirs: 0 | 1 }>();
  return found ? (found.isTheirs ? { ok: true, id: found.id, version: found.version } : REQUEST_TAKEN) : undefined;
}

const BAD_VERSION = 'Send the version that you edited, or null for a new record.';
const requestSchema = z.strictObject({
  entity: z.enum(ENTITIES, { error: `Choose one of: ${ENTITIES.join(', ')}.` }),
  id: z.string({ error: 'Send the ID, or null for a new record.' }).nullable(),
  version: z.int({ error: BAD_VERSION }).min(1, { error: BAD_VERSION }).nullable(),
  // Not z.record, which can drop a key. Every key is checked later, against the entity's fields.
  patch: z.custom<Values>((v) => typeof v === 'object' && v !== null && !Array.isArray(v), { error: 'Send an object with named fields.' }),
  reason: REASON,
  requestId: z.string({ error: NOT_A_UUID }).refine(isUuid, { error: NOT_A_UUID }).transform((id) => id.toLowerCase()).optional(),
}) satisfies z.ZodType<ChangeRequest>;

async function change({ db, body, who }: RouteContext): Promise<Response> {
  const input = parse(requestSchema, body);
  if (!input.ok) return invalid(input.errors);
  const { entity, id, version, patch, reason, requestId } = input.value;
  const errors = actorErrors(who);
  if ((id === null) !== (version === null)) errors.push({ field: 'version', message: BAD_VERSION });
  if (who.kind === 'agent' && !reason) errors.push({ field: 'reason', message: NO_REASON });
  if (errors.length) return invalid(errors);

  const stamp = { who, at: new Date().toISOString(), reason: reason ?? null, requestId: requestId ?? null };
  const send = async () => {
    const result = id === null || version === null ? await create(db, entity, patch, stamp) : await edit(db, entity, id, version, patch, stamp);
    // Another copy of this request can be stored since the first look, and is then what is in the way,
    // whichever check stopped this one: the version, a name that is taken or the request ID.
    return result.ok ? result : await answerOf(db, stamp) ?? result;
  };
  const result = await answerOf(db, stamp) ?? await send();
  return Response.json(result, { status: result.ok ? 200 : STATUS[result.error] });
}
const STATUS = { invalid: 400, 'not-found': 404, conflict: 409 };

export const changeRoute: Route = { method: 'POST', pattern: '/api/changes', needs: 'edit', handle: change };
