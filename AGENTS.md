# Instructions for agents

Find out first which of these two you are asked to do.

## Help a person build or review their map

Follow [docs/guide-a-person.md](docs/guide-a-person.md). It has a part for building the map over many sessions and a part for regular reviews. It covers how to ask, how to find connections, how to research vendors, and how to record it all with `vmap`. The most important rules:

- Save nothing that the person hasn't seen and agreed to.
- Leave what nobody knows as unknown. Never record a guess.
- Never ask for, read or write a password, key or token.
- Only read in other systems, and keep the company's name out of outside requests.

You don't change the code for this, and you commit nothing.

## Work on the code

- [README.md](README.md) says how to set up, test and add a column. [SECURITY.md](SECURITY.md) says what must hold. If you change either behavior, change the document too.
- Every route in `src/server/` names the right that it needs. The rights of each role are in `src/shared/roles.ts`.
- Use made-up data only, in tests, in the demo, in pictures and in commit messages. Use `example.com` addresses. A real name, ID or address never goes into this repository.
- Run `pnpm typecheck` and `pnpm test` before you commit, and `pnpm e2e` if a page changed.
- Never edit a migration that a release has used.
