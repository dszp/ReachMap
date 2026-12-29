import type { AuthEnv } from '../../server/auth.ts';

export interface Settings {
  /** Who gets in. authenticate() reads these on every request. */
  auth: AuthEnv & { ACCESS_AUD: string; ACCESS_TEAM: string };
  /** The app's own address, without a path. */
  publicUrl: string;
  dataFolder: string;
  host: string;
  port: number;
  identitySeconds: number;
  keepCopies: number;
}

type Env = Record<string, string | undefined>;

/**
 * Reads the settings, or throws with every problem at once. A message names the setting and never repeats its value.
 * There is no setting that turns the sign-in off.
 */
export function readSettings(env: Env): Settings {
  const problems: string[] = [];
  const read = (name: string) => env[name]?.trim() || undefined;
  const check = (name: string, isValid: (value: string) => boolean, message: string, isRequired = true): string => {
    const value = read(name);
    if (value === undefined ? isRequired : !isValid(value)) problems.push(`${name}: ${message}`);
    return value ?? '';
  };
  const count = (name: string, fallback: number, low: number, high: number): number => {
    const value = read(name);
    if (value === undefined) return fallback;
    if (/^\d{1,5}$/.test(value) && Number(value) >= low && Number(value) <= high) return Number(value);
    problems.push(`${name}: Set a whole number from ${low} to ${high}.`);
    return fallback;
  };
  const isEmail = (value: string) => /^[^\s@,]+@[^\s@,]+$/.test(value);
  const isId = (value: string) => /^[\w-]{8,64}$/.test(value);
  const each = (isValid: (value: string) => boolean) => (value: string) => value.split(',').every((entry) => isValid(entry.trim()));
  const GROUP = 'Set the ID of a group at your main identity provider, or leave it out.';
  const EMAILS = 'Set one email address, or several with commas between them.';

  check('SIGN_IN', (value) => value === 'access', 'The only method is "access", for Cloudflare Access.', false);
  const publicUrl = check('PUBLIC_URL', isOrigin, 'Set the address of the app, such as https://map.example.com, without a path.');
  const auth = {
    ACCESS_TEAM: check('ACCESS_TEAM', (value) => /^https:\/\/[a-z0-9][a-z0-9-]*\.cloudflareaccess\.com$/.test(value), 'Set the address of your team, such as https://example.cloudflareaccess.com, without a path.'),
    ACCESS_AUD: check('ACCESS_AUD', (value) => /^[0-9a-f]{64}$/.test(value), 'Set the Application Audience (AUD) tag of the Access application. It has 64 characters.'),
    MAIN_IDP_ID: check('MAIN_IDP_ID', isId, 'Set the ID that Cloudflare gave your identity provider.'),
    ADMIN_GROUP_ID: check('ADMIN_GROUP_ID', isId, 'Set the ID of the group that the administrators are in, from your identity provider.'),
    ADMIN_EMAIL: check('ADMIN_EMAIL', each(isEmail), 'Set the email address of the administrator, or several with commas between them.'),
    BACKUP_IDP_ID: check('BACKUP_IDP_ID', isId, 'Set the ID of the second identity provider, or leave it out.', false),
    BACKUP_ADMIN_EMAIL: check('BACKUP_ADMIN_EMAIL', each(isEmail), EMAILS, false),
    INCIDENT_GROUP_ID: check('INCIDENT_GROUP_ID', isId, GROUP, false),
    READER_GROUP_ID: check('READER_GROUP_ID', isId, GROUP, false),
    LIMITED_GROUP_ID: check('LIMITED_GROUP_ID', isId, GROUP, false),
    INCIDENT_EMAILS: check('INCIDENT_EMAILS', each(isEmail), EMAILS, false),
    READER_EMAILS: check('READER_EMAILS', each(isEmail), EMAILS, false),
    LIMITED_EMAILS: check('LIMITED_EMAILS', each(isEmail), EMAILS, false),
    EMAIL_IDP_ID: check('EMAIL_IDP_ID', each(isId), 'Set the ID that Cloudflare gave an identity provider, or several with commas between them.', false),
    AGENT_TOKEN_ID: check('AGENT_TOKEN_ID', (value) => /^[\w-]+\.access$/.test(value), 'Set the client ID of the service token. It ends in .access.', false),
  };
  // Not a setting of the app, but of Node: everything that says who someone is comes over this connection.
  if (env.NODE_TLS_REJECT_UNAUTHORIZED === '0') problems.push('NODE_TLS_REJECT_UNAUTHORIZED: Remove it. Anyone could then pretend to be Cloudflare. If your network has its own certificate, name its file in NODE_EXTRA_CA_CERTS.');
  if (!auth.BACKUP_IDP_ID !== !auth.BACKUP_ADMIN_EMAIL) problems.push('BACKUP_IDP_ID, BACKUP_ADMIN_EMAIL: Set both or neither.');
  if (auth.BACKUP_IDP_ID && auth.BACKUP_IDP_ID === auth.MAIN_IDP_ID) problems.push('BACKUP_IDP_ID: Set another identity provider than MAIN_IDP_ID.');
  if (!auth.EMAIL_IDP_ID !== !(auth.INCIDENT_EMAILS || auth.READER_EMAILS || auth.LIMITED_EMAILS)) problems.push('EMAIL_IDP_ID: Set it together with INCIDENT_EMAILS, READER_EMAILS or LIMITED_EMAILS. It says which identity providers those people sign in with.');
  const settings = {
    auth, publicUrl,
    dataFolder: check('DATA_DIR', (value) => value.startsWith('/'), 'Set the full path of the folder for the database.'),
    host: read('HOST') ?? '127.0.0.1',
    port: count('PORT', 8787, 1, 65535),
    identitySeconds: count('IDENTITY_CACHE_SECONDS', 60, 0, 300),
    keepCopies: count('KEEP_COPIES', 14, 1, 400),
  };
  if (problems.length) throw new Error(`The app can't start with these settings:\n${problems.map((problem) => `- ${problem}`).join('\n')}`);
  return settings;
}

function isOrigin(value: string): boolean {
  const url = URL.parse(value);
  return url?.protocol === 'https:' && url.origin === value;
}
