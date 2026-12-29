import { type Backup, type Inventory, type Rows, toRows, toSql } from '../src/shared/inventory.ts';
import { ACCESS_LEVELS } from '../src/shared/model.ts';
import type { Facts, Group } from '../src/shared/relationship.ts';

// Everything here is invented. Tests that run in the browser and in Node use this file too, so it
// imports nothing from Cloudflare.

const id = 'a'.repeat(26);
/** An item link, for text that should not have one. */
export const ID_LINK = `https://start.1password.com/open/i?a=${id}&v=${id}&i=${'d'.repeat(26)}&h=example.1password.com`;
const itemLink = (item: string) => `https://start.1password.com/open/i?a=${id}&v=${id}&i=${item.repeat(26)}&h=example.1password.com`;

type Vendor = Inventory['vendors'][number];
type Connection = Inventory['connections'][number];

const vendor = (v: Pick<Vendor, 'id' | 'name'> & Partial<Vendor>): Vendor => ({
  category: 'Software', connections_seen: 0, status: 'paid', payment_evidence: 'unknown', owner: 'unknown', last_reviewed: 'unknown',
  contract: { term: 'unknown', renewal_date: 'unknown', notice_period: 'unknown', cost: 'unknown', document_link: 'unknown' },
  due_diligence: { record_link: 'unknown', review_date: 'unknown' }, notes: '', ...v,
});
const connection = (c: Pick<Connection, 'id' | 'vendor' | 'from' | 'to'> & Partial<Connection>): Connection => ({
  name: `${c.from} to ${c.to}`, direction: 'one-way', data_types: ['tickets'], access_level: 'read', access_detail: 'unknown',
  sign_in: 'API key', credential_location: 'unknown', turn_off: 'Remove the key.', owner: 'unknown', status: 'enabled',
  last_used: 'no record', last_used_evidence: 'unknown', last_reviewed: 'unknown', source: 'Settings page', confidence: 'high',
  flags: [], finding: '', priority: 0, ...c,
});

/** The three answers that make each group. */
export const FACTS_OF = {
  both: { internal: 'yes', soldToClients: 'yes', clientsUse: 'yes' }, internal: { internal: 'yes', soldToClients: 'no', clientsUse: 'no' }, sold: { internal: 'no', soldToClients: 'yes', clientsUse: 'yes' },
  unknown: { internal: 'unknown', soldToClients: 'unknown', clientsUse: 'unknown' }, unused: { internal: 'no', soldToClients: 'no', clientsUse: 'no' }, clients: { internal: 'no', soldToClients: 'no', clientsUse: 'yes' },
} as const satisfies Record<Group, Facts>;
/** What shows each "no" of a group. Without it, nobody can record the answer. */
export const EVIDENCE_OF = Object.fromEntries(Object.entries(FACTS_OF).map(([group, facts]) => [group, {
  ...(facts.internal === 'no' && { internalEvidence: 'Asked on 2026-01-02' }), ...(facts.soldToClients === 'no' && { soldEvidence: 'Asked on 2026-01-02' }), ...(facts.clientsUse === 'no' && { clientsUseEvidence: 'Asked on 2026-01-02' }),
}])) as Record<Group, Partial<Record<'internalEvidence' | 'soldEvidence' | 'clientsUseEvidence', string>>>;
/** The rest of a vendor's answers, with nothing known. */
export const NO_EVIDENCE = {
  internalEvidence: null, soldEvidence: null, clientsUseEvidence: null, isConnected: 'unknown', connectedEvidence: null, holdsData: 'unknown', holdsEvidence: null, canAccess: 'unknown', accessEvidence: null,
  ifDown: 'unknown', whatStops: null, ifDownEvidence: null, topCall: 'points', topReason: null,
  noStatusPage: null, noSecurityPage: null, noSecurityContact: null, noSupportContact: null,
} as const;
export const NOT_ANSWERED = { isConnected: 'unknown', holdsData: 'unknown', canAccess: 'unknown' } as const;

/** One vendor per access level, each connected to a system that has no vendor. */
const levels = ACCESS_LEVELS.map((level, n) => ({
  vendor: vendor({ id: `level-${level}`, name: `Level ${level}`, connections_seen: 1 }),
  connection: connection({
    id: `mail-${level}`, vendor: `level-${level}`, from: `Level ${level}`, to: 'Mail', access_level: level, ...(level !== 'unknown' && { access_by: 'from' }),
    direction: ['one-way', 'to vendor', 'two-way', 'unknown'][n % 4]!, status: level === 'unknown' ? 'unknown' : 'enabled',
  }),
}));

export const inventory: Inventory = {
  meta: {
    collected: '2026-01-02', scope: 'Invented records for tests', left_out: ['Nothing'], blocked: [],
    not_recorded: { owners: "Most aren't known; ask" }, rules: [{ name: 'No secrets', order: 1 }, null],
  },
  systems: { Mail: 'none', Desk: 'parentco', Docs: 'parentco' },
  vendors: [
    vendor({
      id: 'parentco', name: 'ParentCo', category: 'Helpdesk', owner: 'Alex Example', last_reviewed: '2025-12-01',
      notes: 'NOTES-MARKER', payment_evidence: 'PAYMENT-MARKER',
      contract: { term: '12 months', renewal_date: '2026-03-01', notice_period: '30 days', cost: '$1,200 a year', document_link: 'https://docs.example.com/parentco' },
      due_diligence: { record_link: 'https://docs.example.com/review', review_date: '2025-11-30' },
      credentials: [{ label: 'TITLE-MARKER', link: itemLink('b'), purpose: 'Admin sign-in', last_rotated: '2025-10-01', secret_ref: 'op://REF-MARKER/item/password' }],
    }),
    vendor({ id: 'awkward', name: `O'Brien "A" <b>|x]`, connections_seen: 1, none_found: { status_page: 'unknown', security_page: 'unknown', security_contact: 'unknown', support_contact: 'Asked on 2026-01-02' }, owner: '', notes: `It's "odd"; -- not a comment\nnext /* line */ \\ é 漢 🙂` }),
    vendor({ id: 'formula', name: '=1+1', connections_seen: 2, status: 'unknown', holds_data: { value: 'no', evidence: 'HOLDS-MARKER' },
      has_contract: { value: 'no', evidence: 'A demo from 2025' } }),
    ...levels.map((level) => level.vendor),
  ],
  connections: [
    connection({
      id: 'awkward-desk', vendor: 'awkward', from: `O'Brien "A" <b>|x]`, to: 'Desk', direction: 'two-way', access_level: 'admin', access_by: 'from',
      data_types: ['tickets', 'contacts; and "notes"'], credential_location: 'LOCATION-MARKER', finding: 'FINDING-MARKER',
      flags: ['over-privileged', 'unused'], priority: 1, last_used: '2025-12-31',
      credentials: [
        { label: 'Desk key', link: itemLink('c'), purpose: 'API key', last_rotated: 'unknown' },
        { label: 'NO-LINK-TITLE', link: 'unknown', purpose: 'Recovery codes', last_rotated: 'unknown' },
      ],
    }),
    connection({ id: 'docs-reader', vendor: 'formula', from: 'Docs', to: '=1+1', data_types: ['documents'], access_by: 'to' }),
    connection({ id: 'old-desk', vendor: 'formula', from: '=1+1', to: 'Desk', status: 'disabled', data_types: [], access_level: 'write', access_by: 'from' }),
    ...levels.map((level) => level.connection),
  ],
};

export const run = {
  importedAt: '2026-01-03T04:05:06.000Z', collected: '2026-01-02', sourceSha256: '0'.repeat(64), meta: inventory.meta,
  orgs: [{ id: 'example-org', name: 'Example Org' }],
};

const desk = { orgId: 'example-org', vendorId: null, systemId: 'desk', notes: null, version: 1, archived: 0 } as const;
export const rows: Rows = {
  ...toRows(inventory, 'example-org'),
  data_item: [
    { id: 'desk-tickets', dataType: 'Tickets', contents: 'Requests from clients', sensitivity: 'confidential', about: 'clients', evidence: 'https://docs.example.com/stored', ...desk },
    { id: 'desk-contacts', dataType: 'Contacts', contents: null, sensitivity: 'internal', about: 'unknown', evidence: null, ...desk },
  ],
};

export const counts: Backup['counts'] = [
  { id: 1, dataItemId: 'desk-tickets', count: 1200, countedOn: '2026-01-02', source: 'Counted by hand', kind: 'person', actor: 'alex@example.com', recordedAt: '2026-01-03T05:00:00.000Z' },
  { id: 2, dataItemId: 'desk-tickets', count: 1350, countedOn: '2026-01-03', source: 'demo-pull', kind: 'source', actor: 'demo-pull', recordedAt: '2026-01-03T06:00:00.000Z' },
];
export const observations: Backup['observations'] = [
  { id: 1, entity: 'connection', entityId: 'docs-reader', field: 'accessLevel', source: 'demo-pull', value: 'write', observedAt: '2026-01-03T06:00:00.000Z', actor: 'demo-pull', recordedAt: '2026-01-03T06:00:00.000Z' },
];

const seedSql = [
  ...toSql(rows, run),
  ...counts.map((c) => `INSERT INTO data_count (id, data_item_id, count, counted_on, source, kind, actor, recorded_at)
    VALUES (${c.id}, '${c.dataItemId}', ${c.count}, '${c.countedOn}', '${c.source}', '${c.kind}', '${c.actor}', '${c.recordedAt}')`),
  ...observations.map((o) => `INSERT INTO observation (id, entity, entity_id, field, source, value, observed_at, actor, recorded_at)
    VALUES (${o.id}, '${o.entity}', '${o.entityId}', '${o.field}', '${o.source}', '${o.value}', '${o.observedAt}', '${o.actor}', '${o.recordedAt}')`),
];

/** Fills a database that has tables but no records. It fails if there are records already. */
export async function seed<S>(db: { prepare(sql: string): S; batch(statements: S[]): Promise<unknown> }): Promise<void> {
  await db.batch(seedSql.map((sql) => db.prepare(sql)));
}

/** One system, "Hub", with `n` connections, each from a different vendor. */
export function manyEnds(n: number): Rows {
  const numbers = Array.from({ length: n }, (_, i) => i + 1);
  return toRows({
    meta: { collected: '2026-01-02' },
    systems: { Hub: 'none' },
    vendors: numbers.map((i) => vendor({ id: `end-${i}`, name: `End ${i}`, connections_seen: 1 })),
    connections: numbers.map((i) => connection({ id: `end-${i}-hub`, vendor: `end-${i}`, from: `End ${i}`, to: 'Hub' })),
  }, 'example-org');
}
