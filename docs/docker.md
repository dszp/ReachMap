# Run ReachMap on your own server

You can run ReachMap in a container, with its data in one SQLite file. **Cloudflare Access is required for sign-in**, and no setting turns the sign-in off. A Cloudflare Tunnel brings people to the app, so your server needs no open port.

No finished image is published. You build it yourself from this repository.

**What is tested so far:** the image with made-up data, behind a real Access application and tunnel. A person signed in and browsed the data, and a service token got in. Requests that were signed out, or that had an expired, changed or forged token or another application's token, were refused. Your Access settings are your own, so don't put real data in it before the checks in [step 6](#6-check-the-sign-in) have passed.

## What you need

- A Linux server with Docker and Docker Compose, and a local disk. SQLite isn't safe on a network share.
- An encrypted disk for Docker's volumes. SQLite doesn't encrypt its file, and the file says which vendors reach which data.
- A Cloudflare account with a domain and Zero Trust.
- An identity provider in Zero Trust that sends groups, and a group for the administrators.

## 1. Create the Access application

Do this before you create the tunnel. A tunnel address without an Access application is open to the internet. The app would still refuse everyone.

1. In Cloudflare Zero Trust, create a self-hosted application for the address of the app, such as `map.example.com`.
2. Add a policy that allows the administrator, with your identity provider, and everyone else who gets a [role](../SECURITY.md#roles). Require a second factor. Add no bypass rule.
3. If you want to use `vmap`, create a service token and add a Service Auth policy for it.
4. Note the Application Audience (AUD) tag.

## 2. Create the tunnel

1. In Zero Trust, create a tunnel that is managed from the dashboard, and copy its token.
2. Add a public hostname for the address of the app, with the service `http://reachmap:8787`.
3. In the settings of that hostname, turn on **Protect with Access** and choose the application. `cloudflared` then checks each sign-in too, as a second lock.

## 3. Fill in the settings

```sh
git clone https://github.com/dszp/ReachMap.git
cd ReachMap/docker
cp env.example .env
touch tunnel_token
chmod 600 .env tunnel_token
```

Put the token of the tunnel in `tunnel_token`, and fill in `.env`. The comments in it say what each setting is. To let in people other than the administrator, see [Let other people in](../README.md#let-other-people-in).

`cloudflared` runs as the user with ID 1000. If that isn't you, add a line to `.env` so that it can read the token:

- If `id -u` shows another number, such as 1001: `TOKEN_OWNER=1001:1001`.
- If Docker or Podman runs without root: `TOKEN_OWNER=0:0`. There, 0 in a container is your own user on the server.

## 4. Build and start

```sh
docker compose build
docker compose up --detach
docker compose logs reachmap
```

The log has a line with `started`. If a setting is missing or wrong, the log names it and the app doesn't start.

## 5. Put data in

A new database is empty, and the app can't add an organization. So restore a backup first. To try the app, use the demo, which has a fictional company. This needs Node 24 and pnpm:

```sh
cd ..
pnpm install
node tools/demo.ts --backup > demo-backup.json
cd docker
docker compose stop reachmap
docker compose run --rm --no-deps -T reachmap restore < ../demo-backup.json
docker compose start reachmap
```

`restore` accepts an empty database only. It reads everything back, and stores nothing if anything differs from the file. To replace the demo with your own data, delete the volume first with `docker compose down --volumes`. **That deletes the database and its daily copies.**

For your own data, make a full backup of another ReachMap with `vmap backup --with-credentials`, or [import an inventory](../README.md#import-an-inventory) into a local database and back that up. [Build your map](build-your-map.md) says how to find out what goes in it.

## 6. Check the sign-in

Do these before you put real data in:

1. In a private window, open the address of the app. You get the sign-in page of Cloudflare, not the app.
2. Sign in as the administrator. The app opens.
3. Sign in as someone else whom Access lets in. If there is nobody, add a second person to the Access policy for this test. The app answers with a page that refuses them.
4. Remove the administrator from the group at your identity provider, revoke the session in Zero Trust, and reload the page. The app is closed within a minute of the last step. Add the person again afterwards.

If the administrator is refused, open `/cdn-cgi/access/get-identity` at the address of the app. It shows what Access knows about you. Compare the provider's ID (`idp`), the group's ID (`groups`) and the email address with `.env`. Don't share that page: it has personal details.

## What the app does by itself

- **Daily copies.** Once a day, the app writes a full copy of the database to `/data/copies`, checks it, and keeps the last 14. `KEEP_COPIES` changes the number. The copies are on the same disk, so they help after a mistake and not after a lost disk.
- **Migrations.** After an update, the app brings the database up to date when it starts. It saves a copy first, and never deletes that one. An older version of the app refuses a newer database.
- **Removed people.** To close the app to someone, remove them from the group or the list of email addresses **and** revoke their session in Zero Trust. Without the second step they can stay signed in until the session ends, because Cloudflare might not look at the group again before that. After both, the app can still accept them for up to a minute. `IDENTITY_CACHE_SECONDS` changes that minute, from 0 to 300 seconds. [SECURITY.md](../SECURITY.md#remove-someones-access-at-once) has more.
- **If Cloudflare can't be reached, nobody gets in.** To read the data then, open a copy on the server. See the next section.

## Back up, and read the data without the app

Copy a daily copy to another place, and encrypt it before it leaves the server. This lists the copies and takes one out:

```sh
docker compose exec reachmap ls /data/copies
docker compose cp reachmap:/data/copies/NAME.db ~/
```

Any SQLite program opens the file, for example `sqlite3 ~/NAME.db "SELECT name, turn_off FROM connection"`. **It has everything, credential locations and password manager links included.** Delete it when you're done.

To go back to a copy, put it in the place of the database. This replaces everything that was saved since:

```sh
docker compose stop reachmap
docker compose run --rm --no-deps --entrypoint sh reachmap -c 'cp /data/copies/NAME.db /data/new.db && rm -f /data/reachmap.db-wal /data/reachmap.db-shm && mv /data/new.db /data/reachmap.db'
docker compose start reachmap
```

## Update

Rebuild when the app, Node or Debian has a security fix, and at least once a month. The base image and `cloudflared` are pinned by digest in `Dockerfile` and `docker/compose.yaml`, so change the digest to get a newer one. On GitHub, the monthly run of `.github/workflows/image.yml` fails when the image needs a security fix that is available.

```sh
git pull
docker compose build
docker compose up --detach
```

To go back to an older version after a migration, also go back to the copy from before it. Its name starts with `before-migration`.

## Test the image

`node tools/test-image.ts` runs the built image with the demo and a stand-in for Cloudflare Access, and checks who gets in, what the container can do, and that data survives a restart. It uses Podman. For Docker, set `CONTAINER_TOOL=docker`.
