// The fixed choices of the model. They are apart from model.ts so that a page can use them without loading Zod.

export const ENTITIES = ['vendor', 'vendor_use', 'system', 'connection', 'data_item', 'credential'] as const;
export type Entity = (typeof ENTITIES)[number];
/** What people call one of each, in messages and in the app. */
export const NOUNS: Record<Entity, string> = { vendor: 'vendor', vendor_use: 'contract', system: 'system', connection: 'connection', data_item: 'kind of data', credential: 'credential' };
export const ACCESS_LEVELS = ['admin', 'write', 'unknown', 'user-write', 'read', 'user-read', 'sign-in'] as const; // highest first
export const FLOWS = ['forward', 'reverse', 'both', 'unknown'] as const; // forward: data moves from "from" to "to"
export const SENSITIVITIES = ['public', 'internal', 'confidential', 'restricted'] as const;
export const STATUSES = ['enabled', 'disabled', 'unknown'] as const; // of a connection
export const ANSWERS = ['yes', 'no', 'unknown'] as const; // to a question about a vendor
export type Answer = (typeof ANSWERS)[number];
export const ACCESS_ENDS = ['from', 'to', 'both', 'unknown'] as const; // which end of a connection has its access level
export const ACCESS_ANSWERS = ['change', 'read', 'no', 'unknown'] as const; // whether it can access data elsewhere
export const SUBJECTS = ['us', 'clients', 'both', 'unknown'] as const; // whose data it is
/** What is recorded about a vendor and us, each with its evidence. relationship.ts says what they add up to. */
export const FACTS = [['internal', 'internalEvidence'], ['soldToClients', 'soldEvidence'], ['clientsUse', 'clientsUseEvidence']] as const;
/** The same for what it is connected to, holds and can access. reach.ts puts them together with the connections and the kinds of data. */
export const REACH_FACTS = [['isConnected', 'connectedEvidence'], ['holdsData', 'holdsEvidence'], ['canAccess', 'accessEvidence']] as const;
export const CONTRACT_FACT = ['hasContract', 'contractEvidence'] as const;
/** What happens to our work if a vendor is down. */
export const IF_DOWN = ['stops', 'slows', 'nothing', 'unknown'] as const;
export const DOWN_FACT = ['ifDown', 'ifDownEvidence'] as const;
/** What someone decided about a vendor's place in Top vendors. */
export const TOP_CALLS = ['points', 'top', 'out'] as const;
/** The answers that deny something. */
export const DENIALS: readonly unknown[] = ['no', 'nothing'];
/** Every question with its evidence. A denial needs evidence, so that it never looks like a question that nobody answered. */
export const ANSWERED: { readonly [E in Entity]?: readonly (readonly [string, string])[] } = { vendor: [...FACTS, ...REACH_FACTS, DOWN_FACT], system: REACH_FACTS, vendor_use: [CONTRACT_FACT] };
/** For a field that can be empty because there is none: the field that says what shows that. */
export const NONE_OF = { statusPages: 'noStatusPage', securityPage: 'noSecurityPage', securityContact: 'noSecurityContact', supportContact: 'noSupportContact' } as const;
/** The columns where the database fills in "unknown". */
const STARTS_UNKNOWN = new Set<string>(['accessBy', 'about', ...Object.values(ANSWERED).flatMap((facts) => facts.map(([fact]) => fact))]);

/** The columns that hold a list, stored as JSON text. */
export const LISTS: readonly string[] = ['dataTypes', 'flags', 'statusPages'];
/** What the database stores in a column that a new record leaves out. */
export const defaultOf = (column: string): [] | 0 | 'unknown' | 'points' | null => (LISTS.includes(column) ? [] : column === 'priority' ? 0 : column === 'topCall' ? 'points' : STARTS_UNKNOWN.has(column) ? 'unknown' : null);
/** The fields that hold web addresses and nothing else. */
export const WEB_LINKS: readonly string[] = ['contractLink', 'diligenceLink', 'website', 'securityPage', 'statusPages'];
/** Text that says whom to call. */
export const CONTACTS: readonly string[] = ['securityContact', 'supportContact'];
/** Stands in for a value that the reader may not see. */
export const HIDDEN = '(hidden)';
