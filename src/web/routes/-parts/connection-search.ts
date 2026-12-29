/** What is open over the page: the ID of a connection, and the ID of a box or a line of its chart. */
export type Sheets = { connection?: string; chart?: string };

/** The router reads an ID of digits as a number. */
const text = (value: unknown) => (typeof value === 'string' || typeof value === 'number' ? String(value) : undefined);
const only = (search: Record<string, unknown>, name: keyof Sheets): Sheets => {
  const value = text(search[name]);
  return value === undefined ? {} : { [name]: value };
};
/** For a page without a chart. The router keeps what it isn't told about, so this takes `chart` out of the address. */
export const connectionSearch = (search: Record<string, unknown>): Pick<Sheets, 'connection'> & { chart?: undefined } => ({ ...only(search, 'connection'), chart: undefined });
/** For a page whose chart has a legend, but no boxes or lines to open. */
export const LEGEND = 'legend';
export const legendSearch = (search: Record<string, unknown>): Pick<Sheets, 'connection'> & { chart?: typeof LEGEND | undefined } => ({ ...only(search, 'connection'), chart: search.chart === LEGEND ? LEGEND : undefined });
export const sheetSearch = (search: Record<string, unknown>): Sheets => ({ ...only(search, 'connection'), ...only(search, 'chart') });
