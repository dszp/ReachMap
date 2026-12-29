import { createFileRoute } from '@tanstack/react-router';
import { RecordNotFound } from '../components/not-found.tsx';
import { Page } from '../components/page.tsx';
import { useConnection } from './-parts/connection.tsx';

export const Route = createFileRoute('/connections/$id')({ component: ConnectionPage });

function ConnectionPage() {
  const { name, isUnknown, content } = useConnection(Route.useParams().id, true);
  return isUnknown ? <RecordNotFound noun="connection" /> : <Page kind="Connection" title={name ?? 'Connection'}>{content}</Page>;
}
