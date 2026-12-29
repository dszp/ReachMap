import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { STATUS_LABELS, describe, movesText } from '../../shared/format.ts';
import { MARKED_LABELS } from '../../shared/relationship.ts';
import { MOVES } from '../../shared/reported.ts';
import { type CardReport, type Connection, type End, type Ends, nameOfEnd } from '../lib/records.ts';
import { AccessBadge } from './access-badge.tsx';
import { ArchivedMark, EndLink } from './end-link.tsx';
import { Facts } from './facts.tsx';
import { Unseen } from './forms.tsx';
import { Entry } from './field-list.tsx';
import { ReportNote } from './report-note.tsx';
import { Value } from './value.tsx';

/** What the vendor that provides a connection is to us. A list can have connections of many. */
const RELATIONSHIP = 'Vendor relationship';
/** The vendor that provides a connection, if neither of its ends says so already. */
function provider({ vendor, from, to }: Ends): End | undefined {
  return [from, to].some((end) => end.entity === 'vendor' && end.id === vendor.id) ? undefined : vendor;
}

/** Opens the details over the page. */
const Name = ({ connection }: { connection: Connection }) => (
  <>
    <Link to="." search={(before) => ({ ...before, connection: connection.id })} state={{ openedHere: true }} className="link">{connection.name}</Link>
    {connection.archived === 1 && <ArchivedMark />}
  </>
);

/** What sources report about some fields, under what is recorded there. */
const Reported = ({ reports, fields }: { reports: CardReport[]; fields: readonly string[] }) =>
  reports.filter(({ field }) => fields.includes(field)).map(({ text }, i) => <ReportNote key={i}>{text}</ReportNote>);

const TurnOff = ({ steps, reports = [], mark }: { steps: string | null; reports?: CardReport[]; mark?: ReactNode }) => (
  <div data-steps={steps?.trim() ? 'recorded' : 'missing'} className="col-span-full rounded-md bg-muted p-3 data-[steps=missing]:border-l-4 data-[steps=missing]:border-notice print:border print:border-border">
    <dt className="text-sm font-semibold">How to turn it off</dt>
    <dd className="wrap-anywhere"><Value field="turnOff" value={steps} /><Reported reports={reports} fields={['turnOff']} /></dd>
    {mark && <dd>{mark}</dd>}
  </div>
);

/** A connection in a list on a phone. The steps to turn it off are one tap away, except on paper, which has them. What a source reports is always here, also about a field that the card leaves out. */
export const ShortConnectionCard = ({ connection, ends, reports }: { connection: Connection; ends: Ends; reports: CardReport[] }) => (
  <article className="card px-3 py-0">
    <h3 className="font-semibold wrap-anywhere"><Name connection={connection} /></h3>
    <Facts facts={[
      <AccessBadge level={connection.accessLevel} />, STATUS_LABELS[connection.status], connection.dataTypes?.length ? `Data: ${describe('dataTypes', connection.dataTypes)}` : null,
      provider(ends) && `Vendor: ${nameOfEnd(ends.vendor)}`, ends.group && `Relationship: ${MARKED_LABELS[ends.group]}`,
      !connection.turnOff?.trim() && <strong className="font-semibold">No turn-off steps recorded</strong>,
    ]} />
    {reports.length > 0 && <div className="pb-3">{reports.map(({ named }, i) => <ReportNote key={i}>{named}</ReportNote>)}</div>}
    <dl className="hidden pb-3 print:block"><TurnOff steps={connection.turnOff} /></dl>
  </article>
);

const Access = ({ connection, reports }: { connection: Connection; reports: CardReport[] }) => (
  <Entry label="Access"><AccessBadge level={connection.accessLevel} /><Reported reports={reports} fields={['accessLevel']} /></Entry>
);
/** The rest of what a full card has. */
function More({ connection, ends, reports }: { connection: Connection; ends: Ends; reports: CardReport[] }) {
  // A vendor that a source disputes has to be named, also if it is one of the ends.
  const vendor = reports.some(({ field }) => field === 'vendorId') ? ends.vendor : provider(ends);
  return (
    <>
      <Entry label="Status">{STATUS_LABELS[connection.status]}<Reported reports={reports} fields={['status']} /></Entry>
      <Entry label="Data moves">{movesText(connection.flow, nameOfEnd(ends.from), nameOfEnd(ends.to))}<Reported reports={reports} fields={MOVES} /></Entry>
      <Entry label="Data"><Value field="dataTypes" value={connection.dataTypes} /><Reported reports={reports} fields={['dataTypes']} /></Entry>
      {vendor && <Entry label="Vendor"><EndLink end={vendor} /><Reported reports={reports} fields={['vendorId']} /></Entry>}
      {ends.group && <Entry label={RELATIONSHIP}>{MARKED_LABELS[ends.group]}</Entry>}
    </>
  );
}
const Title = ({ connection, reports }: { connection: Connection; reports: CardReport[] }) => (
  <>
    <h3 className="font-semibold wrap-anywhere max-md:-mt-2"><Name connection={connection} /></h3>
    <Reported reports={reports} fields={['name']} />
  </>
);

/** Everything about a connection that a list shows. `children` are more entries. */
export const ConnectionCard = ({ connection, ends, reports, children }: { connection: Connection; ends: Ends; reports: CardReport[]; children?: ReactNode }) => (
  <article className="card">
    <Title connection={connection} reports={reports} />
    <dl className="mt-2 grid grid-cols-2 gap-3 md:grid-cols-4">
      <TurnOff steps={connection.turnOff} reports={reports} />
      <Access connection={connection} reports={reports} />
      <More connection={connection} ends={ends} reports={reports} />
      {children}
    </dl>
  </article>
);

/** Each fact on a line of its own, with its label beside it. */
const LINES = 'grid gap-1.5 [&>div:not([data-steps])]:grid [&>div:not([data-steps])]:grid-cols-[7rem_minmax(0,1fr)] [&>div:not([data-steps])]:items-baseline [&>div:not([data-steps])]:gap-x-3';
/**
 * A connection in an incident: first what to do and why, one line for each fact. A vendor can have 200 of these, so the
 * rest is one tap away. It is open if it holds something that can't wait: another report, or a status that nobody has confirmed.
 */
export const StepCard = ({ connection, ends, reports, mark, children, more, rest = 'Status, data and vendor' }: {
  connection: Connection; ends: Ends; reports: CardReport[];
  /** Stands under the steps. */
  mark?: ReactNode;
  /** More entries, for the facts that are always seen and for the rest. */
  children?: ReactNode; more?: ReactNode;
  /** What opens the rest. */
  rest?: string;
}) => (
  <article className="card px-3 py-3">
    <Title connection={connection} reports={reports} />
    <dl className={`mt-2 ${LINES}`}>
      <TurnOff steps={connection.turnOff} reports={reports} mark={mark} />
      <Access connection={connection} reports={reports} />
      {children}
    </dl>
    <details className="print-open mt-1" open={connection.status === 'unknown' || reports.some(({ field }) => field !== 'accessLevel' && field !== 'turnOff' && field !== 'name') || undefined}>
      <summary className="flex min-h-11 w-fit cursor-pointer items-center gap-1 text-sm text-link underline print:hidden">{rest}<Unseen>{`of ${connection.name}`}</Unseen></summary>
      <dl className={LINES}>{more}<More connection={connection} ends={ends} reports={reports} /></dl>
    </details>
  </article>
);
