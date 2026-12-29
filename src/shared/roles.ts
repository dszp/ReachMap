// The roles, and what each may do. The server checks this table on every request (server/handle.ts). The pages use the
// same table to leave out what would be refused, so the two can't differ.

/** The roles of people, lowest first. Each may do all that the ones before it may. */
export const PERSON_ROLES = ['limited', 'reader', 'incident', 'admin'] as const;
export type PersonRole = (typeof PERSON_ROLES)[number];
/** The agent is not a person with a rank: it can't export, and only it can send readings from sources. */
export type Role = PersonRole | 'agent';

export const ROLE_LABELS: Record<PersonRole, string> = { limited: 'Limited read-only', reader: 'Read-only', incident: 'Incident response', admin: 'Administrator' };

const from = (lowest: PersonRole): readonly Role[] => PERSON_ROLES.slice(PERSON_ROLES.indexOf(lowest));
const MAY = {
  /** The map and the records. */
  read: [...from('limited'), 'agent'],
  /** What a breached vendor could reach, and the lists that rank vendors by that. */
  'look-up': [...from('reader'), 'agent'],
  history: [...from('reader'), 'agent'],
  /** Findings, flags and priorities: what is known to be weak. */
  findings: [...from('incident'), 'agent'],
  /** Password manager details. */
  secrets: [...from('incident'), 'agent'],
  /** An export names the person who made it. The agent has its own ways to read, and no reader. */
  export: from('incident'),
  edit: [...from('admin'), 'agent'],
  backup: [...from('admin'), 'agent'],
  'send-readings': ['agent'],
} as const satisfies Record<string, readonly Role[]>;
export type Right = keyof typeof MAY;
export const may = (role: Role, right: Right): boolean => (MAY[right] as readonly Role[]).includes(role);

/** The highest of some roles. */
export const highest = (roles: readonly PersonRole[]): PersonRole | undefined => PERSON_ROLES.findLast((role) => roles.includes(role));
