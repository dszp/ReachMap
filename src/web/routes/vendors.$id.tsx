import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { FACTS } from '../../shared/values.ts';
import { labelOf } from '../../shared/fields.ts';
import { notOursNotice, relationshipOf } from '../../shared/relationship.ts';
import type { ObservationEntry } from '../../shared/api.ts';
import type { HeldData } from '../components/DataCatalog.tsx';
import { ArchivedMark, EndLink } from '../components/end-link.tsx';
import { Field, OtherReports, Reports } from '../components/field.tsx';
import { Entry, FieldList } from '../components/field-list.tsx';
import { type FormOpener, Forms } from '../components/forms.tsx';
import { RecordActions, useAdd } from '../components/record-actions.tsx';
import { ReachFacts } from '../components/ReachFacts.tsx';
import { ReportsFailed, useReports } from '../components/reports.tsx';
import { Section } from '../components/section.tsx';
import { Loading } from '../components/states.tsx';
import { NotRecorded, Value } from '../components/value.tsx';
import { CHECK_FIELDS, Contacts, JumpPast, checkId } from '../components/where-to-check.tsx';
import { NotListed } from '../components/not-listed.tsx';
import { countOf, titleOfList } from '../../shared/format.ts';
import { type Records, type System, type Vendor, type VendorUse, current, endOf, hasUnknownTies, orgsOf, tiesOfVendor } from '../lib/records.ts';
import { ChartSection } from './-parts/chart.tsx';
import { sheetSearch } from './-parts/connection-search.ts';
import { ConnectionSheet } from './-parts/connection.tsx';
import { Credentials } from './-parts/credentials.tsx';
import { RecordPage, type Shown } from './-parts/record-page.tsx';
import { ConnectionsSection, DataSection, HistorySection } from './-parts/sections.tsx';

export const Route = createFileRoute('/vendors/$id')({ component: VendorPage, validateSearch: sheetSearch });

function VendorPage() {
  const { id } = Route.useParams();
  return (
    <>
      {/* Only the archived records tell whether there is an archived contract, and which connections end at an archived system of this vendor. */}
      <RecordPage
        key={id} entity="vendor" id={id} find={(records) => records.vendors.get(id)}
        needsArchived={() => true}
        effect={(showsAll) => (showsAll ? 'so connections, systems, kinds of data and contracts can be missing' : 'so connections and an archived contract can be missing')}
      >
        {(vendor, shown) => <VendorDetails vendor={vendor} {...shown} />}
      </RecordPage>
      <ConnectionSheet id={Route.useSearch().connection} />
    </>
  );
}

function VendorDetails({ vendor, records, archived, showsAll, shown, leftOut }: { vendor: Vendor } & Shown) {
  const id = vendor.id!;
  const report = useReports('vendor', id);
  const { observations } = report;
  const allSystems = records.systemsOfVendor.get(id);
  const systems = shown(allSystems);
  const allUses = records.usesOfVendor.get(id) ?? [];
  const uses = shown(allUses);
  const allConnections = records.connectionsOfVendor.get(id);
  const connections = shown(allConnections);
  const data = dataOf(id, systems, records, shown);
  const ties = tiesOfVendor(records, vendor, !hasUnknownTies(records));
  const notice = notOursNotice(vendor, ties);
  const hidden = allUses.length - uses.length;
  const navigate = useNavigate();
  const addConnection = useAdd('connection', { vendorId: id, fromVendorId: id }, (added) => void navigate({ to: '/connections/$id', params: { id: added } }));
  const addSystem = useAdd('system', { vendorId: id }, (added) => void navigate({ to: '/systems/$id', params: { id: added } }));
  const addData = useAdd('data_item', { vendorId: id });
  const addContract = useAdd('vendor_use', { vendorId: id });
  const offer = (opener: FormOpener) => (vendor.archived ? [] : [opener]);
  return (
    <>
      <p className="mt-2 text-lg font-semibold">{relationshipOf(vendor, ties)}</p>
      {notice && <p className="mt-1 font-medium">{notice}</p>}
      <RecordActions entity="vendor" record={vendor} name={vendor.name} />
      <div className="mt-4">
        <JumpPast connections={connections} vendor={vendor} />
        <FieldList>
          {FACTS.map(([fact, evidence]) => <Fact key={fact} vendor={vendor} fact={fact} evidence={evidence} observations={observations} />)}
          {(['ifDown', 'whatStops', 'ifDownEvidence', 'topCall', 'topReason'] as const).map((field) => <Field key={field} entity="vendor" record={vendor} field={field} observations={observations} />)}
          <Field entity="vendor" record={vendor} field="category" observations={observations} />
          <Field entity="vendor" record={vendor} field="website" observations={observations} />
          <OtherReports entity="vendor" record={vendor} shown={['category', ...FACTS.flat(), 'ifDown', 'whatStops', 'ifDownEvidence', 'topCall', 'topReason', 'website', ...CHECK_FIELDS]} observations={observations} />
        </FieldList>
      </div>
      <ReportsFailed report={report} />
      <Section title="Data and access">
        <ReachFacts kind="vendor" record={vendor} reach={records.reachOf('vendor', id)} records={records} connections={current(allConnections)} held={current(dataOf(id, current(allSystems), records, current).map(({ item }) => item))} />
      </Section>
      <ChartSection records={records} archived={archived} center={{ kind: 'vendor', id }} showsArchived={showsAll} />
      <ConnectionsSection connections={connections} archived={leftOut(allConnections, connections)} records={records} openers={offer(addConnection)} />
      {/* After the connections: in an incident, cutting off access comes first. */}
      <Section title="Where to check" jumpId={checkId(id)}><Contacts vendor={vendor} reportsOf={(field) => observations.filter((report) => report.field === field).map((report) => <Reports key={report.id} entity="vendor" record={vendor} field={field} observations={[report]} />)} /></Section>
      <Section title={titleOfList(systems.length, 'system', leftOut(allSystems, systems))}>
        <ul className="flex flex-wrap gap-x-6 gap-y-1">{systems.map((system) => <li key={system.id}><EndLink end={endOf(records, 'system', system.id!)} /></li>)}</ul>
        <NotListed archived={leftOut(allSystems, systems)} noun="system" />
        <Forms openers={offer(addSystem)} />
      </Section>
      <DataSection data={data} archived={leftOut(dataOf(id, allSystems ?? [], records, (all = []) => all), data)} openers={offer(addData)} />
      <Section title="Contract and due diligence">
        {uses.length ? uses.map((use) => <Contract key={use.id} use={use} name={allUses.length > 1 ? `contract of ${use.orgId}` : 'contract'} hasTitle={uses.length > 1 || use.archived === 1} />) : !hidden && <NoContract archived={archived} />}
        {hidden > 0 && <p>{`${countOf(hidden, 'archived contract')} ${hidden === 1 ? 'is' : 'are'} hidden. Select “Show archived” to see ${hidden === 1 ? 'it' : 'them'}.`}</p>}
        {orgsOf(records).some((org) => !allUses.some((use) => use.orgId === org)) && <Forms openers={offer(addContract)} />}
      </Section>
      <HistorySection records={[
        { entity: 'vendor', id },
        ...uses.map((use) => ({ entity: 'vendor_use' as const, id: use.id!, part: 'Contract and due diligence' })),
      ]} />
    </>
  );
}

/** An answer about the vendor, with what shows it. An answer without evidence says so. */
const Fact = ({ vendor, fact, evidence, observations }: { vendor: Vendor; fact: (typeof FACTS)[number][0]; evidence: (typeof FACTS)[number][1]; observations: ObservationEntry[] }) => (
  <Entry label={labelOf('vendor', fact)}>
    <Value field={fact} value={vendor[fact]} />
    <Reports entity="vendor" record={vendor} field={fact} observations={observations} />
    <p className="text-sm">Evidence: <Value field={evidence} value={vendor[evidence]} /></p>
    <Reports entity="vendor" record={vendor} field={evidence} observations={observations} />
  </Entry>
);

/** "Not recorded" would deny an archived contract that didn't load. */
function NoContract({ archived }: Pick<Shown, 'archived'>) {
  if (archived === 'loading') return <Loading />;
  return archived === 'loaded' ? <NotRecorded /> : <p>No current contract is recorded.</p>;
}

/** What the vendor holds itself, then what its systems hold. */
const dataOf = (id: string, systems: System[], records: Records, shown: Shown['shown']): HeldData[] => [
  ...shown(records.dataOfVendor.get(id)).map((item) => ({ item })),
  ...systems.flatMap((system) => shown(records.dataOfSystem.get(system.id!)).map((item) => ({ item, system: endOf(records, 'system', system.id!) }))),
];

const USE_FIELDS = [
  'status', 'owner', 'hasContract', 'contractEvidence', 'contractTerm', 'renewalDate', 'noticePeriod', 'cost', 'paymentEvidence', 'contractLink', 'lastReviewed', 'diligenceReviewDate', 'diligenceLink', 'notes',
] as const satisfies (keyof VendorUse)[];

/** What one organization agreed with the vendor. */
function Contract({ use, name, hasTitle }: { use: VendorUse; name: string; hasTitle: boolean }) {
  const report = useReports('vendor_use', use.id!);
  return (
    <div className="card mb-3">
      {hasTitle && <h3 className="mb-3 font-semibold">{use.orgId}{use.archived === 1 && <ArchivedMark />}</h3>}
      <FieldList>
        {USE_FIELDS.map((field) => <Field key={field} entity="vendor_use" record={use} field={field} observations={report.observations} />)}
        <OtherReports entity="vendor_use" record={use} shown={USE_FIELDS} observations={report.observations} />
      </FieldList>
      <div className="mt-4"><Credentials entity="vendor_use" id={use.id!} isArchived={use.archived === 1} report={report} /></div>
      <RecordActions entity="vendor_use" record={use} name={name} className="mt-4" />
    </div>
  );
}
