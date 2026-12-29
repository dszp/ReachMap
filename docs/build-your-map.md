# Build your map

This guide is for the person who knows the company. It helps you find your vendors, what they are connected to and what data they hold, and record that in ReachMap. You can do it alone, or let an AI agent ask the questions, look things up and do the typing.

It has two parts:

1. **[Build it over time](#build-it-over-time)**: start small, and add the rest in short sessions.
2. **[Review it regularly](#review-it-regularly)**: confirm again what is old, and remove what nobody needs.

[Work with an agent](#work-with-an-agent) covers both. The sections after that say [what to record](#what-to-record), [where to look for connections](#where-to-look-for-connections) and how to [find out what you don't know](#find-out-what-you-dont-know).

You need the administrator role to add or change anything. [SECURITY.md](../SECURITY.md#roles) says what the other roles can do.

## Build it over time

There is too much for one sitting. Work in sessions of about half an hour, and stop when the time is up: every fact can stay **Not confirmed** until you know it. A map with your ten most important vendors is already useful in an incident.

A good order, with one or more sessions for each step:

1. **Start with one vendor.** The next section says how.
2. **List the names.** Add every vendor that you can think of, with its name and what it provides. Go through your invoices for the rest. Leave the details for later.
3. **Do the ten that matter most.** Take those that control computers, hold passwords, hold clients' data, or let people sign in. For each one, record everything under [What to record](#what-to-record), then [check it](#check-a-vendor-before-you-go-on).
4. **Search one place at a time.** Go through [Where to look for connections](#where-to-look-for-connections), one row in each session. Add what you find.
5. **Do the other vendors that you use or sell.** Fewer facts are enough: what it holds, what it is connected to, and how to turn that off.
6. **Close the gaps.** Answer a few questions in **To fill in** whenever you have five minutes.

At the end of each session, write down which vendor or place comes next. An agent can do that for you.

### Start with one vendor

A new database has no organization, and the web app can't add one. So import a small file first:

1. Follow [Set up and run the app locally](../README.md#set-up-and-run-the-app-locally), with your own company after `--org` and one real vendor in place of the example. Your ticket system is a good choice, because so much connects to it.
2. For an app that is already deployed, import into its empty database instead. [What a release needs](../README.md#what-a-release-needs) and [docs/docker.md](docker.md#5-put-data-in) say when.

Include at least one vendor. With an empty list, the web app has no organization to offer when you add a contract, a connection or a kind of data.

After that, add everything else in the web app or with an agent. Don't import again: an import fills an empty database only.

## Work with an agent

Any AI agent that can run commands on your computer can use `vmap`, the command-line tool of ReachMap.

1. Decide whether your AI provider may see this information. The agent reads the map, which says who can reach what in your company, and all that it reads goes to the provider.
2. Open the agent in the folder of this repository, and give it access to the map. For a local map, run `pnpm dev:agent` in another terminal. For a deployed map, give it the settings that [Use `vmap`](../README.md#use-vmap) describes. Pass the secret through your password manager's own tool, never through the chat.
3. If you can, connect read-only sources to the agent, such as your identity provider, your ticket system or your invoices. Give it no right to change them.
4. Paste this:

   > Read docs/guide-a-person.md and follow "Build the map". Tell me what is there and what is missing, then help me with the next part.

   For a review, use the text under [Let an agent confirm what it can](#let-an-agent-confirm-what-it-can) instead.

What to expect:

- The agent asks one or two questions at a time. "I don't know" is a good answer. It keeps the fact open.
- The agent shows you each change to a record and waits for your yes before it saves.
- The agent never needs a password, a key or a token. If it asks for one, don't give it.
- Everything that it saves says "agent" in the history, with a reason. You can see it on the page of each record.

## What to record

For each vendor, answer these in order. The names in bold are the ones in the app.

1. **Who are they?** On **Vendors**, select **Add a vendor**. Enter the name and what it provides.
2. **What are they to us?** Say whether you use it, sell it to clients, or know that clients use it.
3. **What do we run there?** On the page of the vendor, select **Add a system** for each product that other things connect to. Many vendors have one. Some have several, such as email and sign-in.
4. **What does it hold?** Select **Add a kind of data**. Describe the data and never paste any of it. Say how sensitive it is, and whether it is yours, your clients', or both.
5. **What is it connected to?** Select **Add a connection** for each link. [Where to look for connections](#where-to-look-for-connections) says how to find them.
6. **What if it is down?** Say whether work stops, slows or goes on.
7. **Who do we call?** Add the status page and the security contact.
8. **What did we agree to?** Select **Add a contract** for the owner in your company, the renewal date and the notice period.

### Describe a connection

Say it in one sentence first: "**Who** can do **what** in **which system**, with **which data**, and we stop it by **doing this**." Then fill in the form:

| Field | Question |
| --- | --- |
| **From** and **To** | Which two are linked? Put the one that signs in under **From**, and the one that lets it in under **To** |
| **Who has the access** | Which end can act on the other? If you follow the row above, it is the "From" end |
| **Access level** | What is the most that it could do, even if it never does? |
| **Direction** | Which way does the data move? This can be the opposite of who has the access: a backup tool signs in to your files, and the files go to the backup tool |
| **Sign-in** | How does it get in: an API key, OAuth, a user account, or an agent on a computer? |
| **How to turn it off** | Where do you click to stop it, at the end that you control? Write it so that a colleague can follow it at 2 a.m. |
| **Last used** | When was it last used, and what shows that? |

Two links between the same two systems are two connections if you would turn them off in different places.

**Yes and no need different care.** A "no" makes people stop looking, so the app asks what shows it. If nobody has checked, leave the answer as not confirmed.

## Where to look for connections

People remember the products that they open each day. The links between them are in settings pages, and the forgotten ones matter most. Take one place at a time:

| Look at | It shows |
| --- | --- |
| The list of apps in your identity provider, with their permissions | What signs in with your accounts, and what may read mail, files or the directory without a person |
| The integrations, API and webhook pages of your ticket system, your remote management tool, your accounting and your documentation | What is linked to the systems with the most data |
| API users and service accounts in each of those | Links that no list of integrations shows. The name often says what the account is for |
| Your automation tool | One tool that is linked to many systems, each with its own credential |
| Your password manager: the names of the items, not their contents | API keys and shared accounts that someone made once |
| Card statements and invoices of the last 13 months | Vendors that nobody mentioned, and those that are paid once a year |
| The DNS records of your domains | Who may send email as you, and which services have a name of yours |
| Browser extensions, and the add-ins of your mail and chat programs | Tools with wide access that a single person added |
| The programs that your remote management tool installs everywhere | Agents that can control or read every computer |

Then ask your colleagues: "What did you connect to something else in the past two years, even to try it out?"

## Find out what you don't know

You don't have to remember it all. For each open question, use the closest source you can get:

1. **The settings page** shows what is really set up. Use it for access levels and the steps to turn something off.
2. **Your own records**, such as an invoice, a ticket or a contract, show that you have it and since when.
3. **A colleague** knows why it exists. Write down who said so and when.
4. **The vendor's public pages** tell you what the product can do, which permissions an integration asks for, and where the status page and the security contact are. An agent can do this research for you.
5. **The vendor's support** can answer the rest: "Which permissions does your integration need? What do you store, and for how long? How do we remove it?"

**A public page shows what is possible, not what you turned on.** Treat it as a question to check in your own settings, not as an answer.

## Check a vendor before you go on

Open **Breach lookup** and search for the vendor, as if it had just reported a breach. Ask yourself:

- Is anything missing from **Treat this data as exposed**?
- Could a colleague turn off each connection with the steps that are there?
- Does the flowchart look like what you know?

Then open **To fill in**. It asks about what is still open, one question at a time, and starts with what you use or sell.

## Review it regularly

A map that was right a year ago can send you the wrong way in an incident. A review asks three things about each connection: **Is it still there? Is it still needed? Can it do no more than it has to?**

### When

| When | What |
| --- | --- |
| The same day | Add a connection when you make it, while you still know what you allowed. If you stop using something, turn it off at the vendor first, and then set its status to **Disabled** |
| Every three months | Connections with **Full or admin** or **Can change data**, everything that reaches clients' data or passwords, and connections that nobody used since the last review |
| Once a year | Everything else, and every place in [Where to look for connections](#where-to-look-for-connections), for what is new |
| After an event | Someone leaves, a vendor is sold or has a breach, or a contract is up for renewal: look at that vendor or that person's connections |

### How

1. **Make a list.** Ask an agent for what is due, or [export the workbook](../README.md#export-a-copy-to-read) and sort the connections by when they were last reviewed. Those without a date come first.
2. **Look at the real settings page**, not at the map. Compare what is there with what is recorded: the rights, the data, and when it was last used.
3. **Decide:**
   - *Still needed, and right*: select **Edit** and set **Last reviewed** to today.
   - *Still needed, with too many rights*: reduce them at the vendor. Then change the access level and set **Last reviewed**.
   - *Not needed*: follow its steps to turn it off. Then set the status to **Disabled**, and change or delete the credential that it used.
   - *Nobody knows*: find out who does. If a connection has no owner and nobody misses it, it is the first one to turn off.
4. **Test the steps.** When you turn a connection off, note whether the recorded steps were right, and correct them for the next time.
5. For each vendor that you reviewed, also check the owner, the renewal date and the security contact, and set **Last reviewed** on its contract.
6. [Make a backup](../README.md#back-up) at the end.

**Last reviewed means that a person looked and decided.** An agent can confirm that a connection still exists. Only you can say that you still need it.

### Let an agent confirm what it can

An agent with read-only access to your systems can do step 2 for much of the list. Tell it which systems it may read, and whether it may save what it reads. It saves a reading beside your answer and never changes the answer. The page of the record then shows "reported the same" with the date, or shows the difference and offers **Use this value**.

You then only go through what differs, what the agent couldn't see, and what nobody used. To start, paste this:

> Read docs/guide-a-person.md and follow "Review the map". Tell me what is due, and what you could confirm yourself. Ask me before you read anything.
