import { createFileRoute } from '@tanstack/react-router';
import { Page } from '../components/page.tsx';
import { Loading } from '../components/states.tsx';
import { useRecords } from '../lib/records.ts';
import { MapFailed } from './-parts/failed.tsx';
import { TopVendors } from './-parts/top.tsx';

export const Route = createFileRoute('/top')({ component: TopPage });

function TopPage() {
  const state = useRecords(() => false);
  return (
    <Page kind="Top vendors" title="Top vendors">
      <p className="mt-2">The most critical first, with what they hold and how they are connected to each other.</p>
      {state.data ? <TopVendors records={state.data} /> : state.error ? <MapFailed state={state} /> : <Loading />}
    </Page>
  );
}
