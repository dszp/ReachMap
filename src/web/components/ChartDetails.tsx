import { Link } from '@tanstack/react-router';
import { type GraphLine, type GraphNode, showsOnlyDisabled } from '../../shared/graph.ts';
import { countOnLine, flowSign, hiddenOnLine, isPartlyUnknown, lineSign, routeOf } from '../../shared/chart.ts';
import { heldBy, isArchivedNode } from '../lib/chart.ts';
import { FLOW_SIGNS, LEVELS, LINE_SIGNS, MARKS, NOT_PROOF } from '../../shared/legend.ts';
import { actsText } from '../../shared/reach.ts';
import { countOf, titleOfList } from '../../shared/format.ts';
import { type Connection, type Records, type RecordsState, cardReports, current, endOf, endsOf, nameOfEnd } from '../lib/records.ts';
import { AccessBadge } from './access-badge.tsx';
import { ConnectionCard } from './connection-card.tsx';
import { Counts } from './DataCatalog.tsx';
import { EndLink } from './end-link.tsx';
import { Explained } from './explained.tsx';
import { ReachFacts } from './ReachFacts.tsx';
import { Entry, FieldList } from './field-list.tsx';
import { NotListed } from './not-listed.tsx';
import { Relationship } from './relationship.tsx';
import { Section } from './section.tsx';
import { Value } from './value.tsx';

// What stands behind a box or a line of a chart. Only to read: the pages of the records have the forms.

/** What data a vendor or a system holds, how much of it, and who counted it when. */
export function BoxDetails({ node, records, archived, showsArchived }: { node: GraphNode; records: Records; archived: RecordsState['archived']; showsArchived: boolean }) {
  const { kind, recordId } = node;
  if (!(kind === 'vendor' ? records.vendors : records.systems).has(recordId)) {
    return <p className="mt-2">{node.name === recordId ? `The record of this ${kind} isn't loaded, so its ID is shown.` : 'This end of the connection is not recorded.'}</p>;
  }
  const vendor = kind === 'vendor' ? records.vendors.get(recordId) : undefined;
  const record = vendor ?? records.systems.get(recordId)!;
  const held = heldBy(records, node, showsArchived);
  const leftOut = archived === 'loaded' ? heldBy(records, node, true).length - held.length : undefined;
  return (
    <>
      <p className="mt-1"><Link to={kind === 'vendor' ? '/vendors/$id' : '/systems/$id'} params={{ id: recordId }} search={{}} className="link">Open as a page</Link></p>
      {isArchivedNode(records, node) && <p className="mt-2 font-medium">{`This ${kind} is archived.`}</p>}
      {vendor && <Relationship vendor={vendor} />}
      <Section title="Data and access">
        <ReachFacts kind={kind} record={record} reach={records.reachOf(kind, recordId)} records={records} connections={current((vendor ? records.connectionsOfVendor : records.connectionsOfSystem).get(recordId))} held={heldBy(records, node, false).map(({ item }) => item)} />
      </Section>
      <Section title={titleOfList(held.length, 'kind of data', leftOut)}>
        <ul className="grid grid-cols-1 gap-3">
          {held.map(({ item, system }) => (
            <li key={item.id} className="card">
              <h3 className="mb-2 font-semibold wrap-anywhere">{item.dataType}</h3>
              <FieldList>
                {system && <Entry label="Held in"><EndLink end={endOf(records, 'system', system.id!)} /></Entry>}
                <Entry label="Sensitivity"><Value field="sensitivity" value={item.sensitivity} /></Entry>
                <Entry label="Whose data"><Value field="about" value={item.about} /></Entry>
                <Entry label="What it holds"><Value field="contents" value={item.contents} /></Entry>
                <Entry label="Count" isWide>{item.counts.length ? <Counts counts={item.counts} name={item.dataType} /> : 'Not counted'}</Entry>
                <Entry label="Evidence" isWide><Value field="evidence" value={item.evidence} /></Entry>
              </FieldList>
            </li>
          ))}
        </ul>
        <NotListed archived={leftOut} noun="kind of data" />
      </Section>
    </>
  );
}

/** Every connection that a line stands for, with how to turn it off. `hidden` has the IDs of those that the chart leaves out. */
export function LineDetails({ line, hidden, names, records }: { line: GraphLine; hidden: string[]; names: { a: string; b: string }; records: Records }) {
  const [connections, left] = [line.connectionIds, hidden].map((ids) => ids.flatMap((id) => records.connections.get(id) ?? [])) as [Connection[], Connection[]];
  const live = connections.filter((c) => c.status !== 'disabled');
  /** One sentence for each end that can act and each level. */
  const acts = [...new Set((live.length ? live : connections).map((c) => {
    const { from, to } = endsOf(records, c);
    return actsText(c, nameOfEnd(from), nameOfEnd(to));
  }))];
  const sign = lineSign(line);
  const doubtedIn = (list: Connection[]) => list.filter(({ id }) => records.doubted.has(id!)).length;
  return (
    <>
      <div className="mt-4">
        <FieldList>
          <Entry label="Highest access level">
            <AccessBadge level={line.level} />
            <Explained meaning={LEVELS[line.level].meaning} />
          </Entry>
          <Entry label="Data moves">
            {routeOf(line, names)}
            <Explained meaning={`${FLOW_SIGNS[flowSign(line)].name}: ${FLOW_SIGNS[flowSign(line)].meaning}${isPartlyUnknown(line) ? ` ${MARKS.partly.meaning}` : ''}`} />
          </Entry>
          <Entry label="Who can act" isWide>
            <ul>{acts.map((text) => <li key={text}>{text}</li>)}</ul>
            <Explained meaning={NOT_PROOF} />
          </Entry>
          {sign !== 'on' && <Entry label="Line" isWide>{LINE_SIGNS[sign].name}<Explained meaning={LINE_SIGNS[sign].meaning} /></Entry>}
          <Entry label="Data" isWide><Value field="dataTypes" value={line.dataTypes} /></Entry>
        </FieldList>
        {line.disabled > 0 && !showsOnlyDisabled(line) && <p className="mt-3 text-sm">Disabled connections are left out of the access level and the direction above. Their data is included.</p>}
        {doubtedIn(connections) > 0 && <p className="mt-3 text-sm font-medium">{`A source disagrees about ${countOf(doubtedIn(connections), 'connection')} below.`}</p>}
        {left.length > 0 && <p className="mt-3 text-sm font-medium">{hiddenOnLine(left, doubtedIn(left))}</p>}
      </div>
      <Section title={countOnLine(line)}>
        <div className="grid gap-3">
          {connections.map((connection) => (
            <ConnectionCard key={connection.id} connection={connection} ends={endsOf(records, connection)} reports={cardReports(records, connection)}>
              <Entry label="Sign-in"><Value field="signIn" value={connection.signIn} /></Entry>
              <Entry label="Last used"><Value field="lastUsed" value={connection.lastUsed} /></Entry>
            </ConnectionCard>
          ))}
        </div>
      </Section>
    </>
  );
}
