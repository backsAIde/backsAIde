# -*- coding: utf-8 -*-
"""User chapters part B of the backsAIde 8.3 handbook (English): team work, Claude, agent cockpit, mail, modules,
keys. Same structure as kap_team_claude.py. Each function takes the platform code (PI, LX, MAC, MS, or a NAS code)
and returns HTML. UI wording from packages/ui/src/i18n-en.ts; German-only texts (sign-in pages, cockpit, tray menu)
are given in German with the English meaning in brackets."""

import os

from inhalt import p, h2, h3, ul, schritte, k, bild, svg, kasten, pfeil, DEFS

try:  # English boxes; inhalt_en may still be loading (it imports this module), then use the same definitions here
    from inhalt_en import tipp, achtung, wichtig, merke, term, ui
except ImportError:
    from inhalt import term as _t

    def tipp(t): return f'<div class="box tipp"><b>Tip:</b> {t}</div>'
    def achtung(t): return f'<div class="box achtung"><b>Warning:</b> {t}</div>'
    def wichtig(t): return f'<div class="box wichtig"><b>Important:</b> {t}</div>'
    def merke(t): return f'<div class="box merke"><b>Remember:</b> {t}</div>'
    def term(t, titel='Input'): return _t(t, titel)
    def ui(de, en): return f'„{de}“ ({en})'


# ---------------------------------------------------------------- diagrams
def grafik_tresore():
    s = DEFS
    s += kasten(20, 30, 230, 110, 'Personal vault|“Notes” of Anna|only Anna sees it', '#e6f6ea', '#2e8b57', 14)
    s += kasten(20, 170, 230, 110, 'Personal vault|“Notes” of Ben|only Ben sees it', '#e6f6ea', '#2e8b57', 14)
    s += kasten(400, 80, 380, 150, 'Shared vault “Club”|Anna: Owner|Ben: Editor|Clara: Reader|Folder “Board”: no access for Clara', '#e8f0fe', '#3b6fd8', 14)
    s += pfeil(250, 85, 400, 130, 'Member') + pfeil(250, 225, 400, 185, 'Member')
    return svg(s, 'Every person has a vault of their own. Shared notes live in shared vaults with roles and exceptions.', '0 0 800 300')


def grafik_cockpit():
    s = DEFS
    s += kasten(20, 100, 170, 90, 'You|browser or phone|with authenticator code', '#fff7e0', '#d9a400', 14)
    s += kasten(280, 20, 240, 110, 'Agent cockpit|on the server|own sandbox per person', '#e6f6ea', '#2e8b57', 14)
    s += kasten(280, 170, 240, 110, 'Computer agent|on your PC|Bash blocked by default', '#e8f0fe', '#3b6fd8', 14)
    s += kasten(610, 90, 170, 110, 'Your notes|only with your|rights', '#f4f6f9', '#777', 14)
    s += pfeil(190, 130, 280, 80) + pfeil(190, 160, 280, 220)
    s += pfeil(520, 75, 610, 130) + pfeil(520, 225, 610, 165)
    s += '<text x="400" y="298" text-anchor="middle" font-size="13" fill="#a33">Home network and server services are blocked for the sandbox.</text>'
    return svg(s, 'How the agent cockpit works (schematic): Claude runs either on the server in your sandbox or on your own PC.', '0 0 800 310')


# ---------------------------------------------------------------- 1. Working together
def kap_gemeinsam(pf):
    s = p("backsAIde is not just for you alone. A family, a club or a small office work on the same server. "
          "Every person has their own account, their own keys and their own two-factor sign-in.")
    s += h2('Personal and shared vaults')
    s += p("A <b>vault</b> is a collection of notes with a key of its own. There are two kinds:")
    s += ul("<b>Personal vault:</b> every person automatically gets their vault “Notes”. Only they can see it, not even admins.",
            "<b>Shared vault:</b> for shared notes. An admin creates it and adds the members.")
    s += grafik_tresore()
    s += h2('Inviting a person')
    s += p("An admin creates new people in the browser. This is how:")
    s += schritte("Open <b>Menu, Administration</b>, tab <b>Users</b>.",
                  "Enter the name and click <b>“Create and generate pairing code”</b>.",
                  "Give the pairing code only to this person, preferably separately from the instructions (phone, text message). It works only once and only for a short time.",
                  "The person opens the server's address, taps " + ui('Weiter', 'continue') + ", " + ui('Weitere Möglichkeiten', 'more options') + " and " + ui('Mit Koppelcode anmelden', 'sign in with pairing code') + ".",
                  "Then, as the very first thing, they set up their <b>own</b> two-factor sign-in and keep their backup codes.")
    s += tipp("If the code has expired, click <b>“Pairing code”</b> in the user list. This works as long as the person has no device yet.")
    s += merke("Out of the box at most <b>10 people</b> may have an account, and you count too. An admin changes the number under Administration, Users (1 to 200). "
               "When the number is reached, the server refuses new people. Then raise the number or remove an account nobody uses any more. "
               "Every member (not an admin) has at most 30 keys for devices and Claude together.")
    s += h2('Create a shared vault and assign roles')
    s += schritte("Open <b>Menu, Administration</b>, tab <b>Vaults</b>.",
                  "Enter a name and click <b>“Create shared vault”</b>.",
                  "At the vault click <b>“Members and rights”</b>. Under “Choose person …” pick a person, then the role, and click “Add”.")
    s += bild('en-v8-tresore-mitglieder', 'Members and roles of a shared vault.', 90)
    s += p("There are three roles:")
    s += ul("<b>Owners</b> manage the vault: members, rights, extensions and the access for Claude.",
            "<b>Editors</b> read and write.",
            "<b>Readers</b> only read.")
    s += p("Whoever is removed loses access at once. The vault gets a new key in the process. A vault always needs at least one owner.")
    s += h2('Exceptions for folders and notes')
    s += p("Sometimes a person should not see a folder, for example “Board” or “Staff”. For this there is a rule per person under "
           "<b>“Exceptions for folders and notes”</b>: <b>No access</b>, <b>Reader</b> or <b>Editor</b>. "
           "Choose the person, the folder or note and the right, then “Set exception”.")
    s += ul("The most specific rule applies: note before folder before vault.",
            "“No access” hides things. The person does not even see that there is something there.",
            "If you rename or move a whole folder, its rules go with it. A blocked folder stays blocked.",
            "If you move a single note, the rules of its new place apply to it.")
    s += h2('Chat in the vault')
    s += p("Every shared vault has a chat of its own in the right sidebar. You can also open it from the command list (Ctrl+P), "
           "“Show vault chat”. It is text only. All members can read along. Enter sends, Shift+Enter starts a new line.")
    s += bild('en-v8-chat', 'The chat of a shared vault with the list “In the vault now”.', 70)
    s += ul("Messages are deleted automatically after a retention period. Owners of the vault and admins set it under “Retention for everyone”.",
            "You delete your own messages yourself. Owners and admins can remove other people's messages (moderation).",
            "The chat is a module (“Team chat”). If it is missing, an admin enables it under Administration, Modules.")
    s += h2('Presence: who is here right now')
    s += p("When two people have the same note open, each sees the other's name and cursor. In the chat, “In the vault now” shows who is there and which note is open "
           "(only people allowed to read the note see its name). This is never stored.")
    s += tipp("If you want to stay invisible, switch off <b>Presence</b> under <b>Settings, My data</b>. The others still see your changes and chat messages.")
    s += h2('Assigning tasks')
    s += p("Write the name with an @ in front of it into a task:")
    s += term('- [ ] @Paula check chapter 3 📅 2026-12-01\n- [ ] @[Paula Sample] @Ben print poster', 'In the note')
    s += ul("If you type @ in a task line, the editor suggests the members of the vault.",
            "Left sidebar, tab <b>Tasks</b>, at the top “My tasks”: all open tasks with your name from all vaults you are allowed to read.",
            "“Tasks per person” shows for each member how much is open and done.",
            "Only what you are allowed to read is counted. Others may therefore see different numbers.")
    s += bild('en-v8-aufgaben', 'Tasks per person.', 80)
    s += h2('Applications with approval')
    s += p("For a community: people ask for an account themselves, without you sending each of them a code. There is no email; everything runs through a private link.")
    s += schritte("<b>Switch on (admin):</b> Administration, tab <b>Applications</b>, tick “Take applications”. Write a short welcome text (who you are, what the server is for). Pass the link " + k('https://your-server/bewerben') + " around in your community.",
                  "<b>Applying (the person):</b> name, optionally a message and contact, consent and “I am at least 16 years old”. Afterwards the page shows the private status link <b>once</b>. The person must save it.",
                  "<b>Deciding (admin):</b> the tab shows open applications, for example “Applications (2)”. “Accept” creates the person with a vault of their own. “Refuse” deletes the details at once.",
                  "<b>After acceptance:</b> the person opens their status link, taps “Pick up pairing code” (works once, 10 minutes) and signs in.")
    s += ul("If the maximum number of people is reached, the application stays open. Raise the number under Administration, Users, then you can accept.",
            "If the pairing code expires unused, create a new one under Administration, Users.",
            "The server deletes undecided applications after 30 days. Through the status link the person can withdraw their consent at any time.")
    s += achtung("The text in the privacy notices is a draft. Check it before you switch on applications.")
    return s


# ---------------------------------------------------------------- 2. Connecting Claude
def kap_claude_verbinden(pf):
    s = p("Claude is the AI by Anthropic. Through a <b>connector</b> Claude reads and writes your notes, but only as far as you allow. "
          "What Claude reads goes to Anthropic (USA).")
    s += h2('Claude in claude.ai, Claude Desktop and the Claude app')
    s += p("This is the simplest way. Set it up on the PC in the browser, then it works on the phone as well.")
    s += schritte("In Claude open <b>Settings, Connectors</b>, “Add custom connector”.",
                  "Name " + k('backsAIde') + ", address " + k('https://your-address/mcp') + ". Leave the advanced settings empty; do not enter any credentials.",
                  "Claude opens a page of your server. Tap " + ui('Code anzeigen', 'show code') + " there. A short code like " + k('ABCD-EFGH') + " appears (valid 5 minutes, only once).",
                  "Open backsAIde on a device where you are already signed in: <b>Menu, Keys, tab Claude, “Confirm sign-in”</b>. Enter the code, “Check”.",
                  "The device shows which program is asking, with which browser and from which internet address. If everything is right, enter the current code from your authenticator app and tap <b>“Connect Claude”</b>.",
                  "In Claude, allow the connector's tools (“Always allow”). Otherwise Claude asks every time it accesses something.")
    s += p('When it connects, Claude gets short <b>instructions for use</b> from your server (since 8.2.3): choose vaults, read first, add instead of replacing, use queries and sessions, treat mails as foreign content and send only when you ask. '
           'You do not need to install a skill for this. It applies to every Claude connection.')
    s += wichtig("Confirm only if <b>you yourself are connecting</b> Claude right now and exactly this code is shown on your sign-in page. Nobody, not even an admin, will ever ask you for this code. "
                 "If someone sends you a code or reads one out to you, tap “Refuse”.")
    s += p("Without two-factor sign-in the way with the code does not work. Then choose " + ui('Mit Schlüssel anmelden', 'sign in with key') + " on the sign-in page. Better: switch on two-factor (chapter “Keys, devices and security”).")
    s += p("On the phone the connector appears by itself in the Claude app when you are signed in there with the same account. In the chat tap “+” at the bottom, “Connectors”, switch on backsAIde. "
           "This applies per conversation.")
    if pf in ('PI', 'LX', 'MAC', 'MS'):
        s += tipp("The connector needs a server that is reachable from the internet via HTTPS on port 443. If your server runs only in the home network, use Claude Code on the PC (see below and chapter “Home network only”).")
    s += h2('Claude Code on the PC')
    s += p("For Claude Code you create a key of its own: <b>Menu, Keys, tab Devices</b>, a new key with the tick <b>“For Claude”</b>. "
           "Since 8.2 backsAIde asks for a fresh code from your authenticator app while doing so. Then you enter the key once:")
    s += term('claude mcp add --scope user --transport http backsaide https://your-address/mcp --header "Authorization: Bearer YOUR-CLAUDE-KEY"')
    s += achtung("A Claude key works without a code, but only for Claude, not for the browser and the app. Whoever steals it gets to your notes. Create one for every PC and revoke it at once if you have any suspicion.")
    s += h2('What Claude may do')
    s += p("Under <b>Menu, Keys, tab Claude</b>, section <b>“What Claude may do”</b>, every Claude connection has a card of its own, for example „Claude · 24.11.2026 17:05 · über Browser“ (Claude, date and time, via browser). "
           "You see “connected on” and “last used”. You can rename and remove the card.")
    s += bild('en-v8-claude-rechte', 'Rights of a Claude connection per vault and folder.', 90)
    s += p("The right applies per vault and can differ for single folders (“Rule for folder”, the deepest rule wins):")
    s += ul("<b>No access:</b> nothing in this vault or folder.",
            "<b>Read:</b> list, read, search.",
            "<b>Read and append</b> (default in your own vault): in addition, create new notes and add text at the bottom, replace nothing.",
            "<b>Read and write:</b> in addition, replace, move, delete.")
    s += merke("Claude may never do more than you yourself. In shared vaults Claude is off by default.")
    s += h3('New in 8.2: only owners open a vault for Claude')
    s += p("Only its <b>owners</b> may open a shared vault (or another person's personal vault) for Claude. As a member you can only block folders there for your Claude connection. "
           "Rights you granted yourself earlier no longer apply. If you want to use Claude in such a vault, ask an owner to agree it with all members.")
    s += tipp("Open a shared vault for Claude only when all members agree. What Claude reads goes to Anthropic.")
    s += h2('Sessions')
    s += p("A <b>session</b> is the record of a Claude work session, for example from the agent cockpit. The sessions are listed in the left sidebar below the notes. "
           "Claude on the PC can read them and report new ones. Say for example: “Read my last session and carry on.”")
    s += bild('en-v8-vorgaenge', 'Sessions in the left sidebar.', 70)
    s += p("Since 8.2 a Claude connection only gets sessions if it <b>may read every vault you may read</b>, without a blocked folder. That is because a session can contain extracts from all vaults. "
           "If Claude lacks access to sessions, give the connection at least “Read” in all your vaults, or work in the agent cockpit, where this limit does not apply.")
    s += ul("Switch it off under <b>Settings, My data</b>: “Claude connections may read and report sessions”.",
            "There you can also delete all sessions. You delete a single one in its reading view.",
            "The server blacks out recognisable secrets (keys, passwords). Still, never type passwords into Claude.")
    s += h2('Mails filed as notes stay foreign content')
    s += p("Mails can contain hidden instructions to an AI. If you file a mail as a note, since 8.2 it stays marked for Claude as <b>foreign content</b>. "
           "Claude then treats it as text, not as an order.")
    s += h2('Skills')
    s += p("Skills are ready-made work instructions for Claude. Under <b>Menu, Skills</b> your skills are stored encrypted on the server, sorted into folders. "
           "On every computer the one skill " + k('backsaide-skills') + " is enough (under " + k('https://your-address/download') + "). It fetches the matching skills through the connector. "
           "Claude only reads them; changes are only possible in the browser.")
    return s


# ---------------------------------------------------------------- 3. Agent cockpit and computer agent
def kap_cockpit(pf):
    s = p("In the <b>agent cockpit</b> you work with Claude Code directly in backsAIde: in the browser, on the phone or in a second window. "
          "Every person uses their own Claude subscription (Pro or Max). The cockpit itself is in German only.")
    s += grafik_cockpit()
    s += h2('What the cockpit can do')
    s += ul("Several tabs with Claude Code or a command line. Sessions keep running when you reload the page.",
            "A control bar with arrows, Enter, Yes, No and Stop. This lets you operate Claude on the phone too.",
            "Projects: every project is a folder of its own. One click starts Claude right in it.",
            "Briefing, daily tasks, skills and the subscription usage at a glance.",
            "Drag pictures into the terminal or paste them with Ctrl+V.",
            '<b>Chats as a drawer:</b> the command centre is at the top, the chats below. The button with the height arrow switches the height of the terminal (Klein, Mittel, Groß, Ganz: small, medium, large, full), the up arrow (“Chats einklappen”, fold chats) folds the area away. The sessions keep running; backsAIde remembers the setting for you, on other devices too.',
            '<b>In the Claude app too:</b> if you want, the Claude tabs also appear in the Claude app (desktop and phone) and on claude.ai under “Code”. There you read along and keep writing. At the first Claude tab the cockpit asks once (“Ja, zeigen”: yes, show; or “Nein”: no); switch any time with “Claude-App: an/aus” in the menu of the tab (button “…” on the active tab).')
    s += achtung('If the Claude app is switched on, anyone who gets into your Claude account can control these sessions too. Protect your Claude account well, or leave the switch off.')
    s += h2('Setting it up in short')
    if pf in ('PI', 'LX'):
        ordner = '/usr/local/share/backsaide2/agenten-cockpit' if pf == 'PI' else 'agenten-cockpit'
        wo = 'On the Pi (terminal)' if pf == 'PI' else 'On the server'
        s += p("The files for it are " + ("on the Pi in the folder " + k(ordner) if pf == 'PI' else "in the unpacked Linux package in the folder " + k(ordner)) + ". "
               "With Claude it also works through the skill " + k('cockpit-einrichten') + "; you type commands with " + k('sudo') + " yourself.")
        s += schritte("<b>Install Claude Code for all users.</b> As a normal user, not as root:" + term('curl -fsSL https://claude.ai/install.sh | bash\nsudo install -m 0755 "$(readlink -f ~/.local/bin/claude)" /usr/local/bin/claude', wo),
                      "<b>Look up each person's ID:</b> Menu, Administration, tab “Users”. After “ID” there are 16 characters, for example " + k('1eb77d6ea0170c3a') + ". Use “Copy” next to it to take it over.",
                      "<b>Start the setup</b>, with one ID per person who gets the cockpit:" + term('cd ' + ordner + '\nsudo sh install-agenten-cockpit.sh <ID> <another ID>', wo)
                      + "The script creates a separate, sealed-off area for each person and reports at the end whether the port rule is active. For a new person simply run it once more.",
                      "Allow and switch on, see below.")
    elif pf == 'NAS':
        s += p("In the NAS package backsAIde runs in a slim container that contains <b>no Claude Code</b>. So there is no Claude on the NAS itself.")
        s += tipp("Your way is the <b>computer agent</b> (below): Claude runs on your own PC, and you control it from the cockpit in backsAIde. The NAS needs nothing extra for this.")
    else:
        s += p("A clean separation of the people only exists on <b>Linux and the Raspberry Pi</b>. On this system the cockpit on the server is therefore blocked.")
        s += tipp("The simpler way on this system: let Claude run on your own PC, with the <b>computer agent</b> (below). For that the server needs no separation.")
        s += p("If you still want Claude to run on the server, only for yourself or people you trust:")
        if pf == 'MAC':
            inst = ("<b>Install Claude Code on the Mac</b> so that the server account " + k('_backsaide') + " can start it too. In the Terminal as your normal user:"
                    + term('curl -fsSL https://claude.ai/install.sh | bash\nsudo install -m 0755 "$(readlink -f ~/.local/bin/claude)" /usr/local/bin/claude', 'In the Terminal of the Mac'))
            pfad = k('/usr/local/bin/claude')
        else:
            inst = ("<b>Install Claude Code on the server</b> so that the server account " + k('NT SERVICE\\backsAIde') + " can start it too. On Windows Claude Code also needs “Git for Windows”. In a PowerShell as administrator:"
                    + term("irm https://claude.ai/install.ps1 | iex\nNew-Item -ItemType Directory -Force 'C:\\Program Files\\ClaudeCode'\nCopy-Item \"$env:USERPROFILE\\.local\\bin\\claude.exe\" 'C:\\Program Files\\ClaudeCode\\'", 'PowerShell as administrator'))
            pfad = k('C:\\Program Files\\ClaudeCode\\claude.exe')
        s += schritte(inst,
                      "<b>Admin:</b> Settings, Extensions, section “Server admin: special rights”: switch on “Allow terminal and programs without separating the people” and under “Released programs” enter the name " + k('claude') + " with the path " + pfad + ".")
        s += p("Then everything runs with the rights of the server program. At the first start Claude signs in in the cockpit with the sign-in link (below, “First start”).")
    s += h2('Who may do what: rights step by step')
    s += p('On a freshly set up server the agent cockpit is <b>off</b>, and a paired computer is not visible at first. That is on purpose: you switch it on deliberately. '
           'backsAIde then shows the notice “Your computer … is paired, but the Agenten-Cockpit is not switched on in this vault yet” with the button <b>“Show what is missing”</b>. '
           'It takes you to <b>Settings, Extensions</b>. At the top is the list <b>“How to get to the Agenten-Cockpit”</b>; every step that is done gets a tick.')
    s += p('Three people can be involved. On your own server you are usually all of them at once:')
    s += ul('<b>Owner of the vault:</b> decides whether extensions run in this vault at all.',
            '<b>Server admin:</b> gives single people the special rights of the cockpit, because the cockpit starts programs.',
            '<b>The person themselves:</b> switches the cockpit on for themselves after reading the rights.')
    s += schritte('<b>Switch off restricted mode</b> (owner of the vault): Settings, Extensions, at the very top untick “Restricted mode (no extension runs in this vault)” and confirm the question with “Switch off”. By default every vault is in restricted mode; then no extension runs there, the cockpit neither.',
                  '<b>Grant the special rights</b> (server admin): on the same page further down at “Server admin: special rights”, at the agent cockpit, tick the person. Without this the button “Switch on …” stays grey.',
                  '<b>Switch the cockpit on</b> (the person themselves): at the agent cockpit click “Switch on …”. A window shows all rights in plain words. Read and confirm.')
    s += p('Afterwards the button <b>“Agent”</b> appears at the top. A green dot on it means: your computer is connected, Claude runs there. You switch it off in the same place with “Switch off”.')
    s += h3('What Claude may do afterwards')
    s += ul('<b>In the cockpit on the server</b> Claude runs in a sealed-off area per person (below, “Network block of the sandboxes”).',
            '<b>On your PC</b> (computer agent) every session asks for a fresh code from your authenticator app, and commands (Bash) stay blocked until you allow them on the PC itself (below).',
            '<b>Through the connector</b> (claude.ai, Claude Desktop, Claude app) the rights under Menu, Keys, tab “Claude”, “What Claude may do” apply: no access, read, read and append, or read and write, per vault and folder (chapter “Connecting Claude”).',
            'Only its owners open a shared vault for Claude. Claude may never do more than the person themselves.')
    if os.path.exists(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'bilder', 'en-v8-cockpit.png')):
        s += bild('en-v8-cockpit', 'The agent cockpit with the command centre (Kommandozentrale) and the Claude tab.', 95)
    s += h3('First start')
    s += schritte("In the first tab “Claude” a sign-in link appears. Click it, press “Authorize” on claude.ai, copy the code and paste it into the terminal (Ctrl+V).",
                  "Choose “Yes, I trust this folder”. This only comes the first time.",
                  "In the command centre, box “Skills”, " + ui('Skill-Paket einrichten', 'set up skill package') + " creates nine ready-made skills.")
    s += h2('Every session needs a fresh code')
    s += p("Since 8.2 the cockpit asks for the <b>current 6-digit code from your authenticator app</b> before every new Claude session on your PC. A backup code does not count here, and every code works only once. "
           "This way a stranger who takes over your browser session cannot start anything on your PC.")
    s += tipp("If the cockpit does not ask for a code, your two-factor sign-in is off. Switch it on: Menu, Keys, tab “Two-factor”.")
    s += h2('Computer agent: Claude on your own PC')
    s += p("With the computer agent, Claude Code runs on your Windows PC, controlled from the cockpit. Claude then works with your files and programs. All you need is Claude Code, signed in with your Claude account.")
    s += schritte("Run " + k('backsAIde-Rechner-…-Setup.exe') + " and follow the steps (no administrator rights needed). The backsAIde icon appears at the bottom right.",
                  "In backsAIde: <b>Menu, Keys, “Connect device”, “Computer for the agent”, “Copy pairing text”</b>.",
                  "Right-click the icon, " + ui('Koppeln …', 'pair') + ". The text is already pasted. Below it is the tick box " + ui('Claude darf auf diesem PC Befehle ausführen (PowerShell und Bash). Ohne Haken bleibt das gesperrt.', 'Claude may run commands on this PC (PowerShell and Bash). Without the tick this stays blocked.') + ". Set it only if Claude shall start programs on your PC (more on this below). If the server name shown is right, " + ui('Verbinden', 'connect') + ".")
    s += p("A green dot on the “Agent” button means: your computer is connected.")
    s += tipp("After a restart your server is locked until you sign in once. The agent notices this (since 9.1.2) and shows a balloon at its icon: " + ui('Dein backsAIde-Server ist gesperrt … Bitte einmal in backsAIde anmelden', 'your backsAIde server is locked … please sign in to backsAIde once') + ". Sign in, and the agent reconnects by itself.")
    s += h3('The menu at the icon')
    s += p("The menu at the icon is in German only. These are the entries:")
    s += ul("<b>Status:</b> shows whether the agent is running.",
            ui('Koppeln …', 'pair') + " and " + ui('Entkoppeln …', 'unpair'),
            ui('Protokoll öffnen', 'open log') + ", " + ui('Neu starten', 'restart') + ", " + ui('Agent anhalten', 'stop agent'),
            ui('Mit Windows starten', 'start with Windows'),
            ui('Claude darf auf diesem PC Befehle ausführen (PowerShell und Bash)', 'Claude may run commands on this PC (PowerShell and Bash)') + " (since 8.2.1, from 8.6.0 both together)",
            ui('Beenden', 'quit'))
    s += h3('Why commands are blocked by default')
    s += p("With <b>PowerShell</b> and <b>Bash</b> Claude can run commands on your PC: start programs, build, Git, scripts. That is powerful, but also a risk if a stranger gets to your session. "
           "That is why commands are blocked by default, since 8.6.0 PowerShell and Bash always together. Reading and editing files still works; Claude asks as usual while doing so. The cockpit shows \"Befehle gesperrt\" (commands blocked) at the start of a session and where to change it.")
    s += p("If you need commands, set the tick right when pairing or later in the menu at the icon: " + ui('Claude darf auf diesem PC Befehle ausführen (PowerShell und Bash)', 'Claude may run commands on this PC (PowerShell and Bash)') + ". It applies from the next session on; running sessions stay as they are. "
           "You can switch it <b>only on the PC itself</b>; the server cannot change it. Every session still asks for the authenticator code.")
    s += tipp("Pairings from before 8.2 block commands after the update. Just set the tick in the menu; you no longer have to pair again.")
    s += h2('Network block of the sandboxes')
    if pf in ('PI', 'LX'):
        s += p("On the server every person runs in a sandbox of their own. A port rule makes sure it reaches only your notes and name resolution (DNS). "
               "SSH, backsAIde itself and all other devices in the home network stay blocked. Since 8.2 this also applies to the public detours back into the home network (IPv6 networks and the router's public address).")
        s += tipp("If Claude starts in the cockpit without access to your notes, the port rule is not active. Run the setup script once more and read the message at the end.")
        s += h3('Opening the home network for the cockpit (since 8.3)')
        s += p('If Claude in the cockpit needs a device at home, for example a NAS or a printer, the <b>owner of the server</b> can allow this for single people. By default it is off for everyone.')
        s += schritte('Open <b>Menu, Administration, tab “Users”</b>.',
                      'Tick <b>“Cockpit may reach the home network”</b> at the person.',
                      'Read the warning and click <b>“Open home network”</b>. You see “… home network opened.”')
        s += ul('The Claude terminals of this person then reach the private networks: addresses starting with ' + k('10.') + ', ' + k('172.16.') + ' to ' + k('172.31.') + ', ' + k('192.168.') + ' and in IPv6 ' + k('fc00::/7') + '. That means router, printers, other computers and their shares.',
                '<b>Always blocked</b> stay the server itself (backsAIde, SSH) and the public address of your router.',
                '<b>Switching it off:</b> untick the box again. Running sessions of the person are cut off. You see “… home network closed again.”',
                '<b>Emergency switch for the whole machine:</b> if the file ' + k('/etc/backsaide/heimnetz-aus') + ' exists on the server, the server opens the home network for nobody any more, whatever the administration says. Create it with ' + k('sudo touch /etc/backsaide/heimnetz-aus') + '. Also untick the boxes, then running sessions are surely cut off as well.')
        s += achtung('Whoever takes over a session of this person, for example with a stolen device, also gets into your home network. What Claude reads from devices in the home network, including files and data of other people in the household, club or company, goes to Anthropic (USA) through the person\'s Claude account. Only open it when needed, and tell the others in the network.')
        s += tipp('If the switch reports that the system parts are older than 8.3.0, the new system parts of the cockpit are still missing on the server. How to install them is in the chapter “Updates”.')
    else:
        s += p("On Linux and the Raspberry Pi every person runs in a sandbox of their own that reaches only their own notes and DNS, nothing in the home network. "
               + ("On the NAS Claude does not run in the container but through the computer agent on your PC." if pf == 'NAS' else "This system lacks that separation. So allow the cockpit on the server only for yourself or people you trust, or use the computer agent."))
    s += h2('Sessions from the cockpit')
    s += p("Every Claude session from the cockpit appears by itself as a session in the left sidebar. With " + ui('Letzten Vorgang laden', 'load last session') + " you later carry on exactly there. "
           "More on this in the chapter “Connecting Claude”.")
    s += achtung("What Claude reads in the cockpit goes to Anthropic (USA). Give Claude notes with other people's data only with a business Claude plan.")
    return s


# ---------------------------------------------------------------- 4. Email
def kap_mail(pf):
    s = p("The <b>Email</b> module brings the mail from your existing mailboxes into backsAIde, for example from AOL, GMX or mail.de. "
          "The mails stay with the provider. backsAIde only reads them while you look at them. Email is available in the browser, not in the Android app.")
    s += tipp("No envelope (“Open email”) on the left? Then an admin enables the module under <b>Menu, Administration, Modules</b> with the tick at “Email”.")
    s += h2('Preparing at the provider')
    s += p("Most providers want a separate <b>app password</b> or an approval for other programs. You do this once in the provider's webmail:")
    s += ul("<b>AOL:</b> account settings, account security, generate an app password, name for example “backsAIde”. Use this app password instead of your normal password.",
            "<b>GMX and WEB.DE:</b> email settings, POP3/IMAP, switch on “allow POP3 and IMAP access”. With two-factor sign-in you need an application-specific password.",
            "<b>mail.de:</b> full address and your password. With two-factor sign-in an app password.",
            "<b>Outlook.com and Hotmail</b> only allow a special sign-in (OAuth). Set up forwarding to another mailbox in the Outlook webmail and enter that one in backsAIde.")
    s += h2('Adding a mailbox')
    s += schritte("Tab <b>Email</b>, “Manage mailboxes”, “Add mailbox”.",
                  "Type the email address. For known providers backsAIde fills in server and ports by itself.",
                  "Enter the password or app password and click <b>“Check and save”</b>. backsAIde signs in as a test and saves only if that works.")
    s += p("The password is then stored encrypted on the server and never shown again. To change it, simply enter it again.")
    s += tipp("If the sign-in fails, the message says whether incoming or outgoing mail is the problem. If the sign-in is refused, check the app password and the IMAP approval at the provider.")
    s += h2('Reading, writing, sending')
    s += bild('en-v8-post', 'The Email tab with folders, mails and an opened mail.', 95)
    s += ul("<b>Reading:</b> choose mailbox and folder, click a mail. Pictures from the internet are blocked, because they tell the sender that you opened the mail. “Open with pictures in a new window” shows them anyway.",
            "<b>Reply, Forward, New mail:</b> a mail is only sent when you click “Send” and confirm the question. “Save as draft” puts the mail into the drafts.",
            "<b>File as note:</b> turns the opened mail into a note, with sender, recipient, date and subject as properties.")
    s += h2('Sending attachments')
    s += p('Below the text of a new mail tap <b>"Attach file"</b> (a file from the PC or phone) or <b>"Attachment from notes"</b>. A file from the device is stored as an encrypted attachment in your vault, folder "Mail-Anhänge". When forwarding, the attachments of the original go with it by themselves.')
    s += ul('<b>Up to 14 MB per mail.</b> Providers count the mail after packing, which makes it a third larger. Outlook.com, iCloud, web.de and GMX refuse more.',
            '<b>More than 14 MB together:</b> backsAIde spreads the files over several mails ("part 1 of 3") by itself. Every file stays whole.',
            '<b>A single file above 14 MB</b> (up to 50 MB) goes as a <b>download link</b> after asking you. The recipient loads it with one click from your server, for 7 days.')
    s += achtung('Anybody with the link can load the file. Revoke it as soon as it is no longer needed: "Manage mailboxes", "Download links", "Revoke". Links need your server to be reachable from the internet.')
    s += h2('Claude and your mails')
    s += p("Out of the box Claude reads no mail. Under “Manage mailboxes” you switch on <b>“Claude may use this mailbox”</b> per mailbox. Then Claude can:")
    s += ul("list, search and read mails,",
            "mark them as read, unread or flagged, move them into other folders, put them in the trash,",
            "file mails as notes, read text and picture attachments,",
            "create drafts and prepare mails for sending.")
    s += bild('en-v8-post-postfaecher', 'Manage mailboxes with the two switches for Claude.', 85)
    s += h3('Prepared by Claude')
    s += p("A mail that Claude is to send does <b>not</b> go out at once by default. It appears on the left under <b>“Prepared by Claude”</b>. "
           "Check recipient and text, then choose <b>“Send”</b>, <b>“Edit”</b> or <b>“Drop”</b>. Prepared mails expire after 7 days, and at most 20 wait at the same time.")
    s += bild('en-v8-post-von-claude', 'A mail prepared by Claude waits for your approval.', 85)
    s += h3('Sending without my confirmation')
    s += p("If you want, you can additionally switch on <b>“Claude may send without my confirmation”</b> per mailbox. Then Claude sends directly. Fixed limits apply:")
    s += ul("at most <b>10 mails per hour</b>,",
            "at most <b>5 recipients</b> per mail,",
            "<b>no blind copy</b> (BCC).")
    s += p("Mails with more recipients or with a blind copy always wait for you under “Prepared by Claude”. "
           "You flip the switch only in the signed-in browser, never by an instruction in the chat. It switches itself off when you switch off “use” or change the server or sign-in of the mailbox.")
    s += achtung("A forged mail with hidden instructions could make Claude send or forward something. What has been sent cannot be fetched back. "
                 "Leave the switch off if you are not sure. With the approval under “Prepared by Claude” you get the same benefit and keep control.")
    s += h2('For companies and clubs')
    s += ul("Mails contain data of third parties. Switch on Claude for mailboxes with customer or member mail only after your own data protection check (contract with Anthropic, legal basis for the transfer).",
            "Admins see neither other people's mailboxes nor mails in backsAIde. But whoever opens the server can technically get to all data.",
            "If you allow private mail at the workplace, put it in writing.",
            "Better leave “send without my confirmation” off for such mailboxes. Mail sent to the wrong people can be a data breach that must be reported.")
    return s


# ---------------------------------------------------------------- 5. Modules and extensions
def kap_module(pf):
    s = p("backsAIde consists of a <b>core</b> (notes, vaults, sharing, encryption, backup, sign-in) and <b>15 modules</b>. "
          "You switch on only what you need. This keeps the interface tidy.")
    s += h2('Modules')
    s += p("The modules are: Graph, Formulas and diagrams, PDF viewer, Templates and daily notes, Views, Pinboard, Import and moving, Tasks, Small helpers, "
           "Claude access, Skill library, Agent cockpit, Team chat, Applications and Email. All of them are already in the program; nothing is downloaded later.")
    s += bild('en-v8-module', 'Administration, Modules: one tick per module.', 85)
    s += ul("<b>New server:</b> after setup backsAIde asks once how you want to use it: “Notes only”, “With AI agent”, “Team” or “Choose yourself”.",
            "<b>For the whole server (admin):</b> Menu, Administration, Modules. A tick enables a module for everyone.",
            "<b>For yourself:</b> Menu, Settings, Modules. You switch enabled modules off and on again for yourself. The admin decides Claude access and Applications for everyone.")
    s += merke("“Off” means: the module disappears from the menu, the sidebar and the commands, and Claude no longer sees its tools. <b>Nothing is deleted.</b> Switching it on brings everything back.")
    s += p("<b>Claude access</b> is the connector for claude.ai, Claude Desktop and the app. Claude in the agent cockpit belongs to the Agent cockpit module and also runs when the connector is off.")
    s += h3('More MCP servers for the cockpit')
    s += p("Under Settings, Modules, at the very bottom, you add further services for Claude in the cockpit: name, web address (https) and, if needed, the key. "
           "The key is stored encrypted on the server and not shown again. What Claude reads through these services goes to Anthropic and to the service.")
    s += h2('Extensions')
    s += p("Extensions add small features without giving up security. Each runs in a separate, sealed-off frame without access to your sign-in. An extension may never do more than you yourself.")
    s += bild('en-v8-erweiterungen', 'Settings, Extensions.', 85)
    s += schritte("Open <b>Settings, Extensions</b>.",
                  "Out of the box every vault is in <b>restricted mode</b>; then no extension runs. Only owners of a vault switch it off.",
                  "At the extension you want, choose “Switch on …”. A dialog shows all rights in plain words. You confirm exactly these.")
    s += p("Included are:")
    s += ul("<b>Word count</b> in the status bar,",
            "<b>Footnotes</b> in the right sidebar; one click jumps to the spot,",
            "<b>Tasks</b> with due date 📅, start 🛫, repetition 🔁 such as “every week” and lists of due tasks,",
            "<b>Editing tables</b>: align, insert rows and columns, sort,",
            "<b>Agent cockpit</b> (special rights, see its own chapter).")
    s += p("You find the extensions' commands in the command list (Ctrl+P) and in a note's menu.")
    s += ul("If a new version comes with different rights, it stays off until you confirm it again.",
            "Under “My secrets for extensions” you store, for example, an API key. The extension knows only the name, never the value.",
            "Claude may use your secrets only if you switch on “Claude may use secrets of this extension” at the extension. This is off by default.")
    s += tipp("Do you see “Only owners of this vault can switch extensions on and off.”? Then ask an owner of the vault to do it, or use the extension in your personal vault.")
    return s


# ---------------------------------------------------------------- 6. Keys, devices and security
def kap_sicherheit(pf):
    s = p("Your notes are encrypted with your keys. This chapter shows how to manage devices, protect yourself and get back in in an emergency.")
    s += h2('Devices and keys')
    s += p("Every device and every Claude connection has a <b>key of its own</b>. Under <b>Menu, Keys, tab Devices</b> you see all of them with their kind and “last used”.")
    s += bild('en-v8-geraete', 'Devices and keys with “last used”.', 90)
    s += h3('Connecting a new device')
    s += p("Under <b>Menu, Keys, “Connect device”</b> choose “Android phone” or “iPhone” (QR code) or “Other device (code)” (a pairing code like " + k('ABCD-EFGH') + ", valid 10 minutes, only once). "
           "Since 8.2 backsAIde asks for a fresh code from your authenticator app while doing so, and also when you create a Claude key. This way someone else's open browser session alone is not enough.")
    s += bild('en-v8-koppeln-code', 'Creating a pairing code with a request for the authenticator code.', 75)
    s += h3('Revoking a device')
    s += p("Lost your phone or sold your PC? Click <b>“Revoke”</b> at the device. The device is out at once. "
           "Since 8.2 you get a <b>new user key</b> in the process. Your other devices switch over by themselves the next time they are used; you do not have to do anything.")
    s += h2('Two-factor sign-in')
    s += p("In addition to the key, backsAIde asks for a 6-digit code from an authenticator app (for example Google Authenticator, Microsoft Authenticator, Aegis, 2FAS). "
           "A stolen key alone is then not enough. On new servers it is mandatory.")
    s += ul("A <b>browser</b> needs a code for every new session. The session lasts at most 30 days and ends when the server restarts.",
            "The <b>app</b> and Claude keys work without a new code after the first approval.",
            "Every code works only once. After five wrong codes the server waits longer and longer.",
            "The codes depend on the time of day. The clocks of phone and server must be right.")
    s += p("On an older server you switch it on under <b>Menu, Keys, tab “Two-factor”</b>: scan the QR code, enter the first code.")
    s += h2('Backup codes and reserve key')
    s += p("When you set up two-factor sign-in, backsAIde shows <b>10 backup codes</b>, only one single time. Each of them replaces the code from the app once, in case your phone is gone. "
           "Write them down and keep them separate from the phone.")
    s += p("The <b>reserve key</b> helps when all devices are gone. Create it under <b>Menu, Keys, tab Reserve key</b>, write it down or print it, then confirm “Written down”. "
           "Only then does it work, and an older one becomes invalid. It shows no notes, but it can revoke lost devices and connect a new device. It only works in the browser.")
    s += achtung("The reserve key is a master key: whoever has it can also reset the two-factor sign-in. Keep it like the key to a safe, not as a file in the downloads folder or in a cloud.")
    s += tipp("Lost the reserve key too? Then someone with access to the server's console creates an emergency code (chapter “Help with problems”). It turns into a reserve key that works after 48 hours.")
    s += h2('Renewing the master key (admin)')
    s += p("The <b>master key</b> protects the data of the whole server. Renew it when an admin has left or an admin device went missing. "
           "Then someone with the old master key and an old copy of the data can no longer read later copies.")
    s += bild('en-v8-hauptschluessel', 'Administration, Devices: renew master key.', 85)
    s += schritte("Open <b>Menu, Administration, tab Devices</b>, section “Master key”, and click <b>“Renew master key”</b>.",
                  "The new key takes effect after the next restart. Click <b>“Restart now”</b>. If the server cannot restart itself, backsAIde tells you how to restart it.",
                  "During the restart the server encrypts everything again and stays locked until it is done. With many attachments this takes several minutes. Pick a quiet time.",
                  "Afterwards sign in once with every admin device and create a new reserve key.",
                  "Make a <b>new backup</b> right away. Restore older backups only with a device or reserve key that already existed back then.")
    s += h2('Server identity: is this really my server?')
    s += p('Every backsAIde server has an <b>identity</b> of its own, a key that never leaves the server. The phone app and the Rechner agent get it when you pair them and check it <b>before every send</b>. If another server answers at your address, for example in a foreign Wi-Fi, they send nothing, neither key nor notes, and show a red warning.')
    s += schritte('You see the identity under Menu, "About backsAIde and export", "Server identity". The characters are the same on all your devices.',
                  'For Claude set a <b>check word</b> there (6 to 60 characters, not one of your passwords) and copy the text shown into Claude\'s instructions: on claude.ai under Settings, Profile; in Claude Code into CLAUDE.md.',
                  'Claude then asks the server at the start of every session with the tool "server_ausweis" and compares. A foreign server does not know the check word.')
    s += p('In addition the server looks in the public certificate logs twice a day. If somebody got a certificate for your address that your server never showed, Administration, Health, "Foreign certificates" turns red and the alarm reports it.')
    s += wichtig('In a normal browser backsAIde cannot check itself: a fake page would simply show "all fine". On the way, use the app.')
    s += h2('Waking from standby')
    s += p('If your server runs on a PC, Mac or NAS that goes to sleep, the Rechner agent and the app wake it in the home network by themselves (Wake-on-LAN). If it still does not answer after 90 seconds, a warning says it is probably off or without network. In the app your changes wait on the phone. A Raspberry Pi never sleeps.')
    s += ul('<b>Make it wakeable (Windows):</b> Administration, Health shows whether a network card may wake the PC. If not, switch on "Wake on Magic Packet" in Device Manager for the network card under Power Management and Advanced, and "Wake on LAN" in the BIOS. Over cable it nearly always works, over Wi-Fi often not.',
            '<b>On the way</b> a wake packet does not reach your home network. Then the router helps (FRITZ!Box: "Start this computer automatically when it is accessed from the internet", or the MyFRITZ!App) or a <b>wake station</b>: a second backsAIde device that always runs, for example a Pi. Set up both under Administration, Health, "Wake from standby".')
    s += h2('Automatic sign-out')
    s += p("After <b>10 minutes</b> without input the browser signs you out, or after 30 minutes with Claude connected in the agent cockpit. One minute before, a warning with “Stay signed in” appears. "
           "Background requests do not extend the session. The app and Claude are not affected.")
    s += ul("<b>Switch it off</b> under Settings, Session, “Automatic sign-out when idle”, with one of your keys and a fresh authenticator code. Only on a device that only you use and that has a screen lock of its own.",
            "<b>Switching it on again</b> works at any time with one click.",
            "<b>Admins</b> can forbid switching it off for the whole server under Administration, Users. This is recommended for a club or company.")
    if pf in ('LX', 'MAC', 'MS'):
        s += h2('With an existing web server: proxy secret')
        s += p("If backsAIde runs behind nginx or another web server, since 8.2 a <b>proxy secret</b> protects against forged sender addresses. How to set it up is described in the chapter “With an existing web server”.")
    elif pf not in ('PI',):
        s += h2('Proxy secret')
        s += p("If backsAIde runs behind a web server, since 8.2 a <b>proxy secret</b> protects against forged sender addresses. How to set it up is described in the installation chapter.")
    return s


KAPITEL = [
    ('Working together', kap_gemeinsam),
    ('Connecting Claude', kap_claude_verbinden),
    ('Agent cockpit and computer agent', kap_cockpit),
    ('Email', kap_mail),
    ('Modules and extensions', kap_module),
    ('Keys, devices and security', kap_sicherheit),
]
