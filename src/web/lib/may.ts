import { useQuery } from '@tanstack/react-query';
import { type Right, may } from '../../shared/roles.ts';
import { meQuery } from './queries.ts';

/** Whether this person's role allows something. No, while that isn't known. The server decides; this only leaves out what it would refuse. */
export function useMay(right: Right): boolean {
  const { data: me } = useQuery(meQuery);
  return me !== undefined && may(me.role, right);
}
