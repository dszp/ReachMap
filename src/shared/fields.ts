import type { Entity, Row } from './model.ts';
import { CLASSES, fields as RULES } from './model.ts';
import { describe } from './format.ts';
import type { Facts } from './relationship.ts';
import { FACTS, NONE_OF, NOUNS } from './values.ts';

// The name of every field, what to enter in it, and which control it gets. Details, history and forms
// all read this table. A new field in the model doesn't compile until it is here. A form has its
// fields in the order of the table, so what a new record needs comes first.

/**
 * - line, text: one line, or several
 * - date, list
 * - choice: one of the fixed choices, whose words are in format.ts
 * - vendor: one of the current vendors
 * - end: one vendor or one system. The field with the same name for a system belongs to it.
 * - org: one of the organizations
 */
export type InputKind = 'line' | 'text' | 'date' | 'list' | 'choice' | 'vendor' | 'end' | 'org';
type FieldText = {
  label: string;
  /** Without one, the field is never in a form. */
  input?: InputKind;
  /** What the control is called, where that differs from the field. */
  control?: string;
  hint?: string;
  /** True if it is set only when the record is added. */
  once?: true;
};

const COMMON = { id: { label: 'ID' }, version: { label: 'Version' }, archived: { label: 'Archived' } } as const satisfies Record<string, FieldText>;
const ORG = { label: 'Organization', input: 'org', once: true } as const satisfies FieldText;
const EVIDENCE = 'Say what shows the answer, and the date. Don’t enter the name of a client.';
const CONNECTED = 'For when no connection is recorded. “No” means that something shows that no link exists.';
const CAN_ACCESS = 'For access that no connection shows. “No” means that something shows that it can’t read or change data anywhere else.';
const HOLDS = 'For when no kind of data is recorded. “No” means that something shows that no copy is kept.';
const HOLDS_EVIDENCE = 'The address of the page that says so, or what was checked, and the date.';
const ITEM_LINK = 'The address of the item. It must not open for just anyone, so never use a share link. In 1Password, open the item’s menu and select Copy Private Link.';

const REACH = {
  isConnected: { label: 'Connected', input: 'choice', hint: CONNECTED },
  connectedEvidence: { label: 'Evidence about being connected', input: 'text', hint: EVIDENCE },
  holdsData: { label: 'Keeps a copy of data', input: 'choice', hint: HOLDS },
  holdsEvidence: { label: 'Evidence about keeping a copy', input: 'text', hint: HOLDS_EVIDENCE },
  canAccess: { label: 'Can access data elsewhere', input: 'choice', hint: CAN_ACCESS },
  accessEvidence: { label: 'Evidence about access', input: 'text', hint: EVIDENCE },
} as const satisfies Record<string, FieldText>;
const NONE = 'Fill this in only if you checked that there is none. Say who or what shows that, and the date.';

export const FIELDS: { [E in Entity]: Record<keyof Row<E>, FieldText> } = {
  vendor: {
    ...COMMON,
    name: { label: 'Name', input: 'line' },
    category: { label: 'Category', input: 'line', hint: 'What the vendor provides, such as “Backup”.' },
    internal: { label: 'We use it', input: 'choice' },
    internalEvidence: { label: 'Evidence that we use it', input: 'text', hint: EVIDENCE },
    soldToClients: { label: 'We sell it to clients', input: 'choice' },
    soldEvidence: { label: 'Evidence that we sell it', input: 'text', hint: EVIDENCE },
    clientsUse: { label: 'Clients use it', input: 'choice' },
    clientsUseEvidence: { label: 'Evidence that clients use it', input: 'text', hint: EVIDENCE },
    ...REACH,
    ifDown: { label: 'If it is down', input: 'choice', hint: '“Nothing stops” means that something shows that our work goes on without it.' },
    whatStops: { label: 'What stops if it is down', input: 'text', hint: 'Such as “Phones” or “Billing at the end of the month”.' },
    ifDownEvidence: { label: 'Evidence about being down', input: 'text', hint: EVIDENCE },
    topCall: { label: 'Place in Top vendors', input: 'choice', hint: 'The points never change. This decides only where the vendor is.' },
    topReason: { label: 'Why it has that place', input: 'text', hint: 'Needed unless the points decide.' },
    website: { label: 'Website', input: 'line', hint: 'A full address that starts with https://.' },
    statusPages: { label: 'Status pages', input: 'list', hint: 'One full address in each entry. Some vendors have a page for each product.' },
    noStatusPage: { label: 'No status page', input: 'text', hint: NONE },
    securityPage: { label: 'Security page', input: 'line', hint: 'Where the vendor reports security incidents. A full address that starts with https://.' },
    noSecurityPage: { label: 'No security page', input: 'text', hint: NONE },
    securityContact: { label: 'Security contact', input: 'text', hint: 'An email address, a phone number or the address of a form, and who it reaches.' },
    noSecurityContact: { label: 'No security contact', input: 'text', hint: NONE },
    supportContact: { label: 'Support contact', input: 'text', hint: 'An email address, a phone number or the address of a form, and who it reaches.' },
    noSupportContact: { label: 'No support contact', input: 'text', hint: NONE },
  },
  vendor_use: {
    ...COMMON, orgId: ORG, vendorId: { label: 'Vendor' },
    status: { label: 'Status', input: 'line', hint: 'Such as “paid”, “free” or “trial”.' },
    owner: { label: 'Owner', input: 'line', hint: 'The person who answers for this vendor.' },
    hasContract: { label: 'We have a contract', input: 'choice' },
    contractEvidence: { label: 'Evidence about the contract', input: 'text', hint: EVIDENCE },
    contractTerm: { label: 'Contract term', input: 'line' },
    renewalDate: { label: 'Renewal date', input: 'date' },
    noticePeriod: { label: 'Notice period', input: 'line' },
    cost: { label: 'Cost', input: 'line' },
    paymentEvidence: { label: 'Payment evidence', input: 'text' },
    contractLink: { label: 'Contract link', input: 'line', hint: 'A full address that starts with https://.' },
    lastReviewed: { label: 'Last reviewed', input: 'date' },
    diligenceReviewDate: { label: 'Due diligence review date', input: 'date' },
    diligenceLink: { label: 'Due diligence link', input: 'line', hint: 'A full address that starts with https://.' },
    notes: { label: 'Notes', input: 'text' },
  },
  system: {
    ...COMMON,
    name: { label: 'Name', input: 'line' },
    vendorId: { label: 'Vendor', input: 'vendor', hint: 'The vendor that provides this system.' },
    ...REACH,
    notes: { label: 'Notes', input: 'text' },
  },
  connection: {
    ...COMMON, orgId: ORG,
    vendorId: { label: 'Vendor', input: 'vendor' },
    name: { label: 'Name', input: 'line', hint: 'Such as “Backup to Storage”.' },
    fromVendorId: { label: 'From (vendor)', input: 'end', control: 'From' }, fromSystemId: { label: 'From (system)' },
    toVendorId: { label: 'To (vendor)', input: 'end', control: 'To' }, toSystemId: { label: 'To (system)' },
    flow: { label: 'Direction', input: 'choice', hint: 'Which way the data moves.' },
    accessLevel: { label: 'Access level', input: 'choice', hint: 'The most that this connection can do.' },
    accessBy: { label: 'Who has the access', input: 'choice', hint: 'The end that can read or change data in the other one.' },
    status: { label: 'Status', input: 'choice' },
    turnOff: { label: 'How to turn it off', input: 'text', hint: 'The steps to follow in an incident.' },
    dataTypes: { label: 'Data', input: 'list', hint: 'One kind of data in each entry.' },
    accessDetail: { label: 'Access detail', input: 'text' },
    signIn: { label: 'Sign-in', input: 'line', hint: 'How it signs in, such as “API key”. Don’t enter the key.' },
    credentialLocation: { label: 'Where the credential is kept', input: 'text', hint: 'Don’t enter a password, key or token.' },
    owner: { label: 'Owner', input: 'line' },
    lastUsed: { label: 'Last used', input: 'line', hint: 'A date as YYYY-MM-DD, or a few words such as “no record”.' },
    lastUsedEvidence: { label: 'Evidence of last use', input: 'text' },
    lastReviewed: { label: 'Last reviewed', input: 'date' },
    priority: { label: 'Priority', input: 'choice' },
    flags: { label: 'Flags', input: 'list', hint: 'One flag in each entry, such as “unused”.' },
    finding: { label: 'Finding', input: 'text' },
    source: { label: 'Source', input: 'line', hint: 'Where this information comes from.' },
    confidence: { label: 'Confidence', input: 'line', hint: 'Such as “high”, “medium” or “low”.' },
  },
  data_item: {
    ...COMMON, orgId: ORG, vendorId: { label: 'Vendor' }, systemId: { label: 'System' },
    dataType: { label: 'Kind of data', input: 'line', hint: 'Such as “Tickets”.' },
    sensitivity: { label: 'Sensitivity', input: 'choice' },
    about: { label: 'Whose data', input: 'choice' },
    contents: { label: 'What it holds', input: 'text', hint: 'Describe the data. Don’t enter the data itself.' },
    evidence: { label: 'Evidence that it is held', input: 'text', hint: HOLDS_EVIDENCE },
    notes: { label: 'Notes', input: 'text' },
  },
  credential: {
    ...COMMON, vendorUseId: { label: 'Contract' }, connectionId: { label: 'Connection' },
    title: { label: 'Title', input: 'line', hint: 'The name of the item in the password manager.' },
    purpose: { label: 'Purpose', input: 'line' },
    link: { label: 'Link to the item', input: 'line', hint: ITEM_LINK },
    secretRef: { label: 'Secret reference', input: 'line', hint: 'For 1Password only, such as op://vault/item/field.' },
    lastRotated: { label: 'Last rotated', input: 'date' },
  },
};

/** What a form is called, and the button that opens it. */
export const addTitle = (entity: Entity): string => `Add a ${NOUNS[entity]}`;

/** Fields that only history still has. */
const EARLIER_LABELS: Record<string, string> = { usedBy: 'Used by (earlier)' };
/** The name of a field of any record, for details and history. */
export const labelOf = (entity: Entity, field: string): string => (FIELDS[entity] as Record<string, FieldText>)[field]?.label ?? EARLIER_LABELS[field] ?? field;

/** The three facts about a vendor in one line: "We use it: Yes. We sell it to clients: No. Clients use it: Unknown." */
export const factsText = (vendor: Facts): string => FACTS.map(([fact]) => `${labelOf('vendor', fact)}: ${describe(fact, vendor[fact])}.`).join(' ');

/** One control of a form, and the fields that it sets. */
export type Control = {
  key: string; fields: string[]; label: string; input: InputKind; hint: string | undefined;
  isRequired: boolean;
  /** True if a form for a stored record must not show the value. */
  isSensitive: boolean;
};

/** Every control of a form, in order. A new record also has the fields that are set only once. */
export const controlsOf = (entity: Entity, isNew: boolean): Control[] =>
  Object.entries(FIELDS[entity] as Record<string, FieldText>).flatMap(([key, { label, control, input, hint, once }]) => (!input || (once && !isNew) ? [] : [{
    key, fields: input === 'end' ? [key, key.replace('Vendor', 'System')] : [key], label: control ?? label, input, hint,
    // A list can be empty.
    isRequired: input !== 'list' && (once || input === 'end' || !(RULES[entity].shape[key]!.safeParse(null).success || RULES[entity].shape[key]!.safeParse(undefined).success)),
    isSensitive: (CLASSES[entity].sensitive as readonly string[]).includes(key),
  }]));

/** For an empty field of a vendor that someone checked: that there is none, and what shows it. Undefined if nobody recorded that. */
export function noneText(vendor: Pick<Row<'vendor'>, (typeof NONE_OF)[keyof typeof NONE_OF]>, field: string): string | undefined {
  const evidence = field in NONE_OF ? vendor[NONE_OF[field as keyof typeof NONE_OF]] : null;
  return evidence ? `None. Evidence: ${evidence}` : undefined;
}
