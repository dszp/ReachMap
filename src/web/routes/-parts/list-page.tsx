import { type ReactNode, useDeferredValue, useMemo } from 'react';
import { fold } from '../../../shared/search.ts';
import { ArchivedToggle, FilterField } from '../../components/filter-field.tsx';
import { type FormOpener, Forms } from '../../components/forms.tsx';
import { Page } from '../../components/page.tsx';
import { type Chosen, type Column, RecordTable, type Sorting, compare } from '../../components/record-table.tsx';
import { SearchField } from '../../components/search-field.tsx';
import { STEP } from '../../components/show-more.tsx';
import { Loading } from '../../components/states.tsx';
import { Button } from '../../components/ui/button.tsx';
import { countOf, formatNumber } from '../../../shared/format.ts';
import { useKept } from '../../lib/kept.tsx';
import { type Records, useRecords } from '../../lib/records.ts';
import { ArchivedFailed, ArchivedLoading, MapFailed } from './failed.tsx';

type Row = { id: string; name: string; archived: 0 | 1 };
export type Filter<T> = { id: string; label: string; valuesOf: (rows: T[]) => readonly string[]; textOf: (value: string) => string; matches: (row: T, value: string) => boolean;
  /** True if it looks among all records, as the search does. */
  isBeyondScope?: true;
};
/** Which of the records the page is about. A search by name goes beyond it, because "no match" would seem to say that a record isn't here. */
export type Scope<T> = {
  label: string; value: string; usual: string; options: readonly { value: string; text: string }[]; onChoose: (value: string) => void;
  includes: (row: T) => boolean;
  /** Says how many it leaves out. */
  leftOut: (n: number) => string;
  /** What to say if there is nothing in it. */
  nothing: string;
};
type View = { text: string; chosen: Chosen; sorting: Sorting; limit: number; showsArchived: boolean };
const START: View = { text: '', chosen: {}, sorting: { id: 'name', desc: false }, limit: STEP, showsArchived: false };

/**
 * A page that lists every record of one kind, with a search and filters.
 * `needsArchived` says whether the rows refer to an archived record; those are then loaded too,
 * and `effect` what is wrong without them. `toRows`
 * is told whether archived records are shown, for what a row says about other records.
 */
export function ListPage<T extends Row>({ title, noun, columns, filters = [], sorting = START.sorting, scope, toRows, needsArchived, effect, add }: {
  title: string; noun: string; columns: readonly Column<T>[]; filters?: readonly Filter<T>[]; /** The order at first. Records that are equal in it come by name. */ sorting?: Sorting; scope?: Scope<T>; toRows: (records: Records, showsArchived: boolean) => T[]; needsArchived: (current: Records) => boolean; effect: string;
  /** The button and the form that add a record. */
  add: FormOpener;
}) {
  const [view, change] = useKept<View>(title, { ...START, sorting });
  const state = useRecords((current) => view.showsArchived || needsArchived(current));
  const all = useMemo(() => state.data && current(toRows(state.data, view.showsArchived), view.showsArchived).sort((a, b) => compare(a.name, b.name)), [state.data, toRows, view.showsArchived]);
  // Typing stays quick while a long list is drawn a moment later.
  const text = useDeferredValue(view.text);
  const chosen = useDeferredValue(view.chosen);
  const q = fold(text);
  const inScope = useMemo(() => (scope ? all?.filter(scope.includes) : all), [all, scope]);
  const beyond = filters.find((filter) => filter.isBeyondScope && chosen[filter.id]);
  const searched = q || beyond ? all : inScope;
  const rows = useMemo(() => searched?.filter((row) => (fold(row.name).includes(q) || fold(row.id).includes(q)) && filters.every((filter) => !chosen[filter.id] || filter.matches(row, chosen[filter.id]!))),
    [searched, q, chosen, filters]);
  const isFiltered = q !== '' || Object.values(chosen).some(Boolean);

  // Then "no match" would be a guess.
  const isPartial = state.archived === 'loading' || state.archived === 'failed';

  // Organizations come only from an import, and an import needs a database without vendors and systems.
  const needsImport = state.data !== undefined && state.collected === null && !state.data.vendors.size && !state.data.systems.size;

  let content: ReactNode;
  if (!all || !inScope || !searched || !rows) content = state.error ? <MapFailed state={state} /> : <Loading />;
  else {
    // If only the reader asked for archived records, the current ones are complete without them.
    const missing = needsArchived(state.data!) ? effect : undefined;
    const isBeyond = scope !== undefined && inScope.length < all.length;
    const note = !q && !beyond ? isBeyond && scope.leftOut(all.length - inScope.length) : [
      isBeyond && (q ? `This search ignores “${scope.label}”.` : `The filter “${beyond!.label}” ignores “${scope.label}”.`),
      isBeyond && q && Object.values(chosen).some(Boolean) && 'The other filters apply.',
      // Without a match, the text in place of the list says so.
      q && rows.length > 0 && !view.showsArchived && `Archived ${noun}s are not searched. Select “Show archived” to include them.`,
    ].filter(Boolean).join(' ');
    content = (
      <>
        <div className="mt-3 flex flex-wrap items-center gap-x-4">
          <p role="status" className="min-h-11 content-center font-medium">{isFiltered ? `${formatNumber(rows.length)} of ${countOf(searched.length, noun)} match` : countOf(searched.length, noun)}</p>
          {isFiltered && <Button variant="ghost" className="print:hidden" onClick={() => change({ text: '', chosen: {}, limit: STEP })}>Clear filters</Button>}
        </div>
        {note && <p className="mb-3 text-sm">{note}</p>}
        {state.archived === 'loading' && <ArchivedLoading effect={missing} />}
        {state.archived === 'failed' && <ArchivedFailed state={state} effect={missing} />}
        {rows.length > 0 && (
          <RecordTable
            label={title} rows={rows} columns={columns} chosen={chosen} sorting={view.sorting} limit={view.limit}
            onSort={(sorting) => change({ sorting })} onShowMore={() => change({ limit: view.limit + STEP })}
          />
        )}
        {!rows.length && !isPartial && <p className="py-4">{needsImport ? 'Before you can add anything, import an inventory as README.md describes.' : scope && all.length > 0 && !searched.length ? scope.nothing : nothingText(noun, all.length > 0, view.showsArchived)}</p>}
      </>
    );
  }
  return (
    <Page kind={title} title={title}>
      {!needsImport && <Forms openers={[add]} />}
      <div role="search" className="mt-4 flex flex-wrap items-end gap-3 print:hidden">
        <SearchField label="Search by name or ID" value={view.text} onType={(typed) => change({ text: typed, limit: STEP })} />
        {scope && <FilterField label={scope.label} value={scope.value} usual={scope.usual} width="basis-44" options={scope.options} onChoose={(value) => { scope.onChoose(value); change({ limit: STEP }); }} />}
        {filters.map((filter) => (
          <FilterField
            key={filter.id} label={filter.label} value={view.chosen[filter.id] ?? ''} options={optionsOf(filter, all ?? [], view.chosen[filter.id])}
            onChoose={(value) => change({ chosen: { ...view.chosen, [filter.id]: value }, limit: STEP })}
          />
        ))}
        <ArchivedToggle checked={view.showsArchived} onToggle={(showsArchived) => change({ showsArchived, limit: STEP })} />
      </div>
      {content}
    </Page>
  );
}

const current = <T extends Row>(rows: T[], showsArchived: boolean) => rows.filter((row) => showsArchived || !row.archived);

/** The chosen value stays among the options when no record has it any more, or the control would say "All" while it filters. */
const optionsOf = <T,>({ valuesOf, textOf }: Filter<T>, rows: T[], chosen = '') =>
  [...new Set([...valuesOf(rows), ...(chosen ? [chosen] : [])])].map((value) => ({ value, text: textOf(value) }));

function nothingText(noun: string, isFiltered: boolean, showsArchived: boolean): string {
  if (isFiltered) return showsArchived ? `No ${noun} matches. Use a shorter word or clear the filters.` : `No current ${noun} matches. Use a shorter word, clear the filters, or select “Show archived”.`;
  return showsArchived ? `No ${noun}s are recorded yet.` : `No current ${noun}s are recorded. Archived ones are hidden.`;
}
