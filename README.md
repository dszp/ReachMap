# ReachMap MSP Data Flow Security Tracker

ReachMap shows what each cloud vendor of a small IT company can reach, and how to cut it off. Use it in a security incident to look up a vendor, and between incidents to find connections that nobody uses.

It holds vendors, contracts, systems, the connections between them, the kinds of data they hold, and pointers to items in your password manager. It never holds a password, key or token. It doesn't watch vendors, send alerts or change anything at a vendor: a person turns a connection off by following the steps that the map records.

**[See it in pictures](docs/screenshots.md)**: a walk through the app, from a vendor's breach to the copies that you print. [Start the demo](#start-the-demo) to try it yourself.

**[Build your map](docs/build-your-map.md)** says how to find your vendors and what connects them over time, and how to review the map regularly. You can do it alone or with an AI agent that asks the questions. Agents follow [docs/guide-a-person.md](docs/guide-a-person.md).

People can have one of [four roles](#let-other-people-in), from a limited view of the map to everything.

[What a release needs](#what-a-release-needs) lists the steps to deploy the app. [SECURITY.md](SECURITY.md) says what is stored, who can see it and what to do if something goes wrong.

![The top vendors of a fictional company](docs/screenshots/top-vendors-desktop.png)

The picture is from the demo. Its company is fictional, and its connections, access levels and ratings are made up. They are not statements about the companies named.

## What it consists of

- A Cloudflare Worker with a D1 database. The server code is in `src/server/`, and the few parts that only Cloudflare has are in `src/hosts/cloudflare/`. The web app, in `src/web/`, is built into the Worker, so Cloudflare Access protects its files too.
- `vmap`, a command-line tool for an agent or a script, in `cli/`.
- `tools/import.ts`, which turns an inventory or a backup into SQL.

The Worker and the database are called `vendor-map` in `wrangler.jsonc`, from before the app was named ReachMap. Don't change those names for an app that is already deployed: Cloudflare would make a new Worker, and the app would lose its database.

## What you need

- Node.js 24. It runs the TypeScript files directly. The commands in this file were run with 24.24.0.
- pnpm 11.
- For the browser tests: Chromium, which `pnpm exec playwright install chromium` downloads.

You don't need a Cloudflare account to run the app on your machine.

### To run it on Cloudflare

You need the **Workers Paid plan**, from $5 a month. The free plan allows 10 ms of processor time for each request. That isn't enough for the Excel export, and it can be too little for the map.

The plan covers your whole Cloudflare account and raises the limits for all its Workers, not only for this app. If you already have it, you don't need a second subscription. Use above what the plan includes costs extra. Cloudflare sets the prices and limits and can change them: see its current [pricing](https://developers.cloudflare.com/workers/platform/pricing/) and [limits](https://developers.cloudflare.com/workers/platform/limits/).

You don't need this plan for the demo, or to run ReachMap [with Docker](docs/docker.md).

## Start the demo

The demo runs on your machine, with a fictional company in a temporary database. You don't need an account anywhere.

```sh
pnpm install
pnpm demo
```

Then open <https://localhost:8787>. Your browser warns about the certificate, because the server makes its own. The server signs in everyone who can reach it, and accepts connections from this machine only.

You can change anything in the demo. To stop it, press Ctrl+C: the data is then deleted. To keep the data, name a new folder with `pnpm demo --persist-to FOLDER`, and open it again with `pnpm dev --persist-to FOLDER`. The demo refuses a folder that isn't empty, and it can't reach a database at Cloudflare.

### Change the demo

All of the demo data is in `demo/demo.json`. It uses the names of the columns and leaves out what is empty. The app checks it as it checks a backup.

- Invent everything. Use `example.com` for addresses, and never copy a real record.
- `pnpm test` fails if the demo doesn't load, or if a page, column or choice of the app has nothing in the demo. When you add one of those, add it to `demo/demo.json`, and a new page also to `demo/pages.ts`.
- `pnpm screenshots` starts a fresh demo and takes every picture in `docs/screenshots/` again, for a phone and a computer. The dates and the order are fixed, so on the same machine a page that didn't change gives the same picture. Another machine can have other fonts.

## Set up and run the app locally

These steps give you a running app with one made-up vendor.

1. Install the packages and create the local database:

   ```sh
   pnpm install
   pnpm wrangler d1 migrations apply DB --local
   ```

2. Save this example as `inventory.json`. Git ignores files with that word in the name.

   ```json
   {
     "meta": { "collected": "2026-01-02" },
     "systems": { "Help Desk": "example-desk", "Files": "none" },
     "vendors": [
       {
         "id": "example-desk", "name": "Example Desk", "category": "Tickets",
         "connections_seen": 1, "status": "In use", "payment_evidence": "unknown",
         "owner": "Alex Example", "last_reviewed": "unknown",
         "contract": { "term": "Monthly", "renewal_date": "unknown", "notice_period": "unknown", "cost": "unknown", "document_link": "unknown" },
         "due_diligence": { "record_link": "unknown", "review_date": "unknown" },
         "notes": "Made-up example"
       }
     ],
     "connections": [
       {
         "id": "desk-files", "vendor": "example-desk", "name": "Ticket attachments",
         "from": "Help Desk", "to": "Files", "direction": "one-way",
         "data_types": ["tickets", "files"], "access_level": "write", "access_detail": "unknown",
         "sign_in": "OAuth", "credential_location": "unknown",
         "turn_off": "In Files, remove the app Example Desk.",
         "owner": "Alex Example", "status": "enabled",
         "last_used": "2026-01-01", "last_used_evidence": "Sign-in log", "last_reviewed": "unknown",
         "source": "Admin page", "confidence": "high", "flags": [], "finding": "", "priority": 0
       }
     ]
   }
   ```

3. Import it:

   ```sh
   node tools/import.ts --org example-org="Example Org" < inventory.json > import.sql
   pnpm wrangler d1 execute DB --local --file import.sql
   ```

4. Start the app, then open <https://localhost:8787>. Your browser warns about the certificate, because the server makes its own.

   ```sh
   pnpm dev
   ```

**The local server signs in everyone who can reach it.** It accepts connections from this machine only. Keep it that way, and stop it with Ctrl+C when you're done.

To start again with an empty database, stop the server and delete the folder `.wrangler/state`.

## Import an inventory

An import fills an empty database. The app can't add an organization, so an import has to come first.

- The inventory needs every field that the example has. Write `"unknown"` for what you don't know. A vendor or a connection can also have `credentials`, a list of pointers to items in a password manager; `test/fixture.ts` has an example.
- A vendor can have a `relationship`, which says what the vendor is to you. Each `value` is `"yes"`, `"no"` or `"unknown"`, and `evidence` says what shows it, with the date. Never write the name of a client there. If a vendor has a `relationship`, it needs all three parts. A vendor without one is imported as not known.

  ```json
  "relationship": {
    "internal": { "value": "yes", "evidence": "Invoice of 2026-01-15" },
    "sold_to_clients": { "value": "no", "evidence": "Not in the price list of 2026-02-01" },
    "clients_use": { "value": "unknown", "evidence": "unknown" }
  }
  ```

  From these answers, the app works out one of six groups, and shows what you use or sell first: internal and sold to clients, internal, sold to clients, not known yet, not in use, and clients only.
- A vendor can also have `connected`, `holds_data` and `can_access`, and a contract can have `has_contract`, each with a `value` and its `evidence`. `can_access` is `"change"`, `"read"`, `"no"` or `"unknown"`. `if_down` has `what_stops` too, and its `value` is `"stops"`, `"slows"`, `"nothing"` or `"unknown"`. `top_call` has a `value`, which is `"points"`, `"top"` or `"out"`, and a `reason`. `none_found` says what shows that a vendor has no status page, security page, security contact or support contact.
- A connection can have `access_by`, which says which end has the access: `"from"`, `"to"`, `"both"` or `"unknown"`.
- **`"no"` and `"nothing"` always need evidence**: who or what said so, and the date. What you leave out is imported as unknown.
- `--org ID=NAME` names your organization. Repeat it for others. The inventory belongs to the first one.
- If something in the file is wrong, the tool lists every problem and writes no SQL. It doesn't repeat values, because one could be a secret.
- If the database already has records, the second command fails with `NOT NULL constraint failed: org.id` and changes nothing.

The inventory and the SQL file can hold password manager links. Delete both files when the import has worked.

## What the app says about data and access

The app keeps three facts apart for every vendor and system. One doesn't prove another: a permission isn't proof of use, and access isn't proof that a copy is kept.

| Fact | Yes comes from |
| --- | --- |
| Connected to | A connection, or a recorded answer. Sign-in only is shown as such. |
| Holds data | A kind of data that is recorded as held there, or a recorded answer |
| Can access data | The access level of a connection, at the end that has the access, or a recorded answer. Reading and changing are separate. |

Each fact is yes, no or not confirmed. The app never works out a no: someone has to record it, with evidence. The same holds for the relationship, a contract, and a vendor's status page and contacts.

**Legend** above every chart explains each icon, line and edge. Its words are in `src/shared/legend.ts`, and the chart's own code draws its samples. A test fails if a chart draws something that has no entry.

### Respond to a breach

Search for the vendor or system in **Breach lookup**. The result has four parts, with one item per row:

1. **Treat this data as exposed**: what it holds, what is sent to it, and what it can reach in other places.
2. **See what it connects to**: a flowchart of all its direct connections, including those that are disabled or only sign people in. If several records match, select **Show the flowchart** for the one you mean.
3. **Turn off its connections**: the most powerful first, each with its recorded steps. If no steps are recorded, the card says so.
4. **Check the possible next places**: what someone could reach one step further. These are marked "Possible, not proven", because a permission doesn't show that anyone used it. The app looks further only from places that the vendor may change, or where its rights are not confirmed. Where it stops, the card says why. That doesn't mean that the place is safe.

**I turned it off** is a mark for you alone. It is gone when you reload or close the page. To record that a connection is off, open it and change its status.

### See the top vendors

**Top vendors** lists the 10 or 25 most critical vendors, one per row. A line beside the list joins two vendors that are directly connected. Select a vendor to see what gives its points, who can do what, and who uses the same systems.

Each vendor gets up to 3 points for each of four facts, so 12 at most:

| Fact | 3 points | 2 points | 1 point |
| --- | --- | --- | --- |
| The most sensitive data it holds | Restricted | Confidential | Internal |
| The most it can do elsewhere | Full or admin | Can change data | Can read data |
| How many vendors have access to it | 10 or more | 3 to 9 | 1 or 2 |
| Who is affected | We use it, and clients have it from us or on their own | Only clients | Only us |

- **Same points**: a vendor that holds client data comes first, then the one that more vendors have access to, then by name.
- **Not confirmed**: only confirmed facts give points. The row also shows what the total could be. If a source reports more than is recorded, that counts only there. The number of vendors that have access is that of the recorded connections. If a vendor has none, its points for this fact could be 3, until someone records that nothing connects to it.
- **Could belong here**: what you use or sell, and what could pass the last place if everything that isn't confirmed turned out to be the worst case. The closest to the top come first.
- **Your call**: let the points decide, always at the top, or keep out of the list. The last two need a reason. The choice is saved on the vendor, so its history has who made it and when. The points never change.

To put a vendor at the top that isn't on the page, open the vendor, select **Edit** and change **Place in Top vendors**.

### See who has our clients’ data

**Clients’ data** counts the vendors that keep or can reach data of your clients. There is a card for what you use and sell, what only you use, what you only sell, what only clients use, and what isn't known yet. Every vendor that isn't marked as not in use is in one row, the first that fits:

| Row | What is recorded |
| --- | --- |
| Keeps a copy, and can change it elsewhere | It keeps data that is recorded as your clients', or as both yours and theirs, and can change such data in another place |
| Keeps a copy | It keeps such data |
| Can change it elsewhere | It can change data in a place that has clients' data. No copy of its own is confirmed |
| Can read it elsewhere | The same, but it can only read |
| Not confirmed | Nobody has confirmed whether it keeps or can reach clients' data, or whose the data is |
| Keeps only our own data | All that it keeps is recorded as yours, and it has no access to clients' data elsewhere |
| Recorded as no | Someone recorded that it keeps nothing, and it has no access to clients' data elsewhere |

- **Access**: a connection gives access to a system, not to a kind of data. So it counts only if clients' data is recorded at that system or vendor. If nobody has confirmed that, the access isn't confirmed either.
- **Other sources**: if a source reports more than the recorded answer, the "no" becomes "Not confirmed".
- **List of vendors**: select a row. The address then has the row, so you can share it and go back. Vendors with the most sensitive data come first. For what isn't confirmed, a link opens the questions about that vendor.
- **Filters**: choose a kind of data, a sensitivity, or both. A vendor with no recorded kind of data stays under **Not confirmed**. The app can't tell that two names mean the same kind of data.
- **Not in use**: these vendors are counted at the end of the page. If one still keeps or can reach clients' data, it is listed there with a warning. The filters don't change this part.

### Fill in what is unknown

**To fill in** asks an administrator about one unknown at a time. What you use or sell comes first, then what holds the most sensitive data or has the most access. Vendors that only clients use come last.

- An answer is saved when you select it, with your sign-in, the date and your note as evidence. The history of the record has it too.
- A suggestion comes from a source or from other records. It isn't saved until you select it.
- **Not sure yet** keeps the fact unknown and moves the question to the end. For a status page or a security contact it saves nothing, so the question comes back when you reload.
- For a vendor that you use or sell, it also asks what happens to your work if the vendor is down: work stops, some work stops or slows, or nothing stops. You can write what stops. This doesn't change the points in **Top vendors**.
- **Undo the last answer** restores what was there before. It works until you close or reload the app. After that, edit the record.

## Let other people in

At first, only the administrator can use the app. You can give other people one of three roles with fewer rights:

| Role | For | Can't see or do |
| --- | --- | --- |
| Limited read-only | Someone who needs to know which systems and vendors there are | Breach lookup, Top vendors, Clients' data, history, and everything in the next row |
| Read-only | Someone who follows an incident | Findings, flags and priorities, password manager details, exports, and everything in the next row |
| Incident response | Someone who cuts off a vendor | Change records, answer questions in **To fill in**, make backups |

The administrator can do all of it. Anyone else sees their role at the top of each page, and only the pages and buttons that they can use.

To give someone a role:

1. Choose how the app recognizes them. Someone can also be in both:
   - **By group**, for people at your main identity provider: put the ID of a group in `LIMITED_GROUP_ID`, `READER_GROUP_ID` or `INCIDENT_GROUP_ID`. Everyone in that group gets the role.
   - **By email address**, for people from outside, or for when your main identity provider is down: put the addresses in `LIMITED_EMAILS`, `READER_EMAILS` or `INCIDENT_EMAILS`, with commas between them. In `EMAIL_IDP_ID`, put the ID that Cloudflare gave the identity provider that they sign in with.
2. Add these settings to `vars` in `wrangler.real.jsonc`, next to the ones for the administrator, and deploy. On your own server, they go in `.env`.

   ```jsonc
   "READER_GROUP_ID": "00000000-0000-4000-8000-000000000001",
   "INCIDENT_EMAILS": "blair@partner.example.com, casey@partner.example.com",
   "EMAIL_IDP_ID": "00000000-0000-4000-8000-000000000002"
   ```

3. Let the same people in through the policy of the application in Cloudflare Access. Without that, they never reach the app.
4. Ask them to sign in, and to tell you which role the top of the page shows.

Someone with several roles gets the highest one. Names never count. A second administrator goes in `ADMIN_EMAIL`, and must be in the administrators' group too. An administrator who doesn't use the main identity provider goes in `BACKUP_ADMIN_EMAIL`.

To take a role away, also end the person's session: see [Remove someone's access at once](SECURITY.md#remove-someones-access-at-once). [Roles](SECURITY.md#roles) in SECURITY.md has the full table, and [Known limits](SECURITY.md#known-limits) says what a role can't hide.

## Use `vmap`

`vmap` reads and changes the map from a terminal. Start the server that signs you in as the agent, and leave it running. It uses the same database as `pnpm dev`.

```sh
pnpm dev:agent
```

In another terminal, find a vendor or system:

```console
$ node cli/vmap.ts find desk
vendor example-desk "Example Desk"
  relationship: Not known yet (internal: "unknown", soldToClients: "unknown", clientsUse: "unknown")
  system help-desk "Help Desk"
  vendor_use example-org:example-desk, status "In use"
  connection desk-files "Ticket attachments", access write, enabled
  website: (not recorded)
  …
```

Change a field, with a reason that the history keeps:

```console
$ node cli/vmap.ts set connection desk-files lastReviewed=2026-02-03 --reason "Yearly review"
set connection desk-files, version 1
  lastReviewed: (not recorded) -> "2026-02-03"
Saved. This is now version 2.
```

See who changed a record, and why:

```console
$ node cli/vmap.ts history connection desk-files
version 2, edit, 2026-12-25T15:02:30.109Z, "agent" (agent): "Yearly review"
  lastReviewed: (not recorded) -> "2026-02-03"
version 1, create, 2026-12-25T15:02:24.692Z, "import" (import)
```

`node cli/vmap.ts --help` lists the other commands, the settings and the exit codes. After a release, `VMAP_URL`, `VMAP_CLIENT_ID` and `VMAP_CLIENT_SECRET` in the environment tell `vmap` which address and Access service token to use.

## Back up

A backup is one JSON file that only you can read. The server records each one. There are two kinds:

```sh
node cli/vmap.ts backup --out my-backup.json
node cli/vmap.ts backup --out my-full-backup.json --with-credentials
```

| | Default backup | With `--with-credentials` |
| --- | --- | --- |
| Records, counts, history, readings from sources, imports | Yes | Yes |
| Password manager links and references | No, if the app recognizes them | Yes |
| Titles, purposes and rotation dates of credentials, and credential locations | No | Yes |
| The log of who read or exported what | No | No |

Only the backup with `--with-credentials` restores everything that you can edit. The default backup says in its `incomplete` field what is missing. Its notes and other text can still name a credential.

## Restore a backup

A restore needs an empty database. These steps restore into a new local one, in the folder `restored` next to the repository, so that you can check a backup without touching your data.

1. Turn the backup into SQL:

   ```sh
   node tools/import.ts < my-full-backup.json > restore.sql
   ```

   If the tool says that the backup has an older format, follow [the next section](#restore-a-backup-of-an-older-format) instead.

2. Create the database and load the SQL:

   ```sh
   pnpm wrangler d1 migrations apply DB --local --persist-to ../restored
   pnpm wrangler d1 execute DB --local --persist-to ../restored --file restore.sql
   ```

3. If you restored the database that people use, close or reload every open tab of the app. An old tab can hold newer versions of records than the database, and saving from it could replace newer data.

4. Delete `restore.sql`. It holds everything that the backup holds.

To check the result, start `node tools/dev-server.ts --agent --port 8799 --persist-to ../restored` and, in another terminal, make a backup of the same kind:

```sh
VMAP_URL=https://localhost:8799 node cli/vmap.ts backup --out restored-backup.json --with-credentials
cmp my-full-backup.json restored-backup.json
```

`cmp` prints nothing if the two files are identical, as they are after a full restore.

### Restore a backup of an older format

Every backup has a format number, which goes up when a table changes. Restore an older backup with the version of the app that made it, then bring the database up to date.

1. List the commits that changed the number, and note the newest commit that still has the number of your backup:

   ```sh
   git log --oneline -G'FORMAT = ' -- src/shared/inventory.ts
   ```

   The commit before the one that raised the number always works.

2. Check that commit out in a folder of its own, with its ID in place of `COMMIT`:

   ```sh
   git worktree add ../vendor-map-old COMMIT
   cd ../vendor-map-old
   pnpm install
   ```

3. In that folder, do steps 1 and 2 of [Restore a backup](#restore-a-backup), with the full path of the backup.

4. Go back to the current version and apply the newer migrations:

   ```sh
   cd -
   pnpm wrangler d1 migrations apply DB --local --persist-to ../restored
   git worktree remove --force ../vendor-map-old
   ```

## Export a copy to read

An export is for when you can't reach the app. Open **Export** in the web app. Only a person with the role Incident response or Administrator can export, and each export is recorded.

- **Download Excel workbook** saves all current vendors, systems, connections, contracts and kinds of data. Select **Include findings, flags and priorities** if you want those too.
- **Print flowchart** opens an overview of all systems and a chart for each system, with the steps to turn off its connections. Opening that page counts as an export, whether you print or not.

Neither has password manager details or archived records, but the name of an archived vendor or system appears where a current record still refers to it. The sheet **About** says how much was left out. An export can't be restored: use a backup for that.

## Test

```sh
pnpm typecheck
pnpm build
pnpm test
pnpm e2e
```

`pnpm test` runs the unit tests, and `pnpm e2e` runs the browser tests and opens every page of the demo. Run `pnpm e2e` with nothing else that is heavy: on a busy machine, the server can take more than 2 seconds to record who reads password manager details, and it then refuses, as it should.

If a line starts with `NOT CHECKED`, LibreOffice or `pdftotext` isn't available, and the test of how the workbook opens and prints was skipped.

### On GitHub

`.github/workflows/image.yml` runs for each pull request, once a month, and when you start it by hand. In a public repository, it also runs for each push to `main` and for each tag that starts with `v`. It runs `pnpm typecheck` and `pnpm test`, builds the container image, runs `tools/test-image.ts` on it with Docker, and scans it. The scan fails if the image has a serious security problem that a newer package fixes. It doesn't run the browser tests.

The workflow can also publish the image to GitHub's registry, but **publishing is off**. To turn it on when the repository is public:

1. In the repository's settings, add the Actions variable `PUBLISH_IMAGE` with the value `true`.
2. Set the new version in `package.json`, and push a tag with the same version, such as `v0.2.0`.
3. After the first run, open the package on GitHub and make it public. You can't make it private again.

## Add a column

The compiler and the tests find every place but the page. This example adds `location` to `system`.

1. Add a migration to the folder `migrations`, such as `0005_system_location.sql`. Never edit a migration that a release has used.

   ```sql
   ALTER TABLE system ADD COLUMN location TEXT;
   ```

2. In `src/shared/model.ts`, add the field's rule to `editable`, and its name to `CLASSES`. **Put it under `sensitive` if it says anything about where a secret is.** Then only the route that records its readers returns it.
3. In `src/shared/fields.ts`, add its label and its control to `FIELDS`. The forms and the history use them.
4. In `src/shared/inventory.ts`, raise `FORMAT` by one. In `test/schema.test.ts`, add an entry for the new number to `FORMATS`. Leave the older entries as they are.
5. In `src/server/export.ts`, add the column to `COLUMNS`, and in `src/server/exportXlsx.ts` to its sheet. If exports should leave it out, add it to the exceptions of the test in `test/export.test.ts` that fails.
6. Add it to the page that shows the record, such as `src/web/routes/systems.$id.tsx`: once as a `Field`, and once in the `shown` list of `OtherReports`. **No test notices if you forget this.**

Some columns need more:

| If the column | Also change |
| --- | --- |
| is a list, a web address or a contact, or has a default | `LISTS`, `WEB_LINKS`, `CONTACTS` or `defaultOf` in `src/shared/values.ts` |
| has fixed choices | the choices in `src/shared/values.ts`, and their words in `src/shared/format.ts` |
| names another record | `PARENTS` in `src/server/write.ts` |
| is in the inventory file | `SOURCE` in `src/shared/inventory.ts` |

Then run all the tests, and apply the migration to your local database:

```sh
pnpm wrangler d1 migrations apply DB --local
```

## What a release needs

Load no real data before step 5 has passed.

1. Choose an address on a zone of your Cloudflare account, and choose the group at your identity provider that the administrators are in. Only the people in `ADMIN_EMAIL` can use the app as administrators.
2. Get the Workers Paid plan, if your account doesn't have it. [To run it on Cloudflare](#to-run-it-on-cloudflare) says why.
3. Copy `wrangler.jsonc` to `wrangler.real.jsonc`, which Git ignores. Put in the route and the ID of a new D1 database. Apply the migrations, and deploy with an empty database and no `ACCESS_AUD`. Every address must answer 403, and there must be no `workers.dev` or preview address.
4. In Cloudflare Access, create the application for this Worker, with a policy for the main sign-in, one for the backup sign-in and one for the service token of `vmap`. Require a second factor. Add no bypass rule.
5. Set `ACCESS_AUD`, `MAIN_IDP_ID`, `ADMIN_GROUP_ID`, `ADMIN_EMAIL`, `BACKUP_IDP_ID`, `BACKUP_ADMIN_EMAIL`, `AGENT_TOKEN_ID` and `ACCESS_TEAM`, and deploy again. `AGENT_TOKEN_ID` is the client ID of the service token, which ends in `.access`, and not the ID that the API gives the token. `ACCESS_TEAM` is your team's address, such as `https://example.cloudflareaccess.com`. [Let other people in](#let-other-people-in) says how to add people with fewer rights. Then do the checks under [What only a release can confirm](SECURITY.md#what-only-a-release-can-confirm).
6. Import the inventory, make a full backup, and restore it into a local database to prove that it works.

## Run it on your own server

The app also runs in a container, with its data in one SQLite file and Cloudflare Access for sign-in. [docs/docker.md](docs/docker.md) has the steps. The code for it is in `src/hosts/node/`, and `src/hosts/cloudflare/` has the code for Workers. Everything else is the same.

`pnpm test` runs the tests of the server twice: on Workers with D1, and on Node with SQLite.

## License

[MIT](LICENSE). [THIRD-PARTY.md](THIRD-PARTY.md) names the code that comes from others. [CHANGES.md](CHANGES.md) lists what each version changes.
