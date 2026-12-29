# A walk through ReachMap

This page follows Example MSP, a small IT company, through an incident. A vendor reports a breach, and the company uses ReachMap to find out what is exposed, turn off the vendor's access and prepare for the next time.

**Example MSP is a fictional company.** Every connection, access level, rating and note is made up. The pictures say nothing about how the companies named in them work, how safe they are, or who uses them. "Example Remote Tools", the vendor with the breach, is invented too.

You can follow along in the app: see [Start the demo](../README.md#start-the-demo). Each page is shown on a computer and on a phone.

- [A vendor reports a breach](#a-vendor-reports-a-breach): look it up, turn off its connections, and check the next places.
- [See the whole picture](#see-the-whole-picture): the map, the systems and the vendors.
- [Prepare for the next time](#prepare-for-the-next-time): top vendors, clients’ data, open questions, and copies for when the app is down.

## A vendor reports a breach

On 14 January, Example Remote Tools writes that someone got into its network. The company uses it for remote control of its clients' computers.

### 1. Look up the vendor

Alex opens **Breach lookup** and types part of the name. A search also finds systems and connections by name, so you don't need to know which company is behind a product.

The first part of the answer is **Treat this data as exposed**. It separates what the vendor holds, what is sent to it, and what it can reach in other places. The last group is easy to forget: no copy of a password is recorded at this vendor, but it can read the ones in the password vault.

<img src="screenshots/breach-lookup-desktop.png" alt="Breach lookup, on a computer" width="640">
<img src="screenshots/breach-lookup-phone.png" alt="Breach lookup, on a phone" width="220">

### 2. Turn off its connections

Further down the same page, each connection has its own steps, with the highest access first. Alex works from the top. Someone wrote the steps down on a quiet day, so nobody has to work them out during an incident.

ReachMap doesn't turn anything off itself. Alex follows the steps, selects **I turned it off** to keep track, and changes the passwords and keys too. **Next** names the places that someone could have reached through that connection. It is marked as possible, because the map shows permissions and not what happened.

<img src="screenshots/breach-turn-off-desktop.png" alt="The connections to turn off, on a computer" width="640">
<img src="screenshots/breach-turn-off-phone.png" alt="The connections to turn off, on a phone" width="220">

### 3. Check one connection closely

The first connection gives full control of the clients' computers. Its page says who looks after it, when it was last used, and what is wrong with it: every technician can reach every client. **Show password manager details** says where the credential is kept. ReachMap never holds the password itself, and it records who looked.

<img src="screenshots/connection-desktop.png" alt="A connection, on a computer" width="640">
<img src="screenshots/connection-phone.png" alt="A connection, on a phone" width="220">

### 4. See everything about the vendor

The page of the vendor puts the same facts in one place. Look at the three headings under **Data and access**: whether it is connected, whether it holds data, and what it can change elsewhere. They are separate, because a vendor that keeps no data can still do harm. **Where to check** opens the vendor's status page and security contacts.

<img src="screenshots/vendor-desktop.png" alt="A vendor, on a computer" width="640">
<img src="screenshots/vendor-phone.png" alt="A vendor, on a phone" width="220">

### 5. Check the next places

Someone who got into the vendor could have gone on to what it connects to. The ticket system is one of those places. Its page shows where the trail could lead from there: Alex sees that it can change data in the accounting and email systems, and checks those next.

<img src="screenshots/system-desktop.png" alt="A system, on a computer" width="640">
<img src="screenshots/system-phone.png" alt="A system, on a phone" width="220">

## See the whole picture

### The map

The map shows how the systems are connected. An arrow points the way that data moves, and a line without one means that nobody has confirmed the direction. The color and the words of each label give the highest access. On a phone, the boxes are under each other.

<img src="screenshots/map-desktop.png" alt="Map, on a computer" width="640">
<img src="screenshots/map-phone.png" alt="Map, on a phone" width="220">

### Systems

A system is something that vendors connect to. A product of a vendor can be one, and so can something without a vendor, such as the clients' computers. The number of connections shows which systems need the most care.

<img src="screenshots/systems-desktop.png" alt="Systems, on a computer" width="640">
<img src="screenshots/systems-phone.png" alt="Systems, on a phone" width="220">

### Vendors

This list has every vendor with each level of access that it has. Look for the bars that start with "A source reported". There, an automatic check found something else than what a person wrote. ReachMap shows both and never replaces what the person wrote.

<img src="screenshots/vendors-desktop.png" alt="Vendors, on a computer" width="640">
<img src="screenshots/vendors-phone.png" alt="Vendors, on a phone" width="220">

## Prepare for the next time

### Decide which vendors matter most

**Top vendors** puts the most critical vendors first and says why each one is there. "Could be 8" means that a fact is still missing and could add points. You can also decide yourself: Alex keeps the password vault at the top, and the page shows that it is a choice and gives the reason. The lines on the right connect vendors that share a connection.

<img src="screenshots/top-vendors-desktop.png" alt="Top vendors, on a computer" width="640">
<img src="screenshots/top-vendors-phone.png" alt="Top vendors, on a phone" width="220">

### Know who has clients' data

A client asks: who has our data? This page counts the vendors that keep a copy, those that can only reach it, and those that nobody has confirmed. "Not confirmed" and "Recorded as no" are separate rows, because a missing answer isn't a no. Select a row to see the names.

<img src="screenshots/clients-data-desktop.png" alt="Clients’ data, on a computer" width="640">
<img src="screenshots/clients-data-phone.png" alt="Clients’ data, on a phone" width="220">

### Close the gaps

**To fill in** asks about one missing fact at a time and shows what is already known. If a source reported something, the page suggests it, and a person decides. If you don't know, choose **Not sure yet**: the fact stays unknown.

[Build your map](build-your-map.md) says how to find what nobody remembers, with or without the help of an AI agent.

<img src="screenshots/to-fill-in-desktop.png" alt="To fill in, on a computer" width="640">
<img src="screenshots/to-fill-in-phone.png" alt="To fill in, on a phone" width="220">

### Keep a copy for when the app is down

An incident can also take away your sign-in. **Export** makes an Excel workbook and a flowchart to print. Neither has any password manager details.

<img src="screenshots/export-desktop.png" alt="Export, on a computer" width="640">
<img src="screenshots/export-phone.png" alt="Export, on a phone" width="220">

The flowchart is in black and white. It has an overview, then a chart for each system with a table of the steps to turn off its connections. Each sheet says when it was made and what was left out.

<img src="screenshots/print-desktop.png" alt="Print flowchart, on a computer" width="640">
<img src="screenshots/print-phone.png" alt="Print flowchart, on a phone" width="220">
