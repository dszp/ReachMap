import { FILE_NAME } from '../shared/name.ts';
import { z } from 'zod';
import type { ExportRequest, FlowchartAnswer, ObservationEntry, RecordEntity, Who } from '../shared/api.ts';
import { momentForFile } from '../shared/format.ts';
import { isIdColumn } from '../shared/inventory.ts';
import { FACTS, NONE_OF, REACH_FACTS } from '../shared/values.ts';
import type { Answers } from '../shared/reach.ts';
import { type LeftOut, REMOVED } from '../shared/left-out.ts';
import { FINDINGS, type OrdinaryRow } from '../shared/model.ts';
import type { Facts } from '../shared/relationship.ts';
import { differingFrom } from '../shared/reported.ts';
import { xmlText } from '../shared/xml.ts';
import { cleanText } from './clean.ts';
import type { Database, Result } from './database.ts';
import { toWorkbook } from './exportXlsx.ts';
import { withinLimit } from './limit.ts';
import { LATEST_IMPORT, NEWEST_COUNT, SELECT_COUNTS, select, selectReports, toCount, toImported, toRecorded, toRows } from './read.ts';
import { problem } from './refusal.ts';
import type { Route, RouteContext } from './routes.ts';

// The dated copies for when the app can't be reached: a workbook, and what the printed flowchart is drawn from.

/** What each export has. Nothing else is read, so a new column is in no export until someone adds it here. */
export const COLUMNS = {
  workbook: {
    vendor: ['id', 'name', 'category', ...FACTS.flat(), ...REACH_FACTS.flat(), 'ifDown', 'whatStops', 'ifDownEvidence', 'topCall', 'topReason', 'website', 'statusPages', 'securityPage', 'securityContact', 'supportContact', ...Object.values(NONE_OF)],
    vendor_use: ['id', 'orgId', 'vendorId', 'status', 'owner', 'hasContract', 'contractEvidence', 'contractTerm', 'renewalDate', 'noticePeriod', 'cost', 'paymentEvidence', 'contractLink', 'lastReviewed', 'diligenceReviewDate', 'diligenceLink', 'notes'],
    system: ['id', 'name', 'vendorId', ...REACH_FACTS.flat(), 'notes'],
    connection: [
      'id', 'orgId', 'vendorId', 'name', 'fromVendorId', 'fromSystemId', 'toVendorId', 'toSystemId', 'flow', 'dataTypes', 'accessLevel', 'accessBy', 'accessDetail', 'signIn', 'turnOff', 'owner', 'status',
      'lastUsed', 'lastUsedEvidence', 'lastReviewed', 'source', 'confidence',
    ],
    data_item: ['id', 'orgId', 'vendorId', 'systemId', 'dataType', 'sensitivity', 'about', 'evidence', 'contents', 'notes'],
  },
  flowchart: {
    vendor: ['id', 'name'],
    vendor_use: [],
    system: ['id', 'name', 'vendorId'],
    connection: ['id', 'orgId', 'vendorId', 'name', 'fromVendorId', 'fromSystemId', 'toVendorId', 'toSystemId', 'flow', 'dataTypes', 'accessLevel', 'accessBy', 'status', 'turnOff'],
    data_item: ['id', 'vendorId', 'systemId'],
  },
} as const satisfies Record<string, { [E in RecordEntity]: readonly (keyof OrdinaryRow<E>)[] }>;

const ANSWERS_OF_REACH = REACH_FACTS.map(([fact]) => fact);
type Workbook = (typeof COLUMNS)['workbook'];
type Stored<E extends RecordEntity> = Pick<OrdinaryRow<E>, Workbook[E][number] & keyof OrdinaryRow<E>>;
/** Any vendor or system that a current record can refer to. */
export type Named = Pick<OrdinaryRow<'system'>, 'name' | 'vendorId' | Answers | 'archived'> & { id: string };
export type NamedVendor = Omit<Named, 'vendorId'> & Facts;
export type Report = ObservationEntry & { entity: RecordEntity; entityId: string };
export type ExportData = {
  collected: string | null;
  notice: string | null;
  /** All of them, archived ones too, for the names. The rest is about current records. */
  named: { vendor: NamedVendor[]; system: Named[] };
  vendors: Stored<'vendor'>[];
  contracts: Stored<'vendor_use'>[];
  systems: Stored<'system'>[];
  connections: (Stored<'connection'> & Partial<Pick<OrdinaryRow<'connection'>, (typeof FINDINGS)[number]>>)[];
  dataItems: (Stored<'data_item'> & { counts: ReturnType<typeof toCount>[] })[];
  /** What sources report that differs from the columns above. */
  reports: Report[];
  leftOut: LeftOut;
};

/** Characters of stored text. The rows, the sheets made from them and the finished file share 128 MB of memory. */
export const MAX_EXPORT = 5_000_000;
class TooLarge extends Error {}

type Values = Record<string, unknown>;

/** Reads what the export has, all from one moment. Every text in it is without password manager links and references. */
async function readExport(db: Database, kind: keyof typeof COLUMNS, hasFindings: boolean): Promise<ExportData> {
  // Findings are only in a workbook, and only when asked for.
  const columns = { ...COLUMNS[kind], ...(hasFindings && { connection: [...COLUMNS[kind].connection, ...FINDINGS] }) } satisfies { [E in RecordEntity]: readonly string[] };
  const entities = Object.keys(columns) as RecordEntity[];
  const current = (entity: RecordEntity) => db.prepare(columns[entity].length ? `${select(columns[entity], entity)} WHERE archived = 0 ORDER BY rowid` : 'SELECT 1 WHERE 0');
  const count = (table: string, condition: string) => `(SELECT count(*) FROM ${table} WHERE ${condition})`;
  const [vendors, contracts, systems, connections, dataItems, allVendors, allSystems, counts, reports, latestImport, numbers] = await db.batch<Values>([
    current('vendor'), current('vendor_use'), current('system'), current('connection'), current('data_item'),
    db.prepare(`${select(['id', 'name', 'archived', ...ANSWERS_OF_REACH, ...FACTS.map(([fact]) => fact)], 'vendor')} ORDER BY rowid`),
    db.prepare(`${select(['id', 'name', 'vendorId', ...ANSWERS_OF_REACH, 'archived'], 'system')} ORDER BY rowid`),
    db.prepare(`${SELECT_COUNTS} WHERE data_item_id IN (SELECT id FROM data_item WHERE archived = 0) ${NEWEST_COUNT}`),
    // Only about the columns that the export has. The flowchart has a place for them at its connections.
    selectReports(db, kind === 'workbook' ? columns : { connection: columns.connection }),
    db.prepare(LATEST_IMPORT),
    db.prepare(`SELECT ${count('credential', 'archived = 0')} AS items, ${count('connection', "archived = 0 AND trim(credential_location) <> ''")} AS locations,
      ${count('connection', "archived = 0 AND (priority <> 0 OR flags <> '[]' OR trim(finding) <> '')")} AS findings,
      ${entities.map((entity) => `${count(entity, 'archived = 1')} AS ${entity}`).join(', ')}`),
  ]);

  let [links, length] = [0, 0];
  /** `field` says how to read the value: an observation has it apart from its name. */
  const clean = (field: string, value: unknown, mark = () => { links++; return REMOVED; }): unknown => {
    if (Array.isArray(value)) return value.map((entry) => clean(field, entry, mark));
    if (typeof value !== 'string' || isIdColumn(field)) return value;
    length += value.length;
    if (length > MAX_EXPORT) throw new TooLarge();
    // The files can't hold every character, so those go first: without them, a reference could come together.
    return cleanText(field, xmlText(value), mark);
  };
  const rows = <T>(result: Result<Values> | undefined) => toRows<Values>(result).map((row) => Object.fromEntries(Object.entries(row).map(([field, value]) => [field, clean(field, value)]))) as T[];
  /** These names are in other rows too, so what is removed doesn't count again. */
  const names = <T extends { name: string }>(result: Result<Values> | undefined) => toRows<T>(result).map((row) => ({ ...row, name: clean('name', row.name, () => REMOVED) as string }));
  // Compared as they are stored. With links taken out, two texts could look the same.
  const storedOf = new Map(([['vendor', vendors], ['vendor_use', contracts], ['system', systems], ['connection', connections], ['data_item', dataItems]] as const)
    .map(([entity, result]) => [entity, new Map(toRows<Values & { id: string }>(result).map((row) => [row.id, row]))]));
  const differing = differingFrom(
    toRows<Omit<Report, 'value'> & { value: string | null }>(reports).map((report) => ({ ...report, value: toRecorded(report.field, report.value) })),
    ({ entity, entityId }) => storedOf.get(entity)?.get(entityId),
  );
  const countsOf = Map.groupBy(rows<Parameters<typeof toCount>[0]>(counts), (entry) => entry.dataItemId);
  const { items, locations, findings, ...archived } = toRows<Omit<LeftOut, 'archived' | 'links' | 'findings'> & { findings: number } & LeftOut['archived']>(numbers)[0]!;
  const imported = toImported(latestImport);
  const data = {
    ...imported, notice: imported.notice && clean('notice', imported.notice) as string,
    named: { vendor: names<NamedVendor>(allVendors), system: names<Named>(allSystems) },
    vendors: rows<Stored<'vendor'>>(vendors), contracts: rows<Stored<'vendor_use'>>(contracts), systems: rows<Stored<'system'>>(systems),
    connections: rows<ExportData['connections'][number]>(connections),
    dataItems: rows<Stored<'data_item'>>(dataItems).map((item) => ({ ...item, counts: (countsOf.get(item.id!) ?? []).map(toCount) })),
    reports: differing.map((report) => ({ ...report, source: clean('source', report.source) as string, value: clean(report.field, report.value) as ObservationEntry['value'] })),
  };
  return { ...data, leftOut: { items, locations, findings: hasFindings ? null : findings, archived, links } };
}

/**
 * Records the export. Call it first, and on its own: if it fails or takes too long it throws, so
 * nothing is read. A backup leaves `entity` empty or names credentials there, so the two differ.
 */
const recordExport = (db: Database, who: Who, what: keyof typeof COLUMNS, hasFindings: boolean) =>
  withinLimit(db.prepare("INSERT INTO access_event (at, actor, method, action, entity, entity_id) VALUES (?, ?, ?, 'export', ?, ?)")
    .bind(new Date().toISOString(), who.actor, who.method, what, hasFindings ? 'with-findings' : null).run());

const isTimeZone = (name: string): boolean => {
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: name }) !== undefined;
  } catch {
    return false;
  }
};
const workbookSchema = z.strictObject({ findings: z.boolean().default(false), timeZone: z.string().max(100).refine(isTimeZone).default('UTC') }) satisfies z.ZodType<unknown, ExportRequest>;
const flowchartSchema = z.strictObject({});

const withinSize = (handle: Route['handle']): Route['handle'] => async (context) => {
  try {
    return await handle(context);
  } catch (error) {
    if (!(error instanceof TooLarge)) throw error;
    return problem(507, { error: 'The map is too large to export, so nothing was made. To export it, raise MAX_EXPORT in src/server/export.ts.' });
  }
};

async function exportWorkbook({ db, body, who }: RouteContext): Promise<Response> {
  const input = workbookSchema.safeParse(body);
  if (!input.success) return problem(400, { error: 'Send findings as true or false and timeZone as a name such as America/New_York, and nothing else.' });
  const { findings, timeZone } = input.data;
  await recordExport(db, who, 'workbook', findings);
  const at = new Date().toISOString();
  const file = await toWorkbook(await readExport(db, 'workbook', findings), { at, timeZone, by: who.actor });
  return new Response(file, {
    headers: {
      'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'content-disposition': `attachment; filename="${FILE_NAME}-${momentForFile(at, timeZone)}.xlsx"`,
    },
  });
}

async function exportFlowchart({ db, body, who }: RouteContext): Promise<Response> {
  if (!flowchartSchema.safeParse(body).success) return problem(400, { error: 'Send an empty object.' });
  await recordExport(db, who, 'flowchart', false);
  const at = new Date().toISOString();
  const { collected, notice, named, connections, dataItems, reports, leftOut } = await readExport(db, 'flowchart', false);
  // An archived one is only there for its name.
  const used = new Set([...connections, ...dataItems].flatMap((record) => ('name' in record ? [record.vendorId, record.fromVendorId, record.fromSystemId, record.toVendorId, record.toSystemId] : [record.vendorId, record.systemId])));
  for (const { field, value } of reports) if (/(?:vendor|system)Id$/i.test(field)) used.add(value as string | null);
  const shown = <T extends Pick<Named, 'id' | 'archived'>>(records: T[]) => records.filter(({ id, archived }) => !archived || used.has(id));
  return Response.json({
    at, by: who.actor, collected, notice, leftOut, connections,
    reports: reports.map(({ entityId, field, source, value, observedAt }) => ({ entityId, field, source, value, observedAt })),
    vendors: shown(named.vendor),
    systems: shown(named.system),
    dataItems: dataItems.map(({ vendorId, systemId, counts }) => ({ vendorId, systemId, counts: counts.map(({ count }) => ({ count })) })),
  } satisfies FlowchartAnswer);
}

export const exportRoutes: Route[] = [
  // These record an event, so they need the Origin check that a GET skips.
  { method: 'POST', pattern: '/api/export', needs: 'export', handle: withinSize(exportWorkbook) },
  { method: 'POST', pattern: '/api/export/flowchart', needs: 'export', handle: withinSize(exportFlowchart) },
];
