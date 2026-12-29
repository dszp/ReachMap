import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { ArchivedMark, EndLink } from '../components/end-link.tsx';
import { BY_NAME, BY_NUMBER, type Column } from '../components/record-table.tsx';
import { useAdd } from '../components/record-actions.tsx';
import { NotRecorded } from '../components/value.tsx';
import { countOf, kindsOfData } from '../../shared/format.ts';
import { type End, type Records, type System, endOf } from '../lib/records.ts';
import { ListPage } from './-parts/list-page.tsx';

export const Route = createFileRoute('/systems/')({ component: SystemsPage });

/** The counts are of current records. */
type SystemRow = System & { id: string; vendor: End | undefined; connectionCount: number; dataCount: number };

const countCurrent = (records: { archived: 0 | 1 }[] = []) => records.filter((record) => !record.archived).length;
const toRows = (records: Records): SystemRow[] => [...records.systems.values()].map((system) => ({
  ...system, id: system.id!, vendor: system.vendorId === null ? undefined : endOf(records, 'vendor', system.vendorId),
  connectionCount: countCurrent(records.connectionsOfSystem.get(system.id!)), dataCount: countCurrent(records.dataOfSystem.get(system.id!)),
}));
const hasUnknownVendor = (records: Records) => [...records.systems.values()].some((system) => system.vendorId !== null && !records.vendors.has(system.vendorId));

const COLUMNS: Column<SystemRow>[] = [
  { id: 'name', header: 'Name', order: BY_NAME, sortBy: (row) => row.name, cell: (row) => <EndLink end={{ entity: 'system', id: row.id, name: row.name, archived: row.archived === 1 }} /> },
  {
    id: 'vendor', header: 'Vendor', order: BY_NAME, sortBy: ({ vendor }) => vendor && (vendor.name ?? vendor.id),
    cell: ({ vendor }) => (vendor ? <EndLink end={vendor} /> : <NotRecorded />),
    // As text: a second link to tap needs a line of its own.
    card: ({ vendor }) => vendor && <>{`Vendor: ${vendor.name ?? vendor.id}`}{vendor.archived && <ArchivedMark />}</>,
  },
  { id: 'connections', header: 'Connections', order: BY_NUMBER, sortBy: (row) => row.connectionCount, cell: (row) => row.connectionCount, card: (row) => countOf(row.connectionCount, 'connection') },
  { id: 'data', header: 'Kinds of data', order: BY_NUMBER, sortBy: (row) => row.dataCount, cell: (row) => row.dataCount, card: (row) => kindsOfData(row.dataCount) },
];

function SystemsPage() {
  const navigate = useNavigate();
  const add = useAdd('system', {}, (id) => void navigate({ to: '/systems/$id', params: { id } }));
  return <ListPage title="Systems" noun="system" columns={COLUMNS} toRows={toRows} needsArchived={hasUnknownVendor} effect="so IDs are shown in place of some names" add={add} />;
}
