import { useQuery } from '@tanstack/react-query';
import { type ReactNode, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ACCESS_LABELS, CALL_LABELS, countOf, describe, formatDay, formatNumber } from '../../../shared/format.ts';
import { ACCESS_FACTS, HOLDS_FACTS, TOP_LEGEND } from '../../../shared/legend.ts';
import type { FieldError } from '../../../shared/model.ts';
import { actsText, allows } from '../../../shared/reach.ts';
import { GROUP_LABELS, groupOf } from '../../../shared/relationship.ts';
import { FACT_KEYS, type FactKey, MOST, RULE, type Ranked, type Relation, rankOfAll, relationsOf, topOf, usersOfSystems, vendorsAt } from '../../../shared/top.ts';
import { TOP_CALLS } from '../../../shared/values.ts';
import { AccessBadge, FactLine } from '../../components/access-badge.tsx';
import { ChartLegend } from '../../components/ChartLegend.tsx';
import { EndLink } from '../../components/end-link.tsx';
import { LineField, Notice, OutcomeNotice, Unseen, errorOf } from '../../components/forms.tsx';
import { Section } from '../../components/section.tsx';
import { CallTag, Dots, FlowArrow, Open, ROW_EDGES, SideLine } from '../../components/top-signs.tsx';
import { Button } from '../../components/ui/button.tsx';
import { type Outcome, useSend } from '../../lib/change.ts';
import { useKept } from '../../lib/kept.tsx';
import { useMay } from '../../lib/may.ts';
import { historyQuery } from '../../lib/queries.ts';
import { type Connection, type DataItem, type Records, type Vendor, current, endOf, nameOfEnd } from '../../lib/records.ts';

// The top vendors, one row each at every width. shared/top.ts works out the points and the order. Selecting a row shows why
// it is there, marks the rows that it is connected to, and is where someone decides about its place.

type Row = Ranked<Connection, DataItem>;
type Call = Vendor['topCall'];
const SIZES = [10, 25] as const;
type View = { size: (typeof SIZES)[number]; selected: string | null };
const START: View = { size: 10, selected: null };
/** How many vendors that could belong here are listed before someone asks for the rest. */
const SOME = 5;
/** How many related vendors a row names. */
const NAMED = 4;

const lower = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);
const upper = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const flat = <T,>(groups: Map<string, T[]>) => [...groups.values()].flat();

/** What a row needs to know of the others. */
type Around = {
  records: Records; numberOf: ReadonlyMap<string, number>; relationsOfVendor: ReadonlyMap<string, Relation<Connection>[]>; usersOf: ReadonlyMap<string, ReadonlySet<string>>;
};
const otherIn = ({ a, b }: Relation<Connection>, id: string) => (a === id ? b : a);

export function TopVendors({ records }: { records: Records }) {
  const [view, change] = useKept<View>('Top vendors', START);
  const [saved, setSaved] = useState<Saved>();
  const ranked = useMemo(() => rankOfAll({
    vendors: current([...records.vendors.values()]), systems: current([...records.systems.values()]), connections: current([...records.connections.values()]),
    dataItems: current([...flat(records.dataOfVendor), ...flat(records.dataOfSystem)]), ownerOf: records.ownerOf, reachOf: records.reachOf, reports: flat(records.reportsOf),
  }), [records]);
  const { list, keptOut, could, couldToo } = useMemo(() => topOf(ranked, view.size), [ranked, view.size]);
  const between = useMemo(() => {
    const connections = current([...records.connections.values()]);
    const relations = relationsOf(connections, records.ownerOf, records.doubtedStatus).filter(({ a, b }) => [a, b].every((id) => records.vendors.get(id)?.archived === 0));
    const ofVendor = new Map<string, Relation<Connection>[]>();
    for (const relation of relations) for (const id of [relation.a, relation.b]) ofVendor.set(id, [...(ofVendor.get(id) ?? []), relation]);
    return { relations, relationsOfVendor: ofVendor, usersOf: usersOfSystems(connections, records.ownerOf, records.doubtedStatus) };
  }, [records]);
  const numberOf = useMemo(() => new Map(list.map(({ vendor }, i) => [vendor.id!, i + 1])), [list]);
  const around: Around = { records, numberOf, relationsOfVendor: between.relationsOfVendor, usersOf: between.usersOf };
  const inList = useMemo(() => between.relations.filter(({ a, b }) => numberOf.has(a) && numberOf.has(b)), [between, numberOf]);
  const rowOf = (row: Row) => {
    const id = row.vendor.id!;
    const link = view.selected && view.selected !== id && numberOf.has(id) ? between.relationsOfVendor.get(id)?.find((relation) => otherIn(relation, id) === view.selected) : undefined;
    return (
      <VendorRow
        key={id} row={row} of={ranked.length} around={around} isOpen={view.selected === id} link={numberOf.has(view.selected ?? '') ? link : undefined}
        onToggle={() => change({ selected: view.selected === id ? null : id })} onSaved={(what) => { setSaved(what); }}
      />
    );
  };
  return (
    <>
      <Rule />
      <Legend />
      <div role="group" aria-label="How many vendors" className="mt-3 inline-flex print:hidden">
        {SIZES.map((size, i) => (
          <Button key={size} variant={view.size === size ? 'default' : 'outline'} aria-pressed={view.size === size} className={i ? 'rounded-l-none' : 'rounded-r-none'} onClick={() => change({ size })}>{`Top ${size}`}</Button>
        ))}
      </div>
      <p className="mt-2 text-sm text-muted-foreground print:hidden">Select a vendor to see why it is here and what it is connected to.</p>
      {saved && <SavedNotice key={saved.key} saved={saved} records={records} onDone={() => setSaved(undefined)} />}
      <div className="relative mt-3 grid grid-cols-[minmax(0,1fr)_40px] md:grid-cols-[minmax(0,1fr)_150px] print:block">
        {/* Safari drops the list role of a list without bullets. */}
        <h2 className="sr-only">{`Top ${view.size} vendors`}</h2>
        <ol role="list" aria-label={`Top ${view.size} vendors`} data-one-per-row className="grid gap-2">{list.map(rowOf)}</ol>
        <SideLines relations={inList} selected={view.selected} numberOf={numberOf} />
      </div>
      {!list.length && <p>No vendor is recorded.</p>}
      <Section title={`Kept out by you: ${formatNumber(keptOut.length)}`}>
        {keptOut.length ? <ul role="list" aria-label="Kept out by you" data-one-per-row className="grid gap-2">{keptOut.map(rowOf)}</ul> : <p>None. To keep a vendor out of the list, select it and choose “{CALL_LABELS.out}”.</p>}
      </Section>
      <Section title={`Could belong here: ${formatNumber(could.length)}`}>
        <p className="mb-3">{could.length ? `We use or sell these. If what is not confirmed turned out to be the worst case, they would pass the last place in the top ${view.size}. The closest to the top come first.` : `Nothing else that we use or sell could pass the last place in the top ${view.size}.`}</p>
        <Could key={view.size} rows={could} rowOf={rowOf} />
        {couldToo > 0 && <p className="mt-3 text-sm">{`${couldToo === 1 ? '1 more vendor' : `${formatNumber(couldToo)} more vendors`} could pass it too. We don’t use or sell ${couldToo === 1 ? 'it' : 'them'}, or nobody has confirmed that we do.`}</p>}
      </Section>
    </>
  );
}

function Could({ rows, rowOf }: { rows: Row[]; rowOf: (row: Row) => ReactNode }) {
  const [isAll, setAll] = useState(false);
  const shown = isAll ? rows : rows.slice(0, SOME);
  return (
    <>
      {rows.length > 0 && <ul role="list" aria-label="Could belong here" data-one-per-row className="grid gap-2">{shown.map(rowOf)}</ul>}
      {rows.length > shown.length && <Button variant="outline" className="mt-3 print:hidden" onClick={() => setAll(true)}>{`Show ${countOf(rows.length - shown.length, 'more vendor')}`}</Button>}
    </>
  );
}

const SUMMARY = 'link inline-flex min-h-11 cursor-pointer items-center';
const Rule = () => (
  <details className="mt-2 print:not-open:hidden">
    <summary className={SUMMARY}><h2>How the points work</h2></summary>
    <div className="card mt-1 grid gap-3 text-sm">
      <p>{`Each vendor gets up to 3 points for each of four facts, so ${MOST} at most.`}</p>
      <dl className="grid gap-3">
        {FACT_KEYS.map((key) => {
          const { name, three, two, one } = RULE[key];
          return <div key={key}><dt className="font-semibold">{name}</dt>{[['3', three], ['2', two], ['1', one]].map(([points, text]) => <dd key={points}>{`${points}: ${text}`}</dd>)}</div>;
        })}
        <div><dt className="font-semibold">Not confirmed</dt><dd>Only confirmed facts give points. “Could be” is the total if everything else turned out to be the worst case. A source that reports more than is recorded counts only there.</dd></div>
        <div><dt className="font-semibold">What counts as access</dt><dd>Recorded connections that work or may work, except sign-in only. A vendor counts with its systems. If no connection is recorded, the number is not confirmed until someone records that nothing connects to the vendor.</dd></div>
        <div><dt className="font-semibold">Same points</dt><dd>A vendor that holds client data comes first, then the one that more vendors have access to, then by name.</dd></div>
        <div><dt className="font-semibold">Your call</dt><dd>You can put a vendor at the top or keep it out. Its points never change.</dd></div>
        <div><dt className="font-semibold">If it is down</dt><dd>What stops is shown for each vendor. It gives no points.</dd></div>
      </dl>
    </div>
  </details>
);
function Legend() {
  const [isOpen, setOpen] = useState(false);
  return (
    <details data-legend className="print:not-open:hidden" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className={SUMMARY}><h2>Legend</h2></summary>
      {isOpen && <div className="card mt-1 pt-0"><ChartLegend parts={TOP_LEGEND} /></div>}
    </details>
  );
}

/** Joins the numbers of two rows. The rows say the same in words, so a screen reader and paper don't get it. */
function SideLines({ relations, selected, numberOf }: { relations: Relation<Connection>[]; selected: string | null; numberOf: ReadonlyMap<string, number> }) {
  const svg = useRef<SVGSVGElement>(null);
  const [at, setAt] = useState<{ width: number; height: number; tops: Record<string, number> }>({ width: 40, height: 0, tops: {} });
  useLayoutEffect(() => {
    // What it shares with the list. A ref from the parent would still be empty here the first time.
    const root = svg.current?.parentElement;
    if (!root) return;
    const measure = () => {
      const top = root.getBoundingClientRect().top;
      const tops = Object.fromEntries([...root.querySelectorAll<HTMLElement>('[data-number-of]')].map((element) => { const box = element.getBoundingClientRect(); return [element.dataset.numberOf!, Math.round(box.top - top + box.height / 2)]; }));
      const next = { width: svg.current?.clientWidth || 40, height: root.offsetHeight, tops };
      setAt((before) => (JSON.stringify(before) === JSON.stringify(next) ? before : next));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    return () => observer.disconnect();
  }, [numberOf, selected]);
  const { width, height, tops } = at;
  const size = numberOf.size;
  const isOf = ({ a, b }: Relation<Connection>) => a === selected || b === selected;
  // The lines of the selected vendor are on top, and their ends are apart, so that each arrow can be seen.
  const others = relations.filter((relation) => !isOf(relation));
  const own = relations.filter(isOf).sort((x, y) => numberOf.get(otherIn(x, selected!))! - numberOf.get(otherIn(y, selected!))!);
  // A longer way goes further out. Its curve reaches three quarters of its depth.
  const depthOf = (from: string, to: string) => ((width - 6) * (0.3 + 0.7 * Math.min(1, Math.abs(numberOf.get(from)! - numberOf.get(to)!) / Math.max(1, size - 1)))) / 0.75;
  return (
    <svg ref={svg} aria-hidden width={width} height={height} className="absolute top-0 right-0 w-10 md:w-[150px] print:hidden">
      <g className={own.length ? 'opacity-60' : ''}>{others.map(({ a, b }) => <SideLine key={`${a}|${b}`} from={tops[a] ?? 0} to={tops[b] ?? 0} depth={depthOf(a, b)} />)}</g>
      {own.map((relation, i) => {
        const other = otherIn(relation, selected!);
        const [toOwn, toOther] = relation.a === selected ? [relation.toA, relation.toB] : [relation.toB, relation.toA];
        return <SideLine key={other} from={(tops[selected!] ?? 0) + i * 7} to={tops[other] ?? 0} depth={depthOf(selected!, other)} chosen={{ level: relation.level, atFrom: toOwn, atTo: toOther }} />;
      })}
    </svg>
  );
}

const nameOfVendor = (records: Records, id: string) => nameOfEnd(endOf(records, 'vendor', id));
/** The end that has the access is named as the vendor, and what it reaches as what it is. */
function whoCan(records: Records, c: Connection): string {
  const { from, to } = vendorsAt(c, records.ownerOf);
  const vendorAt = { from: nameOfVendor(records, from!), to: nameOfVendor(records, to!) };
  const placeAt = (side: 'from' | 'to') => { const system = side === 'from' ? c.fromSystemId : c.toSystemId; return system === null ? vendorAt[side] : nameOfEnd(endOf(records, 'system', system)); };
  return actsText(c, c.accessBy === 'to' ? placeAt('from') : vendorAt.from, c.accessBy === 'from' ? placeAt('to') : vendorAt.to);
}

function VendorRow({ row, of, around, isOpen, link, onToggle, onSaved }: {
  row: Row; /** How many vendors have a place by points. */ of: number; around: Around; isOpen: boolean;
  /** What it has with the selected vendor, if both are in the list. */
  link: Relation<Connection> | undefined;
  onToggle: () => void; onSaved: (saved: Saved) => void;
}) {
  const { vendor, points, most, facts } = row;
  const { numberOf, records } = around;
  const id = vendor.id!;
  const panel = useId();
  const number = numberOf.get(id);
  const call = vendor.topCall === 'points' ? undefined : vendor.topCall;
  const open = FACT_KEYS.flatMap((key) => facts[key].open);
  const edge = [isOpen ? ROW_EDGES.chosen : link ? ROW_EDGES.related : '', call ? ROW_EDGES[call] : ''].join(' ');
  return (
    <li data-vendor={id} data-sign={isOpen ? 'row/chosen' : link ? 'row/related' : undefined} className={`min-w-0 rounded-lg border border-border bg-card wrap-anywhere ${edge}`}>
      <button type="button" aria-expanded={isOpen} aria-controls={panel} onClick={onToggle} className="flex min-h-11 w-full items-start gap-3 rounded-lg px-3 pt-2.5 pb-1 text-left">
        {number !== undefined && <span data-number-of={id} className="mt-0.5 inline-grid size-7 shrink-0 place-content-center rounded-full border border-foreground text-sm font-semibold"><span><span className="sr-only">Number </span>{number}</span></span>}
        <span className="min-w-0 grow"><b className="block font-semibold in-[button:hover]:underline">{vendor.name}</b><span className="block text-sm text-muted-foreground">{GROUP_LABELS[groupOf(vendor)]}</span></span>
        <span className="flex shrink-0 flex-col items-end text-sm"><span><b className="text-base font-semibold">{points}</b>{` of ${MOST}`}</span>{most > points && <Open>{`could be ${most}`}</Open>}</span>
      </button>
      <div className="grid gap-1.5 px-3 pb-2.5 text-sm">
        {call && <CallLine row={row} call={call} of={of} />}
        {link && <div className="grid gap-1 rounded-md bg-muted px-2 py-1.5">{link.acts.map(({ connection, count }) => <Act key={connection.id} records={records} connection={connection} count={count} />)}</div>}
        <Holds row={row} reachOf={records.reachOf} />
        <IfDown vendor={vendor} />
        {number === undefined ? open.length > 0 && <p><Open>{`Not confirmed: ${open.join('; ')}`}</Open></p> : <Related id={id} around={around} />}
      </div>
      <div id={panel} hidden={!isOpen} className="mx-3 mb-3 border-t border-border">{isOpen && <Panel row={row} around={around} onSaved={onSaved} />}</div>
    </li>
  );
}

const Act = ({ records, connection, count }: { records: Records; connection: Connection; count: number }) => (
  <p><AccessBadge level={connection.accessLevel} /><span className="block">{whoCan(records, connection)}{count > 1 && ` This is the highest of ${countOf(count, 'connection')}.`}</span></p>
);

const WHOSE: Record<DataItem['about'], string | undefined> = { us: 'ours', clients: 'our clients’', both: 'ours and our clients’', unknown: undefined };
/** The kinds of data that it holds, and under it the highest sensitivity and whose data it is. */
function Holds({ row: { vendor, items }, reachOf }: { row: Row; reachOf: Records['reachOf'] }) {
  const { holds } = reachOf('vendor', vendor.id!);
  if (!items.length) return <div className="[&_svg]:mt-0.5"><FactLine kind="holds" fact={holds} text={HOLDS_FACTS[holds].name} /></div>;
  const kinds = [...new Set(items.map(({ dataType }) => dataType))];
  const shown = kinds.length > 4 ? kinds.slice(0, 3) : kinds;
  const subjects = new Set(items.map(({ about }) => about));
  const whose = subjects.has('both') || (subjects.has('us') && subjects.has('clients')) ? WHOSE.both : [...subjects].map((one) => WHOSE[one]).find(Boolean);
  return (
    <div className="[&_[data-sign^=holds]>svg]:mt-[3px] [&_[data-sign^=holds]>svg]:self-start">
      <FactLine kind="holds" fact="yes" text={`${shown.map((kind, i) => (i ? lower(kind) : kind)).join(', ')}${kinds.length > shown.length ? ` and ${kinds.length - shown.length} more` : ''}`} />
      <p className="ml-5 flex flex-wrap gap-x-2 text-muted-foreground"><span>{`${describe('sensitivity', items[0]!.sensitivity)}${whose ? `, ${whose}` : ''}`}</span>{subjects.has('unknown') && <Open className="text-foreground">{whose ? 'Whose data: not all confirmed' : 'Whose data: not confirmed'}</Open>}</p>
    </div>
  );
}

/** Only for what we use or sell: for the others, nobody is asked. */
function IfDown({ vendor }: { vendor: Vendor }) {
  if (vendor.ifDown === 'unknown') return ['both', 'internal', 'sold'].includes(groupOf(vendor)) || vendor.whatStops !== null ? <p><Open>{`If it is down: not confirmed${vendor.whatStops === null ? '' : `. Noted: ${vendor.whatStops}`}`}</Open></p> : null;
  return <p>{`If it is down: ${lower(describe('ifDown', vendor.ifDown))}${vendor.whatStops === null ? '' : `. ${vendor.whatStops}`}`}</p>;
}

/** The vendors in the list that it is directly connected to, by their number. */
const relatedIn = (id: string, { relationsOfVendor, numberOf }: Around) =>
  (relationsOfVendor.get(id) ?? []).filter((relation) => numberOf.has(otherIn(relation, id))).sort((x, y) => numberOf.get(otherIn(x, id))! - numberOf.get(otherIn(y, id))!);
function Related({ id, around }: { id: string; around: Around }) {
  const others = relatedIn(id, around).map((relation) => otherIn(relation, id));
  if (!others.length) return <p className="text-muted-foreground">No recorded connection to another vendor in this list</p>;
  const shown = others.length > NAMED + 1 ? others.slice(0, NAMED) : others;
  return <p>Related to {shown.map((other, i) => <span key={other}>{i > 0 && ', '}<b className="font-semibold">{around.numberOf.get(other)}</b>{`\u00a0${nameOfVendor(around.records, other)}`}</span>)}{others.length > shown.length && ` and ${others.length - shown.length} more`}</p>;
}

function CallLine({ row: { vendor, place }, call, of }: { row: Row; call: 'top' | 'out'; of: number }) {
  // The history has who decided it and when. It is the only place that does.
  const { data, error } = useQuery(historyQuery('vendor', vendor.id!));
  const entry = data?.changes.find(({ fields }) => fields.some(({ field }) => field === 'topCall' || field === 'topReason'));
  return (
    <div>
      <CallTag call={call} />
      <p className="mt-1">{`“${vendor.topReason}”`}</p>
      <p className="text-muted-foreground">{`${entry ? `${entry.actor}, ${formatDay(entry.at)}. ` : error && !data ? 'Who decided it didn’t load. ' : ''}By points it is number ${place} of ${of}.`}</p>
    </div>
  );
}

function Panel({ row, around, onSaved }: { row: Row; around: Around; onSaved: (saved: Saved) => void }) {
  const { vendor, points } = row;
  const id = vendor.id!;
  const { records, numberOf, relationsOfVendor, usersOf } = around;
  const canEdit = useMay('edit');
  const related = relatedIn(id, around);
  const all = relationsOfVendor.get(id)?.length ?? 0;
  const shared = [...usersOf].filter(([, users]) => users.has(id)).map(([system, users]) => {
    const others = [...users].filter((other) => other !== id && records.vendors.get(other)?.archived === 0);
    return { system, listed: others.filter((other) => numberOf.has(other)).sort((x, y) => numberOf.get(x)! - numberOf.get(y)!), more: others.filter((other) => !numberOf.has(other)).length };
  }).filter(({ listed, more }) => listed.length + more > 0).sort((x, y) => y.listed.length - x.listed.length || y.more - x.more);
  return (
    <>
      <Part title={`${numberOf.has(id) ? 'Why it is here' : 'Its points'}: ${points} of ${MOST}`}>
        <ul className="grid gap-3">{FACT_KEYS.map((key) => <Why key={key} name={key} row={row} records={records} />)}</ul>
      </Part>
      <Part title={`Connected to, in this list: ${related.length} of ${all} in all`}>
        {related.length ? (
          <ul className="grid gap-3">
            {related.map((relation) => {
              const other = otherIn(relation, id);
              const [isIn, isOut] = relation.a === id ? [relation.toA, relation.toB] : [relation.toB, relation.toA];
              const name = nameOfVendor(records, other);
              return (
                <li key={other} className="grid gap-1">
                  <p className="font-semibold">{`${numberOf.get(other)} ${name}`}</p>
                  {relation.acts.map(({ connection, count }) => <Act key={connection.id} records={records} connection={connection} count={count} />)}
                  <p className="flex items-center gap-2"><FlowArrow isIn={isIn} isOut={isOut} />{isIn && isOut ? 'Data moves both ways.' : isOut ? `Data moves to ${name}.` : isIn ? `Data moves from ${name}.` : 'Nobody has confirmed which way data moves.'}</p>
                </li>
              );
            })}
          </ul>
        ) : <p>{all ? 'Its connections go to vendors that are not in this list.' : 'No connection to another vendor is recorded.'}</p>}
      </Part>
      {shared.length > 0 && (
        <Part title="Uses the same system as">
          <ul className="grid gap-2">
            {shared.map(({ system, listed, more }) => (
              <li key={system}><p className="font-semibold">{nameOfEnd(endOf(records, 'system', system))}</p>
                <p>{[...listed.map((other) => `${numberOf.get(other)} ${nameOfVendor(records, other)}`), ...(more ? [`${more} ${listed.length ? 'more ' : ''}not in this list`] : [])].join(', ')}</p></li>
            ))}
          </ul>
        </Part>
      )}
      {canEdit && <Part title="Your call"><CallForm vendor={vendor} onSaved={onSaved} /></Part>}
      <p className="mt-3">Evidence and what sources report: <EndLink end={endOf(records, 'vendor', id)} /></p>
    </>
  );
}
const Part = ({ title, children }: { title: string; children: ReactNode }) => <div className="mt-3 text-sm"><h3 className="mb-2 text-base font-semibold">{title}</h3>{children}</div>;

/** What gives the points of one fact, in words. undefined: nothing that is confirmed. */
function reasonOf(key: FactKey, { vendor, facts, items, strongest, users }: Row, records: Records): string | undefined {
  const { connected, holds, access } = records.reachOf('vendor', vendor.id!);
  const isOpen = facts[key].open.length > 0;
  if (key === 'data') return items[0] ? `${items[0].dataType}: ${lower(describe('sensitivity', items[0].sensitivity))}` : isOpen ? undefined : HOLDS_FACTS[holds].name;
  if (key === 'access') {
    // An answer without a connection can say more than the connections do.
    const isAnswer = facts.access.points === 2 && (!strongest || allows(strongest.accessLevel) !== 'change');
    if (!strongest || isAnswer) return facts.access.points === 0 && isOpen ? undefined : facts.access.points === 2 ? ACCESS_FACTS.change.name : facts.access.points === 1 ? ACCESS_FACTS.read.name : ACCESS_FACTS[access].name;
    const side = strongest.accessBy === 'both' ? (vendorsAt(strongest, records.ownerOf).from === vendor.id ? 'to' : 'from') : strongest.accessBy === 'from' ? 'to' : 'from';
    const [system, other] = side === 'to' ? [strongest.toSystemId, strongest.toVendorId] : [strongest.fromSystemId, strongest.fromVendorId];
    return `${ACCESS_LABELS[strongest.accessLevel]}: ${nameOfEnd(system === null ? endOf(records, 'vendor', other!) : endOf(records, 'system', system))}`;
  }
  if (key === 'users') return users.length ? countOf(users.length, 'vendor') : isOpen ? undefined : connected === 'no' ? 'Nothing connects to it' : 'None recorded';
  const uses = [vendor.internal === 'yes' && 'we use it', vendor.soldToClients === 'yes' && 'we sell it to clients', vendor.clientsUse === 'yes' && vendor.soldToClients !== 'yes' && 'clients use it'].filter((text) => text !== false);
  return uses.length ? upper(uses.join(', ')) : isOpen ? undefined : 'Neither we nor clients use it';
}
function Why({ name, row, records }: { name: FactKey; row: Row; records: Records }) {
  const { points, most, open, isDisputed } = row.facts[name];
  const reason = reasonOf(name, row, records);
  return (
    <li className="grid gap-0.5">
      <p className="text-muted-foreground">{`${RULE[name].name}: ${points} of 3`}</p>
      <p className="flex flex-wrap items-center gap-x-2"><Dots points={points} most={most} />{reason && <span>{reason}</span>}</p>
      {open.length > 0 && <p><Open>{`Not confirmed: ${open.join('; ')}`}</Open></p>}
      {isDisputed && <p>A source reports something else about this.</p>}
    </li>
  );
}

type Saved = { key: number; vendorId: string; name: string; call: Call; before: Pick<Vendor, 'topCall' | 'topReason'> };
const reasonFor = (call: Call, why: string | null) => `Top vendors: ${CALL_LABELS[call!]}${why ? `. ${why}` : ''}`.slice(0, 500);

function CallForm({ vendor, onSaved }: { vendor: Vendor; onSaved: (saved: Saved) => void }) {
  const { isSending, send, again } = useSend();
  const [call, setCall] = useState<Call>(vendor.topCall);
  const [why, setWhy] = useState(vendor.topReason ?? '');
  const [outcome, setOutcome] = useState<Outcome>();
  const [errors, setErrors] = useState<FieldError[]>([]);
  const name = useId();
  const topReason = call === 'points' ? null : why.trim() || null;
  const isChanged = call !== vendor.topCall || topReason !== (vendor.topReason ?? null);
  const settle = (result: Outcome | undefined) => {
    if (!result) return;
    setErrors(result.kind === 'invalid' ? result.errors : []);
    setOutcome(result.kind === 'saved' || result.kind === 'invalid' ? undefined : result);
    if (result.kind === 'saved') onSaved({ key: Date.now(), vendorId: vendor.id!, name: vendor.name, call, before: { topCall: vendor.topCall, topReason: vendor.topReason } });
  };
  const save = async () => {
    if (call !== 'points' && !topReason) { setErrors([{ field: 'topReason', message: 'Say why.' }]); return; }
    settle(await send({ entity: 'vendor', base: vendor, patch: { topCall: call, topReason }, reason: reasonFor(call, topReason) }));
  };
  const isLocked = isSending || outcome?.kind === 'unsure';
  return (
    <form className="grid justify-items-start gap-2" onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <fieldset disabled={isLocked} className="min-w-0">
        <legend className="sr-only">{`The place of ${vendor.name}`}</legend>
        {TOP_CALLS.map((value) => (
          <label key={value} className="flex min-h-11 items-center gap-3 text-base">
            <input type="radio" name={name} value={value} checked={call === value} onChange={() => { setCall(value); setErrors([]); }} className="size-5 shrink-0 accent-foreground" />{CALL_LABELS[value]}
          </label>
        ))}
      </fieldset>
      {call !== 'points' && <div className="w-full max-w-xl"><LineField name="topReason" label="Why" error={errorOf(errors, 'topReason')} value={why} onType={setWhy} /></div>}
      <p>Saved with your name and the date. The points don’t change.</p>
      <OutcomeNotice outcome={outcome} onAgain={() => void again().then(settle)} />
      {outcome?.kind === 'conflict' && <Notice about={outcome}><p>Not saved, because this record was changed first. Select the vendor again to see the current values.</p></Notice>}
      {errors.some(({ field }) => field !== 'topReason') && <Notice about={errors}>{errors.filter(({ field }) => field !== 'topReason').map(({ field, message }) => <p key={field}>{message}</p>)}</Notice>}
      <Button type="submit" disabled={isLocked || !isChanged} className="disabled:opacity-60">{isSending ? 'Saving…' : 'Save'}<Unseen>{`the place of ${vendor.name}`}</Unseen></Button>
    </form>
  );
}

const NOW: Record<(typeof TOP_CALLS)[number], string> = { points: 'the points decide about', top: 'always at the top:', out: 'kept out of the list:' };
/** Says what was saved, and takes it back. The row that had the focus may be in another list now. */
function SavedNotice({ saved: { vendorId, name, call, before }, records, onDone }: { saved: Saved; records: Records; onDone: () => void }) {
  const { isSending, send, again } = useSend();
  const [outcome, setOutcome] = useState<Outcome>();
  const [isUndone, setUndone] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { ref.current?.focus(); ref.current?.scrollIntoView?.({ block: 'center' }); }, [isUndone]);
  const settle = (result: Outcome | undefined) => {
    if (!result) return;
    setOutcome(result.kind === 'saved' ? undefined : result);
    if (result.kind === 'saved') setUndone(true);
  };
  const base = records.vendors.get(vendorId);
  const undo = async () => { if (base) settle(await send({ entity: 'vendor', base, patch: before, reason: `Undone. ${reasonFor(before.topCall, before.topReason)}`.slice(0, 500) })); };
  return (
    <div ref={ref} tabIndex={-1} role="status" className="card mt-3 grid justify-items-start gap-2 py-3 wrap-anywhere print:hidden">
      <p className="font-medium">{isUndone ? `Undone. ${upper(NOW[before.topCall!])} ${name}.` : `Saved. ${upper(NOW[call!])} ${name}.`}</p>
      <OutcomeNotice outcome={outcome} onAgain={() => void again().then(settle)} />
      {outcome && outcome.kind !== 'unsure' && outcome.kind !== 'refused' && <p>Not undone, because the record was changed in the meantime.</p>}
      <div className="flex flex-wrap gap-3">
        {!isUndone && <Button variant="outline" disabled={isSending || outcome?.kind === 'unsure'} className="disabled:opacity-60" onClick={() => void undo()}>{isSending ? 'Undoing…' : 'Undo'}</Button>}
        <Button variant="ghost" onClick={onDone}>Close</Button>
      </div>
    </div>
  );
}
