import { useNavigate, useSearch } from '@tanstack/react-router';
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MARK, hiddenText, keptText, routeOf } from '../../../shared/chart.ts';
import { type Graph, type GraphNode, type MapData, type Switches, around, hiddenBy, nodeId, overview } from '../../../shared/graph.ts';
import { place } from '../../../shared/layout.ts';
import { ChartLegend } from '../../components/ChartLegend.tsx';
import { BoxDetails, LineDetails } from '../../components/ChartDetails.tsx';
import { DetailSheet } from '../../components/detail-sheet.tsx';
import { MapChart } from '../../components/MapChart.tsx';
import { Section } from '../../components/section.tsx';
import { Button } from '../../components/ui/button.tsx';
import { isArchivedNode, toMapData } from '../../lib/chart.ts';
import { countOf } from '../../../shared/format.ts';
import { useKept } from '../../lib/kept.tsx';
import type { Records, RecordsState } from '../../lib/records.ts';
import { useChartColumns } from '../../lib/use-wide.ts';
import { useCloseSheet } from './close-sheet.ts';
import { LEGEND, type Sheets } from './connection-search.ts';

type Center = { kind: GraphNode['kind']; id: string };
const ALL: Switches = { signInOnly: true, disabled: true };
const NONE = { signInOnly: new Set<string>(), disabled: new Set<string>() };
const SWITCHES = [['signInOnly', 'sign-in-only'], ['disabled', 'disabled']] as const satisfies [keyof Switches, string][];
/** A chart with more boxes than this takes more than a screen, so it can be skipped. */
const LONG = 8;

const graphOf = (map: MapData, center: Center | undefined, switches: Switches) => (center ? around(map, center, switches) : overview(map, switches));

/**
 * The chart of the systems, or with a `center` of one system or vendor and all that it connects to.
 * The same connections are in the list that must follow it.
 */
export function ChartSection({ records, archived, center, showsArchived }: {
  records: Records; center?: Center; showsArchived: boolean;
  /** Whether `records` has the archived ones. While they load, they can still add something. */
  archived: RecordsState['archived'];
}) {
  const { kind, id } = center ?? {};
  const [switches, change] = useKept<Switches>(center ? `chart/${kind}/${id}` : 'chart', { signInOnly: false, disabled: true });
  const map = useMemo(() => toMapData(records, showsArchived, !kind), [records, showsArchived, kind]);
  const all = useMemo(() => graphOf(map, kind && { kind, id: id! }, ALL), [map, kind, id]);
  const graph = useMemo(() => graphOf(map, kind && { kind, id: id! }, switches), [map, kind, id, switches]);
  const columns = useChartColumns();
  const centerId = kind && nodeId(kind, id!);
  const placed = useMemo(() => place(graph, columns >= (centerId ? 2 : 4) ? 'wide' : 'tall', centerId, columns), [graph, columns, centerId]);
  const isArchived = useCallback((node: GraphNode) => isArchivedNode(records, node), [records]);
  const navigate = useNavigate();
  const select = useCallback((chart: string) => void navigate({ to: '.', search: (before: Sheets) => ({ ...before, chart }), state: { openedHere: true } }), [navigate]);
  const end = useRef<HTMLParagraphElement>(null);

  const sheet = <ChartSheet graph={graph} all={all} records={records} archived={archived} showsArchived={showsArchived} />;
  // An old address can still name something, so the sheet is there without a chart.
  if (center ? !all.lines.length : !all.nodes.length) return sheet;
  const twice = twiceIn(graph);
  const shownIds = new Set(graph.lines.flatMap((line) => line.connectionIds));
  const hiddenIds = [...new Set(all.lines.flatMap((line) => line.connectionIds))].filter((id) => !shownIds.has(id));
  /** How many of the connections that a switch hides a source reports something else about. */
  const doubtedOf = (key: keyof Switches) => hiddenIds.filter((id) => records.doubted.has(id) && hiddenBy(records.connections.get(id)!, switches, records.neverHidden) === key).length;
  /** How many are recorded as what a switch hides, and shown all the same. */
  const keptOf = (key: keyof Switches) => [...shownIds].filter((id) => records.neverHidden[key].has(id) && hiddenBy(records.connections.get(id)!, { ...ALL, [key]: false }, NONE) === key).length;
  const middle = all.nodes[0]!;
  const own = center?.kind === 'vendor' ? records.systemsOfVendor.get(center.id)?.filter((system) => showsArchived || !system.archived) ?? [] : [];
  return (
    <div className="print:hidden">
      <Section title="Chart">
        <p className="text-sm">Select a box to see its data and access, or a label to see its connections. Select Legend to see what every icon, line and edge means.</p>
        {own.length > 0 && <p className="mt-1 text-sm wrap-anywhere">{`The box of ${middle.name} includes its systems: ${own.map((system) => system.name).join(', ')}.`}</p>}
        {twice > 0 && <p className="mt-1 text-sm wrap-anywhere">{`${countOf(twice, 'connection')} that ${middle.name} provides between two others ${twice === 1 ? 'is' : 'are'} on the lines to both ends.`}</p>}
        {graph.lines.some((line) => line.connectionIds.some((id) => records.doubted.has(id))) && <p className="mt-1 text-sm font-medium">{`${MARK}A source disagrees with what this chart shows. Select the label to see what it reported.`}</p>}
        <div className="my-2 flex flex-wrap items-center gap-x-6">
          {SWITCHES.map(([key, words]) => <HiddenSwitch key={key} words={words} total={totalOf(records, all, key)} hidden={graph.hidden[key]} doubted={doubtedOf(key)} kept={keptOf(key)} isShown={switches[key]} onToggle={(isShown) => change({ [key]: isShown })} />)}
          {graph.nodes.length > LONG && <Button variant="outline" onClick={() => end.current?.focus()}>Skip the chart</Button>}
        </div>
        <MapChart placed={placed} centerId={centerId} name={center ? `Chart of what ${middle.name} connects to` : 'Chart of systems'} isArchived={isArchived} doubted={records.doubted} onSelect={select} onLegend={() => select(LEGEND)} />
        <p ref={end} tabIndex={-1} className="text-sm text-muted-foreground">End of the chart. The list below has the same connections.</p>
      </Section>
      {sheet}
    </div>
  );
}

/** How many connections are on two lines: those that the vendor in the center provides, but isn't an end of. */
function twiceIn(graph: Graph): number {
  const ids = graph.lines.flatMap((line) => line.connectionIds);
  return ids.length - new Set(ids).size;
}

/** How many connections a switch can hide. */
const totalOf = (records: Records, all: Graph, key: keyof Switches) => [...new Set(all.lines.flatMap((line) => line.connectionIds))]
  .filter((id) => hiddenBy(records.connections.get(id)!, { ...ALL, [key]: false }, records.neverHidden) === key).length;

/** Shows nothing if there is no such connection. */
function HiddenSwitch({ words, total, hidden, doubted, kept, isShown, onToggle }: { words: string; total: number; hidden: number; doubted: number; kept: number; isShown: boolean; onToggle: (isShown: boolean) => void }) {
  if (!total) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-3">
      <label className="inline-flex min-h-11 items-center gap-2">
        <input type="checkbox" className="size-5 accent-primary" checked={isShown} onChange={(event) => onToggle(event.target.checked)} />
        {`Show ${words} connections`}
      </label>
      <p role="status" className="font-medium">{[hidden > 0 && hiddenText(hidden, words, doubted), !isShown && kept > 0 && keptText(kept)].filter(Boolean).join('. ')}</p>
    </div>
  );
}

/**
 * The details of the box or the line that the address names. It can be one that the switches hide, for example after a
 * reload. If a refresh took it away, or the address is old, the sheet says so and the address no longer names it.
 */
function ChartSheet({ graph, all, records, archived, showsArchived }: { graph: Graph; all: Graph; records: Records; archived: RecordsState['archived']; showsArchived: boolean }) {
  const { chart, connection }: Sheets = useSearch({ strict: false });
  const navigate = useNavigate();
  const close = useCloseSheet('chart');
  // The sheet that opens last is on top. At an address with both, that must be the connection.
  const [wasOpen, setWasOpen] = useState(false);
  const isOpen = chart !== undefined && (wasOpen || connection === undefined);
  if (isOpen !== wasOpen) setWasOpen(isOpen);
  const [isGone, setGone] = useState(false);
  const node = isOpen ? all.nodes.find((one) => one.id === chart) : undefined;
  const line = isOpen ? all.lines.find((one) => one.id === chart) : undefined;
  const isLegend = isOpen && chart === LEGEND;
  if (isGone && (node || line || isLegend)) setGone(false);
  const isMissing = isOpen && !node && !line && !isLegend && archived !== 'loading';
  useEffect(() => {
    if (!isMissing) return;
    setGone(true);
    void navigate({ to: '.', search: (before: Sheets) => ({ ...before, chart: undefined }), replace: true });
  }, [isMissing, navigate]);

  // One sheet for all of them, so that it stays open and in its place when its content goes.
  const show = (title: string, content: ReactNode, onDismiss = close) => <DetailSheet title={title} onDismiss={onDismiss}>{content}</DetailSheet>;
  if (isLegend) return show('Legend', <ChartLegend />);
  if (node) return show(node.name, <BoxDetails node={node} records={records} archived={archived} showsArchived={showsArchived} />);
  if (line) {
    const nameOf = (id: string) => all.nodes.find((one) => one.id === id)!.name;
    const names = { a: nameOf(line.a), b: nameOf(line.b) };
    const shown = graph.lines.find((one) => one.id === chart) ?? line;
    return show(routeOf(shown, names), <LineDetails line={shown} hidden={line.connectionIds.filter((id) => !shown.connectionIds.includes(id))} names={names} records={records} />);
  }
  return isMissing || isGone ? show('Chart', <p role="alert" className="mt-2">This is no longer in the chart.</p>, () => setGone(false)) : null;
}
