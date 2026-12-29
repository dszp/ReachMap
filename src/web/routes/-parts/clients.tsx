import { Link, useNavigate } from '@tanstack/react-router';
import { type ReactNode, useEffect, useId, useMemo, useState } from 'react';
import { flushSync } from 'react-dom';
import { CATEGORIES, CLIENTS_GROUPS, type Category, type ClientsRow, type Place, type RowId, clientsOf, kindsOf } from '../../../shared/clients.ts';
import { choicesOf, countOf, describe, formatNumber } from '../../../shared/format.ts';
import { CLIENTS_LEGEND, CLIENTS_SIGNS, NOT_PROOF } from '../../../shared/legend.ts';
import { GROUP_LABELS, type Group } from '../../../shared/relationship.ts';
import { factReports } from '../../../shared/reported.ts';
import { FactLine } from '../../components/access-badge.tsx';
import { ChartLegend } from '../../components/ChartLegend.tsx';
import { CategorySign, CountBar } from '../../components/clients-signs.tsx';
import { EndLink } from '../../components/end-link.tsx';
import { FilterField } from '../../components/filter-field.tsx';
import { ReportNote } from '../../components/report-note.tsx';
import { Section } from '../../components/section.tsx';
import { Button } from '../../components/ui/button.tsx';
import { useKept } from '../../lib/kept.tsx';
import { useMay } from '../../lib/may.ts';
import { FILL_IN, FILL_IN_START, type FillInView, flat, questionsIn } from '../../lib/questions.ts';
import { type DataItem, type Records, current, endOf, nameOfEnd, reportsAbout } from '../../lib/records.ts';

// Which vendors keep or can reach our clients' data, by what they are to us. shared/clients.ts puts each vendor in one row.

type Row = ClientsRow<DataItem>;
/** Kinds of data are free text, so the choice stays in memory, like any text that someone searches for. */
type View = { kind: string; sensitivity: string };
const START: View = { kind: '', sensitivity: '' };
/** How many vendors of a row are listed before someone asks for the rest. */
const SOME = 10;
/** How many kinds of data or places a line names. */
const NAMED = 5;
const TITLES: Record<Group, string> = { ...GROUP_LABELS, unknown: 'Relationship not known yet', unused: 'Marked as not in use' };
/** The rows together, for the counts of all groups. */
const TOTALS: readonly { name: string; categories: readonly Category[] }[] = [
  { name: 'Keep a copy', categories: ['copy-change', 'copy'] }, { name: 'Can reach it, no copy confirmed', categories: ['change', 'read'] },
  { name: 'Not confirmed', categories: ['open'] }, { name: 'Keep only our own data', categories: ['other'] }, { name: 'Recorded as no', categories: ['none'] },
];
/** With a filter, what isn't the chosen data can be our clients' too. */
const nameOf = (category: Category, isFiltered: boolean) => (category === 'other' && isFiltered ? 'Keeps only other data' : CLIENTS_SIGNS[category].name);
const isExposed = ({ category }: Row) => ['copy-change', 'copy', 'change', 'read'].includes(category);
const lower = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);
const listOf = (names: string[]) => (names.length > NAMED + 1 ? `${names.slice(0, NAMED).join(', ')} and ${names.length - NAMED} more` : names.join(', '));

export function ClientsData({ records, selected }: { records: Records; selected: RowId | undefined }) {
  const [view, change] = useKept<View>('Clients’ data', START);
  const dataItems = useMemo(() => current([...flat(records.dataOfVendor), ...flat(records.dataOfSystem)]), [records]);
  const kinds = useMemo(() => kindsOf(dataItems), [dataItems]);
  // A kind that nobody records any more would leave every row empty.
  const kind = kinds.some(({ value }) => value === view.kind) ? view.kind : '';
  const { sensitivity } = view;
  const data = useMemo(() => ({
    vendors: current([...records.vendors.values()]), connections: current([...records.connections.values()]), dataItems, ownerOf: records.ownerOf, reachOf: records.reachOf, reports: flat(records.reportsOf),
  }), [records, dataItems]);
  const rows = useMemo(() => clientsOf(data, { kind, sensitivity }), [data, kind, sensitivity]);
  // The filters don't count here: they could hide the warning about a vendor that still has other data of clients.
  const unused = useMemo(() => clientsOf(data).filter(({ group }) => group === 'unused'), [data]);
  const asked = useMemo(() => new Set(questionsIn(records).map(({ vendor }) => vendor?.id)), [records]);

  const counted = rows.filter(({ group }) => group !== 'unused');
  const byRow = Map.groupBy(counted, ({ group, category }): RowId => `${group}.${category}`);
  const longest = Math.max(1, ...[...byRow.values()].map((one) => one.length));
  const isFiltered = Boolean(kind || sensitivity);
  const canAnswer = useMay('edit');
  const itemOf = (row: Row) => <VendorItem key={row.vendor.id} row={row} isFiltered={isFiltered && row.group !== 'unused'} records={records} isAsked={canAnswer && asked.has(row.vendor.id)} />;
  return (
    <>
      <details className="mt-2 print:not-open:hidden">
        <summary className="link inline-flex min-h-11 cursor-pointer items-center"><h2>What the rows mean</h2></summary>
        <div className="card mt-1 text-sm">
          <p>Clients’ data is what is recorded as our clients’, or as both ours and our clients’. Access counts if the place is recorded as having clients’ data. If nobody has confirmed that, the access is not confirmed either.</p>
          <p className="mt-2">{`A vendor counts with its systems, in the first row that fits. ${NOT_PROOF}`}</p>
          <ChartLegend parts={CLIENTS_LEGEND} />
        </div>
      </details>
      <div role="search" className="mt-3 flex flex-wrap items-end gap-3 print:hidden">
        <FilterField label="Kind of data" value={kind} usual="All kinds" options={kinds} onChoose={(value) => change({ kind: value })} />
        <FilterField label="Sensitivity" value={sensitivity} options={choicesOf('sensitivity').map((value) => ({ value, text: describe('sensitivity', value) })).reverse()} onChoose={(value) => change({ sensitivity: value })} />
      </div>
      {isFiltered && (
        <p className="mt-2 text-sm">
          {`Only ${[sensitivity && lower(describe('sensitivity', sensitivity)), kind ? `“${kinds.find(({ value }) => value === kind)!.text}”` : 'data'].filter(Boolean).join(' ')} counts. A vendor with no recorded kind of data stays under “Not confirmed”.${kind ? ' The same data can also be recorded under another name.' : ''}`}
        </p>
      )}
      <h2 className="sr-only">All groups</h2>
      <dl data-one-per-row className="card mt-4 grid gap-1 py-3" aria-label="All groups">
        {TOTALS.map(({ name, categories }) => (
          <div key={name} className="flex items-center gap-2">
            <dt className="order-2 min-w-0 grow">{isFiltered && categories[0] === 'other' ? 'Keep only other data' : name}</dt>
            <dd className="order-3 text-lg font-semibold tabular-nums">{formatNumber(counted.filter(({ category }) => categories.includes(category)).length)}</dd>
            <dd className="order-1 contents"><CategorySign category={categories.at(-1)!} /></dd>
          </div>
        ))}
        <div className="flex items-center gap-2 border-t border-border pt-1"><dt className="min-w-0 grow">Vendors in use, or not known yet</dt><dd className="text-lg font-semibold tabular-nums">{formatNumber(counted.length)}</dd></div>
      </dl>
      <div data-one-per-row className="mt-4 grid gap-4">
        {CLIENTS_GROUPS.map((group) => <GroupCard key={group} group={group} byRow={byRow} longest={longest} selected={selected} filter={isFiltered ? `${kind}/${sensitivity}` : ''} itemOf={itemOf} />)}
      </div>
      <Unused rows={unused} records={records} itemOf={itemOf} />
    </>
  );
}

function GroupCard({ group, byRow, longest, selected, filter, itemOf }: { group: Group; byRow: ReadonlyMap<RowId, Row[]>; longest: number; selected: RowId | undefined; /** Empty without one. Another one starts each list again. */ filter: string; itemOf: (row: Row) => ReactNode }) {
  const id = useId();
  const navigate = useNavigate();
  const total = CATEGORIES.reduce((sum, category) => sum + (byRow.get(`${group}.${category}`)?.length ?? 0), 0);
  return (
    <section aria-labelledby={id} data-group={group} className="card p-2">
      <h2 id={id} className="flex items-baseline justify-between gap-3 px-2 pt-1 pb-1 font-semibold"><span>{TITLES[group]}</span><span className="tabular-nums">{formatNumber(total)}<span className="sr-only">{total === 1 ? ' vendor' : ' vendors'}</span></span></h2>
      <ul role="list" className="grid">
        {CATEGORIES.map((category) => {
          const row: RowId = `${group}.${category}`;
          const rows = byRow.get(row) ?? [];
          const isOpen = selected === row && rows.length > 0;
          const content = (
            <>
              <CategorySign category={category} />
              <span className="min-w-0 grow"><span className="block">{nameOf(category, filter !== '')}</span>{rows.length > 0 && <CountBar category={category} share={rows.length / longest} />}</span>
              <span className="font-semibold tabular-nums">{formatNumber(rows.length)}</span>
            </>
          );
          const shape = 'flex w-full items-center gap-2 rounded-md px-2 py-1 text-left';
          return (
            <li key={category}>
              {rows.length ? (
                <button
                  type="button" aria-expanded={isOpen} onClick={() => void navigate({ to: '/clients', search: { row: isOpen ? undefined : row }, resetScroll: false })}
                  className={`${shape} min-h-11 hover:bg-muted ${isOpen ? 'outline-3 -outline-offset-2 outline-foreground' : ''}`}
                >
                  {content}
                </button>
              ) : <div className={`${shape} text-muted-foreground`}>{content}</div>}
              {isOpen && <VendorList key={`${row}/${filter}`} label={`${TITLES[group]}: ${lower(nameOf(category, filter !== ''))}`} rows={rows} itemOf={itemOf} />}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Paper has no button for the rest, so it gets all of them. */
function VendorList({ label, rows, itemOf }: { label: string; rows: Row[]; itemOf: (row: Row) => ReactNode }) {
  const [isAll, setAll] = useState(false);
  useEffect(() => {
    const showAll = () => flushSync(() => setAll(true));
    window.addEventListener('beforeprint', showAll);
    return () => window.removeEventListener('beforeprint', showAll);
  }, []);
  const shown = isAll ? rows : rows.slice(0, SOME);
  return (
    <div className="px-2 pt-2 pb-3">
      <ul role="list" aria-label={label} className="grid gap-2">{shown.map(itemOf)}</ul>
      {rows.length > shown.length && <Button variant="outline" className="mt-3 print:hidden" onClick={() => setAll(true)}>{`Show ${countOf(rows.length - shown.length, 'more vendor')}`}</Button>}
    </div>
  );
}

function VendorItem({ row, isFiltered, records, isAsked }: { row: Row; isFiltered: boolean; records: Records; isAsked: boolean }) {
  const { vendor, has, can, items, changes, reads } = row;
  const id = vendor.id!;
  const [, chooseQuestions] = useKept<FillInView>(FILL_IN, FILL_IN_START);
  const namesOf = (places: Place[]) => listOf(places.map(({ kind, id: place }) => nameOfEnd(endOf(records, kind, place))));
  const kinds = [...new Set(items.map(({ dataType }) => dataType))];
  const { holds } = records.reachOf('vendor', id);
  const isKept = holds === 'yes';
  return (
    <li data-vendor={id} className="min-w-0 rounded-lg border border-border bg-card px-3 py-2 wrap-anywhere">
      <EndLink end={endOf(records, 'vendor', id)} className="link font-semibold" />
      <div className="grid gap-1 text-sm">
        {has === 'yes' ? <FactLine kind="holds" fact="yes" text={`Keeps ${listOf(kinds)}. Most sensitive: ${lower(describe('sensitivity', items[0]!.sensitivity))}.`} />
          : has === 'open' ? <FactLine kind="holds" fact="unknown" text={isKept ? 'Whether it keeps clients’ data: not confirmed' : 'Copy: not confirmed'} />
          : has === 'other' ? <FactLine kind="holds" fact="yes" text={isFiltered ? 'Keeps only other data' : 'Keeps only our own data'} /> : <FactLine kind="holds" fact="no" text="Keeps no copy, recorded" />}
        {changes.length > 0 && <FactLine kind="access" fact="change" text={`Can change it in ${namesOf(changes)}`} />}
        {reads.length > 0 && <FactLine kind="access" fact="read" text={`Can read it in ${namesOf(reads)}`} />}
        {can === 'open' && <FactLine kind="access" fact="unknown" text="Access to it elsewhere: not confirmed" />}
        {can === 'none' && <FactLine kind="access" fact="no" text="No access to it elsewhere" />}
        {isAsked && (has === 'open' || can === 'open') && <Link to="/fill-in" className="link inline-flex min-h-11 items-center justify-self-start print:hidden" onClick={() => chooseQuestions({ vendor: id, kind: '' })}>{`Questions about ${vendor.name}`}</Link>}
      </div>
    </li>
  );
}

/** They aren't in the counts. But one that still has clients' data matters the most for a cleanup, so it is never out of sight. */
function Unused({ rows, records, itemOf }: { rows: Row[]; records: Records; itemOf: (row: Row) => ReactNode }) {
  const exposed = rows.filter(isExposed);
  const open = rows.filter(({ category }) => category === 'open').length;
  const disputed = rows.filter(({ vendor }) => factReports(reportsAbout(records, 'vendor', vendor.id!)).length);
  return (
    <Section title={`Left out, marked as not in use: ${formatNumber(rows.length)}`}>
      {exposed.length ? (
        <>
          <p className="mb-3 rounded-lg border-2 border-notice bg-notice-surface px-4 py-2 font-medium">{`${countOf(exposed.length, 'vendor')} marked as not in use still ${exposed.length === 1 ? 'keeps' : 'keep'} or can reach clients’ data. Check what is left to delete or turn off.`}</p>
          <div data-one-per-row><VendorList label="Not in use, with clients’ data" rows={exposed} itemOf={itemOf} /></div>
        </>
      ) : <p>{rows.length ? 'None of them is recorded as having or reaching clients’ data.' : 'None.'}</p>}
      {open > 0 && <p className="mt-2">{`For ${formatNumber(open)} of them, that is not confirmed.`}</p>}
      {disputed.map(({ vendor }) => <ReportNote key={vendor.id}>{`${vendor.name}: ${factReports(reportsAbout(records, 'vendor', vendor.id!)).map(({ text }) => text).join(' ')}`}</ReportNote>)}
    </Section>
  );
}
