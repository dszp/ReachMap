import { createFileRoute } from '@tanstack/react-router';
import { useMemo } from 'react';
import { outsideOverview } from '../../shared/graph.ts';
import { ConnectionList } from '../components/connection-list.tsx';
import { ConnectionCard, ShortConnectionCard } from '../components/connection-card.tsx';
import { EndLink } from '../components/end-link.tsx';
import { NotListed } from '../components/not-listed.tsx';
import { Page } from '../components/page.tsx';
import { Section } from '../components/section.tsx';
import { Loading } from '../components/states.tsx';
import { toMapData } from '../lib/chart.ts';
import { countOf, kindsOfData, titleOfList } from '../../shared/format.ts';
import { type Records, type RecordsState, cardReports, endOf, endsOf, useRecords } from '../lib/records.ts';
import { useWide } from '../lib/use-wide.ts';
import { ChartSection } from './-parts/chart.tsx';
import { sheetSearch } from './-parts/connection-search.ts';
import { ConnectionSheet } from './-parts/connection.tsx';
import { ArchivedFailed, ArchivedLoading, MapFailed } from './-parts/failed.tsx';

export const Route = createFileRoute('/map')({ component: MapPage, validateSearch: sheetSearch });

const EFFECT = 'so IDs can be shown in place of some names';
function MapPage() {
  // Only the archived records tell how many connections are archived.
  const state = useRecords(() => true);
  return (
    <>
      <Page kind="Map" title="Map">
        {state.archived === 'loading' && <ArchivedLoading effect={EFFECT} />}
        {state.archived === 'failed' && <ArchivedFailed state={state} effect={EFFECT} />}
        {state.data ? <Overview records={state.data} archived={state.archived} /> : state.error ? <MapFailed state={state} /> : <Loading />}
      </Page>
      <ConnectionSheet id={Route.useSearch().connection} />
    </>
  );
}

/** The systems and what connects them. The page of each one has its connections with vendors. */
function Overview({ records, archived }: { records: Records; archived: RecordsState['archived'] }) {
  const map = useMemo(() => toMapData(records, false, true), [records]);
  const outside = outsideOverview(map);
  const isWide = useWide();
  const between = [...records.connections.values()].filter((c) => c.fromVendorId === null && c.toVendorId === null);
  const connections = between.filter((c) => !c.archived);
  const left = archived === 'loaded' ? between.length - connections.length : undefined;
  return (
    <>
      <p className="mt-2">This map shows systems and the connections between them.</p>
      {!map.systems.length && <p className="mt-1">No current systems are recorded.</p>}
      {outside > 0 && <p className="mt-1 font-medium">{`${countOf(outside, 'connection')} with a vendor at one or both ends ${outside === 1 ? 'is' : 'are'} not on it. The page of each system and vendor has them.`}</p>}
      <ChartSection records={records} archived={archived} showsArchived={false} />
      {map.connections.length > 0 && <Section title={`${titleOfList(connections.length, 'connection', left)} between systems`}>
        <ConnectionList connections={connections} endsOf={(connection) => endsOf(records, connection)} reportsOf={(connection) => cardReports(records, connection)} Card={isWide ? ConnectionCard : ShortConnectionCard} />
        <NotListed archived={left} noun="connection" />
      </Section>}
      {map.systems.length > 0 && <Section title={countOf(map.systems.length, 'system')}>
        <ul className="grid gap-x-6 gap-y-1 md:grid-cols-2">
          {map.systems.toSorted((a, b) => a.name.localeCompare(b.name)).map(({ id }) => <li key={id} className="flex flex-wrap items-baseline gap-x-3 wrap-anywhere"><EndLink end={endOf(records, 'system', id!)} /><span className="text-sm text-muted-foreground">{kindsOfData((records.dataOfSystem.get(id!) ?? []).filter((item) => !item.archived).length)}</span></li>)}
        </ul>
      </Section>}
    </>
  );
}
