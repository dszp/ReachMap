import type { SourceReport } from './api.ts';
import { differingFrom } from './reported.ts';
import { groupByEach, vendorsOf } from './ends.ts';
import { STATUS_LABELS, choicesOf, describe, formatDay } from './format.ts';
import type { Entity, OrdinaryRow } from './model.ts';
import { type Reach, allows } from './reach.ts';
import { type Facts, rankOf, groupOf } from './relationship.ts';
import { fold } from './search.ts';
import { type FACTS, NONE_OF, SENSITIVITIES } from './values.ts';

// What nobody has answered yet, as one question at a time. A question is never stored: it is there while the record says
// "unknown", or has neither an address nor a note that there is none, and gone once someone answers it.

/** The filter for questions, in the order in which those about one record are asked. */
export const QUESTION_KINDS = {
  internal: 'We use it', soldToClients: 'We sell it', clientsUse: 'Clients use it', isConnected: 'Connected', holdsData: 'Holds data', about: 'Whose data', canAccess: 'Can access data',
  accessBy: 'Who has the access', accessLevel: 'Rights of a connection', ifDown: 'If it is down', hasContract: 'Contract', statusPages: 'Status page', securityContact: 'Security contact',
} as const;
export type QuestionKind = keyof typeof QUESTION_KINDS;

type Stored = { [E in Exclude<Entity, 'credential'>]: OrdinaryRow<E> };
export type Option = { label: string; patch: Record<string, unknown> };
export type Question = {
  id: string; kind: QuestionKind; entity: keyof Stored; record: Stored[keyof Stored];
  vendor: OrdinaryRow<'vendor'> | undefined;
  text: string;
  options: Option[];
  /** For an answer that has to be typed. The label of the option that needs it, and the field. */
  typed?: { label: string; field: 'statusPages' | 'securityContact'; ask: string };
  /** Text that goes with any answer, and the field for it. */
  detail?: { label: string; hint: string; field: 'whatStops' };
  /** The field that says what shows the answer. A note goes there too. */
  evidenceField: string;
  /** What is recorded or reported that can help. */
  evidence: string[];
  /** The label of an option, and why. It is only shown: nothing is stored until someone selects it. */
  suggestion?: { label: string; why: string };
};
export type QuestionData = {
  vendors: OrdinaryRow<'vendor'>[]; systems: OrdinaryRow<'system'>[]; vendorUses: OrdinaryRow<'vendor_use'>[]; connections: OrdinaryRow<'connection'>[]; dataItems: OrdinaryRow<'data_item'>[];
  reports: readonly SourceReport[]; reachOf: (kind: 'vendor' | 'system', id: string) => Reach;
};

const YES_NO = ['yes', 'no'] as const;
const answers = (field: string, values: readonly string[] = YES_NO): Option[] => values.map((value) => ({ label: describe(field, value), patch: { [field]: value } }));

export function questionsOf({ vendors, systems, vendorUses, connections, dataItems, reports, reachOf }: QuestionData): Question[] {
  const vendorOf = new Map(vendors.map((v) => [v.id!, v]));
  const ownerOf = new Map(systems.map((s) => [s.id!, s.vendorId]));
  const nameOf = (vendorId: string | null, systemId: string | null) => (systemId === null ? vendorOf.get(vendorId ?? '')?.name : systems.find((s) => s.id === systemId)?.name) ?? systemId ?? vendorId ?? 'the other end';
  const usesOf = Map.groupBy(vendorUses, (use) => use.vendorId);
  const connectionsOf = groupByEach(connections, (c) => vendorsOf(c, ownerOf));
  const questions: Question[] = [];
  const add = (kind: QuestionKind, entity: keyof Stored, record: Question['record'], vendor: Question['vendor'], more: Omit<Question, 'id' | 'kind' | 'entity' | 'record' | 'vendor'>) => {
    // What a source reports is a suggestion if it is one of the answers.
    // For a page or a contact, a source can also say why there is none.
    const isAbout = (field: string) => field === kind || (more.typed !== undefined && field === more.evidenceField);
    const reported = differingFrom(reports.filter((r) => r.entity === entity && r.entityId === record.id && isAbout(r.field)), () => record);
    const [best, option] = reported.map((r) => [r, more.options.find(({ patch }) => (r.field === kind ? patch[kind] === r.value : r.value !== null))] as const).find(([, found]) => found) ?? [];
    questions.push({
      id: `${entity}/${record.id}/${kind}`, kind, entity, record, vendor, ...more, evidence: [...more.evidence, ...reported.map((r) => `${r.source} reported: ${describe(r.field, r.value)}, on ${formatDay(r.observedAt)}`)],
      ...(best && option && { suggestion: { label: option.label, why: `${best.source} reported it on ${formatDay(best.observedAt)}.` } }),
    });
  };

  for (const vendor of vendors) {
    const { name } = vendor;
    const isOurs = rankOf(groupOf(vendor as Facts)) === 0;
    const uses = usesOf.get(vendor.id!) ?? [];
    const linked = connectionsOf.get(vendor.id!) ?? [];
    const known = [
      ...(vendor.category ? [`Category: ${vendor.category}`] : []),
      ...uses.flatMap((use) => [...(use.status ? [`Status: ${use.status}`] : []), ...(use.paymentEvidence ? [`Payment: ${use.paymentEvidence}`] : [])]),
      ...linked.slice(0, 3).map((c) => `Connection: ${c.name} (${STATUS_LABELS[c.status].toLowerCase()})`), ...(linked.length > 3 ? [`${linked.length - 3} more connections`] : []),
    ];
    const about = (kind: QuestionKind, evidenceField: keyof typeof vendor, text: string, more: Partial<Question> = {}) => {
      const before = vendor[evidenceField];
      add(kind, 'vendor', vendor, vendor, { text, options: answers(kind), evidenceField, evidence: [...(before ? [`Recorded so far: ${String(before)}`] : []), ...known], ...more });
    };
    const fact = (kind: (typeof FACTS)[number][0], evidenceField: (typeof FACTS)[number][1], text: string, more?: Partial<Question>) => { if (vendor[kind] === 'unknown') about(kind, evidenceField, text, more); };
    const isPaid = uses.some((use) => /^last payment seen/i.test(use.paymentEvidence ?? ''));
    fact('internal', 'internalEvidence', `Do we use ${name} ourselves?`, isPaid ? { suggestion: { label: 'Yes', why: 'We paid for it recently. That can also be for clients only.' } } : {});
    fact('soldToClients', 'soldEvidence', `Do we sell ${name} to clients?`);
    fact('clientsUse', 'clientsUseEvidence', `Does any client use ${name}?`, vendor.soldToClients === 'yes' ? { suggestion: { label: 'Yes', why: 'We sell it to clients.' } } : {});

    const reach = reachOf('vendor', vendor.id!);
    if (reach.connected === 'unknown') about('isConnected', 'connectedEvidence', `Is ${name} connected to any of our systems?`);
    if (reach.holds === 'unknown') about('holdsData', 'holdsEvidence', `Does ${name} keep its own copy of our data or our clients’ data?`);
    // Without a link, there is nothing to ask. With one whose rights aren't known, the question is about that connection.
    if (reach.access === 'unknown' && reach.connected !== 'unknown' && !linked.some((c) => c.accessLevel === 'unknown' || c.accessBy === 'unknown')) {
      about('canAccess', 'accessEvidence', `Can ${name} read or change data in another system?`, { options: answers('canAccess', ['change', 'read', 'no']) });
    }
    if (!isOurs) continue;
    if (vendor.ifDown === 'unknown') {
      about('ifDown', 'ifDownEvidence', `What happens to our work if ${name} is down?`, { options: answers('ifDown', ['stops', 'slows', 'nothing']), detail: { label: 'What stops (optional)', hint: 'Such as “Phones”. Leave it empty if nothing stops.', field: 'whatStops' } });
    }
    for (const use of uses) {
      if (use.hasContract === 'unknown') {
        add('hasContract', 'vendor_use', use, vendor, { text: `Do we have a contract with ${name}?`, options: answers('hasContract'), evidenceField: 'contractEvidence', evidence: [...(use.contractEvidence ? [`Recorded so far: ${use.contractEvidence}`] : []), ...known] });
      }
    }
    if (!vendor.statusPages.length && !vendor.noStatusPage) {
      about('statusPages', NONE_OF.statusPages, `Does ${name} have a status page?`, { options: [{ label: 'No', patch: {} }], typed: { label: 'Yes', field: 'statusPages', ask: 'Address of the status page' } });
    }
    if (!vendor.securityContact && !vendor.noSecurityContact) {
      about('securityContact', NONE_OF.securityContact, `Does ${name} have a security contact?`, { options: [{ label: 'No', patch: {} }], typed: { label: 'Yes', field: 'securityContact', ask: 'Email address, phone number or form' } });
    }
  }

  for (const c of connections) {
    if (c.status === 'disabled') continue;
    const [from, to] = [nameOf(c.fromVendorId, c.fromSystemId), nameOf(c.toVendorId, c.toSystemId)];
    const vendor = vendorOf.get(c.vendorId);
    const evidence = [`Connection: ${c.name}`, ...(c.accessDetail ? [c.accessDetail] : []), ...(c.dataTypes.length ? [`Data: ${c.dataTypes.join(', ')}`] : []), ...(c.signIn ? [`Sign-in: ${c.signIn}`] : [])];
    if (c.accessBy === 'unknown') {
      add('accessBy', 'connection', c, vendor, {
        text: `Which one can act on the other: ${from} or ${to}?`, evidenceField: 'accessDetail', evidence,
        options: [{ label: from === to ? `${from} (from)` : from, patch: { accessBy: 'from' } }, { label: from === to ? `${to} (to)` : to, patch: { accessBy: 'to' } }, { label: 'Both', patch: { accessBy: 'both' } }],
      });
    }
    if (c.accessLevel === 'unknown') {
      const [who, whom] = c.accessBy === 'to' ? [to, from] : [from, to];
      add('accessLevel', 'connection', c, vendor, {
        text: c.accessBy === 'unknown' || c.accessBy === 'both' ? `What does the connection between ${from} and ${to} allow?` : `What can ${who} do in ${whom}?`, evidenceField: 'accessDetail', evidence,
        options: answers('accessLevel', choicesOf('accessLevel').filter((level) => level !== 'unknown')),
      });
    }
  }
  for (const item of dataItems) {
    if (item.about !== 'unknown') continue;
    const vendor = vendorOf.get(item.vendorId ?? ownerOf.get(item.systemId ?? '') ?? '');
    add('about', 'data_item', item, vendor, {
      text: `Whose data is “${item.dataType}” in ${nameOf(item.vendorId, item.systemId)}?`, options: answers('about', ['us', 'clients', 'both']), evidenceField: 'evidence', evidence: [item.contents, item.evidence].filter((text) => text !== null),
    });
  }

  // What someone wasn't sure of last. Of the others, what we use or sell first. Then what holds the most sensitive data and has the most access, so that a vendor's questions stay together.
  const kinds = Object.keys(QUESTION_KINDS);
  const held = Map.groupBy(dataItems, (item) => item.vendorId ?? ownerOf.get(item.systemId ?? '') ?? '');
  const weightOf = (vendorId: string) => Math.max(0, ...(held.get(vendorId) ?? []).map((item) => 2 * SENSITIVITIES.indexOf(item.sensitivity)))
    + Math.max(0, ...(connectionsOf.get(vendorId) ?? []).filter((c) => c.status !== 'disabled').map((c) => ({ none: 0, read: 1, unknown: 2, change: 2 })[allows(c.accessLevel)]));
  const isPutOff = ({ record, evidenceField }: Question) => /^Not sure yet\. /m.test(String((record as Record<string, unknown>)[evidenceField] ?? ''));
  const places = new Map(vendors.map((v) => [v.id!, [rankOf(groupOf(v as Facts)), -weightOf(v.id!), fold(v.name)] as const]));
  const placeOf = (q: Question) => places.get(q.vendor?.id ?? '') ?? [1, 0, ''] as const;
  return questions.sort((a, b) => {
    const [x, y] = [placeOf(a), placeOf(b)];
    return Number(isPutOff(a)) - Number(isPutOff(b)) || x[0] - y[0] || x[1] - y[1] || (x[2] < y[2] ? -1 : x[2] > y[2] ? 1 : 0) || kinds.indexOf(a.kind) - kinds.indexOf(b.kind);
  });
}

/** "Not sure yet" without a note. A later answer takes its place. */
const BARE = /^Not sure yet\. .+, \d{1,2} \w{3} \d{4}$/;
export type Answer = { option: Option } | { typed: string } | 'not-sure';
/**
 * What an answer stores, or undefined if it stores nothing. The evidence that was there stays, because the answer may
 * rest on it. For a page or a contact there is no field for "not sure": the only other text there says that there is none.
 */
export function answerPatch({ record, evidenceField, typed, detail, suggestion }: Question, answer: Answer, { note, by, day, details = '' }: { note: string; by: string; day: string; /** What was typed for `detail`. */ details?: string }): Record<string, unknown> | undefined {
  if (typed && answer === 'not-sure') return undefined;
  if (typeof answer === 'object' && 'typed' in answer) return typed && { [typed.field]: typed.field === 'statusPages' ? [answer.typed.trim()] : answer.typed.trim() };
  const before = String((record as Record<string, unknown>)[evidenceField] ?? '').split('\n').filter((line) => line && !BARE.test(line));
  const said = note.trim();
  const line = [`${answer === 'not-sure' ? 'Not sure yet' : 'Answered'}. ${by}, ${day}`, ...(answer !== 'not-sure' && answer.option.label === suggestion?.label ? [suggestion.why] : []), ...(said ? [said] : [])].join('. ');
  // Text beside "Nothing stops" is sent too: the server refuses the two together, so that nothing typed is lost without a word.
  return { ...(answer === 'not-sure' ? {} : answer.option.patch), ...(detail && (details.trim() || answer !== 'not-sure') && { [detail.field]: details.trim() || null }), [evidenceField]: [...before, line].join('\n') };
}
