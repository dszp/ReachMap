import {
  BAD_DATE, CONTACTS, ENTITIES, type Entity, type FieldError, HIDDEN, LISTS, type Answer, type Row, UNKNOWN_FIELD, WEB_LINKS, columns, contactError, defaultOf, everRecorded, fields, idError, isDate, parseNew, sizeErrors, textError,
} from './model.ts';
import { SPACE } from './links.ts';
import { hasPointer } from './pointers.ts';
import { NOT_A_UUID, isUuid } from './uuid.ts';

// The inventory file, database rows, and the SQL that stores them. Nothing may be lost between
// them, and no error may repeat a value: it could be a secret.

/** A date or text, or 'unknown', or ''. */
type Text = string;
type InventoryCredential = { label: Text; link: Text; purpose: Text; last_rotated: Text; secret_ref?: Text };
type InventoryFact = { value: Answer; evidence: Text };
type InventoryVendor = {
  id: string; name: string; category: Text; connections_seen: number; status: Text; payment_evidence: Text; owner: Text; last_reviewed: Text;
  contract: { term: Text; renewal_date: Text; notice_period: Text; cost: Text; document_link: Text };
  due_diligence: { record_link: Text; review_date: Text };
  notes: Text; credentials?: InventoryCredential[];
  /** What the vendor is to us. Without it, nothing is known. */
  relationship?: { internal: InventoryFact; sold_to_clients: InventoryFact; clients_use: InventoryFact };
  /** Without one of these, nothing is known. */
  connected?: InventoryFact; holds_data?: InventoryFact; can_access?: InventoryFact; has_contract?: InventoryFact;
  /** `value` is stops, slows, nothing or unknown. */
  if_down?: InventoryFact & { what_stops: Text };
  /** Its place in Top vendors: points, top or out. */
  top_call?: { value: string; reason: Text };
  /** What shows that the vendor has none. Without it, an unknown address or contact is only not recorded. */
  none_found?: { status_page: Text; security_page: Text; security_contact: Text; support_contact: Text };
};
type InventoryConnection = {
  id: string; vendor: string; name: string; from: string; to: string; direction: string; data_types: string[];
  access_level: string; access_detail: Text;
  /** Which end has the access: from, to or both. Without it, nothing is known. */
  access_by?: string;
  sign_in: Text; credential_location: Text; turn_off: Text; owner: Text; status: string;
  last_used: Text; last_used_evidence: Text; last_reviewed: Text; source: Text; confidence: Text; flags: string[]; finding: Text;
  priority: number; credentials?: InventoryCredential[];
};
/** The keys of the inventory file. */
export type Inventory = {
  meta: { collected: string; [key: string]: unknown };
  /** System name to vendor ID, or 'none'. */
  systems: Record<string, string>;
  vendors: InventoryVendor[];
  connections: InventoryConnection[];
};

/** `meta` is only for the trip back to an inventory. The database keeps it in import_run. */
export type Rows = { [E in Entity]: Row<E>[] } & { meta?: Inventory['meta'] };

/** Where each field is in the inventory. Fields that need more than a copy are handled in the code. */
const SOURCE = {
  vendor: {
    id: 'id', name: 'name', category: 'category',
    internal: 'relationship.internal.value', internalEvidence: 'relationship.internal.evidence',
    soldToClients: 'relationship.sold_to_clients.value', soldEvidence: 'relationship.sold_to_clients.evidence',
    clientsUse: 'relationship.clients_use.value', clientsUseEvidence: 'relationship.clients_use.evidence',
    isConnected: 'connected.value', connectedEvidence: 'connected.evidence', holdsData: 'holds_data.value', holdsEvidence: 'holds_data.evidence',
    canAccess: 'can_access.value', accessEvidence: 'can_access.evidence',
    ifDown: 'if_down.value', whatStops: 'if_down.what_stops', ifDownEvidence: 'if_down.evidence', topCall: 'top_call.value', topReason: 'top_call.reason',
    noStatusPage: 'none_found.status_page', noSecurityPage: 'none_found.security_page', noSecurityContact: 'none_found.security_contact', noSupportContact: 'none_found.support_contact',
  },
  vendor_use: {
    status: 'status', owner: 'owner', lastReviewed: 'last_reviewed', notes: 'notes', paymentEvidence: 'payment_evidence',
    hasContract: 'has_contract.value', contractEvidence: 'has_contract.evidence',
    contractTerm: 'contract.term', renewalDate: 'contract.renewal_date', noticePeriod: 'contract.notice_period', cost: 'contract.cost',
    contractLink: 'contract.document_link', diligenceLink: 'due_diligence.record_link', diligenceReviewDate: 'due_diligence.review_date',
  },
  connection: {
    id: 'id', vendorId: 'vendor', name: 'name', dataTypes: 'data_types', accessLevel: 'access_level', accessBy: 'access_by', accessDetail: 'access_detail',
    signIn: 'sign_in', credentialLocation: 'credential_location', turnOff: 'turn_off', owner: 'owner', status: 'status',
    lastUsed: 'last_used', lastUsedEvidence: 'last_used_evidence', lastReviewed: 'last_reviewed', source: 'source',
    confidence: 'confidence', flags: 'flags', finding: 'finding', priority: 'priority',
  },
  credential: { title: 'label', link: 'link', secretRef: 'secret_ref', purpose: 'purpose', lastRotated: 'last_rotated' },
} satisfies { [E in Entity]?: Record<string, string> };
type Copied = keyof typeof SOURCE;

const FLOW_OF = new Map([['to vendor', 'reverse'], ['one-way', 'forward'], ['two-way', 'both'], ['unknown', 'unknown']]);
const DIRECTION_OF = new Map([...FLOW_OF].map(([direction, flow]) => [flow, direction]));

/** For checks whose message would otherwise describe the database, not the inventory. */
const EXPLAINED: Record<string, [string, string]> = {
  flow: ['direction', `Choose one of: ${[...FLOW_OF.keys()].join(', ')}.`],
  fromVendorId: ['from', 'Not the name of a system or a vendor.'],
  toVendorId: ['to', 'Not the name of a system or a vendor.'],
};
const NOT_A_VENDOR = 'Not the ID of a vendor.';
const NOT_AN_ENTITY = `Choose one of: ${ENTITIES.join(', ')}.`;
const NO_SUCH_FIELD = 'This record has no such field.';
const NOT_A_VERSION = 'This must be a whole number from 1 up.';

type Values = Record<string, unknown>;
/** For building another ID. Anything but text is reported where it is, and could fail to convert. */
const idText = (id: unknown) => (typeof id === 'string' ? id : '');
const isObject = (v: unknown): v is Values => typeof v === 'object' && v !== null;
/** A key of a file could be a secret, so only a short word is repeated. The person who runs the import has the file, and needs the name to find the mistake. */
const showName = (key: string) => (/^[a-z_]{1,24}$/i.test(key) && !textError(key) ? key : UNKNOWN_FIELD);
/** Names a record in an error by its ID, or by its position if the ID is not fit to show. */
const nameOf = (kind: string, id: unknown, index: number) => `${kind} ${idError(id) ? `number ${index + 1}` : id}`;
/** The same for a system in an inventory, which has only a name. */
const systemNameOf = (name: string, index: number) =>
  `system ${name.length > 200 || textError(name) || hasPointer(name) || /op:\/\/|1password/i.test(name) ? `number ${index + 1}` : name}`;

/**
 * Turns an inventory into database rows. The input is usually unchecked JSON, so this checks
 * everything and throws one error that lists every problem.
 *
 * 'unknown' becomes null where null is allowed, and '' stays ''. The rows hold the original text,
 * not the output of parseNew, which trims text and turns '' into null.
 */
export function toRows(inv: Inventory, orgId = 'org'): Rows {
  if (!isObject(inv) || !isObject(inv.meta) || !isObject(inv.systems) || !Array.isArray(inv.vendors) || !Array.isArray(inv.connections)) {
    throw new Error('The inventory needs meta, systems, vendors and connections.');
  }
  const rows: Rows = { vendor: [], vendor_use: [], system: [], connection: [], data_item: [], credential: [], meta: inv.meta };
  const problems = new Set<string>();
  const report = (where: string, field: string, message: string) => problems.add(`${where}, ${field}: ${message}`);
  const used = new Set<string>();

  const add = (entity: Entity, where: string, values: Values) => {
    const row: Values = { ...Object.fromEntries(columns[entity].map((column) => [column, LISTS.includes(column) ? [] : null])), ...values, version: 1, archived: 0 };
    const names: Record<string, string> = entity in SOURCE ? SOURCE[entity as Copied] : {};
    for (const e of rowErrors(entity, row)) report(where, ...(EXPLAINED[e.field] ?? [names[e.field] ?? e.field, e.message] as const));
    for (const column of entity === 'vendor' ? ['id', 'name'] : entity === 'vendor_use' ? [] : ['id']) {
      const key = JSON.stringify([entity, column, row[column]]);
      if (used.has(key)) report(where, column, `Already used by another ${entity}.`);
      used.add(key);
    }
    (rows[entity] as unknown[]).push(row);
  };
  const addCredentials = (list: unknown, where: string, parent: Values, parentId: string) => {
    // Anything but a list is reported below, as something that would be lost.
    for (const [i, c] of (Array.isArray(list) ? list : []).entries()) {
      add('credential', `${where}, credential ${i + 1}`, { ...copyIn('credential', c), ...parent, id: `${parentId}:${i + 1}` });
    }
  };

  for (const { path, message } of contentErrors(inv.meta)) report('meta', path.join('.'), message);
  if (!isDate(inv.meta.collected)) report('meta', 'collected', BAD_DATE);

  const vendorIds = new Set<unknown>(inv.vendors.map((v) => v?.id));
  for (const [i, v] of inv.vendors.entries()) {
    const where = nameOf('vendor', v?.id, i);
    const useId = `${orgId}:${idText(v?.id)}`;
    add('vendor', where, copyIn('vendor', v));
    add('vendor_use', where, { ...copyIn('vendor_use', v), id: useId, orgId, vendorId: v?.id });
    addCredentials(v?.credentials, where, { vendorUseId: useId }, useId);
  }
  for (const [i, [name, vendor]] of Object.entries(inv.systems).entries()) {
    const where = systemNameOf(name, i);
    if (vendor !== 'none' && !vendorIds.has(vendor)) report(where, 'vendor', NOT_A_VENDOR);
    // The file has only the name and the vendor of a system.
    add('system', where, { isConnected: 'unknown', holdsData: 'unknown', canAccess: 'unknown', id: name.toLowerCase().replace(/[^a-z0-9]/g, '-'), name, vendorId: vendor === 'none' ? null : vendor });
  }

  const vendorNames = new Map<unknown, unknown>(rows.vendor.map((v) => [v.name, v.id]));
  const systemNames = new Map<unknown, unknown>(rows.system.map((s) => [s.name, s.id]));
  /** Systems come first when a vendor has the same name. */
  const end = (name: unknown) => {
    const systemId = systemNames.get(name) ?? null;
    return { systemId, vendorId: systemId === null ? vendorNames.get(name) ?? null : null };
  };
  for (const [i, c] of inv.connections.entries()) {
    const where = nameOf('connection', c?.id, i);
    const [from, to] = [end(c?.from), end(c?.to)];
    if (!vendorIds.has(c?.vendor)) report(where, 'vendor', NOT_A_VENDOR);
    add('connection', where, {
      ...copyIn('connection', c), orgId, flow: FLOW_OF.get(c?.direction),
      fromVendorId: from.vendorId, fromSystemId: from.systemId, toVendorId: to.vendorId, toSystemId: to.systemId,
    });
    addCredentials(c?.credentials, where, { connectionId: c?.id }, idText(c?.id));
  }

  // The proof that nothing is lost: turn the rows back and compare. This finds extra and missing
  // fields, null, empty credential lists and wrong counts without a rule for each.
  if (!problems.size) {
    const after = toInventory(rows);
    // toInventory leaves out what says nothing. The file can have it all the same.
    const withEmpty = <T extends object>(made: T, given: object): T => ({ ...Object.fromEntries(Object.entries(MAY_BE_MISSING).filter(([key]) => key in given)), ...made });
    const vendors = after.vendors.map((v, i) => withEmpty(v, inv.vendors[i]!));
    const connections = after.connections.map((c, i) => withEmpty(c, inv.connections[i]!));
    for (const { path, message } of differences(inv, { ...after, vendors, connections })) report(...locate(inv, path), message);
  }
  if (problems.size) throw new Error([...problems].join('\n'));
  return rows;
}

/** The reverse of toRows. Rows read from the database need `meta` from their import_run. */
export function toInventory(rows: Rows): Inventory {
  if (!rows.meta) throw new Error('An inventory needs the meta of its import.');
  const vendorNames = new Map(rows.vendor.map((v) => [v.id, v.name]));
  const systemNames = new Map(rows.system.map((s) => [s.id, s.name]));
  const uses = Map.groupBy(rows.vendor_use, (use) => use.vendorId);
  const seen = Map.groupBy(rows.connection, (c) => c.vendorId);
  const credentials = Map.groupBy(rows.credential, (c) => c.vendorUseId ?? c.connectionId);
  const credentialsOf = (parentId: string | undefined) => {
    const list = credentials.get(parentId ?? null);
    return list && { credentials: list.map((c) => copyOut('credential', c)) };
  };
  return {
    meta: rows.meta,
    systems: Object.fromEntries(rows.system.map((s) => [s.name, s.vendorId ?? 'none'])),
    vendors: rows.vendor.map((v, i) => {
      const [use, another] = uses.get(v.id!) ?? [];
      if (!use || another) throw new Error(`${nameOf('vendor', v.id, i)}: An inventory describes one organization's use of each vendor.`);
      return { ...withoutEmpty(copyOut('vendor', v)), ...withoutEmpty(copyOut('vendor_use', use)), connections_seen: seen.get(v.id!)?.length ?? 0, ...credentialsOf(use.id) };
    }),
    connections: rows.connection.map((c) => ({
      ...withoutEmpty(copyOut('connection', c)), direction: DIRECTION_OF.get(c.flow),
      from: c.fromSystemId ? systemNames.get(c.fromSystemId) : vendorNames.get(c.fromVendorId!),
      to: c.toSystemId ? systemNames.get(c.toSystemId) : vendorNames.get(c.toVendorId!),
      ...credentialsOf(c.id),
    })),
  } as Inventory;
}

const NOT_ANSWERED: InventoryFact = { value: 'unknown', evidence: 'unknown' };
/** What the file leaves out when it says nothing, so that a file from before these existed is still the same file. */
const MAY_BE_MISSING: Values = {
  relationship: { internal: NOT_ANSWERED, sold_to_clients: NOT_ANSWERED, clients_use: NOT_ANSWERED },
  connected: NOT_ANSWERED, holds_data: NOT_ANSWERED, can_access: NOT_ANSWERED, has_contract: NOT_ANSWERED,
  if_down: { ...NOT_ANSWERED, what_stops: 'unknown' }, top_call: { value: 'points', reason: 'unknown' },
  none_found: { status_page: 'unknown', security_page: 'unknown', security_contact: 'unknown', support_contact: 'unknown' }, access_by: 'unknown',
};
const withoutEmpty = (values: Values): Values => Object.fromEntries(Object.entries(values).filter(([key, value]) => !(key in MAY_BE_MISSING) || differences(value, MAY_BE_MISSING[key]).length > 0));
const canBeNull = (entity: Entity, field: string) => fields[entity].shape[field]?.safeParse(null).success ?? false;

function copyIn(entity: Copied, source: unknown): Values {
  return Object.fromEntries(Object.entries(SOURCE[entity]).map(([field, path]) => {
    const value = path.split('.').reduce<unknown>((v, key) => (isObject(v) ? v[key] : undefined), source);
    // A fact that the file doesn't have isn't known. One that is missing beside others is reported as lost.
    const start = defaultOf(field);
    if (value === undefined && typeof start === 'string') return [field, start];
    return [field, canBeNull(entity, field) && (value === 'unknown' || value === undefined) ? null : value];
  }));
}

function copyOut(entity: Copied, row: Values): Values {
  const out: Values = {};
  for (const [field, path] of Object.entries(SOURCE[entity])) {
    if (field === 'secretRef' && row[field] === null) continue; // the one optional key
    const keys = path.split('.');
    const last = keys.pop()!;
    const place = keys.reduce((at, key) => (at[key] ??= {}) as Values, out);
    place[last] = row[field] === null ? 'unknown' : row[field];
  }
  return out;
}

type Problem = { path: string[]; message: string };

/** What is wrong with a row: its fields, its size, and the columns that the database sets. */
function rowErrors(entity: Entity, row: Values): FieldError[] {
  const { version, archived, ...input } = row;
  const result = parseNew(entity, Object.fromEntries(Object.entries(input).map(([k, v]) => [k, v === '' ? null : v])));
  const errors = result.ok ? [] : [...result.errors];
  // The row holds the original text, and parseNew measured trimmed text.
  if (!errors.length) errors.push(...sizeErrors(entity, row));
  for (const field of WEB_LINKS.filter((name) => row[name] && !errors.some((e) => e.field === name))) {
    // The rules trim an address too, but the row keeps its spaces, and a page would not open it.
    const wrong = [row[field]].flat().findIndex((address) => String(address).trim() !== address);
    if (wrong >= 0) errors.push({ field, message: `${LISTS.includes(field) ? `Entry ${wrong + 1}: ` : ''}${SPACE}` });
  }
  const id = idError(row.id); // parseNew lets a new record have none
  if (id && !errors.some((e) => e.field === 'id')) errors.push({ field: 'id', message: id });
  if (!Number.isSafeInteger(version) || (version as number) < 1) errors.push({ field: 'version', message: NOT_A_VERSION });
  if (archived !== 0 && archived !== 1) errors.push({ field: 'archived', message: 'This must be 0 or 1.' });
  return errors.map((e) => ({ ...e, field: e.field || 'whole record' }));
}

/** Secrets, share links and rounded numbers, at any depth of a JSON value, keys included. */
function contentErrors(value: unknown, path: string[] = []): Problem[] {
  if (typeof value === 'string') {
    const message = textError(value);
    return message ? [{ path, message }] : [];
  }
  if (typeof value === 'number') {
    // A fraction with too many digits has already been rounded by JSON.parse and cannot be told apart.
    const exact = Number.isInteger(value) ? Number.isSafeInteger(value) : Number.isFinite(value);
    return exact ? [] : [{ path, message: 'This number is too large to keep exactly. Write it as text.' }];
  }
  if (!isObject(value)) return [];
  return Object.entries(value).flatMap(([key, v]) => {
    const at = [...path, showKey(key)];
    const message = textError(key);
    return [...(message ? [{ path: at, message }] : []), ...contentErrors(v, at)];
  });
}

/** A field name, or a place in a list counted from 1. */
const showKey = (key: string) => (/^\d{1,6}$/.test(key) ? String(Number(key) + 1) : showName(key));

function differences(before: unknown, after: unknown, path: string[] = []): Problem[] {
  if (Object.is(before, after)) return [];
  if (isObject(before) && isObject(after) && Array.isArray(before) === Array.isArray(after)) {
    const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
    return [...keys].flatMap((key) => differences(before[key], after[key], [...path, key]));
  }
  const message = before === undefined ? 'This field is missing.'
    : after === undefined ? 'The import has no place for this.' : 'The import cannot store this exactly.';
  return [{ path, message }];
}

/** Describes a path such as vendors, 3, contract, cost as "vendor <id>" and "contract.cost". */
function locate(inv: Inventory, [list = '', index = '', ...rest]: string[]): [string, string] {
  if ((list !== 'vendors' && list !== 'connections') || !rest.length) return ['inventory', showName(list)];
  const kind = list === 'vendors' ? 'vendor' : 'connection';
  const field = rest.map(showKey).join('.');
  return [nameOf(kind, inv[list][Number(index)]?.id, Number(index)), field];
}

type Org = { id: string; name: string };
export type Count = { id: number; dataItemId: string; count: number; countedOn: string; source: string; kind: 'person' | 'agent' | 'source'; actor: string; recordedAt: string };
export type Observation = { id: number; entity: Entity; entityId: string; field: string; source: string; value: string | null; observedAt: string; actor: string; recordedAt: string };
export type Change = {
  entity: Entity; entityId: string; version: number; action: 'create' | 'edit' | 'archive' | 'restore'; actor: string;
  kind: 'person' | 'agent' | 'import'; reason: string | null; at: string;
  /** What the sender called the request, if it had an ID. Only a backup shows it. */
  requestId: string | null;
  fields: { field: string; old: string | null; new: string | null }[];
};
type ImportRun = { id: number; importedAt: string; collected: string; sourceSha256: string; meta: unknown };

/**
 * The number of the form of a backup. Raise it with every change to a column or a table that a backup
 * holds, so that a restore says what to do with an older one. test/schema.test.ts fails until you do.
 */
export const FORMAT = 4;

/** Everything in the database except the log of who read what (access_event). `incomplete` is there only if something was left out, and says what. */
export type Backup = {
  format: typeof FORMAT; incomplete?: string; orgs: Org[]; rows: Rows; counts: Count[]; observations: Observation[]; changes: Change[]; importRuns: ImportRun[];
};

/** The columns of each table in a backup. Parents come before the tables that refer to them. */
const TABLES = {
  org: ['id', 'name'],
  ...columns,
  data_count: ['id', 'dataItemId', 'count', 'countedOn', 'source', 'kind', 'actor', 'recordedAt'],
  observation: ['id', 'entity', 'entityId', 'field', 'source', 'value', 'observedAt', 'actor', 'recordedAt'],
  change_set: ['entity', 'entityId', 'version', 'action', 'actor', 'kind', 'reason', 'at', 'requestId'],
  change_field: ['entity', 'entityId', 'version', 'field', 'old', 'new'],
  import_run: ['id', 'importedAt', 'collected', 'sourceSha256', 'meta'],
};
/** True for a column that names a record, its own ID or a reference to another one, or a request. It goes by the names in TABLES, and a test compares it with the database. */
export const isIdColumn = (column: string) => /^id$|Id$/.test(column);
type Table = keyof typeof TABLES;
const TABLE_NAMES = Object.keys(TABLES) as Table[];
const JSON_COLUMNS = [...LISTS, 'meta'];
const MAX_STATEMENT = 100_000; // bytes; a limit of D1
const TRANSACTION = 'BEGIN TRANSACTION';

/** A column's name in the database. */
export const snake = (column: string) => column.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);

/**
 * Fails if there are records: org.id cannot be null. Otherwise it inserts nothing. Every other
 * record belongs to a vendor or a system. D1 runs a batch or a file as one transaction, so
 * nothing after this is kept either.
 */
const REFUSE_RECORDS = 'INSERT INTO org (id, name) SELECT NULL, NULL FROM (SELECT 1 FROM vendor UNION ALL SELECT 1 FROM system)';

/** SQL that imports rows into an empty database, one statement per entry, with a history entry for each row. */
export function toSql(rows: Rows, run: { importedAt: string; collected: string; sourceSha256: string; meta: unknown; orgs: Org[] }): string[] {
  const { orgs, ...importRun } = run;
  return [
    REFUSE_RECORDS,
    ...insertOrgs(orgs),
    ...insertRows(rows),
    ...ENTITIES.map((entity) => `INSERT INTO change_set (entity, entity_id, version, action, actor, kind, at)
SELECT '${entity}', id, version, 'create', 'import', 'import', ${quote(run.importedAt, 'import_run, importedAt')} FROM ${entity}`),
    insertImportRun({ id: null, ...importRun }, 'import_run'),
  ];
}

/**
 * SQL that restores a backup into an empty database, one statement per entry. The file may have
 * been edited, so everything in it is checked again.
 */
export function backupToSql(backup: Backup): string[] {
  const format: unknown = isObject(backup) ? backup.format : undefined;
  if (!Number.isSafeInteger(format)) throw new Error('This is not a backup of ReachMap: it has no format number.');
  if (format !== FORMAT) {
    throw new Error((format as number) < FORMAT
      ? `This backup has format ${format}, and this version of the app restores format ${FORMAT}. Restore it with the version that made it, then apply the newer migrations. README.md has the steps.`
      : `This backup has format ${format}, from a newer version of the app. This version restores format ${FORMAT}. Update the app, then try again.`);
  }
  sameKeys({ incomplete: '', ...backup }, ['format', 'incomplete', 'orgs', 'rows', 'counts', 'observations', 'changes', 'importRuns'], 'backup', 'table');
  if ('incomplete' in backup && typeof backup.incomplete !== 'string') throw new Error('backup, incomplete: This is not text.');
  if (!isObject(backup.rows)) throw new Error('backup, rows: This table is missing.');
  sameKeys({ meta: null, ...backup.rows }, [...ENTITIES, 'meta'], 'backup', 'table'); // meta is also in importRuns
  return [
    REFUSE_RECORDS,
    ...insertOrgs(backup.orgs),
    ...insertRows(backup.rows),
    ...records(backup.counts, 'backup, counts', 'data_count').map((c, i) => insert('data_count', c, numbered('data_count', c.id, i))),
    ...records(backup.observations, 'backup, observations', 'observation').map((o, i) => {
      const where = numbered('observation', o.id, i);
      refuse(`${where}, entity`, ENTITIES.includes(o.entity) ? undefined : NOT_AN_ENTITY);
      refuse(`${where}, entityId`, idError(o.entityId));
      refuse(`${where}, field`, everRecorded(o.entity).includes(o.field) ? undefined : NO_SUCH_FIELD);
      checkRecorded(o.entity, o.field, o.value, `${where}, value`);
      return insert('observation', o, where, ['value']);
    }),
    ...records(backup.changes, 'backup, changes', 'change').flatMap(insertChange),
    ...records(backup.importRuns, 'backup, importRuns', 'import_run').map((r, i) => insertImportRun(r, numbered('import_run', r.id, i))),
  ];
}

/**
 * Reads what a backup holds, for toBackup. Run them in one batch, so that they agree.
 *
 * Rows come back in the order they were added (rowid), which is the order of the inventory. No
 * column records it: records are archived, never deleted, so a new row always gets the highest rowid.
 */
export const backupQueries: string[] = TABLE_NAMES.map((table) =>
  `SELECT ${TABLES[table].map((column) => `${snake(column)} AS ${column}`).join(', ')} FROM ${table} ORDER BY ${
    // These two have no rowid.
    table === 'change_set' ? 'entity, entity_id, version' : table === 'change_field' ? 'entity, entity_id, version, field' : 'rowid'}`);

/** Reads how many bytes of text a backup holds, as `bytes`. The names of its columns are not counted. */
export const backupSize = `SELECT ${TABLE_NAMES.map((table) =>
  `(SELECT ifnull(sum(length(CAST(json_array(${TABLES[table].map(snake).join(', ')}) AS BLOB))), 0) FROM ${table})`).join(' + ')} AS bytes`;

/** Builds a backup from the results of backupQueries, in the same order. */
export function toBackup(results: Record<string, unknown>[][]): Backup {
  const records = Object.fromEntries(TABLE_NAMES.map((table, i) => [table, results[i]!.map((record) =>
    Object.fromEntries(Object.entries(record).map(([k, v]) => [k, JSON_COLUMNS.includes(k) ? JSON.parse(v as string) : v])))]));
  const key = (r: Values) => JSON.stringify([r.entity, r.entityId, r.version]);
  const changed = Map.groupBy(records.change_field!, key);
  return {
    format: FORMAT,
    orgs: records.org,
    rows: Object.fromEntries(ENTITIES.map((entity) => [entity, records[entity]])),
    counts: records.data_count,
    observations: records.observation,
    changes: records.change_set!.map((c) => ({ ...c, fields: (changed.get(key(c)) ?? []).map((f) => ({ field: f.field, old: f.old, new: f.new })) })),
    importRuns: records.import_run,
  } as unknown as Backup;
}

/** Names a record whose ID is a number. */
const numbered = (kind: string, id: unknown, index: number) => (Number.isSafeInteger(id) ? `${kind} ${id}` : `${kind} number ${index + 1}`);

const insertOrgs = (orgs: Org[]) => records(orgs, 'backup, orgs', 'org').map((org, i) => {
  const where = nameOf('org', org.id, i);
  refuse(`${where}, id`, idError(org.id));
  return insert('org', org, where);
});

const insertRows = (rows: Rows) => ENTITIES.flatMap((entity) => records<Values>(rows[entity], `backup, ${entity}`, entity).map((row, i) => {
  const where = nameOf(entity, row.id, i);
  sameKeys(row, columns[entity], where, 'column');
  for (const { field, message } of rowErrors(entity, row)) refuse(`${where}, ${field}`, message);
  return insert(entity, row, where, columns[entity]);
}));

function insertChange({ fields: changed, ...change }: Change, index: number): string[] {
  const { entity, entityId, version } = change;
  const problems = {
    entity: ENTITIES.includes(entity) ? undefined : NOT_AN_ENTITY,
    entityId: idError(entityId),
    version: Number.isSafeInteger(version) && version > 0 ? undefined : NOT_A_VERSION,
  };
  for (const [column, problem] of Object.entries(problems)) refuse(`change number ${index + 1}, ${column}`, problem);
  const where = `${entity} ${entityId} version ${version}`;
  // Not as text: digits and letters at random can look like a key.
  if (change.requestId) refuse(`${where}, requestId`, isUuid(change.requestId) ? undefined : NOT_A_UUID);
  return [insert('change_set', change, where, ['requestId']), ...records(changed, `${where}, fields`, `${where}, field`).map((f) => {
    sameKeys(f, ['field', 'old', 'new'], where, 'column');
    if (!everRecorded(entity).includes(f.field)) refuse(`${where}, field`, NO_SUCH_FIELD);
    checkRecorded(entity, f.field, f.old, `${where}, old`);
    checkRecorded(entity, f.field, f.new, `${where}, new`);
    return insert('change_field', { entity, entityId, version, ...f }, where, ['old', 'new']);
  })];
}

function insertImportRun(run: Values, where: string): string {
  for (const { path, message } of contentErrors(run.meta)) refuse(`${where}, ${['meta', ...path].join('.')}`, message);
  if (!isDate(run.collected)) refuse(`${where}, collected`, BAD_DATE);
  // A hash has the shape of a secret, so it gets its own check.
  if (typeof run.sourceSha256 !== 'string' || !/^[0-9a-f]{64}$/.test(run.sourceSha256)) refuse(`${where}, sourceSha256`, 'This is not a SHA-256 hash.');
  return insert('import_run', run, where, ['meta', 'sourceSha256']);
}

/** The fields that hold nothing but a link or a reference. */
export const POINTERS = [...WEB_LINKS, 'link', 'secretRef'];

/** Checks a value of a field that history or an observation holds as text. */
function checkRecorded(entity: Entity, field: string, value: string | null, where: string): void {
  // The app never cleans the value of an ID field, so a reference there would reach a backup that says it has none.
  if (isIdColumn(field)) return value === null ? undefined : refuse(where, idError(value));
  if (POINTERS.includes(field)) {
    // Whoever may not see a link gets HIDDEN in its place, and history can record that too.
    const schema = ENTITIES.includes(entity) ? fields[entity].shape[field] : undefined;
    const isAccepted = (one: string | null) => one === '' || one === HIDDEN || schema?.safeParse(one).success;
    // One by one, because any entry of a list can be hidden.
    const isFine = !LISTS.includes(field) ? isAccepted(value)
      : value === null || textList(value)?.every((entry) => entry === HIDDEN || schema?.safeParse([entry]).success);
    if (!isFine) refuse(where, 'This is not a link or reference that the field accepts.');
    return;
  }
  if (LISTS.includes(field)) {
    const list = textList(value);
    if (value !== null && !list) refuse(where, 'This is not a list of text, as JSON without extra spaces.');
    // One by one: as JSON, "\n" would add a letter to the word after it.
    for (const entry of list ?? []) refuse(where, textError(entry));
    return;
  }
  if (CONTACTS.includes(field) && typeof value === 'string') return refuse(where, contactError(value));
  for (const { message } of contentErrors(value)) refuse(where, message);
}

/**
 * The list in a JSON text, if that is all the text holds. JSON can hold more than parsing shows,
 * such as the first of two equal keys, so the text must be exactly what the list is written as.
 */
export function textList(value: unknown): string[] | undefined {
  if (typeof value !== 'string') return undefined;
  try {
    const list: unknown = JSON.parse(value);
    return Array.isArray(list) && list.every((entry) => typeof entry === 'string') && JSON.stringify(list) === value ? list : undefined;
  } catch {
    return undefined;
  }
}

function refuse(where: string, message: string | undefined): void {
  if (message) throw new Error(`${where}: ${message}`);
}

/** The list, once it is sure to be a list of objects. */
function records<T extends object>(list: T[], where: string, kind: string): T[] {
  if (!Array.isArray(list)) refuse(where, 'This is not a list.');
  list.forEach((record, i) => { if (!isObject(record)) refuse(`${kind} number ${i + 1}`, 'This is not a record.'); });
  return list;
}

/** One INSERT. Text is checked for secrets and share links, except in the `checked` columns. */
function insert(table: Table, record: Values, where: string, checked: string[] = []): string {
  sameKeys(record, TABLES[table], where, 'column');
  const values = TABLES[table].map((column) => {
    const value = JSON_COLUMNS.includes(column) ? JSON.stringify(record[column]) : record[column];
    if (value === null) return 'NULL';
    if (Number.isSafeInteger(value)) return String(value);
    if (typeof value !== 'string') throw new Error(`${where}, ${column}: This is not text or a whole number.`);
    if (!checked.includes(column)) refuse(`${where}, ${column}`, textError(value));
    return quote(value, `${where}, ${column}`);
  });
  const sql = `INSERT INTO ${table} (${TABLES[table].map(snake).join(', ')}) VALUES (${values.join(', ')})`;
  if (new TextEncoder().encode(sql).length >= MAX_STATEMENT) refuse(where, 'This record is too large for one D1 statement.');
  return sql;
}

function quote(text: string, where: string): string {
  if (text.includes('\0') || !text.isWellFormed()) refuse(where, 'This text has a character that cannot be stored.');
  const quoted = `'${text.replaceAll("'", "''")}'`;
  if (!text.includes(TRANSACTION)) return quoted;
  // Wrangler removes or refuses this phrase in a file, even inside quoted text. So its space becomes
  // a character that the text does not have, and SQL turns that back into a space. It is one call for
  // the whole text, because D1 limits how deep an expression can be.
  let code = 1;
  while (quoted.includes(String.fromCharCode(code))) code++;
  return `replace(${quoted.replaceAll(TRANSACTION, TRANSACTION.replace(' ', String.fromCharCode(code)))}, char(${code}), ' ')`;
}

function sameKeys(record: object, expected: string[], where: string, kind: string): void {
  for (const key of expected) if ((record as Values)[key] === undefined) throw new Error(`${where}, ${key}: This ${kind} is missing.`);
  for (const key of Object.keys(record)) if (!expected.includes(key)) throw new Error(`${where}, ${showName(key)}: This ${kind} is not known.`);
}
