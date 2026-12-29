import { type ReactNode, useId } from 'react';
import type { SourceReport } from '../../shared/api.ts';
import { labelOf, noneText } from '../../shared/fields.ts';
import { formatDay } from '../../shared/format.ts';
import { reportText } from '../../shared/reported.ts';
import type { Vendor } from '../lib/records.ts';
import { EndLink } from './end-link.tsx';
import { Unseen } from './forms.tsx';
import { ReportNote } from './report-note.tsx';
import { Button } from './ui/button.tsx';
import { Value } from './value.tsx';

/** In the order that helps in an incident: news first, then whom to call. */
export const CHECK_FIELDS = ['statusPages', 'securityPage', 'securityContact', 'supportContact'] as const satisfies (keyof Vendor)[];

/** On a phone, a value stands beside its label if it fits there, so that this takes few lines. A longer one gets the whole width. */
const Row = ({ label, children, below }: { label: string; children: ReactNode; below?: ReactNode }) => (
  <div className="flex flex-wrap items-baseline gap-x-3 md:grid md:grid-cols-[10rem_minmax(0,1fr)]">
    <dt className="min-w-28 text-sm text-muted-foreground">{label}</dt>
    <dd className="min-w-0 wrap-anywhere">{children}</dd>
    {below}
  </div>
);

const VendorLink = ({ vendor }: { vendor: Vendor }) => <EndLink end={{ entity: 'vendor', id: vendor.id!, name: vendor.name, archived: vendor.archived === 1 }} />;

/** Where a vendor publishes news, and whom to call. `isNamed` says which vendor that is. `reportsOf` gives what sources report about a field, if anything. */
export const Contacts = ({ vendor, reportsOf, isNamed }: { vendor: Vendor; reportsOf: (field: string) => ReactNode[]; isNamed?: boolean }) => (
  <dl className="grid gap-y-2">
    {isNamed && <Row label="Vendor"><VendorLink vendor={vendor} /></Row>}
    {CHECK_FIELDS.map((field) => {
      const reports = reportsOf(field);
      return (
        <Row key={field} label={labelOf('vendor', field)} below={reports.length > 0 && <dd className="w-full md:col-span-full">{reports}</dd>}>
          {noneText(vendor, field) ?? <Value field={field} value={vendor[field]} />}
        </Row>
      );
    })}
  </dl>
);

/** The ID of the heading, for JumpToCheck. A page has one block for each vendor. */
export const checkId = (vendorId: string) => `where-to-check-${vendorId}`;

/** From this many connections on, people would have to scroll far to find the block. */
export const MANY = 4;
/** Goes past the connections, to where to check. */
export const JumpToCheck = ({ to, name, className = '' }: { to: string; name: string; className?: string }) => (
  <Button variant="outline" className={`print:hidden ${className}`} onClick={() => document.getElementById(to)?.focus()}>Where to check<Unseen>{`for ${name}`}</Unseen></Button>
);
/** The same at the top of something that lists its connections first. */
export const JumpPast = ({ connections, vendor }: { connections: unknown[]; vendor: Vendor }) =>
  connections.length >= MANY && <JumpToCheck to={checkId(vendor.id!)} name={vendor.name} className="mb-3" />;

/** For a later match with the same vendor: where the block is. */
export const CheckedAbove = ({ vendor, title }: { vendor: Vendor; title: string }) => (
  <div className="mt-3 flex flex-wrap items-center gap-3">
    <p className="wrap-anywhere">Where to check for <VendorLink vendor={vendor} /> is under “{title}”.</p>
    <JumpToCheck to={checkId(vendor.id!)} name={vendor.name} />
  </div>
);

/** The same for one match of the breach lookup, once, however many connections it has. */
export function WhereToCheck({ vendor, reports, isNamed }: { vendor: Vendor | null; reports: SourceReport[]; isNamed: boolean }) {
  const ownId = useId();
  const id = vendor ? checkId(vendor.id!) : ownId;
  const reportsOf = (name: string) => reports.filter(({ field }) => field === name)
    .map(({ field, source, value, observedAt }) => <ReportNote key={source}>{`${reportText(field, source, value)}, on ${formatDay(observedAt)}`}</ReportNote>);
  return (
    // Not a section: several matches would give the page several regions with the same name.
    <div role="group" aria-labelledby={id} className="card mt-3 break-inside-avoid">
      <h3 id={id} tabIndex={-1} className="mb-2 scroll-mt-20 font-semibold">Where to check</h3>
      {vendor ? <Contacts vendor={vendor} reportsOf={reportsOf} isNamed={isNamed} /> : <p>No vendor is recorded for this system.</p>}
    </div>
  );
}
