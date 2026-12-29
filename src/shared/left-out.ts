import type { RecordEntity } from './api.ts';
import { countOf, formatNumber, kindsOfData } from './format.ts';
import { NOUNS } from './values.ts';

// What an export doesn't have, in words and numbers. Someone may read it on paper, with nothing to compare it with.

/** What the Worker counts of what it leaves out. */
export type LeftOut = {
  /** Items in a password manager that current records name. */
  items: number;
  /** Connections that say where a credential is kept. */
  locations: number;
  /** Connections with a finding, a flag or a priority. Null if the export has them. */
  findings: number | null;
  archived: { [E in RecordEntity]: number };
  /** Password manager links and references that were in other text. REMOVED is in place of each. */
  links: number;
};
export const REMOVED = '[password manager link removed]';

const countOfRecords = (entity: RecordEntity, n: number) => (entity === 'data_item' ? kindsOfData(n) : countOf(n, NOUNS[entity]));

/** One phrase for each thing. */
export function leftOutOf({ items, locations, findings, archived, links }: LeftOut): string[] {
  const old = (Object.entries(archived) as [RecordEntity, number][]).filter(([, n]) => n).map(([entity, n]) => countOfRecords(entity, n));
  return [
    `Password manager details (${countOf(items, 'item')})`,
    `Where credentials are kept (${countOf(locations, 'connection')})`,
    ...(findings === null ? [] : [`Findings, flags and priorities (${countOf(findings, 'connection')})`]),
    `Archived records (${old.join(', ') || 'none'})`,
    `Password manager links in other text (${formatNumber(links)} removed)`,
  ];
}
