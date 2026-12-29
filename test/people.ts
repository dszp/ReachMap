import type { AuthEnv } from '../src/server/auth.ts';

// Who may use the app in the tests, and what an identity provider says about them.

export const G = '00000000-0000-4000-8000-000000000001';
export const cfg = {
  ACCESS_AUD: 'aud', MAIN_IDP_ID: 'idp-main', ADMIN_GROUP_ID: G, ADMIN_EMAIL: 'a@example.com',
  BACKUP_IDP_ID: 'idp-backup', BACKUP_ADMIN_EMAIL: 'owner@example.com', AGENT_TOKEN_ID: 'agent.access',
} satisfies AuthEnv;

export const person = (o: object = {}) =>
  ({ email: 'a@example.com', idp: { id: 'idp-main', type: 'azureAD' }, groups: [{ id: G, name: 'x' }], ...o });
