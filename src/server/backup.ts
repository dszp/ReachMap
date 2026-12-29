import { z } from 'zod';
import type { BackupRequest } from '../shared/api.ts';
import { type Backup, POINTERS, backupQueries, backupSize, isIdColumn, textList, toBackup } from '../shared/inventory.ts';
import { ENTITIES, type Entity, HIDDEN, LISTS, WEB_LINKS, fields, isOrdinary, readableInHistory } from '../shared/model.ts';
import { withoutPointers } from '../shared/pointers.ts';
import { cleanText } from './clean.ts';
import { withinLimit } from './limit.ts';
import { problem } from './refusal.ts';
import type { Route, RouteContext } from './routes.ts';

/**
 * Bytes of stored text. D1 allows 50 MB for one query, but the Worker has 128 MB of memory for the
 * rows, the objects made from them and the finished answer together.
 */
export const MAX_BACKUP = 10_000_000;

const INCOMPLETE = 'Password manager links and references, credential titles, purposes and rotation dates, and credential locations are left out. Notes, reasons and other text are kept as written apart from those links and references, so they can still name a credential. A link or reference that is broken over two lines may keep its second part, and a link of a form that the app does not recognize stays.';

type Values = Record<string, unknown>;

/** Null where the field allows it. A credential must have a title and a purpose, or the backup could not be restored. */
const blank = (entity: Entity, field: string) => (fields[entity].shape[field]?.safeParse(null).success ? null : HIDDEN);

/** Texts that must differ from each other, without references and links. One that would equal another gets a number. */
function cleanNames(names: string[]): string[] {
  const taken = new Set(names);
  return names.map((name) => {
    let text = withoutPointers(name);
    if (text === name) return name;
    for (let n = 2; taken.has(text); n++) text = `${HIDDEN} ${n}`;
    taken.add(text);
    return text;
  });
}

/** A JSON value without references and links in any text, the names of keys included. */
function clean<T>(value: T): T;
function clean(value: unknown): unknown {
  if (typeof value === 'string') return withoutPointers(value);
  if (Array.isArray(value)) return value.map((entry) => clean(entry));
  if (typeof value !== 'object' || value === null) return value;
  const values = Object.values(value);
  return Object.fromEntries(cleanNames(Object.keys(value)).map((key, i) => [key, clean(values[i])]));
}

/** The same for a record. Its IDs stay as they are: a record must keep its name, and the others must still find it. */
const cleanRecord = <T extends object>(record: T): T =>
  Object.fromEntries(Object.entries(record).map(([column, value]) => [column, isIdColumn(column) ? value : clean(value)])) as T;

/** A value that history or an observation holds as text. A list there is JSON, and must stay JSON. */
function cleanRecorded(entity: Entity, field: string, value: string | null): string | null {
  if (value === null) return null;
  if (!readableInHistory(entity).includes(field)) return HIDDEN;
  if (isIdColumn(field)) return value;
  const list = LISTS.includes(field) ? textList(value) : undefined;
  return list ? JSON.stringify(list.map((entry) => cleanText(field, entry))) : cleanText(field, value);
}

function cleanRows(entity: Entity, rows: Values[]): Values[] {
  const names = entity === 'vendor' || entity === 'system' ? cleanNames(rows.map((row) => row.name as string)) : undefined; // unique in the database
  return rows.map((row, i) => Object.fromEntries(Object.entries(row).map(([field, value]) => {
    if (names && field === 'name') return [field, names[i]];
    // A list has room for nothing in place of a link, so the entry goes.
    if (WEB_LINKS.includes(field) && Array.isArray(value)) return [field, value.filter((entry) => cleanText(field, entry) === entry)];
    const text = isIdColumn(field) ? value : typeof value === 'string' ? cleanText(field, value) : clean(value);
    return [field, !isOrdinary(entity, field) || (POINTERS.includes(field) && text !== value) ? blank(entity, field) : text];
  })));
}

/**
 * The same backup without any value that only /api/sensitive returns, and without the password manager
 * references and links that someone typed into other text. A column in neither class counts as sensitive.
 */
function withoutSensitive({ format, orgs, rows, counts, observations, changes, importRuns }: Backup): Backup {
  return {
    format,
    incomplete: INCOMPLETE,
    orgs: orgs.map(cleanRecord),
    rows: Object.fromEntries(ENTITIES.map((entity) => [entity, cleanRows(entity, rows[entity] as Values[])])) as unknown as Backup['rows'],
    counts: counts.map(cleanRecord),
    observations: observations.map((o) => ({ ...cleanRecord(o), value: cleanRecorded(o.entity, o.field, o.value) })),
    changes: changes.map((c) => ({
      ...cleanRecord(c), fields: c.fields.map((f) => ({ field: f.field, old: cleanRecorded(c.entity, f.field, f.old), new: cleanRecorded(c.entity, f.field, f.new) })),
    })),
    importRuns: importRuns.map(cleanRecord),
  };
}

const schema = z.strictObject({ withCredentials: z.boolean() }) satisfies z.ZodType<BackupRequest>;

async function makeBackup({ db, body, who }: RouteContext): Promise<Response> {
  const input = schema.safeParse(body);
  if (!input.success) return problem(400, { error: 'Send withCredentials as true or false, and nothing else.' });
  const { withCredentials } = input.data;

  // First and on its own: if it fails or takes too long it throws, so nothing is read. The entity
  // says whether the backup had the details of credentials.
  await withinLimit(db.prepare("INSERT INTO access_event (at, actor, method, action, entity) VALUES (?, ?, ?, 'export', ?)")
    .bind(new Date().toISOString(), who.actor, who.method, withCredentials ? 'credential' : null).run());

  const size = await db.prepare(backupSize).first<number>('bytes');
  if (size === null || size > MAX_BACKUP) {
    return problem(507, { error: 'The map is too large for this backup, so nothing was written. To back it up, raise MAX_BACKUP in src/server/backup.ts. On Cloudflare, D1 Time Travel can bring back earlier data. On a server of your own, use a copy of the database file.' });
  }
  // One batch is one transaction, so the parts of the backup agree.
  const results = await db.batch<Values>(backupQueries.map((text) => db.prepare(text)));
  const backup = toBackup(results.map((r) => r.results));
  return Response.json(withCredentials ? backup : withoutSensitive(backup));
}

export const backupRoute: Route = { method: 'POST', pattern: '/api/backup', needs: 'backup', handle: makeBackup };
