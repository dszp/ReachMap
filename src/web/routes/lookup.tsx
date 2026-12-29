import { useQuery } from '@tanstack/react-query';
import { Link, createFileRoute } from '@tanstack/react-router';
import { type SubmitEvent, useState } from 'react';
import type { LookupAnswer, SourceReport } from '../../shared/api.ts';
import { fold } from '../../shared/search.ts';
import { notOursNotice } from '../../shared/relationship.ts';
import { factReports } from '../../shared/reported.ts';
import { ArchivedMark, EndLink } from '../components/end-link.tsx';
import { Page } from '../components/page.tsx';
import { Relationship } from '../components/relationship.tsx';
import { ReportNote } from '../components/report-note.tsx';
import { SearchField } from '../components/search-field.tsx';
import { Section } from '../components/section.tsx';
import { LoadFailed } from '../components/states.tsx';
import { Button } from '../components/ui/button.tsx';
import { CheckedAbove, WhereToCheck, checkId } from '../components/where-to-check.tsx';
import { countOf, formatDay, formatMoment, notListed } from '../../shared/format.ts';
import { useKept } from '../lib/kept.tsx';
import { lookupQuery } from '../lib/queries.ts';
import { type RecordsState, cardReports, hasUnknownTies, useRecords } from '../lib/records.ts';
import { BreachPlan, LegendSheet, type Marks } from './-parts/breach.tsx';
import { legendSearch } from './-parts/connection-search.ts';
import { ConnectionSheet } from './-parts/connection.tsx';
import { ArchivedFailed } from './-parts/failed.tsx';

export const Route = createFileRoute('/lookup')({ component: LookupPage, validateSearch: legendSearch });

function LookupPage() {
  // `asked` is what was searched. The typed text can already be something else.
  const [{ text, asked }, change] = useKept('lookup', { text: '', asked: '' });
  const [isEmpty, setEmpty] = useState(false);
  const { data, error, isFetching, dataUpdatedAt, refetch } = useQuery({ ...lookupQuery(asked), enabled: asked !== '' });
  const [{ ids }, mark] = useKept<{ ids: readonly string[] }>('lookup/turned-off', { ids: [] });
  const marks: Marks = { ids, onMark: (id, isOff) => mark({ ids: isOff ? [...ids, id] : ids.filter((other) => other !== id) }) };
  // The next places can be behind connections that no match has, so every name counts.
  const records = useRecords((current) => (data?.hits.length ?? 0) > 0 && hasUnknownTies(current));

  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    const q = text.trim();
    const isNothing = fold(q) === '';
    setEmpty(isNothing);
    if (isNothing) return;
    if (q === asked) void refetch();
    else change({ asked: q });
  };
  const isOld = isFetching || error !== null;
  // "No match" is worth nothing once a newer search runs or has failed. Hits still help, if marked as old.
  const answer = data && (!isOld || data.hits.length > 0) ? data : undefined;
  const foundAt = formatMoment(new Date(dataUpdatedAt).toISOString());
  return (
    <Page kind="Breach lookup" title="Breach lookup">
      <p className="mt-1 print:hidden">Find what to treat as exposed, what to turn off and where to look next.</p>
      <form onSubmit={submit} className="mt-4 flex flex-wrap items-start gap-3 print:hidden">
        <SearchField label="Name of a vendor or system" value={text} error={isEmpty ? 'Enter part of a name.' : undefined} onType={(typed) => { change({ text: typed }); setEmpty(false); }} />
        <Button type="submit" className="mt-6">Search</Button>
      </form>
      {/* Always there, so that a screen reader notices when its text changes. */}
      <p role="status" aria-label="Result" className="mt-6 text-lg font-semibold wrap-anywhere">
        {isFetching ? `Searching for “${asked}”…` : answer && !isOld ? summaryOf(asked, answer) : ''}
      </p>
      {error && !isFetching && <LoadFailed what={`The search didn't finish, so there may be ${answer ? 'other ' : ''}matches.`} error={error} onRetry={() => void refetch()} />}
      {answer && (
        <>
          {isOld
            ? <p className="my-3 border-l-4 border-notice pl-2 font-medium wrap-anywhere">{`Old result, found ${foundAt}: ${summaryOf(asked, answer)}`}</p>
            : <p className="text-sm text-muted-foreground">{`Searched ${foundAt}`}</p>}
          <Result answer={answer} records={records} marks={marks} />
        </>
      )}
      <LegendSheet />
      <ConnectionSheet id={Route.useSearch().connection} />
    </Page>
  );
}

function summaryOf(q: string, { hits, archived }: LookupAnswer): string {
  if (!hits.length) return `No ${archived.length ? 'current ' : ''}vendor or system matches “${q}”.`;
  const ofEntity = (entity: 'vendor' | 'system') => hits.filter((hit) => hit.end.entity === entity).length;
  const systems = ofEntity('system') + hits.reduce((sum, hit) => sum + hit.matchingSystems.length, 0);
  // A connection between two results is in both.
  const connections = new Set(hits.flatMap((hit) => hit.connections.map((c) => c.id))).size;
  return `${countOf(ofEntity('vendor'), 'vendor')}, ${countOf(systems, 'system')} and ${countOf(connections, 'connection')} match “${q}”.`;
}

/** What the vendor is to us. One that is marked as no concern of ours is a match like any other, but says so. Under the name of a system, it says which vendor that is. */
function AboutVendor({ match: { end, vendor, vendorTies }, reports }: { match: LookupAnswer['archived'][number]; reports: SourceReport[] }) {
  if (!vendor) return null;
  const notice = notOursNotice(vendor, vendorTies);
  const isNamed = end.entity === 'system';
  return (
    <>
      <Relationship vendor={vendor} ties={vendorTies} name={isNamed ? vendor.name : undefined} />
      {notice && <p className="mb-3 font-medium wrap-anywhere">{isNamed ? `${vendor.name}: ${notice}` : notice}</p>}
      {factReports(reports.filter(({ entity, entityId }) => entity === 'vendor' && entityId === vendor.id)).map(({ text, observedAt }) => <div key={text} className="mb-3"><ReportNote>{`${text}, on ${formatDay(observedAt)}`}</ReportNote></div>)}
    </>
  );
}

function Result({ answer: { hits, archived, reports }, records, marks }: { answer: LookupAnswer; records: RecordsState; marks: Marks }) {
  // Several systems can have the same vendor. The first match has its block, and the others lead there.
  const firstOf = new Map<string, LookupAnswer['archived'][number]>();
  for (const match of [...hits, ...archived]) if (match.vendor && !firstOf.has(match.vendor.id!)) firstOf.set(match.vendor.id!, match);
  const about = (kind: 'vendor' | 'connection', id: string) => reports.filter(({ entity, entityId }) => entity === kind && entityId === id);
  const whereToCheck = ({ end, vendor }: LookupAnswer['archived'][number]) => {
    const first = vendor && firstOf.get(vendor.id!)!;
    return first && first.end !== end ? <CheckedAbove vendor={vendor} title={first.title} /> : <WhereToCheck vendor={vendor} reports={vendor ? about('vendor', vendor.id!) : []} isNamed={end.entity === 'system'} />;
  };
  return (
    <>
      {!hits.length && !archived.length && (
        <p className="mt-2">The names and IDs of all vendors and systems were searched, archived ones too. Try a shorter word.</p>
      )}
      {hits.length > 0 && records.error && !records.data && (
        <LoadFailed what="The map didn't load, so IDs are shown in place of some names." error={records.error} onRetry={records.onRetry} />
      )}
      {records.archived === 'failed' && <ArchivedFailed state={records} effect="so IDs are shown in place of some names" />}
      {hits.map((hit) => {
        const { title, end, connections, archivedConnections: n, matchingSystems, vendor } = hit;
        return (
        <Section key={`${end.entity}/${end.id}`} title={<EndLink end={{ entity: end.entity, id: end.id, name: title, archived: false }} />}>
          {end.archived === 1 && <p className="mb-3"><ArchivedMark /></p>}
          <AboutVendor match={hit} reports={reports} />
          {matchingSystems.length > 0 && (
            <div className="mb-3 flex flex-wrap items-baseline gap-x-4">
              <p aria-hidden>Its systems that match:</p>
              <ul aria-label="Its systems that match" className="contents">
                {matchingSystems.map((system) => <li key={system.id}><EndLink end={{ entity: 'system', id: system.id, name: system.name, archived: system.archived === 1 }} /></li>)}
              </ul>
            </div>
          )}
          <BreachPlan
            center={{ kind: end.entity, id: end.id }} name={title} connections={connections} records={records} marks={marks} isOnly={hits.length === 1} checkAt={vendor ? checkId(vendor.id!) : undefined}
            reportsOf={(connection) => cardReports(records.data, connection, about('connection', connection.id!))}
          />
          {n > 0 && (
            <p className="mt-3">
              {`${notListed(n, 'connection')} `}
              <Link to={end.entity === 'vendor' ? '/vendors/$id' : '/systems/$id'} params={{ id: end.id }} className="link print:hidden">{`See the ${end.entity}`}</Link>
            </p>
          )}
          {whereToCheck(hit)}
        </Section>
        );
      })}
      {archived.length > 0 && (
        <Section title={`${archived.length === 1 ? '1 archived match' : `${archived.length} archived matches`} without current connections`}>
          <ul className="grid gap-4">
            {archived.map((match) => (
              <li key={`${match.end.entity}/${match.end.id}`}>
                <EndLink end={{ entity: match.end.entity, id: match.end.id, name: match.title, archived: true }} />
                {match.archivedConnections > 0 && <p>{notListed(match.archivedConnections, 'connection')}</p>}
                <AboutVendor match={match} reports={reports} />
                {match.vendor && whereToCheck(match)}
              </li>
            ))}
          </ul>
        </Section>
      )}
    </>
  );
}
