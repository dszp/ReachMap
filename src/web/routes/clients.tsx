import { createFileRoute } from '@tanstack/react-router';
import { type RowId, rowIdOf } from '../../shared/clients.ts';
import { Page } from '../components/page.tsx';
import { Loading } from '../components/states.tsx';
import { useRecords } from '../lib/records.ts';
import { ClientsData } from './-parts/clients.tsx';
import { MapFailed } from './-parts/failed.tsx';

/** The open row. It names no vendor, so it can stand in the address, and Back closes it. */
export const Route = createFileRoute('/clients')({ component: ClientsPage, validateSearch: (search: Record<string, unknown>): { row?: RowId | undefined } => ({ row: rowIdOf(search.row) }) });

function ClientsPage() {
  const state = useRecords(() => false);
  const { row } = Route.useSearch();
  return (
    <Page kind="Clients’ data" title="Who has our clients’ data">
      <p className="mt-2">Every vendor in use counts once. Select a row to list its vendors.</p>
      {state.data ? <ClientsData records={state.data} selected={row} /> : state.error ? <MapFailed state={state} /> : <Loading />}
    </Page>
  );
}
