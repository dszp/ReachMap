import { QueryClientProvider } from '@tanstack/react-query';
import { type RouterHistory, RouterProvider, createRouter } from '@tanstack/react-router';
import { type ReactNode, useEffect, useState } from 'react';
import { FULL_NAME, NAME } from '../shared/name.ts';
import { Page } from './components/page.tsx';
import { keepPlace } from './lib/place.ts';
import { createQueryClient } from './lib/queries.ts';
import { routeTree } from './routeTree.gen.ts';

const newRouter = (history?: RouterHistory) => {
  const router = createRouter({ routeTree, ...(history && { history }), defaultErrorComponent: Broken });
  keepPlace(router);
  return router;
};
declare module '@tanstack/react-router' {
  interface Register { router: ReturnType<typeof newRouter> }
  interface HistoryState {
    /** True if a sheet was opened from the page under it, so that Back closes it. */
    openedHere?: boolean;
    /** The key of a form that opens once the page is there. */
    opensForm?: string;
  }
}

export function App({ history }: { history?: RouterHistory }) {
  const [isRefused, setRefused] = useState(false);
  const [client] = useState(() => createQueryClient(() => setRefused(true)));
  const [router] = useState(() => newRouter(history));
  // Someone who lost access must not keep what was loaded before.
  useEffect(() => { if (isRefused) client.clear(); }, [isRefused, client]);
  if (isRefused) return <NoAccess />;
  return <QueryClientProvider client={client}><RouterProvider router={router} /></QueryClientProvider>;
}

const Alone = ({ title, children }: { title: string; children: ReactNode }) => (
  <main className="mx-auto max-w-6xl p-4 pt-10"><p className="mb-6 font-semibold">{FULL_NAME}</p><Page kind={title} title={title}><p className="mt-2">{children}</p></Page></main>
);
const NoAccess = () => <Alone title="You don't have access">{`Ask the owner of ${NAME} for access, then reload this page.`}</Alone>;
/** A mistake in the app itself. */
function Broken() {
  return <Page kind="Problem" title="This page can't be shown"><p className="mt-2">Reload the page. If that doesn't help, open another page.</p></Page>;
}
