import type { ReactNode } from 'react';
import type { ObservationEntry } from '../../shared/api.ts';
import { actsText } from '../../shared/reach.ts';
import { labelOf } from '../../shared/fields.ts';
import { useMay } from '../lib/may.ts';
import { type Connection, type Ends, nameOfEnd } from '../lib/records.ts';
import { EndLink } from './end-link.tsx';
import { Field, Reports } from './field.tsx';
import { Entry, FieldList } from './field-list.tsx';
import { Section } from './section.tsx';
import { Value } from './value.tsx';

/** The fields that Field can show, in groups. The others have their own place below. */
const GROUPS = [
  ['Access', ['flow', 'dataTypes', 'accessLevel', 'accessDetail', 'signIn']],
  ['Use', ['status', 'owner', 'lastUsed', 'lastUsedEvidence', 'lastReviewed']],
  ['Findings', ['priority', 'flags', 'finding']],
  ['Record', ['name', 'id', 'orgId', 'source', 'confidence', 'version']],
] as const satisfies [string, (keyof Connection)[]][];

/** Every ordinary field of a connection, with how to turn it off first. `credentials` says what is known about them. */
export function ConnectionDetails({ connection, ends, observations, credentials }: { connection: Connection; ends: Ends; observations: ObservationEntry[]; credentials: ReactNode }) {
  const [access, ...rest] = GROUPS;
  const seesFindings = useMay('findings');
  const others = rest.filter(([title]) => title !== 'Findings' || seesFindings);
  const fieldsOf = (fields: readonly (keyof Connection)[]) => fields.map((field) => (
    <Field key={field} entity="connection" record={connection} field={field} observations={observations} />
  ));
  const reports = (field: keyof Connection) => <Reports entity="connection" record={connection} field={field} observations={observations} />;
  return (
    <>
      {connection.archived === 1 && <p className="mt-2 font-medium">This connection is archived.</p>}
      <Section title={labelOf('connection', 'turnOff')}>
        <div className="card wrap-anywhere">
          <Value field="turnOff" value={connection.turnOff} />
          {reports('turnOff')}
        </div>
      </Section>
      <Section title={access[0]}>
        <FieldList>
          <Entry label="Vendor"><EndLink end={ends.vendor} />{reports('vendorId')}</Entry>
          <Entry label="From"><EndLink end={ends.from} />{reports('fromVendorId')}{reports('fromSystemId')}</Entry>
          <Entry label="To"><EndLink end={ends.to} />{reports('toVendorId')}{reports('toSystemId')}</Entry>
          <Entry label={labelOf('connection', 'accessBy')}>{actsText(connection, nameOfEnd(ends.from), nameOfEnd(ends.to))}{reports('accessBy')}</Entry>
          {fieldsOf(access[1])}
        </FieldList>
      </Section>
      <Section title="Credentials">{credentials}</Section>
      {others.map(([title, fields]) => <Section key={title} title={title}><FieldList>{fieldsOf(fields)}</FieldList></Section>)}
    </>
  );
}
