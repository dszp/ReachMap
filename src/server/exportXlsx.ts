import { FULL_NAME, NAME } from '../shared/name.ts';
import type { meta } from 'write-excel-file/features';
import writeXlsxFile, { type Cell } from 'write-excel-file/universal-single-thread';
import type { RecordEntity } from '../shared/api.ts';
import { byAccessInUse, groupByEach, systemsOf, vendorsOf } from '../shared/ends.ts';
import { labelOf, noneText } from '../shared/fields.ts';
import { type FieldValue, NOT_CONFIRMED, NOT_RECORDED, countOf, describe, formatDate, formatDay, formatMoment } from '../shared/format.ts';
import { leftOutOf } from '../shared/left-out.ts';
import { inCharacters, linesOf } from '../shared/lines.ts';
import { isDate } from '../shared/model.ts';
import { doCountsDiffer, doubtedStatus, latestOf, reportText } from '../shared/reported.ts';
import { fold } from '../shared/search.ts';
import { ACCESS_FACTS, CONNECTED_FACTS, HOLDS_FACTS, NOT_PROOF } from '../shared/legend.ts';
import { CAN_IN, reachesOf, targetsOf } from '../shared/reach.ts';
import { FACTS, NONE_OF } from '../shared/values.ts';
import { isDisputed, notOursNotice, ranksOf, relationshipOf, tiesOf } from '../shared/relationship.ts';
import type { ExportData } from './export.ts';

// The workbook. Someone may read it on paper while the app is down, so each sheet prints with its
// date, and says what it can't show. What it gets has no password manager links in it any more.

type Made = { at: string; timeZone: string; by: string };
/** What a cell holds: text, a number, or a date as YYYY-MM-DD. */
type Value = string | number | { date: string };
type Row = { entity: RecordEntity; id: string; values: Value[] };
type Column = {
  label: string;
  /** In characters. Up to 180 on a page print at 8 points or more, in LibreOffice too, whose characters are wider than Excel's. */
  width: number;
  /** The fields that it shows. What a source reports about them is in the last column. */
  fields: readonly string[];
};
type Sheet = {
  name: string; columns: Column[]; rows: Row[];
  /** For a sheet that is two pages wide: how many columns are on the first. The second has the first column again. */
  firstPage?: number;
};

/** Excel takes no more in one cell. */
const MAX_CELL = 32_767;
const CUT = '… [cut here: Excel takes no more in one cell]';
/** A row can't be higher than 409 points, and paper shows nothing of the rest. This is under it, for a font that is a little wider. */
const MAX_LINES = 22;
const CONTINUED = ' (continued)';
/** Shown as "2 Jan 2026", which reads the same everywhere. */
const DATE_FORMAT = 'd mmm yyyy';
const NUMBER_FORMAT = '0';
/** Excel reads text that starts like this as a formula when someone edits the cell, unless its format is text. */
const LIKE_A_FORMULA = /^[\s=+\-@]/;

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const byName = <T>(nameOf: (record: T) => string) => (a: T, b: T) => compare(fold(nameOf(a)), fold(nameOf(b)));
const DISAGREES = 'A source disagrees';

function sheetsOf({ named, vendors, contracts, systems, connections, dataItems, reports }: ExportData, { timeZone }: Made): Sheet[] {
  const namesOf = { vendor: new Map(named.vendor.map((v) => [v.id, v])), system: new Map(named.system.map((s) => [s.id, s])) };
  const nameOf = (entity: 'vendor' | 'system', id: string | null): string => {
    const found = namesOf[entity].get(id ?? '');
    return found ? `${found.name}${found.archived ? ' (archived)' : ''}` : id ?? NOT_RECORDED;
  };
  const endOf = (vendorId: string | null, systemId: string | null) => (systemId === null ? nameOf('vendor', vendorId) : nameOf('system', systemId));
  const ownerOf = new Map(named.system.map((s) => [s.id, s.vendorId]));
  /** Which end has the access. */
  const holderOf = (c: ExportData['connections'][number]) => {
    const [from, to] = [endOf(c.fromVendorId, c.fromSystemId), endOf(c.toVendorId, c.toSystemId)];
    return c.accessBy === 'from' ? from : c.accessBy === 'to' ? to : c.accessBy === 'both' ? `${from} and ${to}` : NOT_CONFIRMED.toLowerCase();
  };
  const rankOf = ranksOf(named.vendor);
  /** What belongs to the vendors that we use or sell first, then by name. */
  const byRank = <T>(vendorIdOf: (record: T) => string | null, nameOf: (record: T) => string) => (a: T, b: T) => rankOf(vendorIdOf(a)) - rankOf(vendorIdOf(b)) || byName(nameOf)(a, b);
  /** A field as the app shows it. The name of a record stands for its ID. */
  const words = (field: string, value: FieldValue): string => (value !== null && /vendorId$/i.test(field) ? nameOf('vendor', String(value)) : value !== null && /systemId$/i.test(field) ? nameOf('system', String(value))
    : field === 'statusPages' && Array.isArray(value) && value.length ? value.join('\n') : describe(field, value));
  const dated = (field: string, value: string | null): Value => (isDate(value) && value >= '1901' ? { date: value } : words(field, value));

  const reportsOf = Map.groupBy(reports, ({ entity, entityId }) => `${entity}/${entityId}`);
  /** Adds what sources report about the fields that the sheet shows. `also` is one more thing that differs. */
  const withReports = (name: string, columns: Column[], rows: (Row & { also?: string })[], width = 20): Sheet => {
    const shown = new Set(columns.flatMap(({ fields }) => fields));
    return {
      name, columns: [...columns, { label: DISAGREES, width, fields: [] }],
      rows: rows.map(({ entity, id, values, also }) => {
        const found = (reportsOf.get(`${entity}/${id}`) ?? []).filter(({ field }) => shown.has(field))
          .map(({ field, source, value, observedAt }) => `${labelOf(entity, field)}: ${reportText(field, source, typeof value === 'string' && /Id$/.test(field) ? words(field, value) : value)}, on ${formatDay(observedAt, timeZone)}`);
        return { entity, id, values: [...values, [...(also ? [also] : []), ...found].join('\n') || 'No'] };
      }),
    };
  };

  const doubted = doubtedStatus(reports);
  const connectionsOfVendor = groupByEach(connections, (c) => vendorsOf(c, ownerOf));
  const connectionsOfSystem = groupByEach(connections, systemsOf);
  const sorted = connections.toSorted(byAccessInUse(rankOf));
  const hasFindings = connections.some((c) => 'finding' in c);
  const reachOf = reachesOf({ vendors, systems: named.system, connections, dataItems }, doubted);
  const withEvidence = (text: string, evidence: string | null) => `${text}${evidence === null ? '' : `\nEvidence: ${evidence}`}`;
  /** Connected to, holds data and can access data, for a vendor or a system. */
  const reachRow = (entity: 'vendor' | 'system', record: { id?: string | undefined; name: string; connectedEvidence: string | null; holdsEvidence: string | null; accessEvidence: string | null }, what: string): Row => {
    const id = record.id!;
    const { connected, holds, access } = reachOf(entity, id);
    const targets = targetsOf((entity === 'vendor' ? connectionsOfVendor : connectionsOfSystem).get(id) ?? [], entity, id, ownerOf, doubted);
    const held = dataItems.filter((item) => (entity === 'system' ? item.systemId === id : (item.vendorId ?? ownerOf.get(item.systemId ?? '')) === id));
    return {
      entity, id, values: [
        record.name, what, withEvidence(CONNECTED_FACTS[connected].name, record.connectedEvidence), withEvidence(HOLDS_FACTS[holds].name, record.holdsEvidence),
        held.map((item) => `${item.dataType} (${words('sensitivity', item.sensitivity).toLowerCase()}, whose: ${words('about', item.about).toLowerCase()})`).join('\n') || NOT_RECORDED,
        withEvidence(ACCESS_FACTS[access].name, record.accessEvidence),
        CAN_IN.flatMap(([can, label]) => (targets.has(can) ? [`${label}: ${targets.get(can)!.map((t) => `${nameOf(t.kind, t.id)}${t.lastUsed ? '' : '*'}`).join(', ')}`] : [])).join('\n') || NOT_RECORDED,
      ],
    };
  };

  return [
    withReports('Data and access', [
      { label: 'Vendor or system', width: 22, fields: ['name'] }, { label: 'What it is', width: 15, fields: [] }, { label: 'Connected to', width: 20, fields: ['isConnected', 'connectedEvidence'] }, { label: 'Holds data', width: 26, fields: ['holdsData', 'holdsEvidence'] },
      { label: 'Data that it holds', width: 26, fields: [] }, { label: 'Can access data', width: 22, fields: ['canAccess', 'accessEvidence'] }, { label: 'Where (* use not confirmed)', width: 33, fields: [] },
    ], [
      ...vendors.toSorted(byRank((v) => v.id!, (v) => v.name)).map((v) => reachRow('vendor', v, 'Vendor')),
      ...systems.toSorted(byRank((s) => s.vendorId, (s) => s.name)).map((s) => reachRow('system', s, s.vendorId === null ? 'System' : `System of ${nameOf('vendor', s.vendorId)}`)),
    ], 16),
    withReports('Systems', [
      { label: 'System', width: 28, fields: ['name'] }, { label: 'Vendor', width: 24, fields: ['vendorId'] }, { label: 'Connections', width: 14, fields: [] }, { label: 'Kinds of data', width: 14, fields: [] }, { label: 'Notes', width: 60, fields: ['notes'] },
    ], systems.toSorted(byRank((s) => s.vendorId, (s) => s.name)).map((s) => ({
      entity: 'system', id: s.id!, values: [s.name, nameOf('vendor', s.vendorId), connectionsOfSystem.get(s.id!)?.length ?? 0, dataItems.filter((item) => item.systemId === s.id).length, words('notes', s.notes)],
    }))),
    { ...withReports('Connections', [
      { label: 'Connection', width: 24, fields: ['name'] }, { label: 'Organization', width: 14, fields: ['orgId'] }, { label: 'From and to', width: 31, fields: ['fromVendorId', 'fromSystemId', 'toVendorId', 'toSystemId'] },
      { label: 'Provided by', width: 22, fields: ['vendorId'] }, { label: 'Access level', width: 17, fields: ['accessLevel', 'accessBy'] }, { label: 'Status', width: 12, fields: ['status'] }, { label: 'How to turn it off', width: 60, fields: ['turnOff'] },
      { label: 'Access detail', width: 18, fields: ['accessDetail'] }, { label: 'Sign-in', width: 14, fields: ['signIn'] }, { label: 'Owner', width: 14, fields: ['owner'] },
      { label: 'Last used', width: 13, fields: ['lastUsed'] }, { label: 'Evidence of last use', width: 16, fields: ['lastUsedEvidence'] }, { label: 'Last reviewed', width: 13, fields: ['lastReviewed'] }, { label: 'Source and confidence', width: 20, fields: ['source', 'confidence'] },
      ...(hasFindings ? [{ label: 'Findings', width: 28, fields: ['priority', 'flags', 'finding'] }] : []),
    ], sorted.map((c) => ({
      entity: 'connection', id: c.id!, values: [
        c.name, c.orgId, `From: ${endOf(c.fromVendorId, c.fromSystemId)}\nTo: ${endOf(c.toVendorId, c.toSystemId)}`, nameOf('vendor', c.vendorId), `${words('accessLevel', c.accessLevel)}\nHeld by: ${holderOf(c)}`, words('status', c.status), words('turnOff', c.turnOff),
        words('accessDetail', c.accessDetail), words('signIn', c.signIn), words('owner', c.owner),
        dated('lastUsed', c.lastUsed), words('lastUsedEvidence', c.lastUsedEvidence), dated('lastReviewed', c.lastReviewed), `${words('source', c.source)}${c.source === null && c.confidence === null ? '' : `\nConfidence: ${words('confidence', c.confidence)}`}`,
        ...(hasFindings ? [`Priority: ${words('priority', c.priority ?? 0)}\nFlags: ${words('flags', c.flags ?? [])}\nFinding: ${words('finding', c.finding ?? null)}`] : []),
      ],
    })), hasFindings ? 20 : 48), firstPage: 7 },
    withReports('Flow', [
      { label: 'Connection', width: 24, fields: ['name'] }, { label: 'From', width: 21, fields: ['fromVendorId', 'fromSystemId'] }, { label: 'To', width: 21, fields: ['toVendorId', 'toSystemId'] }, { label: 'Provided by', width: 17, fields: ['vendorId'] },
      { label: 'Direction', width: 17, fields: ['flow'] }, { label: 'Access level', width: 14, fields: ['accessLevel'] }, { label: 'Data', width: 20, fields: ['dataTypes'] }, { label: 'Status', width: 12, fields: ['status'] }, { label: 'Organization', width: 14, fields: ['orgId'] },
    ], sorted.map((c) => ({
      entity: 'connection', id: c.id!, values: [
        c.name, endOf(c.fromVendorId, c.fromSystemId), endOf(c.toVendorId, c.toSystemId), nameOf('vendor', c.vendorId), words('flow', c.flow), words('accessLevel', c.accessLevel), words('dataTypes', c.dataTypes), words('status', c.status), c.orgId,
      ],
    }))),
    { ...withReports('Data held', [
      { label: 'Kind of data', width: 22, fields: ['dataType'] }, { label: 'Held by', width: 24, fields: ['systemId', 'vendorId'] }, { label: 'Vendor', width: 20, fields: [] }, { label: 'Sensitivity', width: 14, fields: ['sensitivity'] },
      { label: 'Whose data', width: 16, fields: ['about'] }, { label: 'What it holds', width: 40, fields: ['contents'] },
      { label: 'Records', width: 12, fields: [] }, { label: 'Counted on', width: 13, fields: [] }, { label: 'Source of the count', width: 19, fields: [] },
      { label: 'Evidence', width: 70, fields: ['evidence'] }, { label: 'Organization', width: 14, fields: ['orgId'] }, { label: 'Notes', width: 44, fields: ['notes'] },
    ], dataItems.map((item) => ({ item, holder: endOf(item.vendorId, item.systemId), vendorId: item.vendorId ?? ownerOf.get(item.systemId ?? '') ?? null })).sort((a, b) => byRank<typeof a>(({ vendorId }) => vendorId, ({ holder }) => holder)(a, b) || byName<typeof a>(({ item }) => item.dataType)(a, b)).flatMap(({ item, holder, vendorId }) => {
      const latest = latestOf(item.counts);
      // One row for each count, so that a number stays a number.
      return (latest.length ? latest : [undefined]).map((entry, i) => ({
        entity: 'data_item' as const, id: i ? '' : item.id!, ...(doCountsDiffer(latest) && { also: 'The counts differ.' }), values: [
          item.dataType, holder, nameOf('vendor', vendorId), words('sensitivity', item.sensitivity), words('about', item.about), i ? 'As above' : words('contents', item.contents),
          ...(entry ? [entry.count, { date: entry.countedOn }, entry.kind === 'person' ? `${entry.source} (counted by a person)` : `From ${entry.source}`] : [NOT_RECORDED, NOT_RECORDED, NOT_RECORDED]),
          i ? 'As above' : words('evidence', item.evidence), item.orgId, i ? 'As above' : words('notes', item.notes),
        ],
      }));
    }), 28), firstPage: 9 },
    { ...withReports('Vendors', [
      { label: 'Vendor', width: 24, fields: ['name'] }, { label: 'Category', width: 20, fields: ['category'] }, { label: 'Relationship', width: 28, fields: [] },
      ...FACTS.map(([fact, evidence]) => ({ label: labelOf('vendor', fact), width: 36, fields: [fact, evidence] })),
      { label: 'Website', width: 24, fields: ['website'] }, { label: 'Status pages', width: 30, fields: ['statusPages', NONE_OF.statusPages] },
      { label: 'Security page', width: 26, fields: ['securityPage', NONE_OF.securityPage] }, { label: 'Security contact', width: 28, fields: ['securityContact', NONE_OF.securityContact] }, { label: 'Support contact', width: 28, fields: ['supportContact', NONE_OF.supportContact] },
    ], vendors.toSorted(byRank((v) => v.id!, (v) => v.name)).map((v) => {
      // Only current records count, and all of them are here.
      const current = <T extends object>(records: T[] = []) => records.map(() => ({ archived: 0 as const }));
      const ties = tiesOf({
        connections: (connectionsOfVendor.get(v.id!) ?? []).map(({ id, status }) => ({ id, status, archived: 0 })), doubted, isDisputed: isDisputed(v, reportsOf.get(`vendor/${v.id}`) ?? []), systems: current(systems.filter((s) => s.vendorId === v.id)),
        contracts: current(contracts.filter((use) => use.vendorId === v.id)), data: current(dataItems.filter((item) => (item.vendorId ?? ownerOf.get(item.systemId ?? '')) === v.id)),
      });
      const notice = notOursNotice(v, ties);
      return {
        entity: 'vendor', id: v.id!, values: [
          v.name, words('category', v.category), [relationshipOf(v, ties), ...(notice ? [notice] : [])].join('\n'),
          ...FACTS.map(([fact, evidence]) => (v[fact] === 'unknown' && v[evidence] === null ? words(fact, v[fact]) : `${words(fact, v[fact])}\nEvidence: ${words(evidence, v[evidence])}`)),
          words('website', v.website), noneText(v, 'statusPages') ?? words('statusPages', v.statusPages), noneText(v, 'securityPage') ?? words('securityPage', v.securityPage),
          noneText(v, 'securityContact') ?? words('securityContact', v.securityContact), noneText(v, 'supportContact') ?? words('supportContact', v.supportContact),
        ],
      };
    })), firstPage: 6 },
    withReports('If it is down', [
      { label: 'Vendor', width: 24, fields: ['name'] }, ...(['ifDown', 'whatStops', 'ifDownEvidence', 'topCall', 'topReason'] as const).map((field, i) => ({ label: labelOf('vendor', field), width: [20, 34, 34, 20, 32][i]!, fields: [field] })),
    ], vendors.toSorted(byRank((v) => v.id!, (v) => v.name)).map((v) => ({
      entity: 'vendor', id: v.id!, values: [v.name, words('ifDown', v.ifDown), words('whatStops', v.whatStops), words('ifDownEvidence', v.ifDownEvidence), words('topCall', v.topCall), words('topReason', v.topReason)],
    })), 16),
    { ...withReports('Contracts', [
      { label: 'Vendor', width: 24, fields: ['vendorId'] }, { label: 'Organization', width: 14, fields: ['orgId'] }, { label: 'Status', width: 15, fields: ['status'] }, { label: 'Owner', width: 20, fields: ['owner'] }, { label: 'Contract', width: 20, fields: ['hasContract', 'contractEvidence', 'contractTerm'] },
      { label: 'Renewal date', width: 13, fields: ['renewalDate'] }, { label: 'Notice period', width: 18, fields: ['noticePeriod'] }, { label: 'Cost', width: 22, fields: ['cost'] }, { label: 'Payment evidence', width: 30, fields: ['paymentEvidence'] }, { label: 'Contract link', width: 36, fields: ['contractLink'] },
      { label: 'Last reviewed', width: 13, fields: ['lastReviewed'] }, { label: 'Due diligence review date', width: 14, fields: ['diligenceReviewDate'] }, { label: 'Due diligence link', width: 34, fields: ['diligenceLink'] }, { label: 'Notes', width: 36, fields: ['notes'] },
    ], contracts.map((use) => ({ use, vendor: nameOf('vendor', use.vendorId) })).sort((a, b) => byRank<typeof a>(({ use }) => use.vendorId, ({ vendor }) => vendor)(a, b)).map(({ use, vendor }) => ({
      entity: 'vendor_use', id: use.id!, values: [
        vendor, use.orgId, words('status', use.status), words('owner', use.owner), `${withEvidence(words('hasContract', use.hasContract), use.contractEvidence)}\nTerm: ${words('contractTerm', use.contractTerm)}`, dated('renewalDate', use.renewalDate), words('noticePeriod', use.noticePeriod), words('cost', use.cost),
        words('paymentEvidence', use.paymentEvidence), words('contractLink', use.contractLink), dated('lastReviewed', use.lastReviewed), dated('diligenceReviewDate', use.diligenceReviewDate), words('diligenceLink', use.diligenceLink), words('notes', use.notes),
      ],
    })), 22), firstPage: 9 },
  ];
}

/** The indent keeps a text away from the line before it, and from what the cell before it has. It takes about two characters. */
const LOOK = { wrap: true, alignVertical: 'top', align: 'left', indent: 1 } as const;
const INDENT = 2;
const textCell = (text: string, look: object = {}): Cell => ({ value: text, type: String, ...LOOK, ...(LIKE_A_FORMULA.test(text) && { format: '@' }), ...look });
const headCell = (text: string): Cell => textCell(text, { fontWeight: 'bold', backgroundColor: '#e4e4e4' });
function toCell(value: Value): Cell {
  if (typeof value === 'number') return { value, type: Number, format: NUMBER_FORMAT, alignVertical: 'top' };
  if (typeof value === 'object') return { value: new Date(value.date), type: Date, format: DATE_FORMAT, align: 'left', indent: 1, alignVertical: 'top' };
  return textCell(value);
}

/** What had to change so that Excel and paper can show it. */
type Fixes = { cut: number };
/** One text as Excel can hold it. */
function storable(text: string, fixes: Fixes): string {
  // Only a line break may change here. The text has no references any more, and dropping a character could put one together.
  const plain = text.replace(/\r\n?/g, '\n');
  if (plain.length <= MAX_CELL) return plain;
  fixes.cut++;
  return plain.slice(0, MAX_CELL - CUT.length).toWellFormed() + CUT;
}
/** A row of the map as one or more rows of the sheet. A text that is too high for one goes on in the next. */
function toRows({ values }: Row, columns: Column[], fixes: Fixes): Cell[][] {
  const parts = values.map((value, i) => {
    if (typeof value !== 'string') return [toCell(value)];
    const text = storable(value, fixes);
    const lines = linesOf(text, columns[i]!.width - 1 - INDENT, inCharacters);
    return Array.from({ length: Math.ceil(lines.length / MAX_LINES) }, (_, n) => textCell(text.slice(lines[n * MAX_LINES]!.start, lines[Math.min(lines.length, (n + 1) * MAX_LINES) - 1]!.end)));
  });
  const name = storable(values[0] as string, { cut: 0 }).slice(0, 200).toWellFormed();
  return Array.from({ length: Math.max(...parts.map((part) => part.length)) }, (_, n) => parts.map((part, i) => part[n] ?? (i ? null : textCell(name + CONTINUED))));
}

function aboutOf({ collected, notice, leftOut }: ExportData, { at, timeZone, by }: Made, sheets: Sheet[], fixes: Fixes): Cell[][] {
  const fact = (label: string, ...texts: string[]) => texts.map((text, i): Cell[] => [i ? null : textCell(label, { fontWeight: 'bold' }), textCell(text)]);
  return [
    [textCell(FULL_NAME, { fontWeight: 'bold', fontSize: 16, wrap: false }), null],
    ...(notice ? fact('Notice', notice) : []),
    ...fact('Made', `${formatMoment(at, timeZone)} (${timeZone})`),
    ...fact('Made by', by),
    ...fact('Data collected', collected ? formatDate(collected) : 'Collection date not recorded'),
    ...fact('Findings', leftOut.findings === null ? 'Included' : 'Not included'),
    ...sheets.map(({ name, rows }, i): Cell[] => [i ? null : textCell('Rows in each sheet', { fontWeight: 'bold' }), textCell(`${name}: ${countOf(rows.length, 'row')}`)]),
    ...fact('Left out', ...leftOutOf(leftOut), `Text over the limit of a cell (${countOf(fixes.cut, 'text')} cut)`, 'Record IDs and history'),
    ...fact('How to read it',
      '“Not recorded” means that nobody entered a value. “No” under “A source disagrees” means that no source reported something else.',
      `“Not confirmed” means that nobody has shown it yet. It never means no. ${NOT_PROOF}`,
      '“(archived)” after a name means that a current record still refers to an archived vendor or system.',
      '“(continued)” after a name means that the row goes on from the row above, because its text is too long for one row.',
      '“Data held” has a row for each count, so one kind of data can have several.',
      'Times are in the time zone of the person who made this file.'),
  ];
}

const WORKSHEET = 'xl/worksheets/sheet{id}.xml';
/** What `paper` needs of a sheet, beside what the library reads. */
type PaperSheet = { sheet?: string; title?: string; made?: string; firstPage?: number | undefined };
/** Changes the one place that the library has for something. If a new version of it has none or several, Excel could refuse the file, so nothing is written. */
function put(xml: string, name: string, find: RegExp, make: (found: string) => string): string {
  const found = xml.match(find) ?? [];
  if (found.length !== 1) throw new Error(`write-excel-file wrote ${found.length} places for ${name}, and there must be one`);
  return xml.replace(find, () => make(found[0]));
}
/** The first row again on each page, and the first column on a second page beside it. */
export function withPrintTitles(xml: string, sheets: PaperSheet[]): string {
  const titles = sheets.map(({ sheet, firstPage }, i) => (i ? `<definedName name="_xlnm.Print_Titles" localSheetId="${i}">${firstPage ? `'${sheet}'!$A:$A,` : ''}'${sheet}'!$1:$1</definedName>` : ''));
  return put(xml, 'the names in the workbook', /<definedNames\b[^>]*>/g, (tag) => {
    if (!tag.endsWith('/>')) throw new Error('write-excel-file wrote names in the workbook, and they would be lost');
    return `<definedNames>${titles.join('')}</definedNames>`;
  });
}
const forXml = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;');
/** In a header, "&" starts a code, such as &L for the left side and &P for the page. */
const plainInHeader = (text = '') => text.replaceAll('&', '&&');
/** At 11 points, 73% prints as 8. */
const TWO_PAGES = '<pageSetup paperSize="1" scale="73" pageOrder="overThenDown" orientation="landscape"/>';
/** Letter paper, one or two pages wide, with lines between the cells and the date on each page. The library has no options for these. */
const paper = {
  files: {
    transform: {
      [WORKSHEET]: {
        transform: (xml: string, { title, made, firstPage }: PaperSheet) => {
          const head = `&L${plainInHeader(title)}&R${plainInHeader(made)}`;
          // The order of the parts is fixed: margins, page setup, header and footer, page breaks.
          const setup = `${firstPage ? TWO_PAGES : '<pageSetup paperSize="1" orientation="landscape" fitToWidth="1" fitToHeight="0"/>'
          }<headerFooter><oddHeader>${forXml(head)}</oddHeader><oddFooter>${forXml('&CPage &P of &N')}</oddFooter></headerFooter>${
            firstPage ? `<colBreaks count="1" manualBreakCount="1"><brk id="${firstPage}" max="1048575" man="1"/></colBreaks>` : ''}`;
          const fitted = firstPage ? xml : put(xml, 'the settings of a sheet', /<worksheet\b[^>]*>/g, (tag) => `${tag}<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>`);
          const withMargins = put(fitted, 'the margins', /<pageMargins\b[^>]*\/>/g, () => '<printOptions gridLines="1"/><pageMargins left="0.3" right="0.3" top="0.6" bottom="0.5" header="0.25" footer="0.25"/>');
          return put(withMargins, 'the page setup', /<pageSetup\b[^>]*\/>/g, () => setup);
        },
      },
      'xl/workbook.xml': { transform: withPrintTitles },
    },
  },
} as unknown as ReturnType<typeof meta>;

/** `made.timeZone` is that of the person who asks. */
export function toWorkbook(data: ExportData, made: Made): Promise<ArrayBuffer> {
  const sheets = sheetsOf(data, made);
  const fixes: Fixes = { cut: 0 };
  const tables = sheets.map(({ name, columns, rows, firstPage }) => ({
    name, firstPage, columns: columns.map(({ width }) => ({ width })), stickyRowsCount: 1,
    cells: [columns.map(({ label }) => headCell(label)), ...(rows.length ? rows.flatMap((row) => toRows(row, columns, fixes)) : [[textCell('None recorded')]])],
  }));
  const about = { name: 'About', firstPage: undefined, columns: [{ width: 24 }, { width: 110 }], stickyRowsCount: 0, cells: aboutOf(data, made, sheets, fixes) };
  return writeXlsxFile([about, ...tables].map(({ name, firstPage, columns, stickyRowsCount, cells }) => ({
    sheet: name, columns, data: cells, orientation: 'landscape' as const, ...(stickyRowsCount && { stickyRowsCount }),
    ...{ title: `${NAME}: ${name}`, made: `Made ${formatMoment(made.at, made.timeZone)}`, firstPage } satisfies PaperSheet,
  })), { fontFamily: 'Calibri', fontSize: 11, features: [paper] }).toArrayBuffer();
}
