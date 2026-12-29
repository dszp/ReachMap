import { type SortingState, createSortedRowModel, rowSortingFeature, tableFeatures, useTable } from '@tanstack/react-table';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { type ReactNode, useId, useMemo } from 'react';
import { useWide } from '../lib/use-wide.ts';
import { Facts } from './facts.tsx';
import { ShowMore } from './show-more.tsx';
import { NativeSelect, NativeSelectOption } from './ui/native-select.tsx';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './ui/table.tsx';

/** The value of each filter by its ID. Without one, or with an empty one, the filter is off. */
export type Chosen = Record<string, string>;
export type Column<T> = {
  id: string;
  header: string;
  /** What to sort by. Rows without a value come last in both directions. */
  sortBy: (row: T) => string | number | undefined;
  /** What the two directions mean, in words. */
  order: readonly [ascending: string, descending: string];
  cell: (row: T) => ReactNode;
  /**
   * What the column says on a card, in words that need no header. A column without this is on a card only
   * while it sets the order. `chosen` has what the list is filtered by, so that a card shows why it is there.
   */
  card?: (row: T, chosen: Chosen) => ReactNode;
};
export const BY_NAME = ['A to Z', 'Z to A'] as const;
export const BY_NUMBER = ['fewest first', 'most first'] as const;
export type Sorting = { id: string; desc: boolean };

const features = tableFeatures({ rowSortingFeature, sortedRowModel: createSortedRowModel() });
/** "Example 10" comes after "Example 2". */
export const { compare } = new Intl.Collator('en', { numeric: true });

/** Records as a table, or as cards where a table has no room. The first column names the record. */
export function RecordTable<T extends { id: string }>({ label, rows, columns, chosen, sorting, limit, onSort, onShowMore }: {
  label: string; rows: T[]; columns: readonly Column<T>[]; chosen: Chosen; sorting: Sorting; limit: number; onSort: (sorting: Sorting) => void; onShowMore: () => void;
}) {
  const wide = useWide();
  const state = useMemo<{ sorting: SortingState }>(() => ({ sorting: [sorting] }), [sorting]);
  const definitions = useMemo(() => columns.map((column) => ({
    id: column.id,
    accessorFn: column.sortBy,
    sortUndefined: 'last' as const,
    sortDescFirst: false,
    sortFn: (a: { getValue: (id: string) => unknown }, b: { getValue: (id: string) => unknown }, id: string) => {
      const [x, y] = [a.getValue(id), b.getValue(id)];
      return typeof x === 'number' && typeof y === 'number' ? x - y : compare(String(x), String(y));
    },
  })), [columns]);
  const table = useTable({
    features, columns: definitions, data: rows, state, getRowId: (row: T) => row.id, enableSortingRemoval: false, enableMultiSort: false,
    onSortingChange: (change) => { const [next] = typeof change === 'function' ? change(state.sorting) : change; if (next) onSort(next); },
  });
  const sorted = table.getRowModel().rows.slice(0, limit).map((row) => row.original);
  const more = <ShowMore shown={sorted.length} total={rows.length} onShowMore={onShowMore} />;

  if (!wide) {
    return (
      <>
        <SortSelect columns={columns} sorting={sorting} onSort={onSort} />
        <Cards label={label} rows={sorted} columns={columns} chosen={chosen} sortedBy={sorting.id} />
        {more}
      </>
    );
  }
  return (
    <>
      <Table aria-label={label}>
        <TableHeader>
          <TableRow>
            {columns.map(({ id, header }) => {
              const active = sorting.id === id;
              const Icon = sorting.desc ? ArrowDown : ArrowUp;
              return (
                <TableHead key={id} scope="col" aria-sort={!active ? 'none' : sorting.desc ? 'descending' : 'ascending'}>
                  <button type="button" className="inline-flex min-h-11 items-center gap-1 font-semibold whitespace-nowrap hover:underline" onClick={() => table.getColumn(id)?.toggleSorting()}>
                    {header}<Icon aria-hidden className={active ? 'size-4' : 'size-4 opacity-0 max-lg:hidden'} />
                  </button>
                </TableHead>
              );
            })}
          </TableRow>
        </TableHeader>
        <TableBody>
          {sorted.map((row) => (
            <TableRow key={row.id}>
              {columns.map(({ id, cell }, i) => (i === 0
                ? <TableHead key={id} scope="row" className="min-w-32 wrap-anywhere lg:min-w-44">{cell(row)}</TableHead>
                : <TableCell key={id}>{cell(row)}</TableCell>))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {more}
    </>
  );
}

function SortSelect<T>({ columns, sorting, onSort }: { columns: readonly Column<T>[]; sorting: Sorting; onSort: (sorting: Sorting) => void }) {
  const id = useId();
  const options = columns.flatMap((column) => [false, true].map((desc) => ({ id: column.id, desc, text: `${column.header}, ${column.order[desc ? 1 : 0]}` })));
  return (
    <div className="mb-3">
      <label htmlFor={id} className="mb-1 block text-sm font-medium">Sort by</label>
      <NativeSelect
        id={id} className="w-full" value={options.findIndex((o) => o.id === sorting.id && o.desc === sorting.desc)}
        onChange={(event) => { const { text: _, ...next } = options[Number(event.target.value)]!; onSort(next); }}
      >
        {options.map(({ text }, i) => <NativeSelectOption key={text} value={i}>{text}</NativeSelectOption>)}
      </NativeSelect>
    </div>
  );
}

/** As short as they can be, because a phone shows only a few at a time. The page of the record has the rest. */
const Cards = <T extends { id: string }>({ label, rows, columns: [first, ...others], chosen, sortedBy }: {
  label: string; rows: T[]; columns: readonly Column<T>[]; chosen: Chosen; sortedBy: string;
}) => (
  <ul aria-label={label} className="grid gap-2">
    {rows.map((row) => (
      <li key={row.id} className="card px-3 py-0">
        <div className="font-semibold wrap-anywhere">{first!.cell(row)}</div>
        <Facts facts={others.map(({ id, header, cell, card }) => (card ? card(row, chosen) : id === sortedBy && <>{`${header}: `}{cell(row)}</>))} />
      </li>
    ))}
  </ul>
);
