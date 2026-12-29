# Security

ReachMap holds no password, key or token, but it says which vendors reach which data and how. Treat all of it as confidential.

This file describes the code. Each claim names the file it comes from, and [What only a release can confirm](#what-only-a-release-can-confirm) lists what the code alone can't prove.

## Report a security problem in ReachMap

If you find a flaw in the code that could let someone in, or show them what they shouldn't see, report it privately on GitHub:

1. On the page of this repository, open the **Security and quality** tab.
2. Select **Report a vulnerability**.
3. Say what is wrong, which version or commit you used, and how to repeat it. Then select **Submit report**.

Don't open a public issue or pull request for it. Use the demo data to show the problem, and leave out real vendors, clients, addresses and tokens.

If the problem is in your own copy, such as a lost token, see [If something is wrong now](#if-something-is-wrong-now).

## If something is wrong now

### Remove someone's access at once

1. Remove the person from every group that gives a role, at your identity provider. If a setting such as `READER_EMAILS` lists their email address, remove it there and deploy. This stops new sign-ins.
2. In Cloudflare Zero Trust, revoke the person's session. **Without this step, the person can stay signed in until the session ends**, because Access might not look at the group again before that.

If you can't do either, see "Close the app to everyone".

A change of role works the same way: **a person keeps the old role until they sign in again**, so revoke their session. A changed list of email addresses applies from the next request.

An administrator needs both the group in `ADMIN_GROUP_ID` and an email address in `ADMIN_EMAIL`. Without either setting, the app refuses every request. [Roles](#roles) has the other settings.

The backup sign-in accepts each email address in `BACKUP_ADMIN_EMAIL`, as an administrator. Put commas between several.

To remove the backup sign-in, clear the setting `BACKUP_ADMIN_EMAIL` and deploy. The app keeps no list of its own, so a changed setting applies from the next request (`src/server/auth.ts`).

### Close the app to everyone

Clear the setting `ACCESS_AUD` and deploy, or remove the Worker's address. Without `ACCESS_AUD`, the app refuses every request (`src/server/auth.ts`, `test/auth.test.ts`).

### The agent's token might be compromised

Someone with the token can read everything, password manager details included, make full backups, and add, change and archive records. They can't read a secret value, because the map has none, and they can't delete a record or its history.

1. In Cloudflare Zero Trust, delete the service token. To stop it in the app too, clear `AGENT_TOKEN_ID` and deploy.
2. Find the time of the first use that wasn't yours. Look at what the token read, and compare the times with your own use of `vmap`. Put a time from before the incident in place of `2026-01-02`, here and in the queries below:

   ```sh
   pnpm wrangler d1 execute DB --local --command "SELECT at, action, entity, entity_id FROM access_event WHERE actor = 'agent' AND at >= '2026-01-02' ORDER BY id"
   ```

   This is the local form. For a deployed database, use `--remote` with your release config in place of `--local`. Times are in UTC.
3. Look at what the token wrote. Run the same command with each of these queries. The first shows changes to records, the second shows readings from sources, and the third shows counts:

   ```sql
   SELECT at, entity, entity_id, version, action, reason FROM change_set WHERE kind = 'agent' AND at >= '2026-01-02' ORDER BY at
   ```

   ```sql
   SELECT recorded_at, entity, entity_id, field, source, value, observed_at FROM observation WHERE actor = 'agent' AND recorded_at >= '2026-01-02' ORDER BY id
   ```

   ```sql
   SELECT recorded_at, data_item_id, count, counted_on, source, kind FROM data_count WHERE actor = 'agent' AND kind <> 'person' AND recorded_at >= '2026-01-02' ORDER BY id
   ```

4. Undo wrong changes in the app. The history of each record has the old values, except the sensitive ones.
5. Create a new token, and set `AGENT_TOKEN_ID` to its client ID, which ends in `.access`.
6. With the new token, replace each wrong reading and count. **Until you do, the app shows them beside the records, and a person can take over a wrong reading with "Use this value".** You can't edit or remove either.
   - For a reading, run `vmap observe` with the right value, the same record, field and `source`, and a later `observedAt`. If the record is right and nothing else is known, send the recorded value: the app then no longer says that a source disagrees.
   - For a count, run `vmap count` with the right number, the same kind of data and source, and the same or a later date. If `kind` was `source`, add `--automatic`.

Ordinary reads, such as a lookup, aren't recorded. Assume that the token was used to read the whole map.

### The app or its database might be compromised

1. Close the app to everyone.
2. Assume that someone has the whole map, with the location and the title of each credential. The secrets themselves are in your password manager. Check the activity there, and rotate the credentials with the most access first.
3. Before you restore anything, save the logs to a file outside this folder. Time Travel replaces them with their older state, and no backup has `access_event`:

   ```sh
   pnpm wrangler d1 execute DB --local --json --command "SELECT * FROM access_event; SELECT * FROM change_set; SELECT * FROM change_field; SELECT * FROM observation; SELECT * FROM data_count" > ../incident-logs.json
   ```

   Check that the file has all five results. Treat it as confidential.
4. Read the logs as described above, without the condition on `actor` or `kind`. Someone who could write to the database directly could also have changed those tables: the triggers that protect them can be removed.
5. If records were changed, restore. D1 Time Travel goes back 30 days on the paid Workers plan and 7 on the free one. For an older state, use a full backup from before the incident, as [README.md](README.md#restore-a-backup) describes.
6. Deploy again from a commit that you trust, with new settings for whatever leaked.

## What is stored

- Vendors, contracts, systems, connections, kinds of data and how many there are of each (`migrations`).
- For each credential, a title, a link to the item in a password manager, a 1Password secret reference, its purpose and when it was last rotated. These are pointers: the password manager still decides who can open the item. See [Links to a password manager](#links-to-a-password-manager).
- The history of every change, what sources reported, and the log of who read what.

**Secret values are never meant to be stored.** Each text field, reason and source name refuses what looks like a password, key or token, and share links of a form that the app knows. The patterns are in `src/shared/secrets.ts`, `src/shared/links.ts` and `src/shared/vault-links.ts`, and `test/model.test.ts` and `test/vault-links.test.ts` cover them. They can't recognize every secret: see [Known limits](#known-limits).

The app stores whether we use a vendor, whether we sell it to clients and whether clients use it, with a note on what shows each. It has no field for which clients those are, and the form asks people not to name them. It can't recognize the name of a client in a note.

## Who can see what

Cloudflare Access decides first who gets to the app. The app then checks the identity again on every request, also for its files, so that a mistake in the Access policy doesn't open it (`src/server/auth.ts`, `test/auth.test.ts`). There are four ways in:

| Way in | Who | Can do |
| --- | --- | --- |
| Main sign-in | People in a group at one identity provider. The app compares the group's and the provider's IDs. An administrator also needs a listed email address | What the role allows |
| By email address | The addresses that a setting lists for a role, through the identity providers in `EMAIL_IDP_ID` | What the role allows. The role can't be administrator |
| Backup sign-in | The email addresses in one setting, at one other identity provider, for when the main one is down | Everything that an administrator can do |
| Service token | The agent, through `vmap` | Everything but make an export |

Everyone else gets the same answer, whatever the reason.

### Roles

| | Limited read-only | Read-only | Incident response | Administrator |
| --- | --- | --- | --- | --- |
| Map and records | Yes | Yes | Yes | Yes |
| Breach lookup, Top vendors and Clients' data | No | Yes | Yes | Yes |
| History | No | Yes | Yes | Yes |
| Findings, flags and priorities | No | No | Yes | Yes |
| Password manager details | No | No | Yes | Yes |
| Exports | No | No | Yes | Yes |
| Changes, "To fill in" and backups | No | No | No | Yes |
| Setting for a group at the main provider | `LIMITED_GROUP_ID` | `READER_GROUP_ID` | `INCIDENT_GROUP_ID` | `ADMIN_GROUP_ID` and `ADMIN_EMAIL` |
| Setting for email addresses | `LIMITED_EMAILS` | `READER_EMAILS` | `INCIDENT_EMAILS` | `BACKUP_ADMIN_EMAIL` |

- **Someone with several roles gets the highest one.**
- **The app goes by email address and never by name,** because people can often change their name, and two people can share one.
- **An email address is only as good as the provider that vouches for it.** List a provider in `EMAIL_IDP_ID` only if it checks that a person owns the address. If you list several, each of them can vouch for every listed address.
- **The Access policy must let these people in too.** The app can only refuse more than Access does.
- The server checks the role before a route runs, from one table that the pages use as well (`src/shared/roles.ts`, `test/roles.test.ts`). `/api/me` says which role someone has.
- For a role without findings, the server leaves out those three fields everywhere, and also each change in a history that was only about them. It hides the reason of a change that was also about them (`src/server/read.ts`).

A change must also come from the app's own pages, so that another website can't use someone's sign-in. The agent's token has no such check, because no website has it (`src/server/handle.ts`, `test/worker.test.ts`).

### On a server of your own

A container has no `ctx.access`, so the app does that check itself (`src/hosts/node/access.ts`, `test/node/access.test.ts`):

1. It reads the signed token in the header `Cf-Access-Jwt-Assertion`, and checks its signature, app, team and times. It ignores every other header that names a person, and the cookie.
2. For a person, it asks Cloudflare at `/cdn-cgi/access/get-identity` who that is now. The answer must be about the person in the token. It is used for 60 seconds, or what `IDENTITY_CACHE_SECONDS` says.
3. It applies the same rules as on Cloudflare, in `src/server/auth.ts`.

If anything is missing or wrong, or if Cloudflare doesn't answer within 3 seconds, the app refuses. **No setting turns the sign-in off.** The app doesn't start if a setting is missing or wrong, or if Node is told not to check certificates (`src/hosts/node/settings.ts`, `test/node/settings.test.ts`). `/health` is the only address that answers without a sign-in. It says "ok" and nothing else.

SQLite doesn't encrypt its file. The app makes the file and its daily copies readable by its own user only, and [docs/docker.md](docs/docker.md) says to put them on an encrypted disk. The copies have everything, `access_event` and password manager details included.

## Links to a password manager

The link of a credential can lead to any password manager, also on a server of your own. If a product has no link to an item, leave it empty: the title is what people search for.

| Link | What the app does |
| --- | --- |
| A private link of 1Password | Accepts it. Any other address at 1Password is refused |
| A share link of a form that is in `src/shared/vault-links.ts`, or of 1Password | Refuses it, in every field |
| An address with a part that says "share", "send" or the like | Refuses it as the link of a credential |
| An address with a user name or password in it, or with what looks like a password, key or token | Refuses it, in every field |
| Any other `https` address | Accepts it. The form warns that the link must not open for just anyone, because the app can't check that |

The page shows which site a link opens. A secret reference (`op://`) is for 1Password only. The rules are in `src/shared/links.ts` and `src/shared/vault-links.ts`, and `test/vault-links.test.ts` covers them.

A field that everyone can read refuses links to items of the products in `src/shared/vault-links.ts`, and exports and default backups leave those out of any text.

## How password manager details are protected

- `CLASSES` in `src/shared/model.ts` marks each column as ordinary or sensitive. Every credential's title, link, reference, purpose and rotation date is sensitive, and so is a connection's credential location. A new column is returned by no route until someone classes it.
- Only `POST /api/sensitive` and a full backup return sensitive values. The app writes down who asks before it reads them. If it can't, or if that takes over 2 seconds, it returns nothing (`src/server/read.ts`, `src/server/backup.ts`, `test/read.test.ts`, `test/backup.test.ts`).
- The page shows them only after someone asks. It hides them after 5 minutes, after 1 minute in a tab that nobody looks at, and when the person leaves the page (`src/web/components/SensitiveDetails.tsx`).
- History says that a sensitive value changed, and never which value it had (`test/write.test.ts`). The full values are in the database and in a full backup.
- If someone sends a sensitive value that equals the stored one, that is recorded like a read, because the answer confirms a guess (`test/write.test.ts`).

## What the app records

| Record | Contents |
| --- | --- |
| `access_event` | Each view of password manager details, each correct guess at one, each backup and each export: when, who, and through which sign-in. Also the use of the backup sign-in, at most once an hour for each person. |
| `change_set`, `change_field` | Each change: when, who, why, and the old and new values. |
| `data_count`, `observation` | Each count, and each reading from a source: when, and who sent it. |

**The app keeps all of these without a time limit.** No route deletes or changes them, and triggers in the database refuse it (`migrations/0001_init.sql`, `test/schema.test.ts`). Records are archived, never deleted. So text that someone typed by mistake stays in the history and in later backups, even after it is corrected.

The app does not record ordinary reads: opening a record, the map, a lookup or a history.

## What is kept out of where

| Place | What is kept out | Where to check |
| --- | --- | --- |
| Logs | Everything but the route's pattern, the method, the status, a request ID and the class of an error | `src/server/handle.ts`, `test/worker.test.ts` |
| Cloudflare's own request logs | They are off, because they would have the address of each record | `wrangler.jsonc`, `test/tools/config.test.ts` |
| Addresses | Search texts and IDs of credentials. The address of a page does have the ID of its vendor, system or connection | `src/server/read.ts`, `e2e/behavior.spec.ts` |
| History pages | Sensitive values | `test/write.test.ts` |
| Exports | Sensitive columns, archived records (except the names that current records refer to), and password manager links and references in any text, except those in [Known limits](#known-limits). Findings are in a workbook only if someone selects them | `src/server/export.ts`, `test/export.test.ts` |
| Default backups | Sensitive columns, and password manager links and references in any text, except those in [Known limits](#known-limits) | `src/server/backup.ts`, `test/backup.test.ts` |
| Every backup | `access_event` | `src/shared/inventory.ts` |
| The browser | Everything: no cookie of the app's own, no storage, no cache. Pages load nothing from other sites | `src/server/refusal.ts`, `e2e/test.ts` |

## Routes

The app refuses everyone without a rule before it looks at the address, and `test/worker.test.ts` checks that for each route in this table. `test/roles.test.ts` checks each route with each role. "Admin" means an administrator, also through the backup sign-in. "Incident" and "reader" include the roles above them, and "everyone" is all roles and the agent.

| Route | Who | What it records | Test of another refusal |
| --- | --- | --- | --- |
| `GET /api/me` | Everyone | Nothing | Another method: `test/worker.test.ts` |
| `GET /api/map` | Everyone | Nothing | Another method: `test/read.test.ts` |
| `GET /api/archived` | Everyone | Nothing | Another method: `test/read.test.ts` |
| `GET /api/record/:entity/:id` | Everyone | Nothing | Unknown record, or a credential: `test/read.test.ts` |
| `POST /api/lookup` | Reader, agent | Nothing | Another method: `test/read.test.ts`. Text that is too large: `test/write.test.ts` |
| `GET /api/history/:entity/:id` | Reader, agent | Nothing | Unknown record: `test/read.test.ts` |
| `POST /api/sensitive` | Incident, agent | `access_event`, before it reads | Another website, or the event can't be recorded: `test/read.test.ts` |
| `POST /api/changes` | Admin, agent. The agent must give a reason | `change_set` and `change_field`; `access_event` for a correct guess | Another website, an old version, a bad value: `test/write.test.ts` |
| `POST /api/counts` | Admin, agent | `data_count` | Another website, an archived kind of data: `test/write.test.ts` |
| `POST /api/observations` | Agent | `observation` | A person, a sensitive field, a field that doesn't exist: `test/write.test.ts` |
| `POST /api/backup` | Admin, agent | `access_event`, before it reads | Another website, not JSON: `test/backup.test.ts` |
| `POST /api/export` | Incident | `access_event`, before it reads | The agent, another website: `test/export.test.ts` |
| `POST /api/export/flowchart` | Incident | `access_event`, before it reads | The agent, another website: `test/export.test.ts` |

Every other address outside `/api` returns the web app's files, to people and the agent only.

## Known limits

- **Free text holds what someone types.** The checks find common kinds of keys, any unbroken run of 40 or more letters, digits, `/` and `+`, and an address with a user name and password, such as `https://alex:pw@host` or `postgres://alex:pw@host`. A short password written in another way is accepted and stays in the history. In an address, the checks can't tell these from ordinary text:
  - sign-in details without `://`, as in `alex:pw@host` or `sip:alex:pw@host`;
  - a password with a space in it, as in `https://alex:my pw@host`;
  - a password that starts like a port, as in `https://alex:12?w@host`;
  - a user name with `/`, `?` or `#` in it, as in `smtp://alex/b:pw@host`;
  - a password that starts with a slash, if what is before it looks like a drive or a second address, as in `file://a:/pw@host`, `https://alex,b:/pw@host` or `https://https://pw@host`.
- **Some rare ways to write sign-in details get through the checks of an address or a contact.** The second and the last two also get through the check of other text:
  - `sip:secret@host`;
  - a password that starts like a port, as in `https://alex:123/w@host`;
  - a password with `&` in a query, as in `?u=alex:p&w@host`;
  - in a contact, a password with a slash and no `https://`, as in `alex:p/w@host`;
  - what looks like the address of a Teams chat, as in `https://a.example.com/19:pw@thread.example.com`;
  - a look-alike of `@` that is written as percent codes;
  - anything behind more than two layers of percent codes, outside an address in an address.
- **The same checks refuse a few harmless addresses.** That is on purpose, because the app can't tell them from a secret. An address is refused if its path or query has an unbroken run of 40 letters and digits, such as the ID of a commit, or text such as `User:Alex@Example` after the site name.
- **A password manager link of a form that the app doesn't know stays in text.** This can happen when the product runs on a server of your own. Put such a link in the credential's own field, which is never in an export or a default backup.
- **A share link of a form that the app doesn't know is accepted as the link of a credential.** Try the link in a private window: it must ask you to sign in.
- **A password manager link or reference that is broken over two lines** may keep its second part in an export or a default backup. One that is behind more than two layers of percent codes stays as it is.
- **The limited role hides the breach lookup, not the facts that it uses.** Someone with the map and the records can work out by hand what a vendor reaches.
- **A role without findings still sees text that repeats one,** such as in the notes, the steps to turn a connection off, or the reason for a change that set no finding.
- **A person who is removed from a group, or gets a lower role, can keep the old one** until their session ends. See [Remove someone's access at once](#remove-someones-access-at-once).
- **An exported or backed-up file is outside the app's control.** The app records that it was made, not where it went.
- **Making a workbook needs more processor time than the free Workers plan allows.** It took 80 to 360 ms in a test. [README.md](README.md#to-run-it-on-cloudflare) has the plan that you need.
- **The local server signs in everyone who can reach it.** It listens on this machine only. Its check against other websites can be fooled by someone who clicks past the certificate warning (`src/hosts/cloudflare/dev.ts`). The release doesn't contain it.
- The app waits at most 2 seconds to record an access event. On an overloaded server, password manager details, backups and exports are then refused until it recovers. The log can then have an event for a request that was refused.

## What only a release can confirm

- **The identities that Access sends for people.** If they differ from what `src/server/auth.ts` expects, the app refuses the sign-in.
- **Real refusals by Access**: a private window gets the sign-in page, and the app refuses someone outside the group, someone else in the group, the backup email address through another provider, and a service token that was turned off.
- **Logs in Cloudflare** have no address, title, reference or search text.
- **D1's error texts in production.** The app tells an edit conflict from another error by the text of a trigger in the database. If D1 changes that text, a conflict becomes a general error, and nothing is saved.
- **Each role with a real person.** The tests use made-up identities.
- **Limits of the plan**: the workbook and a full backup finish with the real amount of data.

Confirmed on a deployed app:

- Before Access is set up, every address answers 403. Afterwards, every address sends a visitor without a sign-in to the sign-in page. The `workers.dev` address answers 404, and there are no preview addresses.
- A service token with a wrong secret gets the sign-in page. The right one gets in as the agent.
- The container works behind a real Access application and tunnel, with a person and with a service token. [docs/docker.md](docs/docker.md) says what was tested.
- For a service token, Access gives the Worker no identity, only a signed token in a header. The app checks its signature, app, team, end time and client ID (`src/server/assertion.ts`, `test/assertion.test.ts`). When a caller sends that header, Access replaces it.

## Results of the checks

For version 0.1.0:

| Check | Result |
| --- | --- |
| `pnpm typecheck`, `pnpm build` | No errors |
| `pnpm test` | 6,645 passed, in parts. The tests of the server run on both hosts |
| `pnpm e2e` | 319 passed, 25 skipped |
| `pnpm audit --prod` | No known vulnerabilities, and none in the development packages either |
| `node tools/test-image.ts` | All 30 checks passed on the built image, with Podman and the demo's data |
| `pnpm wrangler deploy --dry-run` | 574 KiB compressed, under the limit of 3 MB. The only binding is the database. The output has no static assets, no test data and no local-only code |
| A backup with password manager details, restored into an empty database and backed up again | The two files are identical |
| `POST /api/sensitive` on an overloaded machine | Load alone makes it refuse. With 60 requests at once it was slow, but answered all of them. With 150 at once it refused 90 of 300, because the event took over 2 seconds to record. Every request ended, and the time went back to 15 ms afterwards |

The browser tests skip some cases on purpose, such as those for a phone on a desktop. They also skip opening the workbook in LibreOffice if it isn't available, as for this version. Nobody has opened a workbook in Excel or printed the flowchart on paper yet.
