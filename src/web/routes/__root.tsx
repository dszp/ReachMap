import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, Outlet, createRootRoute, useLocation } from '@tanstack/react-router';
import { type ReactNode, useLayoutEffect, useState } from 'react';
import { PageNotFound } from '../components/not-found.tsx';
import { Button } from '../components/ui/button.tsx';
import { EditingProvider } from '../lib/editing.tsx';
import { Page } from '../components/page.tsx';
import { NAME } from '../../shared/name.ts';
import { type Right, ROLE_LABELS, may } from '../../shared/roles.ts';
import { formatDate, formatMoment } from '../../shared/format.ts';
import { KeptProvider } from '../lib/kept.tsx';
import { useProblem } from '../lib/problem.ts';
import { mapQuery, meQuery } from '../lib/queries.ts';

export const Route = createRootRoute({ component: Root, notFoundComponent: PageNotFound });

const PAGES = [
  ['/', 'Vendors', 'read'], ['/top', 'Top vendors', 'look-up'], ['/clients', 'Clients’ data', 'look-up'], ['/systems', 'Systems', 'read'],
  ['/map', 'Map', 'read'], ['/lookup', 'Breach lookup', 'look-up'], ['/fill-in', 'To fill in', 'edit'], ['/export', 'Export', 'export'],
] as const satisfies [string, string, Right][];
/** What a page needs. One that isn't here is a record, or doesn't exist. */
const NEEDS: ReadonlyMap<string, Right> = new Map([...PAGES.map(([path, , needs]) => [path, needs] as const), ['/print', 'export']]);

function Root() {
  const { data: me, error, refetch } = useQuery(meQuery);
  // Someone whose role changed is like someone else: what was loaded before may not be theirs to see now.
  const person = useCountOfPeople(me && `${me.role} ${me.actor}`);
  const { pathname } = useLocation();
  // Until the role is known, nothing is left out: the server refuses what it must.
  const allows = (right: Right) => !me || may(me.role, right);
  const isAllowed = allows(NEEDS.get(pathname.replace(/(?<=.)\/$/, '')) ?? 'read');
  return (
    <>
      <header className="border-b border-border bg-card">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 px-4">
          {/* On a narrow screen the pages come last, on lines of their own. */}
          <p className="py-2 font-bold">{NAME}</p>
          <nav aria-label="Pages" className="-mx-2 flex flex-wrap max-lg:order-last max-lg:w-full print:hidden">
            {PAGES.filter(([, , needs]) => allows(needs)).map(([to, text]) => (
              <Link
                key={to} to={to} activeOptions={{ exact: true, includeSearch: false }}
                className="inline-flex min-h-12 min-w-11 items-center justify-center border-b-3 border-transparent px-2 max-sm:px-1.5 max-sm:text-sm aria-[current=page]:border-foreground aria-[current=page]:font-semibold hover:underline"
              >
                {text}
              </Link>
            ))}
          </nav>
          <Collected />
          {me?.kind === 'person' && me.role !== 'admin' && <p className="py-2 text-sm font-medium">{`Your role: ${ROLE_LABELS[me.role]}`}</p>}
        </div>
      </header>
      <div className="mx-auto max-w-6xl px-4 pb-16">
        {me?.kind === 'person' && me.method === 'backup' && <Banner isSticky>You're signed in with the backup account. Use it only while the main sign-in doesn't work.</Banner>}
        {/* Always there, so that a screen reader notices when its text changes. */}
        <div role="status" aria-label="Problems">
          {/* An ended sign-in has its own banner. */}
          {error && !me && error.kind !== 'signed-out' && <Banner onRetry={() => void refetch()}>Couldn't check which account you're signed in with.</Banner>}
          <OutOfDate />
        </div>
        <SignedOut />
        <Notice />
        <main tabIndex={-1} className="pt-6">
          <KeptProvider key={person}><EditingProvider>{isAllowed ? <Outlet /> : <NotForRole />}</EditingProvider></KeptProvider>
        </main>
      </div>
    </>
  );
}

const NotForRole = () => <Page kind="Not available" title="Your role can't open this page"><p className="mt-2">{`Ask the owner of ${NAME} if you need it.`}</p></Page>;

/**
 * Counts the people who used this page, and forgets what was loaded when the next one signs in: they
 * can have other rights. `actor` has the role in it. As a key, the number also drops what the one before typed.
 */
function useCountOfPeople(actor: string | undefined): number {
  const client = useQueryClient();
  const [seen, setSeen] = useState<{ actor: string | undefined; count: number }>({ actor, count: 0 });
  // Before the browser paints, so that the next person never sees it.
  useLayoutEffect(() => {
    if (!actor || actor === seen.actor) return;
    if (seen.actor) void client.resetQueries({ predicate: (query) => query.queryKey[0] !== meQuery.queryKey[0] });
    setSeen({ actor, count: seen.actor ? seen.count + 1 : seen.count });
  }, [actor, client, seen]);
  return seen.count;
}

/** Made-up data beside the names of real companies has to say so wherever it is shown. A printed flowchart has it on each sheet. */
function Notice() {
  const { data } = useQuery(mapQuery);
  return data?.notice && <p className="mt-4 rounded-lg border-2 border-border bg-card px-4 py-2 text-sm print:hidden">{data.notice}</p>;
}

function Collected() {
  const { data, error } = useQuery(mapQuery);
  const text = data ? (data.collected ? `Data collected ${formatDate(data.collected)}` : 'Collection date not recorded')
    : error ? "The collection date didn't load" : 'Loading the collection date…';
  return <p className="py-2 text-sm text-muted-foreground ml-auto">{text}</p>;
}

/** `isSticky` keeps it in view while the page scrolls under it. */
const Banner = ({ children, role, isSticky, onRetry }: { children: ReactNode; role?: 'alert'; isSticky?: boolean; onRetry?: () => void }) => (
  <div role={role} data-slot={isSticky ? 'sticky-banner' : undefined} className={`${isSticky ? 'sticky top-2 z-10 print:static ' : ''}mt-4 rounded-lg border-2 border-notice bg-notice-surface px-4 py-2 font-medium`}>
    <p>{children}</p>
    {onRetry && <Button variant="outline" className="my-2 print:hidden" onClick={onRetry}>Try again</Button>}
  </div>
);

const loadedAt = (since: number) => `This page shows what was loaded at ${formatMoment(new Date(since).toISOString())}.`;

// Both say what is wrong with the data on screen. The page itself stays, with the text that someone typed.

function OutOfDate() {
  const { problem, onRetry } = useProblem();
  if (!problem || problem.kind === 'signed-out') return null;
  return <Banner onRetry={onRetry}>{`${problem.kind === 'offline' ? "Can't reach the app." : "The app didn't load newer data."} ${loadedAt(problem.since)}`}</Banner>;
}
function SignedOut() {
  const { problem } = useProblem();
  // Without the search part and the fragment: the new tab is only for signing in.
  const { pathname } = useLocation();
  if (problem?.kind !== 'signed-out') return null;
  return (
    <Banner role="alert">
      Your sign-in ended. {problem.since !== undefined && `${loadedAt(problem.since)} `}<a href={pathname} target="_blank" rel="noopener noreferrer" className="link">Sign in again</a>
    </Banner>
  );
}
