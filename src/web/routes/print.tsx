import { FILE_NAME } from '../../shared/name.ts';
import { useQueryClient } from '@tanstack/react-query';
import { Link, createFileRoute } from '@tanstack/react-router';
import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import type { ExportedConnection, FlowchartAnswer } from '../../shared/api.ts';
import { neverHidden } from '../../shared/reported.ts';
import { type PaperChart, type PaperColumn, chartsOf, disagreeing, namesOf, providersOf, reportsOf } from '../../shared/flowchart.ts';
import { labelOf } from '../../shared/fields.ts';
import { FACTS } from '../../shared/values.ts';
import { countOf, describe, formatDate, formatMoment, momentForFile, movesText } from '../../shared/format.ts';
import { linesOf } from '../../shared/lines.ts';
import { SHEET, printSvg, sheetsOf } from '../../shared/printSvg.ts';
import { Unseen } from '../components/forms.tsx';
import { Page } from '../components/page.tsx';
import { LoadFailed, Loading } from '../components/states.tsx';
import { Button } from '../components/ui/button.tsx';
import { type ApiProblem, postFlowchart } from '../lib/api.ts';
import { checkSignIn } from '../lib/queries.ts';
import { saveFile } from '../lib/save-file.ts';

export const Route = createFileRoute('/print')({ component: PrintPage });

/** Asks once, because each answer is recorded as an export. It is in this component's state, so a new visit gets a new one. */
function useFlowchart() {
  const client = useQueryClient();
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<{ answer?: FlowchartAnswer; problem?: ApiProblem }>({});
  useEffect(() => {
    const mine = new AbortController();
    setState({});
    postFlowchart(mine.signal).then((answer) => { if (!mine.signal.aborted) setState({ answer }); }, (problem: ApiProblem) => {
      if (mine.signal.aborted) return;
      checkSignIn(client);
      setState({ problem });
    });
    return () => mine.abort();
  }, [client, attempt]);
  return { ...state, retry: () => setAttempt((n) => n + 1) };
}

function PrintPage() {
  const { answer, problem, retry } = useFlowchart();
  return (
    <>
      <div className="print:hidden"><Page kind="Print flowchart" title="Print flowchart" /></div>
      {answer ? <Flowchart answer={answer} /> : problem ? <LoadFailed what="The flowchart didn't load." error={problem} onRetry={retry} /> : <Loading>Loading the flowchart…</Loading>}
    </>
  );
}

function Flowchart({ answer }: { answer: FlowchartAnswer }) {
  const [switches, setSwitches] = useState({ signInOnly: true, disabled: true });
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(new Set());
  const charts = useMemo(() => chartsOf(answer, switches), [answer, switches]);
  // The checkbox changes at once, and the sheets follow.
  const chosen = useDeferredValue(skipped);
  const made = `Made ${formatMoment(answer.at)} by ${answer.by} · ${collectedOf(answer)}${answer.notice ? ` · ${answer.notice}` : ''}`;
  const isEmpty = charts.every(({ id }) => skipped.has(id));
  const paper = useRef<HTMLDivElement>(null);
  const print = async () => {
    if (isEmpty) return;
    // A sheet that the browser hasn't drawn yet would print as an empty one.
    await Promise.all([...paper.current!.querySelectorAll('img')].map((image) => image.decode().catch(() => {})));
    window.print();
  };
  const toggle = (id: string) => setSkipped((now) => new Set(now.has(id) ? [...now].filter((other) => other !== id) : [...now, id]));
  return (
    <>
      <div className="print:hidden">
        <p className="mt-2">{`This copy was made ${formatMoment(answer.at)}. To get a newer one, reload the page.`}</p>
        <p className="mt-1">It is for US Letter paper. A table with the steps to turn off each connection prints after its chart.</p>
        <fieldset className="mt-4">
          <legend className="font-semibold">Connections</legend>
          <div className="flex flex-wrap gap-x-6">
            <Check text="Sign-in-only connections" checked={switches.signInOnly} onToggle={() => setSwitches({ ...switches, signInOnly: !switches.signInOnly })} />
            <Check text="Disabled connections" checked={switches.disabled} onToggle={() => setSwitches({ ...switches, disabled: !switches.disabled })} />
          </div>
          {hasKept(answer) && <p className="text-sm">A connection always prints if a source reports more access than sign-in only, or a status other than disabled.</p>}
        </fieldset>
        <fieldset className="mt-4">
          <legend className="font-semibold">Charts</legend>
          <div className="my-2 flex flex-wrap gap-3">
            <Button variant="outline" onClick={() => setSkipped(new Set())}>Choose all</Button>
            <Button variant="outline" onClick={() => setSkipped(new Set(charts.map(({ id }) => id)))}>Choose none</Button>
          </div>
          <div className="grid gap-x-6 md:grid-cols-2 lg:grid-cols-3">
            {charts.map(({ id, name }) => <Check key={id} text={name} checked={!skipped.has(id)} onToggle={() => toggle(id)} />)}
          </div>
        </fieldset>
        <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2">
          <Button className="aria-disabled:opacity-60" aria-disabled={isEmpty} onClick={() => void print()}>Print or save as PDF</Button>
          {isEmpty ? <span>Choose one or more charts.</span> : <Link to="/export" className="link">Back to Export</Link>}
        </div>
      </div>
      <div ref={paper} className="paper mt-6 grid gap-8"><Sheets answer={answer} charts={charts} skipped={chosen} made={made} /></div>
    </>
  );
}

/** True if the checkboxes would leave out one more connection, if no source disagreed. */
const hasKept = ({ connections, reports }: FlowchartAnswer) => {
  const { signInOnly, disabled } = neverHidden(reports);
  return connections.some((c) => (c.accessLevel === 'sign-in' && signInOnly.has(c.id)) || (c.status === 'disabled' && disabled.has(c.id)));
};
const collectedOf = ({ collected }: FlowchartAnswer) => (collected ? `Data collected ${formatDate(collected)}` : 'Collection date not recorded');

const Check = ({ text, checked, onToggle }: { text: string; checked: boolean; onToggle: () => void }) => (
  <label className="flex min-h-11 items-center gap-2">
    <input type="checkbox" className="size-5 shrink-0 accent-primary" checked={checked} onChange={onToggle} />
    <span className="min-w-0 wrap-anywhere">{text}</span>
  </label>
);

function Sheets({ answer, charts, skipped, made }: { answer: FlowchartAnswer; charts: PaperChart[]; skipped: ReadonlySet<string>; made: string }) {
  const missing = charts.filter(({ id }) => skipped.has(id)).length;
  const shown = useMemo(() => charts.filter(({ id }) => !skipped.has(id)).map((chart) => ({
    ...chart, leftOut: [...(missing ? [missing === 1 ? '1 chart that was not chosen' : `${countOf(missing, 'chart')} that were not chosen`] : []), ...chart.leftOut],
  })), [charts, skipped, missing]);
  const about = useMemo((): About => ({ namesOf: namesOf(answer), reportsOf: reportsOf(answer), disagrees: disagreeing(answer) }), [answer]);
  return shown.map((chart) => <Chart key={chart.id} chart={chart} answer={answer} made={made} about={about} />);
}

/** What the charts and tables need to know about each connection. */
type About = { namesOf: ReturnType<typeof namesOf>; reportsOf: ReturnType<typeof reportsOf>; disagrees: ReadonlySet<string> };

function Chart({ chart, answer, made, about }: { chart: PaperChart; answer: FlowchartAnswer; made: string; about: About }) {
  const { id, title, graph, centerId, connections, leftOut } = chart;
  const sheets = useMemo(() => {
    if (!graph) return [];
    const archived = new Set([...answer.systems.map((s) => ['system', s] as const), ...answer.vendors.map((v) => ['vendor', v] as const)].flatMap(([kind, record]) => (record.archived ? [`${kind}:${record.id}`] : [])));
    // Only those of this chart, so that the legend explains the mark where there is one.
    const disagrees = new Set(connections.flatMap((c) => (about.disagrees.has(c.id) ? [c.id] : [])));
    const info = { title, leftOut, centerId, disagrees, at: formatMoment(answer.at), by: answer.by, collected: collectedOf(answer), notice: answer.notice, isArchived: (node: { id: string }) => archived.has(node.id) };
    return sheetsOf(graph, info).map((placed, i, all) => ({ name: `${title}, sheet ${i + 1} of ${all.length}`, svg: printSvg(placed, { ...info, sheet: { number: i + 1, of: all.length } }) }));
  }, [answer, about, title, graph, centerId, connections, leftOut]);
  const save = (svg: string, n: number) => saveFile({ name: `${FILE_NAME}-${momentForFile(answer.at)}-${id.replace(/[^\w-]+/g, '-')}-${n}.svg`, file: new Blob([svg], { type: 'image/svg+xml' }) });
  return (
    <section aria-label={title}>
      {!graph && <p className="font-semibold print:hidden">{`${title}: a table of ${countOf(connections.length, 'connection')} prints here.`}</p>}
      {sheets.map(({ name, svg }, i) => (
        <div key={name} className="paper-sheet mb-6">
          {/* As a picture, so that nothing in it can act as a part of the page. */}
          <img src={`data:image/svg+xml,${encodeURIComponent(svg)}`} alt={name} width={SHEET.w} height={SHEET.h} className="h-auto w-full rounded border border-border bg-white p-2 print:border-0 print:p-0" />
          <Button variant="outline" className="mt-2 print:hidden" onClick={() => save(svg, i + 1)}>Download SVG<Unseen>{`of ${name}`}</Unseen></Button>
        </div>
      ))}
      <Connections chart={chart} made={made} about={about} providers={providersOf(answer, connections)} />
    </section>
  );
}

const COLUMNS: [text: string, column: PaperColumn, width: string][] = [
  ['Connection', 'name', 'w-[16%]'], ['Organization', 'orgId', 'w-[10%]'], ['How data moves', 'moves', 'w-[18%]'], ['Provided by', 'vendorId', 'w-[11%]'],
  ['Access level', 'accessLevel', 'w-[11%]'], ['Status', 'status', 'w-[9%]'], ['How to turn it off', 'turnOff', ''],
];

const PROVIDER_COLUMNS = ['Vendor', 'Relationship', ...FACTS.map(([fact]) => labelOf('vendor', fact))];

/** Only on paper: on screen, the pages of the app have all of this. The browser repeats the head on each page. */
function Connections({ chart: { title, graph, connections, notInTable, leftOut }, made, about, providers }: { chart: PaperChart; made: string; about: About; providers: ReturnType<typeof providersOf> }) {
  const missing = notInTable.length > 0 && <span className="block font-bold">{`Not in this table: ${notInTable.join('; ')}.`}</span>;
  // The sheets of a chart say it, and a list has none.
  const more = !graph && <p>{`Left out: ${leftOut.join('; ')}.`}</p>;
  if (!connections.length) {
    return (
      <div className="paper-table hidden print:block">
        <p><strong>{`${title}, table`}</strong>{` ${made}`}{missing}{missing ? (graph ? 'There is nothing else to list.' : 'Every connection here is hidden.') : 'There is nothing to list.'}</p>
        {more}
      </div>
    );
  }
  return (
    <div className="paper-table hidden print:block">
      <table>
        <caption className="sr-only">{title}</caption>
        <colgroup>{COLUMNS.map(([text, , width]) => <col key={text} className={width} />)}</colgroup>
        <thead>
          <tr><th colSpan={COLUMNS.length} scope="colgroup"><strong>{`${title}, table`}</strong>{` ${made}`}{missing}</th></tr>
          <tr>{COLUMNS.map(([text]) => <th key={text} scope="col">{text}</th>)}</tr>
        </thead>
        <tbody>{connections.map((c) => <Row key={c.id} connection={c} about={about} />)}</tbody>
      </table>
      <table className="mt-4">
        <caption className="sr-only">{`Vendors in ${title}`}</caption>
        <thead>
          <tr><th colSpan={PROVIDER_COLUMNS.length} scope="colgroup"><strong>{`${title}, table of the vendors that provide them`}</strong>{` ${made}`}</th></tr>
          <tr>{PROVIDER_COLUMNS.map((text) => <th key={text} scope="col">{text}</th>)}</tr>
        </thead>
        <tbody>{providers.map(({ id, cells: [name, ...answers] }) => <tr key={id}><th scope="row">{name}</th>{answers.map((text, i) => <td key={i}>{text}</td>)}</tr>)}</tbody>
      </table>
      {more}
    </div>
  );
}

/** Lines of steps, of about 40 characters, that take most of a page. */
const LONG = 25;

function Row({ connection: c, about }: { connection: ExportedConnection; about: About }) {
  const { from, to, provider, group } = about.namesOf(c);
  const texts: Record<PaperColumn, string> = {
    name: c.name, orgId: c.orgId, moves: movesText(c.flow, from, to), vendorId: provider,
    accessLevel: describe('accessLevel', c.accessLevel), status: describe('status', c.status), turnOff: describe('turnOff', c.turnOff),
  };
  return (
    // A row stays on one page, but a long one would leave the page before it empty.
    <tr className={linesOf(texts.turnOff, 40).length > LONG ? 'long-row' : undefined}>
      {COLUMNS.map(([, column]) => {
        const Cell = column === 'name' ? 'th' : 'td';
        return (
          <Cell key={column} scope={column === 'name' ? 'row' : undefined} className={column === 'turnOff' ? 'whitespace-pre-wrap' : undefined}>
            {texts[column]}
            {column === 'vendorId' && group && <span className="block">{group}</span>}
            {about.reportsOf(c, column).map((text) => <strong key={text} className="block">{`* ${text}`}</strong>)}
          </Cell>
        );
      })}
    </tr>
  );
}
