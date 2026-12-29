import { LoadFailed, Loading } from '../../components/states.tsx';
import type { RecordsState } from '../../lib/records.ts';

export const MapFailed = ({ state }: { state: RecordsState }) => <LoadFailed what="The map didn't load." error={state.error} onRetry={state.onRetry} />;

/** In these two, `effect` says what that means for the page, such as "so IDs are shown in place of some names". */
export const ArchivedLoading = ({ effect }: { effect?: string | undefined }) => <Loading>{`Loading archived records${effect ? `, ${effect}` : ''}…`}</Loading>;
export const ArchivedFailed = ({ state, effect }: { state: RecordsState; effect?: string | undefined }) =>
  <LoadFailed what={`The archived records didn't load${effect ? `, ${effect}` : ''}.`} onRetry={state.onRetryArchived} />;
