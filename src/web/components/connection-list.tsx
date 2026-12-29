import type { ComponentType } from 'react';
import type { CardReport, Connection, Ends } from '../lib/records.ts';
import { ConnectionCard } from './connection-card.tsx';
import { InSteps } from './in-steps.tsx';

export const ConnectionList = ({ connections, endsOf, reportsOf, Card = ConnectionCard }: {
  connections: Connection[]; endsOf: (connection: Connection) => Ends;
  /** What sources report about it that differs from what is recorded. */
  reportsOf: (connection: Connection) => CardReport[];
  Card?: ComponentType<{ connection: Connection; ends: Ends; reports: CardReport[] }>;
}) => <InSteps items={connections}>{(connection) => <Card key={connection.id} connection={connection} ends={endsOf(connection)} reports={reportsOf(connection)} />}</InSteps>;
