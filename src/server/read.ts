import { z } from 'zod';
import type {
  CountEntry, CredentialParent, HistoryAnswer, LookupAnswer, LookupRequest, MapAnswer, ObservationEntry, RecordAnswer, RecordEntity, RecordedValue, SensitiveAnswer, SensitiveRequest, SourceReport, Who,
} from '../shared/api.ts';
import { byHighestAccess, groupByEach, systemsOf, vendorsOf } from '../shared/ends.ts';
import { snake, textList } from '../shared/inventory.ts';
import { CLASSES, ENTITIES, type Entity, FINDINGS, HIDDEN, LISTS, type OrdinaryRow, type Row, idError, readableInHistory } from '../shared/model.ts';
import { LISTED, differingFrom, doubtedStatus, levelsIn } from '../shared/reported.ts';
import { may } from '../shared/roles.ts';
import { fold } from '../shared/search.ts';
import { isDisputed, ranksOf, tiesOf } from '../shared/relationship.ts';
import { cleanText } from './clean.ts';
import type { Database, Result } from './database.ts';
import { withinLimit } from './limit.ts';
import { notFound, problem } from './refusal.ts';
import type { Route, RouteContext } from './routes.ts';

// Every read. Each answer comes from one batch, which is one transaction, so its parts agree.
// Names of tables and columns come from the lists below; everything else is a bound parameter.

const RECORDS: readonly RecordEntity[] = ['vendor', 'vendor_use', 'system', 'connection', 'data_item'];
/** The column of a credential that names what it belongs to. */
const PARENT_COLUMN: Record<CredentialParent, string> = { connection: 'connection_id', vendor_use: 'vendor_use_id' };

type Values = Record<string, unknown>;

export const select = (columns: readonly string[], table: string) => `SELECT ${columns.map((c) => `${snake(c)} AS ${c}`).join(', ')} FROM ${table}`;
/** Leaves out the fields that this role may not see. Without them, a page has no such field at all, which it must not take for an empty one. */
const visibleTo = ({ role }: Who, entity: Entity, fields: readonly string[]): readonly string[] =>
  (entity === 'connection' && !may(role, 'findings') ? fields.filter((field) => !(FINDINGS as readonly string[]).includes(field)) : fields);
const selectOrdinary = (entity: RecordEntity, who: Who) => select(visibleTo(who, entity, CLASSES[entity].ordinary), entity);
/** The ordinary columns as one parameter, because D1 allows 100. SQL reads it with json_each. */
const ordinaryFields = (entity: Entity) => JSON.stringify(CLASSES[entity].ordinary);

export const SELECT_COUNTS = select(['dataItemId', 'id', 'count', 'countedOn', 'source', 'kind', 'actor', 'recordedAt'], 'latest_count');
export const NEWEST_COUNT = 'ORDER BY counted_on DESC, id DESC';
/** `entity` and the rest of an observation, newest of each source. */
export const SELECT_OBSERVATIONS = select(['entity', 'entityId', 'id', 'field', 'source', 'value', 'observedAt', 'actor', 'recordedAt'], 'latest_observation');

/** What sources report about some fields of each entity, whatever the record. */
export const selectReports = (db: Database, fields: { [E in Entity]?: readonly string[] }) =>
  db.prepare(`${SELECT_OBSERVATIONS} WHERE (entity || '/' || field) IN (SELECT value FROM json_each(?)) ORDER BY entity_id, field, source`)
    .bind(JSON.stringify(Object.entries(fields).flatMap(([entity, names]) => names.map((name) => `${entity}/${name}`))));

/** Stored records, with their JSON columns parsed. The caller names the type that it selected. */
export const toRows = <T>(result: Result | undefined): T[] => (result!.results as Values[]).map((row) =>
  Object.fromEntries(Object.entries(row).map(([field, value]) => [field, LISTS.includes(field) ? JSON.parse(value as string) : value])) as T);

export const toRecorded = (field: string, value: string | null): RecordedValue => (LISTS.includes(field) ? textList(value) ?? value : value);
type StoredObservation = Omit<ObservationEntry, 'value'> & { entity: Entity; entityId: string; value: string | null };
const toObservation = ({ entity: _, entityId: __, ...o }: StoredObservation): ObservationEntry => ({ ...o, value: toRecorded(o.field, o.value) });
const toReport = ({ entity, entityId, field, source, value, observedAt }: StoredObservation): SourceReport =>
  ({ entity: entity as SourceReport['entity'], entityId, field, source, value: toRecorded(field, value), observedAt }); // only for rows that LISTED selected
type StoredCount = CountEntry & { dataItemId: string };
export const toCount = ({ dataItemId: _, ...count }: StoredCount): CountEntry => count;

/** The record that an address or a body names, if both parts have the right form. */
function target<E extends Entity>(named: { entity?: string; id?: string }, allowed: readonly E[]): { entity: E; id: string } | undefined {
  const entity = allowed.find((name) => name === named.entity);
  const { id } = named;
  return entity && id !== undefined && !idError(id) ? { entity, id } : undefined;
}

export const LATEST_IMPORT = "SELECT collected, CASE json_type(meta, '$.notice') WHEN 'text' THEN json_extract(meta, '$.notice') END AS notice FROM import_run ORDER BY id DESC LIMIT 1";
export const toImported = (result: Result | undefined): Pick<MapAnswer, 'collected' | 'notice'> => {
  const { collected = null, notice = null } = toRows<Pick<MapAnswer, 'collected' | 'notice'>>(result)[0] ?? {};
  return { collected, notice: notice && cleanText('notice', notice) };
};

/** Every record that is archived, or every one that is not. */
const readAll = (archived: 0 | 1) => async ({ db, who }: RouteContext): Promise<Response> => {
  // rowid is the order in which records were added.
  const all = (entity: RecordEntity) => db.prepare(`${selectOrdinary(entity, who)} WHERE archived = ? ORDER BY rowid`).bind(archived);
  const [systems, vendors, vendorUses, connections, dataItems, counts, latestImport, reports] = await db.batch([
    all('system'), all('vendor'), all('vendor_use'), all('connection'), all('data_item'),
    db.prepare(`${SELECT_COUNTS} ${NEWEST_COUNT}`),
    db.prepare(LATEST_IMPORT),
    selectReports(db, LISTED),
  ]);
  const idsOf = Object.fromEntries(Object.entries({ vendor: vendors, vendor_use: vendorUses, connection: connections }).map(([entity, result]) => [entity, new Set(toRows<{ id: string }>(result).map(({ id }) => id))])) as Record<SourceReport['entity'], Set<string>>;
  const countsOf = Map.groupBy(toRows<StoredCount>(counts), (count) => count.dataItemId);
  return Response.json({
    systems: toRows(systems),
    vendors: toRows(vendors),
    vendorUses: toRows(vendorUses),
    connections: toRows(connections),
    dataItems: toRows<OrdinaryRow<'data_item'>>(dataItems).map((item) => ({ ...item, counts: (countsOf.get(item.id) ?? []).map(toCount) })),
    reports: toRows<StoredObservation>(reports).map(toReport).filter(({ entity, entityId }) => idsOf[entity].has(entityId)),
    ...toImported(latestImport),
  } satisfies MapAnswer);
};

async function readRecord({ db, params, who }: RouteContext): Promise<Response> {
  const found = target(params, RECORDS);
  if (!found) return notFound();
  const { entity, id } = found;
  const parentColumn = entity === 'connection' || entity === 'vendor_use' ? PARENT_COLUMN[entity] : undefined;
  const extra = entity === 'data_item' ? `${SELECT_COUNTS} WHERE data_item_id = ? ${NEWEST_COUNT}`
    : parentColumn && `SELECT count(*) AS credentialCount FROM credential WHERE ${parentColumn} = ? AND archived = 0`;
  const [records, observations, extras] = await db.batch([
    db.prepare(`${selectOrdinary(entity, who)} WHERE id = ?`).bind(id),
    db.prepare(`${SELECT_OBSERVATIONS} WHERE entity = ? AND entity_id = ? AND field IN (SELECT value FROM json_each(?)) ORDER BY field, source`)
      .bind(entity, id, JSON.stringify(visibleTo(who, entity, CLASSES[entity].ordinary))),
    ...(extra ? [db.prepare(extra).bind(id)] : []),
  ]);
  const [record] = toRows<OrdinaryRow<RecordEntity>>(records);
  if (!record) return notFound();
  return Response.json({
    record,
    observations: toRows<StoredObservation>(observations).map(toObservation),
    ...(entity === 'data_item' && { counts: toRows<StoredCount>(extras).map(toCount) }),
    ...(parentColumn && toRows<{ credentialCount: number }>(extras)[0]),
  } satisfies RecordAnswer<RecordEntity>);
}

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const MAX_SEARCH = 200;
const searchSchema: z.ZodType<LookupRequest> = z.strictObject({ q: z.string().max(MAX_SEARCH) });
type Named = { id: string; name: string; archived: 0 | 1 };

/** Finds the vendors and systems whose name or ID has the text. A system isn't listed again if its vendor matches too: the vendor's hit names it. */
async function lookup({ db, body, who }: RouteContext): Promise<Response> {
  const input = searchSchema.safeParse(body);
  if (!input.success) return problem(400, { error: `Send the text to search for as q, with at most ${MAX_SEARCH} characters.` });
  const q = fold(input.data.q); // empty if it held only spaces or accents
  if (!q) return Response.json({ hits: [], archived: [], reports: [] } satisfies LookupAnswer); // every name contains empty text

  const results = await db.batch([
    db.prepare(`${selectOrdinary('vendor', who)} ORDER BY rowid`),
    db.prepare(`${select(['id', 'name', 'archived', 'vendorId'], 'system')} ORDER BY rowid`),
    db.prepare(selectOrdinary('connection', who)),
    db.prepare(select(['vendorId', 'archived'], 'vendor_use')),
    db.prepare(select(['vendorId', 'systemId', 'archived'], 'data_item')),
    selectReports(db, { connection: LISTED.connection, vendor: LISTED.vendor }),
  ]);
  const vendors = toRows<OrdinaryRow<'vendor'> & Named>(results[0]);
  const vendorOf = new Map(vendors.map((v) => [v.id, v]));
  const rankOf = ranksOf(vendors);
  const systems = toRows<Named & { vendorId: string | null }>(results[1]);
  const ownerOf = new Map(systems.map((s) => [s.id, s.vendorId]));
  const stored = toRows<OrdinaryRow<'connection'>>(results[2]);
  const connectionOf = new Map(stored.map((c) => [c.id!, c]));
  const reports = differingFrom(toRows<StoredObservation>(results[5]).map(toReport), ({ entity, entityId }) => (entity === 'vendor' ? vendorOf : connectionOf).get(entityId));
  const reportsOf = Map.groupBy(reports.filter(({ entity }) => entity === 'connection'), ({ entityId }) => entityId);
  const connections = stored.sort(byHighestAccess(({ id }) => levelsIn(reportsOf.get(id!) ?? []), rankOf));
  const doubted = doubtedStatus(reports);
  const connectionsOfVendor = groupByEach(connections, (c) => vendorsOf(c, ownerOf));
  const systemsOfVendor = Map.groupBy(systems, (s) => s.vendorId);
  const contractsOfVendor = Map.groupBy(toRows<Pick<OrdinaryRow<'vendor_use'>, 'vendorId' | 'archived'>>(results[3]), (use) => use.vendorId);
  const dataOfVendor = Map.groupBy(toRows<Pick<OrdinaryRow<'data_item'>, 'vendorId' | 'systemId' | 'archived'>>(results[4]), (item) => item.vendorId ?? ownerOf.get(item.systemId ?? ''));
  const isDisputedVendor = (id: string) => vendorOf.has(id) && isDisputed(vendorOf.get(id)!, reports.filter(({ entity, entityId }) => entity === 'vendor' && entityId === id));
  const tiesOfVendor = (id: string) => tiesOf({ connections: connectionsOfVendor.get(id) ?? [], systems: systemsOfVendor.get(id) ?? [], contracts: contractsOfVendor.get(id) ?? [], data: dataOfVendor.get(id) ?? [], doubted, isDisputed: isDisputedVendor(id) });
  const connectionsOfSystem = groupByEach(connections, systemsOf);

  const isMatch = ({ id, name }: Named) => fold(name).includes(q) || fold(id).includes(q);
  const matching = systems.filter(isMatch);
  const archivedOnly: LookupAnswer['archived'] = [];
  const hit = (entity: 'vendor' | 'system', { id, name, archived }: Named, vendorId: string | null, all: OrdinaryRow<'connection'>[] = [], matchingSystems: Named[] = []) => {
    const { current: found = [], old = [] } = Object.groupBy(all, (c) => (c.archived ? 'old' : 'current'));
    const match = { title: name, end: { entity, id, archived }, archivedConnections: old.length, vendor: vendorOf.get(vendorId ?? '') ?? null, vendorTies: tiesOfVendor(vendorId ?? '') };
    // In an incident, a connection that still exists matters more than a vendor or system that was archived.
    if (!archived || found.length) return [{ ...match, connections: found, matchingSystems }];
    archivedOnly.push(match);
    return [];
  };

  const inOrder = <T extends Named>(list: T[], vendorIdOf: (record: T) => string | null) => list.sort((a, b) => rankOf(vendorIdOf(a)) - rankOf(vendorIdOf(b)) || compare(fold(a.name), fold(b.name)));
  const vendorHits = inOrder(vendors.filter(isMatch), (v) => v.id).flatMap((v) => hit(
    'vendor', v, v.id, connectionsOfVendor.get(v.id), matching.filter((s) => s.vendorId === v.id).map(({ id, name, archived }) => ({ id, name, archived })),
  ));
  const covered = new Set<string | null>(vendorHits.map((h) => h.end.id));
  const systemHits = inOrder(matching.filter((s) => !covered.has(s.vendorId)), (s) => s.vendorId).flatMap((s) => hit('system', s, s.vendorId, connectionsOfSystem.get(s.id)));
  const hits = [...vendorHits, ...systemHits];
  const named = { vendor: new Set([...hits, ...archivedOnly].map((match) => match.vendor?.id)), connection: new Set(hits.flatMap((match) => match.connections.map((c) => c.id))) };
  return Response.json({ hits, archived: archivedOnly, reports: reports.filter(({ entity, entityId }) => named[entity as keyof typeof named].has(entityId)) } satisfies LookupAnswer);
}

async function readHistory({ db, params, who }: RouteContext): Promise<Response> {
  const found = target(params, ENTITIES);
  if (!found) return notFound();
  const { entity, id } = found;
  const visible = (column: string) => `iif(field IN (SELECT value FROM json_each(?3)), ${column}, ?4) AS ${column}`;
  const [records, changes, fields] = await db.batch([
    db.prepare(`SELECT id FROM ${entity} WHERE id = ?`).bind(id),
    db.prepare(`${select(['version', 'action', 'actor', 'kind', 'reason', 'at'], 'change_set')} WHERE entity = ? AND entity_id = ? ORDER BY version DESC`)
      .bind(entity, id),
    db.prepare(`SELECT version, field, ${visible('old')}, ${visible('new')} FROM change_field WHERE entity = ?1 AND entity_id = ?2 ORDER BY field`)
      .bind(entity, id, JSON.stringify(readableInHistory(entity)), HIDDEN),
  ]);
  if (!records!.results.length) return notFound();
  const fieldsOf = Map.groupBy(toRows<{ version: number; field: string; old: string | null; new: string | null }>(fields), (f) => f.version);
  const isVisible = ({ field }: { field: string }) => visibleTo(who, entity, [field]).length > 0;
  return Response.json({
    changes: toRows<Omit<HistoryAnswer['changes'][number], 'fields'>>(changes).flatMap((change) => {
      const all = fieldsOf.get(change.version) ?? [];
      const shown = all.filter(isVisible);
      // The reason for a change that was also about a finding can say what the finding is. If it was about nothing else, the change says it too.
      if (all.length && !shown.length) return [];
      const reason = change.reason && shown.length < all.length ? HIDDEN : change.reason;
      return [{ ...change, reason, fields: shown.map((f) => ({ field: f.field, old: toRecorded(f.field, f.old), new: toRecorded(f.field, f.new) })) }];
    }),
  } satisfies HistoryAnswer);
}

/**
 * Records that someone is about to learn something sensitive about a record. Call it first, and on
 * its own: if it fails or takes too long it throws, so nothing after it runs. An ID that no record
 * has adds no row and gives false: there is nothing to learn, and the text would come from the sender.
 */
export async function recordAccess(db: Database, who: Who, entity: Entity, id: string): Promise<boolean> {
  const event = await withinLimit(db.prepare(`INSERT INTO access_event (at, actor, method, action, entity, entity_id)
    SELECT ?, ?, ?, 'sensitive', ?, id FROM ${entity} WHERE id = ? RETURNING id`)
    .bind(new Date().toISOString(), who.actor, who.method, entity, id).run());
  return event.results.length > 0;
}

const sensitiveSchema: z.ZodType<SensitiveRequest> = z.strictObject({ entity: z.string(), id: z.string() });

/** The only read that names the sensitive columns. */
async function readSensitive({ db, body, who }: RouteContext): Promise<Response> {
  const input = sensitiveSchema.safeParse(body);
  if (!input.success) return problem(400, { error: 'Send entity and id, both as text, and nothing else.' });
  const found = target(input.data, ['connection', 'vendor_use']);
  if (!found) return notFound();
  const { entity, id } = found;

  if (!await recordAccess(db, who, entity, id)) return notFound();

  const { ordinary, sensitive } = CLASSES.credential;
  const parent = `${PARENT_COLUMN[entity]} = ?`;
  const [credentials, credentialObservations, observations, locations] = await db.batch([
    db.prepare(`${select([...ordinary, ...sensitive], 'credential')} WHERE ${parent} ORDER BY archived, rowid`).bind(id),
    db.prepare(`${SELECT_OBSERVATIONS} WHERE entity = 'credential' AND entity_id IN (SELECT id FROM credential WHERE ${parent}) ORDER BY field, source`).bind(id),
    // Not just the sensitive fields: a field that is in neither class is shown here and nowhere else.
    db.prepare(`${SELECT_OBSERVATIONS} WHERE entity = ? AND entity_id = ? AND field NOT IN (SELECT value FROM json_each(?)) ORDER BY field, source`)
      .bind(entity, id, ordinaryFields(entity)),
    ...(entity === 'connection' ? [db.prepare(`${select(CLASSES.connection.sensitive, 'connection')} WHERE id = ?`).bind(id)] : []),
  ]);
  const observationsOf = Map.groupBy(toRows<StoredObservation>(credentialObservations), (o) => o.entityId);
  return Response.json({
    credentialLocation: locations ? toRows<{ credentialLocation: string | null }>(locations)[0]!.credentialLocation : null,
    credentials: toRows<Row<'credential'>>(credentials).map((c) => ({ ...c, observations: (observationsOf.get(c.id) ?? []).map(toObservation) })),
    observations: toRows<StoredObservation>(observations).map(toObservation),
  } satisfies SensitiveAnswer);
}

export const readRoutes: Route[] = [
  { method: 'GET', pattern: '/api/map', needs: 'read', handle: readAll(0) },
  { method: 'GET', pattern: '/api/archived', needs: 'read', handle: readAll(1) },
  { method: 'GET', pattern: '/api/record/:entity/:id', needs: 'read', handle: readRecord },
  { method: 'POST', pattern: '/api/lookup', needs: 'look-up', handle: lookup }, // so that the search text is never in an address
  { method: 'GET', pattern: '/api/history/:entity/:id', needs: 'history', handle: readHistory },
  // Records an event, so it needs the Origin check that a GET skips. The ID is never in an address.
  { method: 'POST', pattern: '/api/sensitive', needs: 'secrets', handle: readSensitive },
];
