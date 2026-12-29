import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { Fragment, useCallback, useMemo } from 'react';
import type { SourceReport } from '../../shared/api.ts';
import { factReports, levelsIn, reportText } from '../../shared/reported.ts';
import { GROUPS, GROUP_LABELS, type Group, type Ties, concernsUs, groupOf, notOursNotice, rankOf, relationshipOf } from '../../shared/relationship.ts';
import { AccessBadge } from '../components/access-badge.tsx';
import { ArchivedMark, EndLink } from '../components/end-link.tsx';
import { BY_NAME, BY_NUMBER, type Column } from '../components/record-table.tsx';
import { useAdd } from '../components/record-actions.tsx';
import { ReportNote } from '../components/report-note.tsx';
import { NotRecorded, Value } from '../components/value.tsx';
import { ACCESS_LEVELS } from '../../shared/values.ts';
import { type AccessLevel, NOT_RECORDED, countOf, describe, isChoice } from '../../shared/format.ts';
import { type Records, type Vendor, type VendorUse, hasUnknownTies, reportsAbout, tiesOfVendor } from '../lib/records.ts';
import { type Filter, ListPage, type Scope } from './-parts/list-page.tsx';

/** Which vendors the list shows. Without one, ours, and those where that isn't known. */
type Show = 'clients' | 'all';
const showOf = (value: unknown): Show | undefined => (value === 'clients' || value === 'all' ? value : undefined);
export const Route = createFileRoute('/')({ component: VendorsPage, validateSearch: (search: Record<string, unknown>): { show?: Show | undefined } => ({ show: showOf(search.show) }) });

/**
 * `uses` has archived ones only while archived records are shown. `levels` has each level of the vendor's current connections
 * once, highest first, and `reported` those that a source reports in place of a recorded one.
 */
type VendorRow = Vendor & { id: string; group: Group; uses: (VendorUse & { reports: SourceReport[] })[]; levels: AccessLevel[]; reported: AccessLevel[]; connectionCount: number; ties: Ties; reports: SourceReport[] };

const toRows = (records: Records, showsArchived: boolean): VendorRow[] => {
  const isComplete = !hasUnknownTies(records);
  return [...records.vendors.values()].map((vendor) => {
    const id = vendor.id!;
    const connections = (records.connectionsOfVendor.get(id) ?? []).filter((c) => !c.archived);
    return {
      ...vendor, id, group: groupOf(vendor), uses: (records.usesOfVendor.get(id) ?? []).filter((use) => showsArchived || !use.archived).map((use) => ({ ...use, reports: reportsAbout(records, 'vendor_use', use.id!) })),
      levels: ACCESS_LEVELS.filter((level) => connections.some((c) => c.accessLevel === level)), reported: levelsIn(connections.flatMap((c) => reportsAbout(records, 'connection', c.id!))),
      connectionCount: connections.length, ties: tiesOfVendor(records, vendor, isComplete), reports: reportsAbout(records, 'vendor', id),
    };
  });
};

/** For a list, which has no room for the day. The page of the vendor has it. */
const reportOf = ({ field, source, value }: SourceReport) => reportText(field, source, value);
const reportsIn = (use: VendorRow['uses'][number], field: string) => use.reports.filter((report) => report.field === field);
/** The filter finds a vendor by these too, and the order goes by them if they are higher: a source can know of access that nobody recorded. */
const reportedText = (levels: AccessLevel[]) => `A source reported: ${levels.map((level) => describe('accessLevel', level)).join(', ')}`;

/** Each organization that uses the vendor has its own status and owner. */
const ofUses = (field: 'status' | 'owner', header: string): Column<VendorRow> => ({
  id: field, header, order: BY_NAME,
  sortBy: ({ uses }) => uses.map((use) => use[field]).filter((value) => value !== null && value !== '').join(', ') || undefined,
  cell: ({ uses }) => (uses.length ? uses.map((use) => <div key={use.id}><Value field={field} value={use[field]} />{use.archived === 1 && <ArchivedMark />}{reportsIn(use, field).map((report) => <ReportNote key={report.source}>{reportOf(report)}</ReportNote>)}</div>) : <NotRecorded />),
  // Some are a whole sentence, and the page of the vendor has all of it. Each has its own line, with the mark first, so that the mark is never cut off.
  card: ({ uses }) => {
    const recorded = uses.filter((use) => use[field] || reportsIn(use, field).length);
    return recorded.length > 0 && recorded.map((use) => (
      <Fragment key={use.id}>
        <span className="line-clamp-1 break-all print:line-clamp-none">{`${header}: `}{use.archived === 1 && <><ArchivedMark />{' '}</>}{describe(field, use[field])}</span>
        {reportsIn(use, field).map((report) => <ReportNote key={report.source}>{reportOf(report)}</ReportNote>)}
      </Fragment>
    ));
  },
});
/** All levels would take several lines. Unknown rights could be admin, so they are always named beside the highest known level. */
function CardLevels({ levels, matched }: { levels: AccessLevel[]; matched: string | undefined }) {
  const highest = levels.find((level) => level !== 'unknown');
  const named = levels.filter((level) => level === highest || level === 'unknown' || level === matched);
  const others = levels.length - named.length;
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
      {named.map((level) => <AccessBadge key={level} level={level} />)}
      {others > 0 && <span>{` and ${countOf(others, 'other')}`}</span>}
    </span>
  );
}
/** Under the name of a vendor that is marked as no concern of ours. It also says why such a vendor is in the list of ours. */
function NotOurs({ row }: { row: VendorRow }) {
  const { ties } = row;
  // That a connection is disabled is on the vendor's page. Here it would take another line.
  const notice = notOursNotice(row, { ...ties, connections: ties.connections === 'no' ? 'no' : 'yes' });
  return notice && <div className="text-sm font-normal md:max-w-72">{notice}</div>;
}
const NO_CONNECTIONS = 'No current connections';
const RelationshipCell = ({ row }: { row: VendorRow }) => <>{relationshipOf(row, row.ties)}{factReports(row.reports).map(({ text }) => <ReportNote key={text}>{text}</ReportNote>)}</>;
const COLUMNS: Column<VendorRow>[] = [
  { id: 'name', header: 'Name', order: BY_NAME, sortBy: (row) => row.name, cell: (row) => (
    <>
      <EndLink end={{ entity: 'vendor', id: row.id, name: row.name, archived: row.archived === 1 }} />
      <NotOurs row={row} />
    </>
  ) },
  {
    id: 'access', header: 'Access', order: ['highest first', 'lowest first'], sortBy: ({ levels, reported }) => (levels.length ? Math.min(...[...levels, ...reported].map((level) => ACCESS_LEVELS.indexOf(level))) : undefined),
    cell: ({ levels, reported }) => (levels.length ? <><span className="flex flex-wrap gap-x-4 gap-y-1">{levels.map((level) => <AccessBadge key={level} level={level} />)}</span>{reported.length > 0 && <ReportNote>{reportedText(reported)}</ReportNote>}</> : NO_CONNECTIONS),
    card: ({ levels, reported }, chosen) => (levels.length ? <><CardLevels levels={levels} matched={chosen.access} />{reported.length > 0 && <ReportNote>{reportedText(reported)}</ReportNote>}</> : NO_CONNECTIONS),
  },
  {
    id: 'connections', header: 'Connections', order: BY_NUMBER, sortBy: (row) => row.connectionCount, cell: (row) => row.connectionCount,
    // Without any, the access says so.
    card: ({ connectionCount: n }) => n > 0 && countOf(n, 'connection'),
  },
  {
    // The order goes by rank, so that all vendors that we use or sell stand together, by name.
    id: 'relationship', header: 'Relationship', order: ['used or sold first', 'clients only first'], sortBy: ({ group }) => rankOf(group),
    cell: (row) => <RelationshipCell row={row} />, card: (row) => <RelationshipCell row={row} />,
  },
  ofUses('status', 'Status'),
  ofUses('owner', 'Owner'),
  { id: 'category', header: 'Category', order: BY_NAME, sortBy: (row) => row.category || undefined, cell: (row) => <Value field="category" value={row.category} /> },
];

// What the Status filter offers beside the usual words. No recorded status can be one of these, because they have a line break.
const OTHER = 'other\n';
const NOTHING = 'nothing\n';
/** Many vendors have a sentence of their own as a status. As options, those would hide the usual words. */
const statusOptionOf = (status: string | null) => (status === null ? NOTHING : isChoice('status', status) ? status : OTHER);
const statusOptionsOf = ({ uses }: VendorRow) => (uses.length ? uses.flatMap((use) => [use.status, ...reportsIn(use, 'status').map(({ value }) => value as string | null)]).map(statusOptionOf) : [NOTHING]);
const STATUS_TEXTS: Record<string, string> = { [OTHER]: 'Other', [NOTHING]: NOT_RECORDED };
const FILTERS: Filter<VendorRow>[] = [
  // It looks among all vendors: "Show" leaves out most of those that are not in use or clients only.
  { id: 'relationship', label: 'Relationship', isBeyondScope: true, matches: (row, value) => row.group === value, valuesOf: () => GROUPS, textOf: (value) => GROUP_LABELS[value as Group] },
  {
    id: 'status', label: 'Status', matches: (row, value) => statusOptionsOf(row).includes(value),
    valuesOf: (rows) => {
      const found = new Set(rows.flatMap(statusOptionsOf));
      return [...[...found].filter((value) => !STATUS_TEXTS[value]).sort(), ...[OTHER, NOTHING].filter((value) => found.has(value))];
    },
    textOf: (value) => STATUS_TEXTS[value] ?? describe('status', value),
  },
  {
    id: 'access', label: 'Access', matches: (row, value) => [...row.levels, ...row.reported].some((level) => level === value),
    valuesOf: () => ACCESS_LEVELS, textOf: (value) => describe('accessLevel', value),
  },
];

const SHOW_OPTIONS = [{ value: 'clients', text: 'Used by clients' }, { value: 'all', text: 'All vendors' }];
const isShown = (row: VendorRow, show: Show | undefined) => show === 'all' || (show === 'clients' ? row.clientsUse === 'yes' : concernsUs(row, row.ties));
function leftOut(n: number, show: Show | undefined): string {
  const which = show === 'clients' ? 'not marked as used by clients' : 'marked as clients only or not in use';
  return `${countOf(n, 'vendor')} ${which} ${n === 1 ? 'is' : 'are'} not shown.`;
}

const BY_RELATIONSHIP = { id: 'relationship', desc: false };

function VendorsPage() {
  const navigate = useNavigate();
  const { show } = Route.useSearch();
  // It takes the place of the address before, so that Back leaves the list.
  const onChoose = useCallback((value: string) => void navigate({ to: '/', search: { show: showOf(value) }, replace: true }), [navigate]);
  const scope = useMemo<Scope<VendorRow>>(() => ({
    label: 'Show', value: show ?? '', usual: 'Ours or unknown', options: SHOW_OPTIONS, onChoose,
    includes: (row) => isShown(row, show), leftOut: (n) => leftOut(n, show),
    nothing: 'No current vendor is among these. Choose “All vendors” under “Show” to see the others.',
  }), [show, onChoose]);
  const add = useAdd('vendor', {}, (id) => void navigate({ to: '/vendors/$id', params: { id } }));
  return <ListPage title="Vendors" noun="vendor" columns={COLUMNS} filters={FILTERS} sorting={BY_RELATIONSHIP} scope={scope} toRows={toRows} needsArchived={hasUnknownTies} effect="so connections and access levels can be missing" add={add} />;
}
