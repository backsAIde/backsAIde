<h1 align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/bilder/schriftzug-dunkel.svg"><img src="docs/bilder/schriftzug-hell.svg" alt="backsAIde" width="560"></picture></h1>

[Deutsch](README.md) · **English** · [Français](README.fr.md) · [Español](README.es.md)

Your private Second Brain, self-hosted: your own notes server with all your notes in one place, encrypted on your own device, kept in sync with the browser, the
phone app and AI assistants. Free software under the AGPL-3.0-or-later.

## New in this version

<details open>
<summary><b>9.2.1</b> (29.12.2026): sign-in page after a restart</summary>

- **Fixed:** since 9.2.0, a restarted server answered with error 500 instead of the sign-in page, so it could not be
  unlocked in the browser. Please update before the next restart.
- **Computer agent (Windows):** new installer, because a virus scanner wrongly flagged the old one. Install it over the
  old version; the pairing stays.
- **Updating from 9.2.0:** install over the running server; notes stay unchanged. Then sign in once as an admin. Details
  in `docs/versionen/9.2.1.md` and `CHANGELOG.md` (German).

</details>

<details>
<summary><b>9.2.0</b> (19.12.2026): invite by link, help videos, storage per vault</summary>

- **Invite by link:** Administration › Invitations makes a link (single use, 1 to 7 days). The person types only their
  name and gets an account, a QR code for the app and a pairing code for the browser. Of the link only a check value is
  stored. On request the new vault gets four example notes.
- **Help videos:** “First steps” shows the open steps with short explainer videos. Every tab has a place for a video;
  an admin uploads their own under Administration › Help videos, without a new build. They are not part of the backup.
  Can be switched off as a module.
- **Storage per vault:** Administration › Storage shows the space used; a limit for attachments per vault is possible,
  there is none by default.
- **E-mail in the menu**, switched on in the browser with one button; the app explains the setup on the PC.
- **Phone app:** “Sign in on a PC” gets a one-time pairing code for the browser; the app knows the address of the
  server it was downloaded from; pairing with two-factor sign-in now also works on servers on the internet.
- **New servers:** all modules on (commands and the real agent stay off); optionally a mail to the admin on a new
  application. Authenticator code for agent starts only once per browser sign-in (at most 30 minutes).
- **Fixed:** clearer pairing messages, warning when opened by IP address, `pair` as root in Docker, Linux installer
  with port 80 in use, computer agent with a rejected key.
- **Update from 9.1.3:** install the server over the old one, notes stay unchanged. The operator confirms the changed
  privacy notice once. Bring the Android app and the computer agent to 9.2.0. The 9.1.2 handbooks still apply. Details
  in `docs/versionen/9.2.0.md` and `CHANGELOG.md` (German).

</details>

<details>
<summary><b>9.1.3</b> (14.12.2026): choose the reading voice, word mark</summary>

- **Choose the reading voice:** Settings › General › Reading voice, with a sample. “Automatic” uses the voice set in
  your device's speech output.
- **Phone app:** reads aloud with the speech engine set on the phone. So free voices such as Piper through VoxSherpa
  (Play Store) or SherpaTTS (F-Droid) work too, without internet.
- **Online voices** with a switch, off by default. When it is on, the text read aloud goes to the voice's provider
  (usually Google); see `DATENSCHUTZ.md`.
- **Word mark:** sign-in and setup pages show “AI” at full size with its gradient; on a computer the head stands large
  above it. The “Notes” button shows a notebook.
- **Update from 9.1.2:** install the server over the old one, notes stay unchanged. Bring the Android app and the
  computer agent to 9.1.3. The 9.1.2 handbooks still apply. Details in `docs/versionen/9.1.3.md` (German).

</details>

<details>
<summary><b>9.1.2</b> (10.12.2026): computer agent for Windows with a normal installer</summary>

- **Why the rebuild:** the computer agent for Windows was rebuilt **solely because of the many error messages and
  false alarms from antivirus programs**. They wrongly took the previous installer (a script that starts PowerShell)
  for malware and removed parts of the agent. Its features stay the same.
- **New:** a normal installer `backsAIde-Rechner-9.1.2-Setup.exe`. It installs for your user only, without
  administrator rights, with an entry under Apps and in the Start menu. Remove it in Windows Settings › Apps. The
  program is not digitally signed yet; Windows may warn on the first start (“More info”, “Run anyway”).
- **After a server restart** the agent now says clearly that the server is locked (balloon at its icon) instead of
  “not reachable”. After you sign in it reconnects by itself.
- **Fixed:** in some phone languages the phone app did not find changes made offline again.
- **Update from 9.1.1:** install the server over the old one, notes stay unchanged. Computer agent: run the new
  installer, it removes the old version, the pairing stays. New handbooks. Details in `docs/versionen/9.1.2.md` (German).

</details>

<details>
<summary><b>9.1.1</b> (09.12.2026): security update, please install</summary>

- **Fixed: freezing the server with a crafted note (ReDoS).** Very long, specially built lines could block the server
  for everyone, again after every restart. 34 patterns in the server, queries and import now run in linear time, 14 in
  the browser and extensions too. Found in an external code review.
- **Hardening:** WebSocket paths are checked like normal requests, the mail guard recognises NAT64 addresses, the
  Linux and Mac installers check Node.js against a fixed checksum and download over HTTPS only.
- **Fixed:** the sign-in page reloading in a loop after a session expired, failed saves of shared notes are retried,
  a new certificate after a domain change, sorting with umlauts.
- **Updating from 9.1.0:** install the server over the old one, notes stay unchanged. Bring the Android app to 9.1.1.
  Details in `docs/versionen/9.1.1.md` (German).

</details>

<details>
<summary><b>9.1.0</b> (09.12.2026): text from a photo, trial server by invitation, cockpit input like Claude</summary>

- **Text from a photo** (runs with Claude Code, off by default): take a photo or pick a picture; Claude Code on your
  own computer reads handwriting and print and suggests a note with dates, created only after you confirm. Claude
  reads only this one photo; the server removes location data first. Needs the Rechner agent 9.1.0.
- **Trial server** (off by default): others try backsAIde on your server through a personal invitation link. Trial
  accounts expire, the vault is reset after inactivity; mail, Claude, the cockpit, extensions and administration are
  locked for trial users.
- **Agent cockpit on the phone:** input like in Claude; “+” attaches pictures and files (PDF, Word, Excel, PowerPoint,
  text, up to 10 MB each), a round button sends and stops.
- **Interface:** lettering at the top, coloured lines show the sync with the server, the fine logo on the welcome,
  sign-in and lock screens. The graph shows titles only on request. Banners you have seen come back only when they
  change. Buttons have spacing everywhere.
- **Browser:** the back button goes back step by step like on the phone. New notes can be created offline (kept only
  in the open page until the connection returns). **Android:** tells you once, quietly, when the Rechner agent has been
  away for a while.
- **Linux and Mac installers behind your own web server:** a clear message for a self-signed certificate, no certbot
  command for a bare IP address.
- **Updating from 9.0.0:** install the server over the old one, notes stay unchanged. Admins confirm the extended
  privacy notice once. Bring the Rechner agent and the Android app to 9.1.0. The 9.0.0 manuals still apply. Details in
  `docs/versionen/9.1.0.md` (German).

</details>

<details>
<summary><b>9.0.0</b> (08.12.2026): new design, agent cockpit on the phone, one search for everything</summary>

First release since 8.5.1, also includes 8.6.0, 8.7.0 and 8.8.0 (built internally only).

- **New design “Paper with violet”:** warm paper, violet only where you can act, light and dark readable to WCAG AA.
  Fonts from your own server, no request to Google. One header on every page, at most one banner shown (the rest
  behind the bell), administration with problems first, admins can restart the server.
- **Agent cockpit in the Android app:** confirm Claude sessions on your own PC with fingerprint, face or PIN instead
  of the code. The terminal fills the screen, its own input line, swipe to scroll back. If a PC does not answer, the
  session starts on the next connected one.
- **One search for everything:** also finds functions and single settings. **Pairing** always uses the public
  address. **Rate** leads to GitHub Discussions; backsAIde sends nothing.
- **Android app:** light and dark like the phone, a calmer app lock; reopens the server after a restart. Changes made
  offline are sent later; no crash at start on Android 15.
- **Security:** paths with dot or empty segments are refused (old since 6.3). Rechner agent: one switch for commands
  (PowerShell and Bash together), locked by default.
- **Updating from 8.5.1:** install the server over the old one, notes stay unchanged. Bring the Rechner agent and the
  Android app to 9.0.0, then check the switch for commands in the agent's tray icon. **If you run Docker:** add the
  line `- KILL` under `cap_add` in your own `compose.yaml`. New manuals. Details in `docs/versionen/8.6.0.md` to
  `9.0.0.md` (German).

</details>

<details>
<summary><b>8.5.1</b> (30.11.2026): the Rechner agent connects again</summary>

- **Rechner agent:** 8.5.0 no longer connected to the server and kept restarting. Fixed, please bring the Rechner
  agent to 8.5.1.
- **Older servers:** the app and the Rechner agent connect again to servers before 8.5.0.
- Security review: `rechner status` sends the key only after the server identity was confirmed.
  Details in `docs/versionen/8.5.1.md` (German).

</details>

<details>
<summary><b>8.5.0</b> (30.11.2026): server identity, mail attachments, waking from standby</summary>

- **Server identity:** before they send anything, the app and the Rechner agent check that your server really answers.
  If another one answers at your address (say in a foreign Wi-Fi), nothing goes out. Claude gets a check word. The
  server also looks in the public certificate logs for foreign certificates for its address.
- **E-mail with attachments:** from the device or the notes, kept when forwarding. More than 14 MB goes in several
  mails, a single larger file as a download link after asking you (7 days, revocable).
- **Waking:** the Rechner agent and the app wake a sleeping server in the home network and warn when it is off; on the
  way a wake station or the router helps.
- **Agent cockpit:** a session on the PC survives a lost connection of up to 10 minutes.
- Includes all changes of 8.4.0 to 8.4.2. Please install the Rechner agent 8.5.0. New manuals.
  Details in `docs/versionen/8.5.0.md` (German).

</details>

<details>
<summary><b>8.4.2</b> (29.11.2026): Rechner-Agent reconnects after a server restart, an honest message</summary>

- The Rechner-Agent stays alive when the server restarts (for example for an update) and connects again. Until now it
  could end unnoticed.
- When the Rechner-Agent is not connected and Claude is not installed on the server, the cockpit says exactly that and
  what to do (until now a wrong message about the notes).
- Please install the Rechner-Agent 8.4.2. Details in `docs/versionen/8.4.2.md`.

</details>

<details>
<summary><b>8.4.1</b> (29.11.2026): fixes from the first real-world test</summary>

- The browser signs you out only after 10 minutes without input (was 5).
- The start suggestions of the setup are cards instead of ovals; the text no longer runs into the edge.
- Rechner-Agent: pairing with a pin also works with a certificate from Let's Encrypt.
- A clear message when the code from the authenticator app is refused.

- Details in `docs/versionen/8.4.1.md`.

</details>

<details>
<summary><b>8.4.0</b> (29.11.2026): agent cockpit: a hint instead of errors, session limit with parallel starts</summary>



- On servers without an agent folder the cockpit shows a note instead of errors; parallel starts keep the session limit.
- Pi and Linux: run `sudo backsaide-systemteile` once. The chat on your PC needs the Rechner-Agent 8.4.0.
- Privacy and licence notes extended (details in `docs/versionen/8.4.0.md`).

</details>

<details>
<summary><b>8.3.1</b> (28.11.2026): update through the page repaired on Pi and Linux</summary>

- On the Raspberry Pi and on Linux “Install now” stopped without a word so far: the service's protection settings prevented copying the old program. From now on updates really get installed there.
- If the hardening ever forbids a system call, the server reports an error instead of being ended without a message.
- Servers with 8.2.x or 8.3.0 on Pi or Linux need a small extra setting once (commands in `docs/versionen/8.3.1.md`) or the installer.
- Two-factor code: the cursor is in the code field as soon as the code is asked for, also after a wrong code.

</details>

<details>
<summary><b>8.3.0</b> (28.11.2026): home network for the cockpit, automatic update, heartbeat, "What's new"</summary>

- Restart without hanging: the server now shuts down within seconds, even while a browser or the app is connected
  (until now up to 90 seconds).
- New: "What's new". After every update each person sees once what has changed, marked as a security update or as new
  features. Later under Menu › About.
- New, optional and off by default: automatic update. Only the owner switches it on (Settings › Update). Only signed
  updates that have been published for at least 48 hours are installed, at night between 3 and 5 a.m., after a fresh
  backup and only while no cockpit session is running.
- New, optional and off by default: heartbeat and alarm to a monitoring service (Healthchecks or Uptime Kuma, also
  self-hosted). If the server goes down or failed sign-ins pile up, the owner gets a message. Set it up under
  Administration › Health.
- New: on request, the agent cockpit can reach the home network. Only the owner sets the switch, for each person, with
  a warning. The server itself always stays blocked, also over IPv6.
- The system parts of the agent cockpit now come signed inside the update. When new ones are available, the
  administration shows the admin the command `sudo backsaide-systemteile`; for security reasons the server never
  installs them on its own.
- The "AI" in the name backsAIde is now coloured everywhere in the interface.
- Privacy notice extended.

</details>

<details>
<summary><b>8.2.5</b> (26.11.2026): fixes from the phone video, sturdier server</summary>

8.2.5 contains all changes of 8.2.4 (8.2.4 was not published).

- Android app: the logo shows again on the sign-in page and at the top of the app.
- Android app: the back key leads to the note list instead of closing the app, also when no note is open.
- Phone: the tabs have their own row, so the tab menu "⋯" no longer covers a close cross. A note's status line no
  longer covers the formatting bar and no longer shows "0 words" while the note opens.
- Agent cockpit: a running Claude session shows under "Vorgänge" within a few seconds, not after up to 30 seconds.
  Long sessions no longer slow the server down (important on the Raspberry Pi).
- Server: an ended live channel can no longer crash the server. Several open vaults reload the Vorgänge only once.

</details>

<details>
<summary><b>8.2.3</b> (26.11.2026): Claude uses backsAIde better, installation skill, easier to read</summary>

- When Claude connects, the server gives it short instructions for use: choose vaults, read first, add instead of
  replace, queries, Vorgänge (shared work log), skills, treat mails as outside content, send only on request. This
  applies to every Claude connection, without installing anything.
- Installation skill `backsaide-installieren` in every package: Claude guides you through installation, web server,
  checks, update and uninstall. You always enter the setup code and keys yourself.
- Administration shows the ID of every person (for setting up the agent cockpit).
- Light theme: mail folders, mail list and Vorgänge are easy to read again.
- Handbooks in German and English fully renewed, for all platforms.

</details>

<details>
<summary><b>8.2.2</b> (26.11.2026): Uninstaller</summary>

- Uninstaller for the Mac. The Linux uninstaller cleans up the Raspberry Pi completely and keeps an nginx setting that
  is still in use, so that nginx keeps starting.

</details>

<details>
<summary><b>8.2.1</b> (26.11.2026): Bash switch on the PC</summary>

- Computer agent: menu item "Claude darf Befehle ausführen (Bash)" (Claude may run commands (Bash)) in the icon at the
  bottom right, without pairing again.

</details>

<details>
<summary><b>8.2.0</b> (25.11.2026): Full mail features for Claude, security review</summary>

- In mailboxes you have shared, Claude can mark, move, put in the trash, save as a note, read attachments and send.
  Sending waits for your click, unless you explicitly allow it for a mailbox.
- Rename and move whole folders; renew the master key.
- Complete security review with independent cross-check: fresh 2FA code for new Claude keys and pairings, protection
  against foreign sites, new user keys when a device is blocked, proxy secret against forged sender addresses,
  stricter network lock for the agent cockpit.

</details>

<details>
<summary><b>8.1</b> (25.11.2026): E-mail module</summary>

- Read, answer, forward and save as a note your own mailboxes (for example AOL, GMX, mail.de).

</details>

<details>
<summary><b>8.0</b> (25.11.2026): Core and modules</summary>

- 14 modules to switch on and off (the admin allows them, each person chooses for themselves), start suggestions after
  setup, more MCP servers for Claude in the agent cockpit.

</details>

All versions: [`CHANGELOG.md`](CHANGELOG.md), details for each version in [`docs/versionen/`](docs/versionen/).

## What is backsAIde?

backsAIde is a self-hosted server for notes in Markdown format. It runs on a Raspberry Pi, a Linux server, a NAS, a
Mac or a Windows computer. You open your notes in the browser or in the Android app; several people can write in the
same note at the same time. The interface follows well-known notes programs; the code is entirely our own code.

**No telemetry:** The program does not send any data on its own to the rights holder or to third parties. Your notes
stay on your server.

## Features (as of 8.5)

- **Several users and vaults:** admins and members, personal and shared vaults, roles (owner, editor, reader) and
  exceptions for each folder or note. Every vault has its own key; notes are stored encrypted on disk.
- **Sign-in without password:** passkey for each device, two-factor sign-in, backup keys, pairing of new devices by
  code or QR code.
- **Editor:** live preview, source and reading view, wiki links, embeds, callouts, tasks, tables, properties, formulas
  (KaTeX), diagrams (Mermaid), PDF viewer.
- **Real-time collaboration:** writing at the same time without conflict copies (Yjs), presence display, versions and
  trash.
- **Workspace:** tabs and tab groups, graph, backlinks, outline, bookmarks, calendar, pinboard (JSON Canvas), database
  views (`.base`), search with operators, templates and daily notes.
- **Modules:** core plus 14 modules to switch on and off, for example e-mail, agent cockpit, computer agent, skills,
  extensions. Switching off never deletes data.
- **E-mail:** read and answer your own mailboxes, send attachments (large files as a download link), save mails as notes; Claude only in mailboxes you share.
- **AI connection (MCP):** with your permission, Claude or another assistant reads and writes notes, uses queries,
  tasks, skills and Vorgänge (shared work log). Rights for each vault and folder. What the assistant reads goes to its
  provider.
- **Agent cockpit:** Claude Code in the browser and on the phone, each person in their own isolated area (Linux and
  Raspberry Pi). Access to the home network on request, enabled only by the owner for each person.
- **Computer agent:** Claude works on your own Windows PC and reports to backsAIde; commands only if you allow them on
  the PC.
- **Import and export:** import from Obsidian, Evernote, Notion, Joplin, Google Keep and other programs. Export as
  Markdown ZIP, Word and Excel, moving a whole vault.
- **Server identity:** the app and the Rechner agent check before every send that they talk to your server; a check
  word for Claude; a warning about foreign certificates for your address.
- **Waking:** the Rechner agent and the app wake sleeping servers (PC, Mac, NAS) in the home network, a wake station on
  the way.
- **Android app:** same interface as in the browser, offline copy with later sync.
- **Operation:** HTTPS with Let's Encrypt or a home network certificate, daily backup, restore in the browser, signed
  updates, uninstallers for all platforms, "What's new" after every update. Optional and off by default: automatic
  update as well as heartbeat and alarm to a monitoring service.

## Installation

Ready-made packages: [Releases](https://github.com/backsAIde/backsAIde/releases). Every package contains a handbook as
PDF and the skill `backsaide-installieren`, with which Claude guides you through the installation.

| Platform | Folder | Note |
| --- | --- | --- |
| Raspberry Pi 4 (set up from the Windows PC) | `installer/windows`, `installer/pi` | writes the memory card and sets up the Pi |
| Linux (Debian, Ubuntu; x64 and arm64) | `installer/linux` | also for cloud servers |
| NAS with Docker | `installer/nas` | guide `ANLEITUNG-NAS.md`, English `NAS-GUIDE-EN.md` |
| Mac | `installer/mac` | macOS 12 or newer, **completely untested** |
| Windows as server | `installer/windows-server` | |

> **Note on the Mac:** The Mac version is completely untested. It has never been installed or used on a real Mac. Use it only to try it out, and please report problems in the issues.

Optional and off by default: automatic update (only signed releases, 48 hours waiting time, at night) and heartbeat to
a monitoring service (Healthchecks or Uptime Kuma). Only the owner of the server switches either of them on; the rights
holder receives no data from this.

From the source code (Node.js 22.13 or newer):

```
npm ci
npm run check         # build UI, type check, lint, tests
npm start             # start a development server
npm run build:server  # build the server bundle into dist/
```

Developer documentation: `docs/ENTWICKLUNG.md`.

## Related: tokenspAIre

[tokenspAIre](https://github.com/backsAIde/tokenspAIre) is a separate, free tool for Claude Code (MIT license). It measures the fixed baseline of tokens every step reads, lowers it without deleting anything and compares usage before and after. Every change can be undone. It works without backsAIde too.

## License

Copyright (C) 2026 Timo Kaepplinger.

backsAIde is free software: you may use, share and change it under the terms of the GNU Affero General Public
License, version 3 or (at your option) any later version, privately and commercially and free of charge. License text:
`LICENSE.txt`, copyright notice: `NOTICE`, licenses of third-party components: `LIZENZEN.md`. Anyone who offers a
changed version over a network must offer its source code to the users (AGPL section 13). Anyone who changes
backsAIde sets `SOURCE_URL` in `packages/core/src/index.ts` to their own repository for this; the source code links in
the app and on the page `/download` point there.

Timo Kaepplinger uses the name backsAIde for the original project. Please share changed versions under a different
name; this does not limit the rights under the AGPL.

Obsidian, Evernote, Notion, Joplin, Google Keep, Logseq, Claude, Anthropic, Raspberry Pi, GitHub, Healthchecks, Uptime
Kuma and other names mentioned here are trademarks of their owners. They are only named in a descriptive way (for example as an import source); backsAIde
is not connected with them.



**No warranty:** backsAIde is provided free of charge and without warranty, as far as the law allows (AGPL sections 15
and 16). Statutory liability for intent and gross negligence, for injury to life, body or health and under the German
Product Liability Act (Produkthaftungsgesetz) remains unaffected.

**No support promise:** There is no promised support. Updates are released voluntarily, without any commitment.
This also applies to the automatic update: it is a convenience, not a promise that updates will be released or will be
free of errors.

## Contributing and security

- Contributions: `CONTRIBUTING.md` (Developer Certificate of Origin, clean room rule).
- Please report security issues confidentially: `SECURITY.md`.
- Privacy of the software: `DATENSCHUTZ.md`. Legal notice: `IMPRESSUM.md`.
- Do you use backsAIde in a club or a company? We are happy to hear about it at info@backsAIde.de. Voluntary, nothing
  is reported automatically.

Older versions up to 6.x are kept read-only in the archive; only 8.x is developed further.
