import { z } from 'zod';
import type { Who } from '../shared/api.ts';
import { type PersonRole, highest } from '../shared/roles.ts';
import { type Keys, holderOf } from './assertion.ts';

export type { Who };

/** ctx.access. Cloudflare sets it once Access has let a request through. Its aud is documented as one string. */
export interface AccessContext { readonly aud?: string; getIdentity(): Promise<unknown> }
export interface AuthEnv {
  ACCESS_AUD?: string;
  MAIN_IDP_ID?: string;
  ADMIN_GROUP_ID?: string;
  /** Who in that group is an administrator. Like every setting with email addresses: one, or several with commas between them. */
  ADMIN_EMAIL?: string;
  /** The groups of the other roles, at the main provider. Everyone in one has its role. */
  INCIDENT_GROUP_ID?: string;
  READER_GROUP_ID?: string;
  LIMITED_GROUP_ID?: string;
  /** People who have a role by their email address, and need no group. */
  INCIDENT_EMAILS?: string;
  READER_EMAILS?: string;
  LIMITED_EMAILS?: string;
  /** The providers that those addresses are believed from: one ID, or several with commas between them. */
  EMAIL_IDP_ID?: string;
  BACKUP_IDP_ID?: string;
  BACKUP_ADMIN_EMAIL?: string;
  /** The client ID of the service token. It ends in .access. */
  AGENT_TOKEN_ID?: string;
  /** The team's address, such as https://example.cloudflareaccess.com. Without it, no service token gets in. */
  ACCESS_TEAM?: string;
}
export type Refusal = 'not-configured' | 'no-access' | 'wrong-app' | 'lookup-failed' | 'no-rule-matched';

/** Access may send a field it doesn't use as null, empty or false. Those are allowed here and count as absent below. */
const identitySchema = z.object({
  email: z.string().nullish(),
  idp: z.looseObject({ id: z.string().nullish() }).nullish(), // loose, so that a part without an ID still counts as present
  groups: z.unknown().optional(), // only the main rule may look inside
  name: z.unknown().optional(),
  user_uuid: z.unknown().optional(),
  service_token_status: z.boolean().nullish(),
  service_token_id: z.string().nullish(),
});
const groupsSchema = z.array(z.object({ id: z.string() }));

/** A blank setting is a missing one. Otherwise it could match a blank value in an identity. */
const setting = (value: unknown) => (typeof value === 'string' && value.trim() ? value : undefined);

/** The entries of a setting that can hold several. */
const list = (value: unknown): string[] => (setting(value) ?? '').split(',').map((entry) => entry.trim()).filter(Boolean);

/** False for null, '', an empty list, and an object that holds only such values. */
const isPresent = (value: unknown): boolean =>
  Array.isArray(value) ? value.length > 0
    : typeof value === 'object' && value !== null ? Object.values(value).some(isPresent)
      : value !== undefined && value !== null && value !== '';

/** ASCII only. toLowerCase() also turns some other characters into ASCII letters, such as the Kelvin sign into "k". */
const lowerCase = (s: string) => s.replace(/[A-Z]/g, (letter) => letter.toLowerCase());
const emails = (value: unknown): string[] => list(value).map(lowerCase);

/**
 * Decides who may use the app, and with which role. Access has its own policy; this is a second, separate check, so
 * that a mistake in that policy doesn't open the app. It compares IDs, never names, and never
 * throws. No decision is cached, so a changed setting applies to the next request.
 */
export async function authenticate(
  access: AccessContext | undefined, env: AuthEnv, assertion?: string | null, keys?: Keys,
): Promise<{ ok: true; who: Who } | { ok: false; why: Refusal }> {
  const refuse = (why: Refusal) => ({ ok: false, why }) as const;

  const aud = setting(env.ACCESS_AUD);
  const mainProvider = setting(env.MAIN_IDP_ID);
  const adminGroup = setting(env.ADMIN_GROUP_ID);
  const adminEmails = emails(env.ADMIN_EMAIL);
  const backupProvider = setting(env.BACKUP_IDP_ID);
  const agentToken = setting(env.AGENT_TOKEN_ID);
  const team = setting(env.ACCESS_TEAM);
  if (!aud || !mainProvider || !adminGroup || !adminEmails.length || mainProvider === backupProvider) return refuse('not-configured');

  if (!access) return refuse('no-access');
  try {
    if (access.aud !== aud) return refuse('wrong-app');
    const given = await access.getIdentity();
    if (given === undefined && assertion && agentToken && team && keys) {
      const holder = await holderOf(assertion, team, aud, keys);
      return holder && 'serviceToken' in holder && holder.serviceToken === agentToken
        ? { ok: true, who: { kind: 'agent', role: 'agent', actor: 'agent', method: 'token' } }
        : refuse('no-rule-matched');
    }
    const identity = identitySchema.parse(given);

    // Five fields count as a person: email, idp, groups, name and user_uuid. No rule uses the last two.
    const { email, idp, groups, name, user_uuid, service_token_status: isToken, service_token_id: tokenId } = identity;
    const hasPerson = [email, idp, groups, name, user_uuid].some(isPresent);
    const hasToken = Boolean(isToken || tokenId);
    if (hasPerson === hasToken) return refuse('no-rule-matched'); // both or neither

    if (hasToken) {
      return isToken === true && agentToken && tokenId === agentToken
        ? { ok: true, who: { kind: 'agent', role: 'agent', actor: 'agent', method: 'token' } }
        : refuse('no-rule-matched');
    }

    // History records the actor, so it must be an email.
    if (!email || !/^[^\s@]+@[^\s@]+$/.test(email)) return refuse('no-rule-matched');
    const actor = lowerCase(email);
    const provider = idp?.id;
    if (!provider) return refuse('no-rule-matched');
    const as = (role: PersonRole, method: 'main' | 'email' | 'backup') => ({ ok: true, who: { kind: 'person', role, actor, method } }) as const;

    // For when the main provider is down, so it is asked first and needs nothing from there.
    if (provider === backupProvider && emails(env.BACKUP_ADMIN_EMAIL).includes(actor)) return as('admin', 'backup');

    // Only the main provider's groups count: another one could send a group with the same ID.
    const known = provider === mainProvider ? groupsSchema.safeParse(groups).data ?? [] : [];
    const isIn = (group: unknown) => known.some(({ id }) => id === setting(group));
    const byGroup = highest([
      ...(isIn(adminGroup) && adminEmails.includes(actor) ? ['admin' as const] : []),
      ...(isIn(env.INCIDENT_GROUP_ID) ? ['incident' as const] : []),
      ...(isIn(env.READER_GROUP_ID) ? ['reader' as const] : []),
      ...(isIn(env.LIMITED_GROUP_ID) ? ['limited' as const] : []),
    ]);
    // An address is only as good as the provider that vouches for it, so the settings name which ones may.
    const byEmail = !list(env.EMAIL_IDP_ID).includes(provider) ? undefined : highest([
      ...(emails(env.INCIDENT_EMAILS).includes(actor) ? ['incident' as const] : []),
      ...(emails(env.READER_EMAILS).includes(actor) ? ['reader' as const] : []),
      ...(emails(env.LIMITED_EMAILS).includes(actor) ? ['limited' as const] : []),
    ]);
    const role = highest([byGroup, byEmail].filter((found) => found !== undefined));
    if (role) return as(role, role === byGroup ? 'main' : 'email');
    return refuse('no-rule-matched');
  } catch {
    return refuse('lookup-failed');
  }
}
