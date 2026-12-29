import { z } from 'zod';
import { NO_ADDRESS, NO_SECRETS, NO_SHARE_LINKS, NO_SIGN_IN, hasPasswordInAddress, hasShareLink, itemLinkError, linkError, normalized, textWithLinksError, withoutHidden } from './links.ts';
import { isSecretRef } from './onepassword.ts';
import { looksLikeSecret } from './secrets.ts';
import { ACCESS_ANSWERS, ACCESS_ENDS, ACCESS_LEVELS, ANSWERED, ANSWERS, DENIALS, ENTITIES, type Entity, FLOWS, IF_DOWN, NONE_OF, SENSITIVITIES, STATUSES, SUBJECTS, TOP_CALLS, defaultOf } from './values.ts';

export * from './values.ts';

// Zod is faster if it may write its own code, and tries that first. The app's content security policy
// refuses it, and browsers report the attempt. This must come before the first rule below.
z.config({ jitless: true });

// Every message is shown in the UI, and none may repeat what was entered: it could be a secret.
const BAD_CHARACTER = 'Remove the character that cannot be stored, such as a null character or half an emoji.';
/** D1 stores a null character but SQL text cannot hold one, so a backup could not be restored. Half a pair is not valid UTF-8. */
const isStorable = (s: string) => !s.includes('\0') && s.isWellFormed();

/** What is wrong with text that is stored without a field rule, such as a reason or a source. */
export function textError(s: string): string | undefined {
  return !isStorable(s) ? BAD_CHARACTER : hasShareLink(s) || hasShareLink(withoutHidden(s)) ? NO_SHARE_LINKS : hasPasswordInAddress(s) ? NO_SIGN_IN : looksLikeSecret(s) ? NO_SECRETS : undefined;
}

/** What is wrong with text that says whom to call. It can hold the address of a form. */
export const contactError = (s: string): string | undefined => (isStorable(s) ? textWithLinksError(s) : BAD_CHARACTER);

const jsonBytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length;

const string = (max: number, error = 'Enter text.') =>
  z.string({ error }).trim()
    .max(max, { error: `Use at most ${max.toLocaleString('en-US')} characters.`, abort: true })
    .refine(isStorable, { error: BAD_CHARACTER, abort: true })
    .refine((s) => !hasShareLink(s) && !hasShareLink(withoutHidden(s)), { error: NO_SHARE_LINKS })
    .refine((s) => !hasPasswordInAddress(s), { error: NO_SIGN_IN })
    .refine((s) => !looksLikeSecret(s), { error: NO_SECRETS });
const required = (max: number) => string(max).min(1, { error: 'Enter text.' });
/** Blank becomes null, so that "not recorded" is stored one way. */
const optional = (max: number) => string(max).transform((s) => s || null).nullable().optional();
/** Why a change was made, and where a count or an observation came from. A backup holds both, so they follow the same rules as a record's text. */
export const REASON = optional(1000);
/** A person's form and the agent both need a reason. */
export const NO_REASON = 'Say why you are making this change.';
export const SOURCE_NAME = required(200);
const oneOf = <const T extends readonly string[]>(values: T) =>
  z.enum(values, { error: `Choose one of: ${values.join(', ')}.` });

const PRIORITY = 'Enter a whole number from 0 to 3.';
const NAME = 200;
const TEXT = 4000;
const name = required(NAME);
const text = required(TEXT);
const note = optional(TEXT);
export const BAD_DATE = 'Enter a date as YYYY-MM-DD.';
const realDate = z.iso.date({ error: BAD_DATE });
const date = realDate.nullable().optional();
export const isDate = (value: unknown): value is string => realDate.safeParse(value).success;
// A backup must fit each record, and each change to a field, in one SQL statement of 100,000 bytes.
// Quoting at most doubles the text, so a record takes up to 80,000 and two versions of a list up to 64,000.
const MAX_LIST = 16_000;
const MAX_RECORD = 40_000;
const listOf = <T extends z.ZodType<string>>(entry: T) => z.array(entry, { error: 'Enter a list.' }).max(50, { error: 'Use at most 50 entries.', abort: true })
  .refine((entries) => jsonBytes(entries) <= MAX_LIST, { error: 'Use fewer or shorter entries. A list can hold 16,000 bytes in all.' });
const list = listOf(required(200));

const address = (text: z.ZodString, errorOf: (s: string) => string | undefined) =>
  text.max(TEXT, { error: NO_ADDRESS, abort: true }).refine(isStorable, { error: BAD_CHARACTER, abort: true })
    .superRefine((s, context) => {
      const message = errorOf(s);
      if (message) context.addIssue({ code: 'custom', message });
    });
/** An address that everyone may see. One in a password manager would show which item to go for, in the lookup and in every backup. */
const publicAddress = address(z.string({ error: NO_ADDRESS }).trim(), linkError);
const publicLink = publicAddress.nullable().optional();
const publicLinks = listOf(publicAddress).superRefine((entries, context) => {
  const pages = entries.map(normalized);
  const again = pages.findIndex((page, i) => pages.indexOf(page) !== i);
  if (again > 0) context.addIssue({ code: 'custom', path: [again], message: `This is the same as entry ${pages.indexOf(pages[again]!) + 1}.` });
});
const contact = z.string({ error: 'Enter text.' }).trim().max(TEXT, { error: 'Use at most 4,000 characters.', abort: true })
  .superRefine((s, context) => {
    const message = contactError(s);
    if (message) context.addIssue({ code: 'custom', message });
  }).transform((s) => s || null).nullable().optional();
/** Not trimmed, because what opens must be exactly what was checked. */
const itemLink = address(z.string({ error: NO_ADDRESS }), itemLinkError).nullable().optional();
const NO_REFERENCE = 'Enter a 1Password reference such as op://vault/item/field.';
const secretRef = z.string({ error: NO_REFERENCE }).max(TEXT, { error: NO_REFERENCE, abort: true })
  .refine(isStorable, { error: BAD_CHARACTER, abort: true }).refine(isSecretRef, { error: NO_REFERENCE, abort: true })
  .refine((s) => !looksLikeSecret(s), { error: NO_SECRETS }).nullable().optional();

const BAD_ID = 'Use only letters, digits, dots, hyphens and underscores.';
const id = string(NAME, 'Enter an ID.').regex(/^[\w.-]+$/, { error: BAD_ID });
/** Also allows the colon in a vendor use's ID, `<org>:<vendor>`. */
const compoundId = string(2 * NAME + 1, 'Enter an ID.').regex(/^[\w.:-]+$/, { error: BAD_ID });
/** What is wrong with the ID of any record. An ID with nothing wrong is safe to show in an error. */
export function idError(value: unknown): string | undefined {
  const result = compoundId.safeParse(value);
  if (!result.success) return result.error.issues[0]!.message;
  return result.data === value ? undefined : 'Remove the spaces around the ID.';
}

const editable = {
  vendor: z.strictObject({
    name, category: text, website: publicLink,
    statusPages: publicLinks.optional(), // some vendors have one for each product. The database fills in [].
    securityPage: publicLink, securityContact: contact, supportContact: contact,
    // The database fills in unknown for each answer.
    internal: oneOf(ANSWERS).optional(), internalEvidence: note,
    soldToClients: oneOf(ANSWERS).optional(), soldEvidence: note,
    clientsUse: oneOf(ANSWERS).optional(), clientsUseEvidence: note,
    isConnected: oneOf(ANSWERS).optional(), connectedEvidence: note, holdsData: oneOf(ANSWERS).optional(), holdsEvidence: note, canAccess: oneOf(ACCESS_ANSWERS).optional(), accessEvidence: note,
    ifDown: oneOf(IF_DOWN).optional(), whatStops: note, ifDownEvidence: note, topCall: oneOf(TOP_CALLS).optional(), topReason: note,
    noStatusPage: note, noSecurityPage: note, noSecurityContact: note, noSupportContact: note,
  }),
  vendor_use: z.strictObject({
    status: text, owner: note, lastReviewed: date, notes: note, paymentEvidence: note, contractTerm: note,
    hasContract: oneOf(ANSWERS).optional(), contractEvidence: note,
    renewalDate: date, noticePeriod: note, cost: note, contractLink: publicLink, diligenceLink: publicLink, diligenceReviewDate: date,
  }),
  system: z.strictObject({ name, vendorId: id.nullable().optional(), notes: note,
    isConnected: oneOf(ANSWERS).optional(), connectedEvidence: note, holdsData: oneOf(ANSWERS).optional(), holdsEvidence: note, canAccess: oneOf(ACCESS_ANSWERS).optional(), accessEvidence: note,
  }),
  connection: z.strictObject({
    vendorId: id, name,
    fromVendorId: id.nullable().optional(), fromSystemId: id.nullable().optional(),
    toVendorId: id.nullable().optional(), toSystemId: id.nullable().optional(),
    flow: oneOf(FLOWS), dataTypes: list, accessLevel: oneOf(ACCESS_LEVELS), accessBy: oneOf(ACCESS_ENDS).optional(), accessDetail: note, signIn: note, turnOff: note,
    owner: note, status: oneOf(STATUSES),
    lastUsed: optional(NAME), // a date, or a few words such as "no record"
    lastUsedEvidence: note, lastReviewed: date, source: note, confidence: note,
    // The database fills these two in. A default here would also reset them on every patch.
    flags: list.optional(),
    priority: z.int({ error: PRIORITY }).min(0, { error: PRIORITY }).max(3, { error: PRIORITY }).optional(),
    finding: note, credentialLocation: note,
  }),
  data_item: z.strictObject({ dataType: text, contents: note, sensitivity: oneOf(SENSITIVITIES), about: oneOf(SUBJECTS).optional(), evidence: note, notes: note }),
  credential: z.strictObject({ title: name, link: itemLink, secretRef, purpose: text, lastRotated: date }),
};

/** The fields that can be edited. */
export const fields: { [E in Entity]: z.ZodObject } = editable;

/** The editable fields, plus those that are set once, when the record is created. */
const creation = {
  vendor: editable.vendor.extend({ id: id.optional() }),
  vendor_use: editable.vendor_use.extend({ id: compoundId.optional(), orgId: id, vendorId: id }),
  system: editable.system.extend({ id: id.optional() }),
  connection: editable.connection.extend({ id: compoundId.optional(), orgId: id }),
  data_item: editable.data_item.extend({
    id: compoundId.optional(), orgId: id, vendorId: id.nullable().optional(), systemId: id.nullable().optional(),
  }),
  credential: editable.credential.extend({
    id: compoundId.optional(), vendorUseId: compoundId.nullable().optional(), connectionId: compoundId.nullable().optional(),
  }),
} satisfies { [E in Entity]: z.ZodObject };

/** Every column of each table, in camel case. */
export const columns = Object.fromEntries(ENTITIES.map((entity) =>
  [entity, [...Object.keys(creation[entity].shape), 'version', 'archived']])) as { [E in Entity]: string[] };

type Columns<T> = { [K in keyof T]-?: Exclude<T[K], undefined> };
/** A stored record. The columns in LISTS are parsed into lists. */
export type Row<E extends Entity> = Columns<z.output<(typeof creation)[E]>> & { version: number; archived: 0 | 1 };

/**
 * Who sees each column. This is the only place that says so. Sensitive columns are returned only
 * by /api/sensitive, which records who asked. A new column must be added to one of the two lists:
 * until then no route returns it, and a test fails.
 */
export const CLASSES = {
  vendor: {
    ordinary: [
      'id', 'name', 'category', 'website', 'statusPages', 'securityPage', 'securityContact', 'supportContact',
      'internal', 'internalEvidence', 'soldToClients', 'soldEvidence', 'clientsUse', 'clientsUseEvidence', 'isConnected', 'connectedEvidence', 'holdsData', 'holdsEvidence', 'canAccess', 'accessEvidence',
      'ifDown', 'whatStops', 'ifDownEvidence', 'topCall', 'topReason', 'noStatusPage', 'noSecurityPage', 'noSecurityContact', 'noSupportContact', 'version', 'archived',
    ],
    sensitive: [],
  },
  vendor_use: {
    ordinary: [
      'id', 'orgId', 'vendorId', 'status', 'owner', 'lastReviewed', 'notes', 'paymentEvidence', 'hasContract', 'contractEvidence', 'contractTerm', 'renewalDate', 'noticePeriod',
      'cost', 'contractLink', 'diligenceLink', 'diligenceReviewDate', 'version', 'archived',
    ],
    sensitive: [],
  },
  system: { ordinary: ['id', 'name', 'vendorId', 'isConnected', 'connectedEvidence', 'holdsData', 'holdsEvidence', 'canAccess', 'accessEvidence', 'notes', 'version', 'archived'], sensitive: [] },
  connection: {
    ordinary: [
      'id', 'orgId', 'vendorId', 'name', 'fromVendorId', 'fromSystemId', 'toVendorId', 'toSystemId', 'flow', 'dataTypes', 'accessLevel',
      'accessBy', 'accessDetail', 'signIn', 'turnOff', 'owner', 'status', 'lastUsed', 'lastUsedEvidence', 'lastReviewed', 'source', 'confidence', 'flags',
      'finding', 'priority', 'version', 'archived',
    ],
    sensitive: ['credentialLocation'],
  },
  data_item: { ordinary: ['id', 'orgId', 'vendorId', 'systemId', 'dataType', 'contents', 'sensitivity', 'about', 'evidence', 'notes', 'version', 'archived'], sensitive: [] },
  credential: {
    ordinary: ['id', 'vendorUseId', 'connectionId', 'version', 'archived'],
    sensitive: ['title', 'link', 'secretRef', 'purpose', 'lastRotated'],
  },
} as const satisfies { [E in Entity]: { ordinary: readonly (keyof Row<E>)[]; sensitive: readonly (keyof Row<E>)[] } };

/** The ordinary columns that say what is known to be weak. Not every role sees them. */
export const FINDINGS = ['priority', 'flags', 'finding'] as const satisfies readonly (typeof CLASSES)['connection']['ordinary'][number][];

/** A stored record without its sensitive columns. */
export type OrdinaryRow<E extends Entity> = Pick<Row<E>, (typeof CLASSES)[E]['ordinary'][number] & keyof Row<E>>;
/** False for a sensitive column, and for a name that is not a column. */
export const isOrdinary = (entity: Entity, field: string): boolean => (CLASSES[entity].ordinary as readonly string[]).includes(field);

/** Fields that a migration took away. No record has them, but history is never rewritten, so it can still name them. All of them were ordinary. */
const EARLIER: { readonly [E in Entity]?: readonly string[] } = { vendor: ['usedBy'] };
/** The fields that history shows to everyone. */
export const readableInHistory = (entity: Entity): readonly string[] => [...CLASSES[entity].ordinary, ...(EARLIER[entity] ?? [])];
/** Every field that history or an observation can name. */
export const everRecorded = (entity: Entity): readonly string[] => [...columns[entity], ...(EARLIER[entity] ?? [])];

export type FieldError = {
  field: string; message: string;
  /** Which entry of a list it is about, counted from 0. The message says it too. */
  entry?: number;
};
export type ParseResult<T = Record<string, unknown>> = { ok: true; value: T } | { ok: false; errors: FieldError[] };

/**
 * Checks the size of a whole record: call it with the full record after a change. It counts the
 * editable text and what the database fills in for it, but not the ID, the version or the archived
 * mark. So the answer is the same before and after the record is stored.
 */
export function sizeErrors(entity: Entity, record: object): FieldError[] {
  // What the database fills in counts too. Otherwise a record could be saved that its own backup can't restore.
  const text = Object.keys(fields[entity].shape).map((key) => [key, (record as Record<string, unknown>)[key] ?? defaultOf(key)] as const)
    .filter(([, value]) => (typeof value === 'string' || Array.isArray(value)) && value.length);
  return jsonBytes(Object.fromEntries(text)) <= MAX_RECORD ? []
    : [{ field: '', message: 'Use less text in this record. It can hold 40,000 bytes in all.' }];
}

/** Pairs of fields where exactly one has a value. */
const PAIRS: { [E in Entity]?: readonly (readonly [string, string, string])[] } = {
  connection: [
    ['fromVendorId', 'fromSystemId', 'Choose one vendor or one system for the "from" end.'],
    ['toVendorId', 'toSystemId', 'Choose one vendor or one system for the "to" end.'],
  ],
  data_item: [['vendorId', 'systemId', 'Choose one vendor or one system.']],
  credential: [['vendorUseId', 'connectionId', 'Choose one vendor or one connection.']],
};

const isEmpty = (value: unknown) => value == null || value === '' || (Array.isArray(value) && !value.length);
/** "No" and "there is none" are answers, so each says what shows it, and neither can stand beside what it denies. */
const answerErrors = (entity: Entity, record: Record<string, unknown>): FieldError[] => [
  ...(ANSWERED[entity] ?? []).filter(([fact, evidence]) => DENIALS.includes(record[fact]) && isEmpty(record[evidence])).map(([fact, evidence]) => ({ field: evidence, message: `Say who or what shows that the answer is ${record[fact] === 'no' ? 'no' : '“Nothing stops”'}, and the date.` })),
  ...(entity === 'vendor' ? Object.entries(NONE_OF).filter(([field, none]) => !isEmpty(record[field]) && !isEmpty(record[none])).map(([, field]) => ({ field, message: 'Clear this. The vendor has one recorded.' })) : []),
  ...(record.ifDown === 'nothing' && !isEmpty(record.whatStops) ? [{ field: 'whatStops', message: 'Clear what stops, or choose another answer than “Nothing stops”.' }] : []),
  ...(record.topCall !== undefined && record.topCall !== 'points' && isEmpty(record.topReason) ? [{ field: 'topReason', message: 'Say why.' }] : []),
];

/** What a change to some fields can break in the whole record. Call it with the record as it would be stored. */
export const recordErrors = (entity: Entity, record: Record<string, unknown>): FieldError[] =>
  [...pairErrors(entity, record, () => true), ...answerErrors(entity, record), ...sizeErrors(entity, record)];

/** Checks a new record. The value holds only the fields that were given; an ID is optional. */
export function parseNew(entity: Entity, input: unknown): ParseResult {
  const result: ParseResult = parse(creation[entity], input, columns[entity]);
  if (!result.ok) return result;
  const { value } = result;
  const errors = recordErrors(entity, value);
  if (entity === 'vendor_use' && value.id !== undefined && value.id !== `${value.orgId}:${value.vendorId}`) {
    errors.push({ field: 'id', message: 'Use the organization ID, a colon and the vendor ID.' });
  }
  return errors.length ? { ok: false, errors } : result;
}

/** The same for a record that someone adds. The server chooses its ID. */
export const parseAdded = (entity: Entity, input: object): ParseResult =>
  (Object.hasOwn(input, 'id') ? { ok: false, errors: [{ field: 'id', message: 'This field cannot be set here.' }] } : parseNew(entity, input));

/**
 * Checks a change to a record. When only one of a pair of fields is sent, whether the pair is
 * still valid depends on the stored record, so call recordErrors as well.
 */
export function parsePatch(entity: Entity, input: unknown): ParseResult {
  const result: ParseResult = parse(fields[entity].partial(), input, columns[entity]);
  if (!result.ok) return result;
  const { value } = result;
  if (!Object.keys(value).length) return { ok: false, errors: [{ field: '', message: 'Change at least one field.' }] };
  const errors = pairErrors(entity, value, (a, b) => a in value && b in value);
  return errors.length ? { ok: false, errors } : result;
}

function pairErrors(entity: Entity, value: Record<string, unknown>, applies: (a: string, b: string) => boolean): FieldError[] {
  return (PAIRS[entity] ?? [])
    .filter(([a, b]) => applies(a, b) && (value[a] == null) === (value[b] == null))
    .map(([field, , message]) => ({ field, message }));
}

/** Says which entry of a list a message is about. `index` is its place in the list, if it is about one. */
export const messageOf = (message: string, index: PropertyKey | undefined): string => (typeof index === 'number' ? `Entry ${index + 1}: ${message}` : message);

/**
 * Checks named fields. Leaves out those that were not given. No error repeats what was sent, and
 * that includes the name of a field that is neither in the schema nor in `known`: it could be a secret.
 */
export function parse<S extends z.ZodObject>(schema: S, input: unknown, known: readonly string[] = []): ParseResult<z.output<S>> {
  const result = schema.safeParse(input);
  if (result.success) {
    return { ok: true, value: Object.fromEntries(Object.entries(result.data).filter(([, v]) => v !== undefined)) as z.output<S> };
  }
  // One message per field: the first is the most basic problem.
  const errors = new Map<string, FieldError>();
  const add = (field: string, message: string, entry?: PropertyKey) =>
    errors.has(field) || errors.set(field, { field, message: messageOf(message, entry), ...(typeof entry === 'number' && { entry }) });
  for (const issue of result.error.issues) {
    if (issue.code === 'unrecognized_keys') {
      for (const key of issue.keys) add(known.includes(key) ? key : UNKNOWN_FIELD, 'This field cannot be set here.');
    } else if (issue.path.length) add(String(issue.path[0]), issue.message, issue.path[1]);
    else add('', 'Send an object with named fields.');
  }
  return { ok: false, errors: [...errors.values()] };
}

/** Stands in for a name that comes from the sender. */
export const UNKNOWN_FIELD = 'unknown field';
