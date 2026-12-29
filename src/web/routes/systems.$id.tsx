import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { EndLink } from '../components/end-link.tsx';
import { Field, OtherReports, Reports } from '../components/field.tsx';
import { Entry, FieldList } from '../components/field-list.tsx';
import { RecordActions, useAdd } from '../components/record-actions.tsx';
import { ReachFacts } from '../components/ReachFacts.tsx';
import { ReportsFailed, useReports } from '../components/reports.tsx';
import { Section } from '../components/section.tsx';
import { NotRecorded } from '../components/value.tsx';
import { labelOf } from '../../shared/fields.ts';
import { type System, current, endOf } from '../lib/records.ts';
import { ChartSection } from './-parts/chart.tsx';
import { sheetSearch } from './-parts/connection-search.ts';
import { ConnectionSheet } from './-parts/connection.tsx';
import { RecordPage, type Shown } from './-parts/record-page.tsx';
import { ConnectionsSection, DataSection, HistorySection } from './-parts/sections.tsx';

export const Route = createFileRoute('/systems/$id')({ component: SystemPage, validateSearch: sheetSearch });

function SystemPage() {
  const { id } = Route.useParams();
  return (
    <>
      {/* Only the archived records tell how many connections and kinds of data are archived. */}
      <RecordPage
        key={id} entity="system" id={id} find={(records) => records.systems.get(id)}
        needsArchived={() => true}
        effect={(showsAll) => (showsAll ? 'so connections and kinds of data can be missing' : 'so IDs can be shown in place of some names')}
      >
        {(system, shown) => <SystemDetails system={system} {...shown} />}
      </RecordPage>
      <ConnectionSheet id={Route.useSearch().connection} />
    </>
  );
}

function SystemDetails({ system, records, archived, showsAll, shown, leftOut }: { system: System } & Shown) {
  const id = system.id!;
  const report = useReports('system', id);
  const { observations } = report;
  const [allConnections, allData] = [records.connectionsOfSystem.get(id), records.dataOfSystem.get(id)];
  const [connections, data] = [shown(allConnections), shown(allData)];
  const navigate = useNavigate();
  const isArchived = system.archived === 1;
  const addConnection = useAdd('connection', { toSystemId: id }, (added) => void navigate({ to: '/connections/$id', params: { id: added } }));
  const addData = useAdd('data_item', { systemId: id });
  return (
    <>
      <RecordActions entity="system" record={system} name={system.name} />
      <div className="mt-4">
        <FieldList>
          <Entry label={labelOf('system', 'vendorId')}>
            {system.vendorId === null ? <NotRecorded /> : <EndLink end={endOf(records, 'vendor', system.vendorId)} />}
            <Reports entity="system" record={system} field="vendorId" observations={observations} />
          </Entry>
          <Field entity="system" record={system} field="notes" observations={observations} />
          <OtherReports entity="system" record={system} shown={['vendorId', 'notes']} observations={observations} />
        </FieldList>
      </div>
      <ReportsFailed report={report} />
      <Section title="Data and access">
        <ReachFacts kind="system" record={system} reach={records.reachOf('system', id)} records={records} connections={current(allConnections)} held={current(allData)} />
      </Section>
      <ChartSection records={records} archived={archived} center={{ kind: 'system', id }} showsArchived={showsAll} />
      <ConnectionsSection connections={connections} archived={leftOut(allConnections, connections)} records={records} openers={isArchived ? [] : [addConnection]} />
      <DataSection data={data.map((item) => ({ item }))} archived={leftOut(allData, data)} openers={isArchived ? [] : [addData]} />
      <HistorySection records={[{ entity: 'system', id }]} />
    </>
  );
}
