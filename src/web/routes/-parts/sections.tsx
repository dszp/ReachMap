import { ConnectionCard, ShortConnectionCard } from '../../components/connection-card.tsx';
import { ConnectionList } from '../../components/connection-list.tsx';
import { DataCatalog, type HeldData } from '../../components/DataCatalog.tsx';
import { type FormOpener, Forms } from '../../components/forms.tsx';
import { History, type HistoryOf } from '../../components/History.tsx';
import { Section } from '../../components/section.tsx';
import { NotListed } from '../../components/not-listed.tsx';
import { titleOfList } from '../../../shared/format.ts';
import { type Connection, type Records, cardReports, endsOf } from '../../lib/records.ts';
import { useMay } from '../../lib/may.ts';
import { useWide } from '../../lib/use-wide.ts';

// The parts that a vendor page and a system page both have.

/** In all of these, `archived` is how many archived records the list leaves out, or undefined if that isn't known. `openers` has the button that adds one, if this page can. */
type Listing = { archived: number | undefined; openers: FormOpener[] };

export const ConnectionsSection = ({ connections, archived, records, openers }: Listing & { connections: Connection[]; records: Records }) => (
  <Section title={titleOfList(connections.length, 'connection', archived)}>
    <ConnectionList connections={connections} endsOf={(connection) => endsOf(records, connection)} reportsOf={(connection) => cardReports(records, connection)} Card={useWide() ? ConnectionCard : ShortConnectionCard} />
    <NotListed archived={archived} noun="connection" />
    <Forms openers={openers} />
  </Section>
);

export const DataSection = ({ data, archived, openers }: Listing & { data: HeldData[] }) => (
  <Section title={titleOfList(data.length, 'kind of data', archived)}>
    <DataCatalog data={data} />
    <NotListed archived={archived} noun="kind of data" />
    <Forms openers={openers} />
  </Section>
);

export const HistorySection = ({ records }: { records: HistoryOf[] }) => useMay('history') && <Section title="History"><History records={records} /></Section>;
