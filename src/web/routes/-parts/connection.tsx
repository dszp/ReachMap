import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { ConnectionDetails } from '../../components/connection-details.tsx';
import { DetailSheet } from '../../components/detail-sheet.tsx';
import { NoSuchRecord } from '../../components/not-found.tsx';
import { editKey, RecordActions } from '../../components/record-actions.tsx';
import { useReports } from '../../components/reports.tsx';
import { Loading } from '../../components/states.tsx';
import { type Connection, endsOf, hasUnknownEnd, type Records, useRecords } from '../../lib/records.ts';
import { useMay } from '../../lib/may.ts';
import { opensForm, useSteady } from '../../lib/editing.tsx';
import { ArchivedFailed, MapFailed } from './failed.tsx';
import { HistorySection } from './sections.tsx';
import { Credentials } from './credentials.tsx';
import { useCloseSheet } from './close-sheet.ts';

/** A connection by ID: its name and details, or what to show in their place. Only its page has the forms and the history. */
export function useConnection(id: string, isPage: boolean): { name: string | undefined; isUnknown: boolean; isArchived: boolean; content: ReactNode } {
  const newest = useRecords((current) => {
    const connection = current.connections.get(id);
    return !connection || hasUnknownEnd(current, [connection]);
  });
  const state = useSteady(newest, newest.data !== undefined && newest.archived !== 'loading');
  const connection = state.data?.connections.get(id);
  if (connection) {
    return {
      name: connection.name, isUnknown: false, isArchived: connection.archived === 1,
      content: (
        <>
          {state.archived === 'failed' && <ArchivedFailed state={state} effect="so IDs are shown in place of some names" />}
          <Details connection={connection} records={state.data} isPage={isPage} />
        </>
      ),
    };
  }
  const waits = { name: undefined, isUnknown: false, isArchived: false };
  if (!state.data) return { ...waits, content: state.error ? <MapFailed state={state} /> : <Loading /> };
  if (state.archived === 'loading') return { ...waits, content: <Loading /> };
  if (state.archived === 'failed') return { ...waits, content: <ArchivedFailed state={state} /> };
  return { ...waits, isUnknown: true, content: <NoSuchRecord noun="connection" /> };
}

function Details({ connection, records, isPage }: { connection: Connection; records: Records | undefined; isPage: boolean }) {
  const report = useReports('connection', connection.id!);
  // Both are loaded on their own. The higher version is the newer one.
  const loaded = report.data && report.data.record.version >= connection.version ? report.data.record : connection;
  // An archived record has no form to edit it, so a newer one would take away the form and the text in it.
  const newest = useSteady(loaded, true);
  return (
    <>
      {isPage && <RecordActions entity="connection" record={newest} name={newest.name} />}
      <ConnectionDetails
        connection={newest} ends={endsOf(records, newest)} observations={report.observations}
        credentials={<Credentials entity="connection" id={connection.id!} isArchived={newest.archived === 1} isReadOnly={!isPage} report={report} />}
      />
      {isPage && <HistorySection records={[{ entity: 'connection', id: connection.id! }]} />}
    </>
  );
}

/** The connection that the address asks for, over the page. */
export function ConnectionSheet({ id }: { id: string | undefined }) {
  return id === undefined ? null : <OpenConnectionSheet key={id} id={id} />;
}
function OpenConnectionSheet({ id }: { id: string }) {
  const { name, isUnknown, isArchived, content } = useConnection(id, false);
  const close = useCloseSheet('connection');
  const canEdit = useMay('edit');
  return (
    <DetailSheet title={name ?? 'Connection'} onDismiss={close}>
      {!isUnknown && (
        <p className="mt-1 flex gap-6">
          <Link to="/connections/$id" params={{ id }} className="link">Open as a page</Link>
          {name && !isArchived && canEdit && <Link to="/connections/$id" params={{ id }} state={opensForm(editKey('connection', id))} className="link">Edit</Link>}
        </p>
      )}
      {content}
    </DetailSheet>
  );
}
