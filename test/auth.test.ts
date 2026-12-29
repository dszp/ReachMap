import { describe, expect, test } from 'vitest';
import { type AccessContext, type AuthEnv, type Refusal, authenticate } from '../src/server/auth.ts';
import { G, access, cfg, person } from './call.ts';

const backup = { email: 'Owner@Example.com', idp: { id: 'idp-backup' } };
const agent = { service_token_status: true, service_token_id: 'agent.access' };
const without = (...names: (keyof AuthEnv)[]): AuthEnv =>
  Object.fromEntries(Object.entries(cfg).filter(([name]) => !names.includes(name as keyof AuthEnv)));

const asMain = { kind: 'person', role: 'admin', actor: 'a@example.com', method: 'main' };
const asBackup = { kind: 'person', role: 'admin', actor: 'owner@example.com', method: 'backup' };
const asAgent = { kind: 'agent', role: 'agent', actor: 'agent', method: 'token' };

describe('allowed', () => {
  test.each<[string, unknown, object, AuthEnv?]>([
    ['main', person(), asMain],
    ['main, with the email in capitals', person({ email: 'A@Example.COM' }), asMain],
    ['main, when the setting has capitals', person(), asMain, { ...cfg, ADMIN_EMAIL: 'A@EXAMPLE.com' }],
    ['main, with other groups too', person({ groups: [{ id: 'other', name: 'y' }, { id: G, name: 'x', email: 'g@example.com' }] }), asMain],
    ['main, with the service token fields present but unused', person({ service_token_status: false, service_token_id: '' }), asMain],
    ['main, when no backup or agent settings exist', person(), asMain, without('BACKUP_IDP_ID', 'BACKUP_ADMIN_EMAIL', 'AGENT_TOKEN_ID')],
    ['main, when only the backup provider is set', person(), asMain, without('BACKUP_ADMIN_EMAIL')],
    ['main, when only the backup email is set', person(), asMain, without('BACKUP_IDP_ID')],
    ['backup', backup, asBackup],
    ['backup, when the setting has capitals', { ...backup, email: 'owner@example.com' }, asBackup, { ...cfg, BACKUP_ADMIN_EMAIL: 'OWNER@example.com' }],
    ['backup, whatever its groups hold', { ...backup, groups: 'not a list' }, asBackup],
    ['agent', agent, asAgent],
    ['agent, with the person fields present but empty', { ...agent, email: '', name: '', user_uuid: '', idp: { id: '', type: '' }, groups: null }, asAgent],
    ['agent, with an empty group list and provider', { ...agent, idp: {}, groups: [] }, asAgent],
    ['main, with a name and a user ID', person({ name: 'Alex Example', user_uuid: 'user-1' }), asMain],
  ])('%s', async (_, identity, who, env = cfg) => {
    expect(await authenticate(access(identity), env)).toEqual({ ok: true, who });
  });
});

describe('roles', () => {
  const env: AuthEnv = {
    ...cfg, INCIDENT_GROUP_ID: 'g-incident', READER_GROUP_ID: 'g-reader', LIMITED_GROUP_ID: 'g-limited',
    INCIDENT_EMAILS: 'ir@partner.example.com, Both@partner.example.com', READER_EMAILS: 'read@partner.example.com,both@partner.example.com,a@example.com', LIMITED_EMAILS: 'less@partner.example.com', EMAIL_IDP_ID: 'idp-pin, idp-other',
  };
  const inGroups = (email: string, ...ids: string[]) => person({ email, groups: ids.map((id) => ({ id })) });
  const byPin = (email: string, id = 'idp-pin') => ({ email, idp: { id, type: 'onetimepin' } });
  test.each<[string, unknown, string, string, AuthEnv?]>([
    ['incident by group', inGroups('b@example.com', 'g-incident'), 'incident', 'main'],
    ['reader by group', inGroups('b@example.com', 'g-reader'), 'reader', 'main'],
    ['limited by group', inGroups('b@example.com', 'g-limited'), 'limited', 'main'],
    ['the highest of several groups', inGroups('b@example.com', 'g-limited', 'g-incident', 'g-reader'), 'incident', 'main'],
    ['an administrator who is in lower groups too', inGroups('a@example.com', 'g-limited', G), 'admin', 'main'],
    ['the administrator, only in a lower group', inGroups('a@example.com', 'g-reader'), 'reader', 'main'],
    ["someone else in the administrators' group who is a reader", inGroups('b@example.com', G, 'g-reader'), 'reader', 'main'],
    ['a second administrator', inGroups('b@example.com', G), 'admin', 'main', { ...env, ADMIN_EMAIL: 'a@example.com, B@example.com' }],
    ['one group for administrators and readers', inGroups('b@example.com', G), 'reader', 'main', { ...env, READER_GROUP_ID: G }],
    ['incident by email', byPin('ir@partner.example.com'), 'incident', 'email'],
    ['reader by email, in capitals', byPin('Read@partner.Example.com'), 'reader', 'email'],
    ['limited by email', byPin('less@partner.example.com'), 'limited', 'email'],
    ['an email in two roles', byPin('both@partner.example.com'), 'incident', 'email'],
    ['by email through the second provider', byPin('ir@partner.example.com', 'idp-other'), 'incident', 'email'],
    ['by email through the main provider, without a group', inGroups('ir@partner.example.com'), 'incident', 'email', { ...env, EMAIL_IDP_ID: 'idp-main' }],
    ['by email through the main provider, whose groups are no list', person({ email: 'ir@partner.example.com', groups: 'x' }), 'incident', 'email', { ...env, EMAIL_IDP_ID: 'idp-main' }],
    ['the higher of a group and an email', inGroups('ir@partner.example.com', 'g-reader'), 'incident', 'email', { ...env, EMAIL_IDP_ID: 'idp-main' }],
    ['by email through the backup provider', byPin('less@partner.example.com', 'idp-backup'), 'limited', 'email', { ...env, EMAIL_IDP_ID: 'idp-backup' }],
    ['the backup administrator, who is also in a lower role', { ...backup }, 'admin', 'backup', { ...env, EMAIL_IDP_ID: 'idp-backup', LIMITED_EMAILS: 'owner@example.com' }],
  ])('%s', async (_, identity, role, method, settings = env) => {
    const answer = await authenticate(access(identity), settings);
    expect(answer).toMatchObject({ ok: true, who: { kind: 'person', role, method } });
  });
  test.each<[string, unknown, AuthEnv?]>([
    ['a listed email through a provider that is not listed', byPin('ir@partner.example.com', 'idp-unknown')],
    ['a listed email through the main provider, which is not listed', inGroups('ir@partner.example.com')],
    ['a listed email without a provider', { email: 'ir@partner.example.com' }],
    ['a listed email while no provider is set', byPin('ir@partner.example.com'), { ...env, EMAIL_IDP_ID: '' }],
    ['a listed email with a blank provider, and a blank setting', byPin('ir@partner.example.com', ' '), { ...env, EMAIL_IDP_ID: ' , ' }],
    ["a role's group claimed through another provider", { ...byPin('b@example.com'), groups: [{ id: 'g-incident' }] }],
    ["the administrators' group claimed through a listed provider", { ...byPin('a@partner.example.com'), groups: [{ id: G }] }],
    ['an email that only ends the same', byPin('xir@partner.example.com')],
    ['a group with a blank ID while the setting is blank', inGroups('b@example.com', ' ', ''), { ...env, READER_GROUP_ID: ' ', LIMITED_GROUP_ID: '' }],
    ['no email in a group', person({ email: '', groups: [{ id: 'g-reader' }] })],
    ['the name of a listed person, with another email', { ...byPin('x@partner.example.com'), name: 'ir@partner.example.com' }],
  ])('refuses %s', async (_, identity, settings = env) => {
    expect(await authenticate(access(identity), settings)).toEqual({ ok: false, why: 'no-rule-matched' });
  });
  test('an administrator by email alone can only be the backup', async () => {
    expect(await authenticate(access(byPin('a@example.com')), env)).toMatchObject({ who: { role: 'reader' } });
  });
});

describe('refused', () => {
  const refuses = async (why: Refusal, context: AccessContext | undefined, env: AuthEnv = cfg) =>
    expect(await authenticate(context, env)).toEqual({ ok: false, why });

  test('Access did not run', () => refuses('no-access', undefined));
  test.each<[string, unknown]>([
    ["another app's aud", 'other'], ['an empty aud', ''], ['no aud', null], ['an aud list, which is not a documented shape', ['aud']],
    ['an aud that only starts the same', 'aud2'],
  ])('%s', (_, aud) => refuses('wrong-app', access(person(), aud)));

  test('identity lookup throws', () =>
    refuses('lookup-failed', { aud: 'aud', getIdentity: async () => { throw new Error('down'); } }));
  test('identity lookup throws at once', () =>
    refuses('lookup-failed', { aud: 'aud', getIdentity: () => { throw new Error('down'); } }));
  const throwing = (name: string, rest: object = {}) => Object.defineProperty({ ...rest }, name, { enumerable: true, get() { throw new Error('down'); } });
  test('reading aud throws', () => refuses('lookup-failed', throwing('aud', access(person())) as AccessContext));
  test.each<[string, unknown]>([
    ['email', throwing('email', person())], ['idp', throwing('idp', person())], ["the provider's ID", person({ idp: throwing('id') })],
    ['groups', throwing('groups', person())], ["a group's ID", person({ groups: [throwing('id')] })],
    ['service_token_id', throwing('service_token_id', agent)],
  ])('reading %s throws', (_, identity) => refuses('lookup-failed', access(identity)));
  test('there is no identity lookup', () => refuses('lookup-failed', { aud: 'aud' } as AccessContext));

  test.each<[string, unknown]>([
    ['null', null], ['undefined, as for a device that only sends the aud', undefined], ['text', 'a@example.com'], ['a list', [person()]],
    ['an email that is not text', person({ email: ['a@example.com'] })],
    ['a provider that is text', person({ idp: 'idp-main' })],
    ['a provider ID that is a list', person({ idp: { id: ['idp-main'] } })],
    ['a provider that is text, on the agent', { ...agent, idp: 'idp-main' }],
    ['a service token status that is text', { ...agent, service_token_status: 'true' }],
    ['a service token ID that is a list', { ...agent, service_token_id: ['agent.access'] }],
  ])('identity is %s', (_, identity) => refuses('lookup-failed', access(identity)));

  test.each<[string, unknown]>([
    ['main provider without the group', person({ groups: [{ id: 'other', name: 'x' }] })],
    ['group with that NAME but another ID', person({ groups: [{ id: 'other', name: G }] })],
    ['plain-string group equal to the ID', person({ groups: [G] })],
    ['groups that are one string holding the ID', person({ groups: G })],
    ['a group ID that is a list', person({ groups: [{ id: [G] }] })],
    ['groups missing', person({ groups: undefined })],
    ['groups null', person({ groups: null })],
    ['groups empty', person({ groups: [] })],
    ['someone else in the group', person({ email: 'b@example.com' })],
    ['someone in the group whose email only ends the same', person({ email: 'xa@example.com' })],
    ['someone in the group with the backup email', person({ email: 'owner@example.com' })],
    ['the admin email through the backup provider', { ...backup, email: 'a@example.com' }],
    ['main without an email', person({ email: undefined })],
    ['main with a blank email', person({ email: ' ' })],
    ['the right email through the main provider without the group', person({ email: 'owner@example.com', groups: [] })],
    ['the right email through an unknown provider', { ...backup, idp: { id: 'idp-other' } }],
    ['another email through the backup provider', { ...backup, email: 'a@example.com' }],
    ['the right email with a space, through the backup provider', { ...backup, email: ' owner@example.com' }],
    ["the admin group's ID claimed through the backup provider", person({ idp: { id: 'idp-backup' } })],
    ['an unknown provider with the right group and email', person({ email: 'owner@example.com', idp: { id: 'idp-other' } })],
    ['the main provider named only in its type', person({ idp: { id: 'x', type: 'idp-main' } })],
    ['no provider', person({ idp: undefined })],
    ['a provider without an ID', person({ idp: { type: 'azureAD' } })],
    ['a different service token', { ...agent, service_token_id: 'other.access' }],
    ['service_token_status false with the right ID', { ...agent, service_token_status: false }],
    ['service_token_status missing with the right ID', { service_token_id: 'agent.access' }],
    ['service_token_status true with no ID', { service_token_status: true }],
    ['a person whose email equals the token ID', person({ email: 'agent.access' })],
    ['a person outside the group whose email equals the token ID', person({ email: 'agent.access', groups: [] })],
    ['an empty identity', {}],
  ])('%s', (_, identity) => refuses('no-rule-matched', access(identity)));

  test('a look-alike letter in the backup email, which full lower case would turn into k', () =>
    refuses('no-rule-matched', access({ ...backup, email: 'o\u212A@example.com' }), { ...cfg, BACKUP_ADMIN_EMAIL: 'ok@example.com' }));

  describe('a person and a service token at once', () => {
    test.each<[string, unknown]>([
      ['a full person and the agent', { ...person(), ...agent }],
      ['the backup person and the agent', { ...backup, ...agent }],
      ['the agent with an email', { ...agent, email: 'a@example.com' }],
      ['the agent with a provider', { ...agent, idp: { id: 'idp-main' } }],
      ['the agent with groups', { ...agent, groups: [{ id: G }] }],
      ['the agent with only a provider type', { ...agent, idp: { type: 'azureAD' } }],
      ['the agent with a provider that has only an unknown field', { ...agent, idp: { other: 'x' } }],
      ['the agent with a group that has no ID', { ...agent, groups: [{ name: 'x' }] }],
      ['the agent with groups as text', { ...agent, groups: G }],
      ['the agent with a name', { ...agent, name: 'Alex Example' }],
      ['the agent with a user ID', { ...agent, user_uuid: 'user-1' }],
      ['a person with only the token status', person({ service_token_status: true })],
      ['a person with only a token ID', person({ service_token_id: 'other.access' })],
    ])('%s', (_, identity) => refuses('no-rule-matched', access(identity)));
  });

  describe('settings', () => {
    const everyone: [string, unknown][] = [['main', person()], ['backup', backup], ['agent', agent]];
    const required = ['ACCESS_AUD', 'MAIN_IDP_ID', 'ADMIN_GROUP_ID', 'ADMIN_EMAIL'] as const;
    for (const name of required) {
      for (const [state, env] of [['empty', { ...cfg, [name]: '' }], ['blank', { ...cfg, [name]: ' \t' }], ['missing', without(name)]] as const) {
        test.each(everyone)(`${name} ${state}: %s`, (_, identity) => refuses('not-configured', access(identity), env));
      }
    }
    test('ACCESS_AUD empty and an empty aud', () => refuses('not-configured', access(person(), ''), { ...cfg, ACCESS_AUD: '' }));
    test("MAIN_IDP_ID empty and a provider ''", () => refuses('not-configured', access(person({ idp: { id: '' } })), { ...cfg, MAIN_IDP_ID: '' }));
    test("ADMIN_GROUP_ID empty and a group with id ''", () => refuses('not-configured', access(person({ groups: [{ id: '' }] })), { ...cfg, ADMIN_GROUP_ID: '' }));
    test('no settings and Access did not run', () => refuses('not-configured', undefined, {}));
    test.each(everyone)('one provider ID used for main and backup: %s', (_, identity) =>
      refuses('not-configured', access(identity), { ...cfg, BACKUP_IDP_ID: cfg.MAIN_IDP_ID }));
    test('one provider ID used for main and backup, without a backup email', () =>
      refuses('not-configured', access(person()), { ...without('BACKUP_ADMIN_EMAIL'), BACKUP_IDP_ID: cfg.MAIN_IDP_ID }));

    test.each<[string, AuthEnv, unknown]>([
      ["both backup settings empty and an identity with email '' and provider ''", { ...cfg, BACKUP_IDP_ID: '', BACKUP_ADMIN_EMAIL: '' }, { email: '', idp: { id: '' } }],
      ['both backup settings blank and an identity with the same blanks', { ...cfg, BACKUP_IDP_ID: ' ', BACKUP_ADMIN_EMAIL: ' ' }, { email: ' ', idp: { id: ' ' } }],
      ['only the backup provider set', without('BACKUP_ADMIN_EMAIL'), backup],
      ['only the backup provider set and no email', without('BACKUP_ADMIN_EMAIL'), { idp: { id: 'idp-backup' } }],
      ['only the backup email set', without('BACKUP_IDP_ID'), backup],
      ['only the backup email set and no provider', without('BACKUP_IDP_ID'), { email: 'owner@example.com' }],
      ["AGENT_TOKEN_ID empty and service_token_id ''", { ...cfg, AGENT_TOKEN_ID: '' }, { ...agent, service_token_id: '' }],
      ['AGENT_TOKEN_ID blank and the same blank ID', { ...cfg, AGENT_TOKEN_ID: ' ' }, { ...agent, service_token_id: ' ' }],
      ['AGENT_TOKEN_ID missing and no ID', without('AGENT_TOKEN_ID'), { service_token_status: true }],
      ['AGENT_TOKEN_ID missing and the usual ID', without('AGENT_TOKEN_ID'), agent],
    ])('%s', (_, env, identity) => refuses('no-rule-matched', access(identity), env));
  });
});

describe('several backup addresses', () => {
  const ask = (email: string, list: string, id = 'idp-backup') => authenticate(access({ email, idp: { id } }), { ...cfg, BACKUP_ADMIN_EMAIL: list });
  test.each(['owner@example.com', 'Second@Example.com'])('%s gets in', async (email) =>
    expect(await ask(email, 'owner@example.com, second@example.com')).toMatchObject({ ok: true, who: { method: 'backup', actor: email.toLowerCase() } }));
  test.each<[string, string]>([
    ['third@example.com', 'owner@example.com,second@example.com'], ['owner@example.com,second@example.com', 'owner@example.com,second@example.com'],
    ['econd@example.com', 'owner@example.com,second@example.com'], ['', ','], ['owner@example.com', ' , '],
  ])('"%s" is refused with the setting "%s"', async (email, list) => expect(await ask(email, list)).toMatchObject({ ok: false }));
  test('the second address does not get in through the main provider', async () =>
    expect(await authenticate(access(person({ email: 'second@example.com' })), { ...cfg, BACKUP_ADMIN_EMAIL: 'owner@example.com,second@example.com' })).toMatchObject({ ok: false }));
});
