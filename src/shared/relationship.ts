import type { RecordedValue } from './api.ts';
import type { OrdinaryRow } from './model.ts';
import { ANSWERS, type Answer } from './values.ts';

// What a vendor is to us. Three facts are recorded, and this is the only place that says what they
// add up to: for every list, chart, review and export.

/** Any vendor fits. */
export type Facts = { internal: Answer; soldToClients: Answer; clientsUse: Answer };
export const GROUPS = ['both', 'internal', 'sold', 'unknown', 'unused', 'clients'] as const; // by rank
export type Group = (typeof GROUPS)[number];

/** A yes to "We use it" or "We sell it to clients" is enough. Any other group needs all three answers. */
export function groupOf({ internal, soldToClients, clientsUse }: Facts): Group {
  if (internal === 'yes') return soldToClients === 'yes' ? 'both' : 'internal';
  if (soldToClients === 'yes') return 'sold';
  if (internal === 'unknown' || soldToClients === 'unknown' || clientsUse === 'unknown') return 'unknown';
  return clientsUse === 'yes' ? 'clients' : 'unused';
}
export const GROUP_LABELS: Record<Group, string> = {
  both: 'Internal and sold to clients', internal: 'Internal', sold: 'Sold to clients', unknown: 'Not known yet', unused: 'Not in use', clients: 'Clients only',
};
/** Where nothing was checked, or something contradicts it, the last two are only what someone marked. */
export const MARKED_LABELS: Record<Group, string> = { ...GROUP_LABELS, unused: 'Marked as not in use', clients: 'Marked as clients only' };
const RANKS: Record<Group, number> = { both: 0, internal: 0, sold: 0, unknown: 1, unused: 2, clients: 3 };
/** What a list has first: 0 for what we use or sell, 3 for what only clients use. */
export const rankOf = (group: Group): number => RANKS[group];
/** Gives the rank of a vendor by its ID. One that isn't among `vendors`, or isn't recorded, counts as not known yet. */
export function ranksOf(vendors: Iterable<Facts & { id?: string | undefined }>): (id: string | null) => number {
  const ranks = new Map([...vendors].map((vendor) => [vendor.id, rankOf(groupOf(vendor))]));
  return (id) => ranks.get(id ?? undefined) ?? RANKS.unknown;
}

/** Some vendors are here only so that we can warn our clients, and some only because nobody removed them. Every other one is ours, also while that isn't known. */
export const isOurs = (facts: Facts): boolean => !['clients', 'unused'].includes(groupOf(facts));
/** True if a source reports something that would make a vendor ours, or not known yet, although it is marked as neither. `reports` are those about the vendor. */
export const isDisputed = (facts: Facts, reports: readonly { field: string; value: RecordedValue }[]): boolean =>
  !isOurs(facts) && reports.some(({ field, value }) => isOurs({ ...facts, [field]: ANSWERS.find((answer) => answer === value) ?? 'unknown' }));

/** What we have with a vendor now, and what else can contradict its mark. Archived records don't count. */
export type Ties = {
  /** 'disabled': only disabled ones. */
  connections: 'no' | 'disabled' | 'yes';
  /** One or more of our systems is provided by the vendor. */
  hasSystem: boolean;
  hasContract: boolean;
  /** Held by the vendor or by one of its systems. */
  hasData: boolean;
  /** As isDisputed gives it. */
  isDisputed: boolean;
  /** False if records that would show more could be missing. */
  isComplete: boolean;
};
type Archivable = { readonly archived: 0 | 1 };
type Found = {
  /** Those that vendorsOf gives for the vendor. */
  connections: readonly (Archivable & Partial<Pick<OrdinaryRow<'connection'>, 'id'>> & Pick<OrdinaryRow<'connection'>, 'status'>)[];
  systems: readonly Archivable[];
  contracts: readonly Archivable[];
  data: readonly Archivable[];
  /** The IDs of connections that a source reports another status for. Such a one may work, whatever is recorded. */
  doubted?: ReadonlySet<string>;
  isDisputed: boolean;
};
const isCurrent = ({ archived }: Archivable): boolean => !archived;
export function tiesOf({ connections, systems, contracts, data, doubted, isDisputed }: Found, isComplete = true): Ties {
  const current = connections.filter(isCurrent);
  const isOff = isComplete && current.every((c) => c.status === 'disabled' && !doubted?.has(c.id!));
  return { connections: !current.length ? 'no' : isOff ? 'disabled' : 'yes', hasSystem: systems.some(isCurrent), hasContract: contracts.some(isCurrent), hasData: data.some(isCurrent), isDisputed, isComplete };
}
const hasTies = ({ connections, hasSystem, hasContract, hasData }: Ties): boolean => connections !== 'no' || hasSystem || hasContract || hasData;
/** Only then is a mark said as a fact: in an incident it reads as an all-clear. */
const isCertain = (ties: Ties): boolean => !hasTies(ties) && !ties.isDisputed && ties.isComplete;

/** True for our vendors, for one that is marked as no concern of ours by mistake, and for one where that can't be ruled out yet. */
export const concernsUs = (facts: Facts, ties: Ties): boolean => isOurs(facts) || !isCertain(ties);
/** What a vendor is to us, in words. Leave out `ties` where nobody looks at them. */
export const relationshipOf = (facts: Facts, ties?: Ties): string => (ties && isCertain(ties) ? GROUP_LABELS : MARKED_LABELS)[groupOf(facts)];

const MARKS = {
  clients: { certain: 'Only clients use this vendor.', mark: 'Marked as used only by clients', next: '' },
  unused: { certain: 'This vendor is not in use.', mark: 'Marked as not in use', next: ' Remove what is left, or correct the mark.' },
};
/** What to say about a vendor that is marked as no concern of ours. */
export function notOursNotice(facts: Facts, ties: Ties): string | undefined {
  const group = groupOf(facts);
  if (group !== 'clients' && group !== 'unused') return undefined;
  const { certain, mark, next } = MARKS[group];
  if (isCertain(ties)) return certain;
  if (!hasTies(ties) && !ties.isDisputed) return `${mark}. This can't be checked without the archived records.`;
  const held = [ties.hasContract && 'a contract', ties.hasData && 'data'].filter(Boolean).join(' and ');
  const reasons = [ties.connections !== 'no' && 'connected to our systems', ties.hasSystem && 'provides one or more of our systems', held && `we have ${held} with it`, ties.isDisputed && 'a source reports otherwise'].filter(Boolean);
  const text = [reasons.slice(0, -1).join(', '), reasons.at(-1)].filter(Boolean).join(', and ');
  return `${mark}, but ${text}.${ties.connections === 'disabled' ? ' Every connection is disabled.' : ''}${hasTies(ties) ? next : ''}`;
}
