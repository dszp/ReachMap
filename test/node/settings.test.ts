import { expect, test } from 'vitest';
import { readSettings } from '../../src/hosts/node/settings.ts';

export const good = {
  PUBLIC_URL: 'https://map.example.com', DATA_DIR: '/data', ACCESS_TEAM: 'https://example.cloudflareaccess.com', ACCESS_AUD: '0'.repeat(64),
  MAIN_IDP_ID: '00000000-0000-4000-8000-000000000002', ADMIN_GROUP_ID: '00000000-0000-4000-8000-000000000001', ADMIN_EMAIL: 'alex@example.com',
};
const problemsOf = (change: Record<string, string | undefined>) => {
  try {
    readSettings({ ...good, ...change });
    return '';
  } catch (error) {
    return (error as Error).message;
  }
};

test('good settings, and what is used without them', () =>
  expect(readSettings(good)).toMatchObject({ publicUrl: 'https://map.example.com', host: '127.0.0.1', port: 8787, identitySeconds: 60, keepCopies: 14 }));
test.each(Object.keys(good))('the start is refused without %s', (name) => {
  expect(problemsOf({ [name]: undefined })).toContain(`- ${name}: `);
  expect(problemsOf({ [name]: '  ' })).toContain(`- ${name}: `);
});
test.each([
  ['PUBLIC_URL', 'http://map.example.com'], ['PUBLIC_URL', 'https://map.example.com/'], ['PUBLIC_URL', 'https://map.example.com/x'], ['PUBLIC_URL', 'wrong.example'], ['PUBLIC_URL', 'https://alex@map.example.com'],
  ['ACCESS_TEAM', 'http://example.cloudflareaccess.com'], ['ACCESS_TEAM', 'https://example.cloudflareaccess.com/'], ['ACCESS_TEAM', 'https://example.cloudflareaccess.com.evil.example'], ['ACCESS_TEAM', 'https://evil.example/.cloudflareaccess.com'], ['ACCESS_TEAM', 'example'],
  ['ACCESS_AUD', 'aud'], ['ACCESS_AUD', '0'.repeat(63)], ['ADMIN_EMAIL', 'alex'], ['ADMIN_EMAIL', 'alex@example.com,blair'], ['ADMIN_EMAIL', 'alex@example.com,'],
  ['READER_GROUP_ID', 'x'], ['INCIDENT_EMAILS', 'someone-long'], ['LIMITED_EMAILS', 'alex@example.com;blair@example.com'], ['EMAIL_IDP_ID', 'x'],
  ['AGENT_TOKEN_ID', 'agent'], ['DATA_DIR', 'data'], ['PORT', '0'], ['PORT', '70000'], ['PORT', '80a'],
  ['IDENTITY_CACHE_SECONDS', '301'], ['IDENTITY_CACHE_SECONDS', '-1'], ['IDENTITY_CACHE_SECONDS', '1.5'], ['KEEP_COPIES', '0'],
  ['NODE_TLS_REJECT_UNAUTHORIZED', '0'], ['SIGN_IN', 'none'], ['SIGN_IN', 'off'], ['SIGN_IN', 'oidc'], ['MAIN_IDP_ID', 'x'],
])('the start is refused with %s=%s, and the message does not repeat the value', (name, value) => {
  const message = problemsOf({ [name]: value });
  expect(message).toContain(`- ${name}: `);
  if (value.length > 10) expect(message).not.toContain(value);
});
test('the backup sign-in needs both of its settings, and its own provider', () => {
  expect(problemsOf({ BACKUP_IDP_ID: '00000000-0000-4000-8000-000000000003' })).toContain('Set both or neither');
  expect(problemsOf({ BACKUP_ADMIN_EMAIL: 'owner@example.com' })).toContain('Set both or neither');
  expect(problemsOf({ BACKUP_IDP_ID: good.MAIN_IDP_ID, BACKUP_ADMIN_EMAIL: 'owner@example.com' })).toContain('BACKUP_IDP_ID');
  expect(problemsOf({ BACKUP_IDP_ID: '00000000-0000-4000-8000-000000000003', BACKUP_ADMIN_EMAIL: 'owner@example.com, blair@example.com' })).toBe('');
});
test('roles by email address need the provider, and the provider needs an address', () => {
  const id = '00000000-0000-4000-8000-000000000004';
  for (const name of ['INCIDENT_EMAILS', 'READER_EMAILS', 'LIMITED_EMAILS']) {
    expect(problemsOf({ [name]: 'blair@example.com' })).toContain('- EMAIL_IDP_ID: Set it together');
    expect(problemsOf({ [name]: 'blair@example.com, casey@example.com', EMAIL_IDP_ID: `${id}, ${good.MAIN_IDP_ID}` })).toBe('');
  }
  expect(problemsOf({ EMAIL_IDP_ID: id })).toContain('- EMAIL_IDP_ID: Set it together');
  expect(problemsOf({ INCIDENT_GROUP_ID: id, READER_GROUP_ID: id, LIMITED_GROUP_ID: id, ADMIN_EMAIL: 'alex@example.com, blair@example.com' })).toBe('');
});
test('every problem is in one message', () => expect(problemsOf({ ADMIN_EMAIL: 'x', PORT: 'x', ACCESS_AUD: 'x' }).match(/^- /gm)).toHaveLength(3));
