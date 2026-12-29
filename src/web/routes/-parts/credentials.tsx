import type { CredentialParent } from '../../../shared/api.ts';
import { Forms } from '../../components/forms.tsx';
import { useAdd } from '../../components/record-actions.tsx';
import type { Report } from '../../components/reports.tsx';
import { SensitiveDetails } from '../../components/SensitiveDetails.tsx';
import { LoadFailed, Loading } from '../../components/states.tsx';
import { useMay } from '../../lib/may.ts';
import { countOf } from '../../../shared/format.ts';

/** Says how many credentials there are, because silence would read as "none", and lets a person view them. */
export function Credentials({ entity, id, isArchived, isReadOnly = false, report: { data, isMissing, error, onRetry } }: {
  entity: CredentialParent; id: string;
  /** True if none can be added. */
  isArchived: boolean;
  /** True where there are no forms at all. */
  isReadOnly?: boolean;
  report: Pick<Report, 'isMissing' | 'error' | 'onRetry'> & { data: { credentialCount: number } | undefined };
}) {
  const add = useAdd('credential', entity === 'connection' ? { connectionId: id } : { vendorUseId: id });
  const canView = useMay('secrets');
  const n = data?.credentialCount;
  return (
    <>
      {isMissing ? <LoadFailed what="What sources reported and the number of credentials didn't load." error={error} onRetry={onRetry} />
        : n === undefined ? <Loading /> : <p>{n ? `${countOf(n, 'credential')} ${n === 1 ? 'is' : 'are'} linked.` : 'No credentials are linked.'}</p>}
      {canView && <SensitiveDetails key={`${entity}/${id}`} entity={entity} id={id} isReadOnly={isReadOnly} />}
      {!isArchived && !isReadOnly && <Forms openers={[add]} />}
    </>
  );
}
