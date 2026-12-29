import { useNavigate, useSearch } from '@tanstack/react-router';
import { Shapes } from 'lucide-react';
import { type ReactNode, useMemo, useState } from 'react';
import { type Breach, type ChartLink, type Step, breachOf, chartOf, isRecorded } from '../../../shared/breach.ts';
import { shortRouteOf } from '../../../shared/chart.ts';
import { NOT_CONFIRMED, countOf, describe, formatNumber, movesText } from '../../../shared/format.ts';
import { type GraphNode, type End as Place, nodeId } from '../../../shared/graph.ts';
import { ACCESS_FACTS, HOLDS_FACTS, NOT_PROOF } from '../../../shared/legend.ts';
import { actsText } from '../../../shared/reach.ts';
import { levelsIn } from '../../../shared/reported.ts';
import { AccessBadge, FactLine } from '../../components/access-badge.tsx';
import { BreachChart } from '../../components/BreachChart.tsx';
import { ChartLegend } from '../../components/ChartLegend.tsx';
import { StepCard } from '../../components/connection-card.tsx';
import { ConnectionList } from '../../components/connection-list.tsx';
import { DetailSheet } from '../../components/detail-sheet.tsx';
import { EndLink } from '../../components/end-link.tsx';
import { Entry } from '../../components/field-list.tsx';
import { Unseen } from '../../components/forms.tsx';
import { InSteps } from '../../components/in-steps.tsx';
import { PossibleMark } from '../../components/PossibleMark.tsx';
import { Loading } from '../../components/states.tsx';
import { Button } from '../../components/ui/button.tsx';
import { MANY } from '../../components/where-to-check.tsx';
import { toMapData } from '../../lib/chart.ts';
import { type CardReport, type Connection, type DataItem, type End, type Records, type RecordsState, current, endOf, endsOf, nameOfEnd, reportsAbout } from '../../lib/records.ts';
import { useCloseSheet } from './close-sheet.ts';
import { LEGEND, type Sheets } from './connection-search.ts';

// What someone does in an incident, in that order: which data to treat as exposed, what is connected, what to turn off, and
// where to look next. shared/breach.ts works it out. Everything here is one item under the other, at every width.

/** Which connections someone marked as turned off. Only for this visit: the record of a connection has its real status. */
export type Marks = { ids: readonly string[]; onMark: (id: string, isOff: boolean) => void };
type Plan = Breach<Connection, DataItem>;

/** How many places a card or a row names. The rest is counted, and is in the flowchart or the last list. */
const NAMED = 3;

type Props = {
  center: Place; name: string;
  /** Current ones, highest access first, as the lookup found them. */
  connections: Connection[]; reportsOf: (connection: Connection) => CardReport[];
  records: RecordsState; marks: Marks;
  /** Whether it is the only match. With others, the flowchart opens on request. */
  isOnly: boolean;
  /** The ID of the heading that says where to check, if a vendor is recorded. */
  checkAt: string | undefined;
};

/** All of it needs the map. Without it, the connections are still there: they came with the search. */
export function BreachPlan(props: Props) {
  const { connections, records, reportsOf, center, checkAt, name } = props;
  if (records.data) return <Plan {...props} records={records.data} />;
  return (
    <>
      {records.error ? <p className="mb-3 font-medium">Exposed data, the flowchart and the next places are missing here, because the map didn't load.</p> : <Loading>Loading the map…</Loading>}
      {connections.length >= MANY && checkAt && <Jumps name={name} to={[[checkAt, CHECK]]} />}
      <div data-one-per-row>
        {connections.length ? <ConnectionList key={center.id} connections={connections} endsOf={(connection) => endsOf(undefined, connection)} reportsOf={reportsOf} Card={StepCard} /> : <NoConnections />}
      </div>
    </>
  );
}
const NoConnections = () => <p>No current connections are recorded.</p>;

const CHECK = 'Where to check';
const PARTS = { exposed: 'Treat this data as exposed', chart: 'See what it connects to', off: 'Turn off its connections', next: 'Check the possible next places' } as const;
type Part = keyof typeof PARTS;
const NUMBERS = Object.keys(PARTS) as Part[];
const titleOf = (part: Part) => `${NUMBERS.indexOf(part) + 1}. ${PARTS[part]}`;

/** Goes to a part further down. */
const Jumps = ({ name, to }: { name: string; to: [id: string, text: string][] }) => (
  <ul aria-label={`Parts about ${name}`} className="mb-3 grid justify-items-start gap-2 print:hidden">
    {to.map(([id, text]) => <li key={id}><Button variant="outline" className="print:hidden" onClick={() => document.getElementById(id)?.focus()}>{text}<Unseen>{`for ${name}`}</Unseen></Button></li>)}
  </ul>
);

function Plan({ center, name, connections, reportsOf, records, marks, isOnly, checkAt }: Omit<Props, 'records'> & { records: Records }) {
  const { kind, id } = center;
  const all = useMemo(() => {
    // The search can be newer than the map, so what it found is in here too.
    const found = new Map([...current([...records.connections.values()]), ...connections].map((c) => [c.id!, c]));
    return [...found.values()];
  }, [records, connections]);
  const plan = useMemo(() => breachOf(connections, { kind, id }, {
    connections: all, ownerOf: records.ownerOf, doubted: records.doubtedStatus, reachOf: records.reachOf,
    dataItems: current([records.dataOfVendor, records.dataOfSystem].flatMap((groups) => [...groups.values()].flat())),
    levelsOf: (connectionId) => levelsIn(reportsAbout(records, 'connection', connectionId)),
  }), [connections, all, records, kind, id]);
  const [isOpen, setOpen] = useState(false);
  const nameAt = (place: Place) => nameOfPlace(records, place);
  const headingOf = (part: Part) => `${part}-${nodeId(kind, id)}`;
  const heading = (part: Part) => <h3 id={headingOf(part)} tabIndex={-1} className="mt-8 mb-2 scroll-mt-20 border-t border-border pt-4 text-lg font-semibold">{titleOf(part)}</h3>;
  const canGo = plan.live.length > 0;
  // The vendor's own news comes first, so that its button is on the first screen of a phone.
  const jumps: [string, string][] = [...(checkAt ? [[checkAt, CHECK] satisfies [string, string]] : []), ...(['chart', 'off', ...(canGo ? ['next' as const] : [])] as const).map((part): [string, string] => [headingOf(part), titleOf(part)])];
  return (
    <div data-one-per-row>
      {connections.length >= MANY && <Jumps name={name} to={jumps} />}
      {heading('exposed')}
      <Exposed plan={plan} holds={records.reachOf(kind, id).holds} nameAt={nameAt} center={center} />
      {connections.length === 0 ? <div className="mt-6"><NoConnections /></div> : (
        <>
          {heading('chart')}
          {isOnly || isOpen ? <Flowchart center={center} connections={all} own={connections} records={records} skipTo={connections.length >= MANY ? headingOf('off') : undefined} />
            : <Button variant="outline" className="print:hidden" onClick={() => setOpen(true)}>{`Show the flowchart of ${countOf(connections.length, 'connection')}`}<Unseen>{`for ${name}`}</Unseen></Button>}
          {heading('off')}
          <TurnOff plan={plan} name={name} records={records} reportsOf={reportsOf} marks={marks} />
          {canGo && heading('next')}
          {canGo && <NextPlaces plan={plan} name={name} records={records} />}
        </>
      )}
    </div>
  );
}

const endAt = (records: Records, place: Place): End => (isRecorded(place) ? endOf(records, place.kind, place.id) : { entity: 'system', id: '', name: 'an end that is not recorded', archived: false });
const nameOfPlace = (records: Records, place: Place) => nameOfEnd(endAt(records, place));
/** The first names, and how many more there are. */
const namesOf = (names: string[]): string => {
  const shown = names.length > NAMED + 1 ? names.slice(0, NAMED) : names;
  const more = names.length - shown.length;
  return more ? `${shown.join(', ')} and ${formatNumber(more)} more` : shown.length < 2 ? shown.join('') : `${shown.slice(0, -1).join(', ')} and ${shown.at(-1)}`;
};
const aboutItem = ({ sensitivity, about }: DataItem) => `Sensitivity: ${describe('sensitivity', sensitivity).toLowerCase()}. Whose data: ${describe('about', about).toLowerCase()}.`;

const Rows = ({ children, label }: { children: ReactNode; label: string }) => <ul aria-label={label} className="grid gap-2">{children}</ul>;
const ROW = 'card relative px-3 py-2 wrap-anywhere';
const Under = ({ children }: { children: ReactNode }) => <h4 className="mt-5 mb-1 font-medium">{children}</h4>;

function Exposed({ plan: { kept, received, reachable, notListed, hasSecrets }, holds, nameAt, center }: { plan: Plan; holds: 'yes' | 'no' | 'unknown'; nameAt: (place: Place) => string; center: Place }) {
  return (
    <>
      {hasSecrets && <p className="mb-3 border-l-4 border-notice bg-notice-surface p-3"><strong>Change the passwords and keys too.</strong> Turning off a connection does not stop someone who already has them.</p>}
      <Under>Data that it holds</Under>
      {kept.length > 0 ? (
        <Rows label="Data that it holds">
          {kept.map((item) => (
            <li key={item.id} className={ROW}>
              <FactLine kind="holds" fact="yes" text={item.dataType} />
              <p className="text-sm">{aboutItem(item)}{item.systemId !== null && item.systemId !== center.id && ` Held in ${nameAt({ kind: 'system', id: item.systemId })}.`}</p>
            </li>
          ))}
        </Rows>
      ) : (
        <div className={ROW}>
          <FactLine kind="holds" fact={holds} text={HOLDS_FACTS[holds].name} />
          <p className="text-sm">{holds === 'yes' ? 'Which data it holds is not confirmed.' : HOLDS_FACTS[holds].meaning}</p>
        </div>
      )}
      {received.length > 0 && (
        <>
          <Under>Data that is sent to it</Under>
          <p className="mb-2 text-sm">{holds === 'no' ? 'It gets to see this data, even if it keeps no copy.' : 'It may keep a copy of this data, even if none is recorded.'}</p>
          <Rows label="Data that is sent to it">
            {received.map(({ type, ends, isSure, isOff }) => (
              <li key={type} className={ROW}>
                <p className="font-medium">{type}</p>
                <p className="text-sm">{`From ${namesOf(ends.map(nameAt))}.${isOff ? ' Only through disabled connections.' : ''}`}</p>
                {!isSure && <p className="text-sm font-medium">Not confirmed: nobody has recorded that it moves this way.</p>}
              </li>
            ))}
          </Rows>
        </>
      )}
      {(reachable.length > 0 || notListed.length > 0) && (
        <>
          <Under>Data that it can reach in other places</Under>
          {reachable.length > 0 && (
            <Rows label="Data that it can reach in other places">
              {reachable.map(({ type, items, can }) => (
                <li key={type} className={ROW}>
                  <p className="font-medium">{type}</p>
                  <FactLine kind="access" fact={can} text={can === 'change' ? 'Can change it' : can === 'read' ? 'Can read it' : ACCESS_FACTS.unknown.name} />
                  <p className="text-sm">{`In ${namesOf([...new Set(items.map(({ end }) => nameAt(end)))])}. ${aboutItem(items[0]!.item)}`}</p>
                </li>
              ))}
            </Rows>
          )}
          {notListed.length > 0 && <p className="mt-2 border-l-4 border-notice pl-2 text-sm font-medium wrap-anywhere">{`Not confirmed: which data is in ${namesOf(notListed.map(nameAt))}. Treat it as exposed until you know.`}</p>}
        </>
      )}
    </>
  );
}

function Flowchart({ center, connections, own, records, skipTo }: { center: Place; connections: Connection[]; own: Connection[]; records: Records; /** The part after a long chart. */ skipTo: string | undefined }) {
  const { kind, id } = center;
  const chart = useMemo(() => chartOf({ ...toMapData(records, false, false), connections }, { kind, id }), [records, connections, kind, id]);
  const navigate = useNavigate();
  const { node: middle } = chart.center;
  const byId = new Map(connections.map((c) => [c.id!, c]));
  const connectionOf = (link: ChartLink) => byId.get(link.id)!;
  const namesAt = (link: ChartLink) => {
    const { from, to } = endsOf(records, connectionOf(link));
    return { from: nameOfEnd(from), to: nameOfEnd(to) };
  };
  const texts = {
    endOf: (node: GraphNode): End => (node.recordId === '?' ? { entity: 'system', id: '', name: node.name, archived: false } : endOf(records, node.kind, node.recordId)),
    routeOf: (link: ChartLink, node: GraphNode) => {
      const { from, to } = namesAt(link);
      if (link.role === 'own' || link.role === 'provides') return movesText(connectionOf(link).flow, from, to);
      return shortRouteOf(link.line, { a: nameOfPlace(records, link.near), b: node.name }, node.id);
    },
    actsOf: (link: ChartLink) => {
      const { from, to } = namesAt(link);
      if (link.role === 'provides') return `${middle.name} provides this connection.`;
      return link.role === 'acts' || link.role === 'own' ? undefined : actsText(connectionOf(link), from, to);
    },
    isDoubted: (connectionId: string) => records.doubted.has(connectionId),
  };
  const drawn = [...chart.center.links, ...chart.rows.flatMap(({ links }) => links)].map((link) => link.id);
  const twice = drawn.length - new Set(drawn).size;
  const systems = kind === 'vendor' ? current(records.systemsOfVendor.get(id)).map((system) => endOf(records, 'system', system.id!)) : [];
  return (
    <>
      <p className="mb-2 text-sm">{`${countOf(own.length, 'current connection')}, including any that are disabled or only sign people in. An arrow shows which way data moves.`}</p>
      {twice > 0 && <p className="mb-2 text-sm">{`${countOf(twice, 'connection')} between two others ${twice === 1 ? 'is' : 'are'} drawn at both of them.`}</p>}
      {drawn.some(texts.isDoubted) && <p className="mb-2 text-sm font-medium">* A source disagrees with what is recorded. Select the connection to see what it reported.</p>}
      <div className="mb-3 grid justify-items-start gap-2 print:hidden">
        <Button variant="outline" className="gap-2" aria-haspopup="dialog" onClick={() => void navigate({ to: '.', search: (before: Sheets) => ({ ...before, chart: LEGEND }), state: { openedHere: true } })}><Shapes aria-hidden className="size-5" />Legend</Button>
        {skipTo && <Button variant="outline" onClick={() => document.getElementById(skipTo)?.focus()}>Skip the flowchart</Button>}
      </div>
      <BreachChart center={chart.center} rows={chart.rows} systems={systems} texts={texts} />
    </>
  );
}

/** The legend of the flowchart, over the page. */
export function LegendSheet() {
  const { chart }: Sheets = useSearch({ strict: false });
  const close = useCloseSheet('chart');
  return chart === LEGEND ? <DetailSheet title="Legend" onDismiss={close}><ChartLegend /></DetailSheet> : null;
}

/** With more connections than this, a card has only its steps and access until someone opens it. A list to work through has to be skimmed. */
const LONG_LIST = 20;

function TurnOff({ plan: { live, off }, name, records, reportsOf, marks }: { plan: Plan; name: string; records: Records; reportsOf: Props['reportsOf']; marks: Marks }) {
  const done = live.filter(({ connection }) => marks.ids.includes(connection.id!)).length;
  const missing = live.filter(({ connection }) => !connection.turnOff?.trim()).length;
  const isLong = live.length + off.length > LONG_LIST;
  const cardOf = (step: Step<Connection, DataItem>, isLive: boolean) => {
    const { connection } = step;
    const ends = endsOf(records, connection);
    const why = (
      <>
        <Entry label="Who can act">{step.role === 'provides' ? `${name} provides this connection. What it can do with it is not confirmed.` : actsText(connection, nameOfEnd(ends.from), nameOfEnd(ends.to))}</Entry>
        <Entry label="Next"><Next step={step} name={name} records={records} /></Entry>
      </>
    );
    return (
      <StepCard
        key={connection.id} connection={connection} ends={ends} reports={reportsOf(connection)}
        rest={isLong ? 'Who can act, next places and more' : undefined}
        more={<>{isLong && why}{step.ends.length > 0 && <Entry label="Data there"><DataThere step={step} records={records} /></Entry>}</>}
        mark={isLive && (
          <label className="flex min-h-11 w-fit items-center gap-2 font-medium">
            <input type="checkbox" className="size-5 shrink-0 accent-primary" checked={marks.ids.includes(connection.id!)} onChange={(event) => marks.onMark(connection.id!, event.target.checked)} />
            <span>I turned it off<Unseen>{`: ${connection.name}`}</Unseen></span>
          </label>
        )}
      >
        {!isLong && why}
      </StepCard>
    );
  };
  return (
    <>
      {live.length > 0 && (
        <>
          <p className="mb-2 text-sm">{`The most powerful come first. What only others can do to ${name} comes last. ${NOT_PROOF}`}</p>
          {missing > 0 && <p className="mb-2 border-l-4 border-notice pl-2 font-medium">{`Steps are not recorded for ${formatNumber(missing)} of ${countOf(live.length, 'connection')}.`}</p>}
          <p role="status" aria-label={`Progress for ${name}`} className="font-medium print:hidden">{`${formatNumber(done)} of ${formatNumber(live.length)} marked as turned off`}</p>
          <p className="mb-3 text-sm print:hidden">Your marks disappear when you reload or close this page. To record that a connection is off, open it and change its status.</p>
          <InSteps items={live}>{(step) => cardOf(step, true)}</InSteps>
        </>
      )}
      {off.length > 0 && (
        <>
          <Under>{`Already disabled: ${countOf(off.length, 'connection')}`}</Under>
          <p className="mb-2 text-sm">Check that each one is really off.</p>
          <InSteps items={off}>{(step) => cardOf(step, false)}</InSteps>
        </>
      )}
    </>
  );
}

function DataThere({ step: { data, ends }, records }: { step: Step<Connection, DataItem>; records: Records }) {
  if (data.length) return <ul>{data.map((item) => <li key={item.id}>{item.dataType}<span className="text-sm">{` (${describe('sensitivity', item.sensitivity).toLowerCase()})`}</span></li>)}</ul>;
  const facts = new Set(ends.map((end) => (isRecorded(end) ? records.reachOf(end.kind, end.id).holds : 'unknown')));
  const fact = facts.has('unknown') ? 'unknown' : facts.has('yes') ? 'yes' : 'no';
  return <>{fact === 'yes' ? 'It holds data. Which data is not confirmed.' : <FactLine kind="holds" fact={fact} text={fact === 'unknown' ? NOT_CONFIRMED : HOLDS_FACTS[fact].name} />}</>;
}

/** Where someone could go from the other end, or why nothing is listed. No answer here says that it is safe. */
function Next({ step, name, records }: { step: Step<Connection, DataItem>; name: string; records: Records }) {
  const { next, stop, role, ends } = step;
  const there = namesOf(ends.map((end) => nameOfPlace(records, end)));
  if (next) {
    const shown = next.length > NAMED + 1 ? next.slice(0, NAMED) : next;
    return (
      <>
        <PossibleMark />
        <ul className="mt-1 grid gap-1">{shown.map(({ end, level }) => <li key={nodeId(end.kind, end.id)}><span className="block">{nameOfPlace(records, end)}</span><span className="block text-sm"><AccessBadge level={level} /></span></li>)}</ul>
        {next.length > shown.length && <p className="mt-1 text-sm">{`And ${formatNumber(next.length - shown.length)} more, under “${titleOf('next')}”.`}</p>}
      </>
    );
  }
  return <>{{
    off: 'Disabled, so nothing should pass here. Check that it is off.',
    own: `Both ends belong to ${name}.`,
    reads: role === 'acts' ? 'It can only read here. Treat what it can read as exposed.' : 'At most, it can read here. Who has the access is not confirmed.',
    'reads-secrets': 'It can only read here, but passwords or keys are kept here. They could open more, so change them.',
    'signs-in': 'The connection only signs people in. It gives no access to other data.',
    'signs-in-with-it': `People ${role === 'may' ? 'may sign' : 'sign'} in to ${there} with ${name}. Someone who controls ${name} could sign in there as them.`,
    'acted-on': `${there} has this access, not ${name}. Check what it received from ${name}.`,
    'no-end': 'The other end is not recorded, so what comes next is not known.',
    'no-access': `Someone recorded, with evidence, that ${there} has no access to data elsewhere.`,
    nothing: 'No next place is recorded. That does not mean that there is none.',
  }[stop!]}</>;
}

function NextPlaces({ plan: { possible, live }, name, records }: { plan: Plan; name: string; records: Records }) {
  // They are connected directly, so they are not among the next places. For a vendor that signs people in, they are what matters.
  const trusting = [...new Set(live.filter(({ stop }) => stop === 'signs-in-with-it').flatMap(({ ends }) => ends.map((end) => nameOfPlace(records, end))))];
  const signIns = trusting.length > 0 && (
    <p className="mb-3 border-l-4 border-notice pl-2 font-medium wrap-anywhere">{`People sign in to ${trusting.length === 1 ? 'one place' : `${formatNumber(trusting.length)} places`} with ${name}: ${namesOf(trusting)}. Someone who controls ${name} could sign in there as them.`}</p>
  );
  if (!possible.length) return <>{signIns}<p>{`No place is recorded that someone could reach from what ${name} can change. That does not mean that there is none.`}</p></>;
  return (
    <>
      {signIns}
      <p className="mb-2"><PossibleMark /></p>
      <p className="mb-3 text-sm">{`Permissions allow someone who controls ${name} to go one step further, to ${possible.length === 1 ? 'this place' : `these ${formatNumber(possible.length)} places`}. Look there for sign-ins and changes since the breach began.`}</p>
      <Rows label="Possible next places">
        {possible.map(({ end, level, isSure, through, isDirect }) => {
          const via = namesOf(through.map((place) => nameOfPlace(records, place)));
          return (
            <li key={nodeId(end.kind, end.id)} className={`${ROW} overflow-hidden pl-5 striped-row`}>
              <p className="font-medium"><EndLink end={endAt(records, end)} /></p>
              <p className="text-sm"><AccessBadge level={level} /></p>
              <p className="text-sm">{level === 'sign-in' ? `People sign in there with ${via}.` : `Through ${via}.`}{!isSure && ' Who has the access is not confirmed.'}</p>
              {isDirect && <p className="text-sm">{`${name} also reaches it directly.`}</p>}
            </li>
          );
        })}
      </Rows>
    </>
  );
}
