# -*- coding: utf-8 -*-
"""English handbook for backsAIde, platform part (same structure as inhalt.py, which is the source of truth).
Platforms: PI (Raspberry Pi 4 via a Windows PC), LX (Linux server / cloud), MAC (Mac as a server), MS (Windows server).
The chapters on daily use come from kap_arbeiten_en.py and kap_team_claude_en.py; kapitel(pf) puts everything together.
The program interface is English (button names here follow packages/ui/src/i18n-en.ts). The pages before sign-in
(setup page, sign-in page), the installers and the tray menu of the computer agent speak German; for those the
German wording is given with the English meaning in brackets. inhalt_nas.py reuses chapters and pieces from here
(version LX) with targeted replacements, so keep the passages it replaces word for word."""
from inhalt import (DATEN, DEFS, IIS_APPCMD, PROTOKOLL, SERVERBEFEHL, SICHERUNG, bild, checkliste, code, esc, faq, h2, h3, k, kasten,
                    p, pfeil, schritte, svg, term as _t, ul)

# The version comes from package.json, so the handbook never shows an old one.
import json as _json, os as _os
VERSION = _json.load(open(_os.path.join(_os.path.dirname(_os.path.abspath(__file__)), '..', '..', 'package.json'), encoding='utf-8'))['version']
STAND = '8 December 2026'
COPYRIGHT = 'Copyright (C) 2026 Timo Kaepplinger, Hagenbach (Germany). Free software under the AGPL-3.0-or-later.'

PLATTFORMEN = {
    'PI': {'titel': 'Raspberry Pi 4', 'paket': f'backsAIde-{VERSION}-PI', 'unter': 'Your own notes server on a Raspberry Pi 4 at home, set up from a Windows PC'},
    'LX': {'titel': 'Linux server and cloud', 'paket': f'backsAIde-{VERSION}-Lx', 'unter': 'Your own notes server on a Linux server (Debian, Ubuntu), at home or at a hosting provider in the cloud'},
    'MAC': {'titel': 'Mac as a server', 'paket': f'backsAIde-{VERSION}-Mac', 'unter': 'Your own notes server on a Mac (macOS 12 or newer)'},
    'MS': {'titel': 'Windows server', 'paket': f'backsAIde-{VERSION}-MS', 'unter': 'Your own notes server on Windows Server 2016 or newer (also Windows 10 and 11)'},
}

# ---------------------------------------------------------------- small building blocks (English labels)
def tipp(t): return f'<div class="box tipp"><b>Tip:</b> {t}</div>'
def achtung(t): return f'<div class="box achtung"><b>Warning:</b> {t}</div>'
def wichtig(t): return f'<div class="box wichtig"><b>Important:</b> {t}</div>'
def merke(t): return f'<div class="box merke"><b>Remember:</b> {t}</div>'
def term(t, titel='Input'): return _t(t, titel)
def ui(de, en):
    """German wording of a screen that only speaks German (setup and sign-in page, installers, tray menu)."""
    return f'„{de}“ ({en})'

WO_BEFEHL = {'PI': 'On the Pi (terminal in the Remote Desktop session)', 'LX': 'On the server', 'MAC': 'In the Terminal of the Mac',
             'MS': 'In a PowerShell as administrator', 'NAS': 'In the container terminal'}

# ---------------------------------------------------------------- graphics
def grafik_ueberblick(pf):
    server = {'PI': 'Raspberry Pi 4|at your home', 'LX': 'Linux server|home or cloud', 'MAC': 'Mac|at your home', 'MS': 'Windows server|office or cloud'}[pf]
    s = DEFS
    s += kasten(20, 20, 170, 60, 'Phone app|Android')
    s += kasten(20, 120, 170, 60, 'Browser|PC, tablet, iPhone')
    s += kasten(20, 220, 170, 60, 'Claude|web, desktop, phone')
    s += kasten(300, 110, 150, 80, 'Internet|HTTPS, port 443', '#fff7e0', '#d9a400')
    s += kasten(570, 100, 210, 100, server, '#e6f6ea', '#2e8b57')
    s += pfeil(190, 50, 300, 135) + pfeil(190, 150, 300, 150) + pfeil(190, 250, 300, 165)
    s += pfeil(450, 150, 570, 150, 'encrypted')
    s += '<text x="675" y="230" text-anchor="middle" font-size="13" fill="#2e8b57">Notes are stored only here,</text><text x="675" y="248" text-anchor="middle" font-size="13" fill="#2e8b57">encrypted</text>'
    return svg(s, 'How it fits together: all devices and Claude talk to your own server. The notes are stored only there.')

def grafik_router(pf):
    ziel = {'PI': 'Raspberry Pi (backsaide)', 'MAC': 'Mac (your Mac name)', 'MS': 'Windows server', 'LX': 'Linux server'}[pf]
    ports = '443 and 80' if pf in ('MAC', 'MS', 'LX') else '443'
    s = '<rect x="10" y="10" width="780" height="280" rx="12" fill="#f4f6f9" stroke="#999"/>'
    s += '<text x="30" y="45" font-size="18" font-weight="700">Router: port forwarding (example, looks different on every router)</text>'
    s += '<rect x="30" y="65" width="740" height="44" fill="#dde4ee"/>'
    for i, t in enumerate(['Device', 'Application', 'Protocol', 'External port', 'Device port']):
        s += f'<text x="{45 + i * 148}" y="93" font-size="14" font-weight="700">{t}</text>'
    zeilen = [[ziel, 'backsAIde HTTPS', 'TCP', '443', '443']]
    if pf in ('MAC', 'MS', 'LX'):
        zeilen.append([ziel, 'backsAIde certificate', 'TCP', '80', '80'])
    for r, z in enumerate(zeilen):
        y = 140 + r * 46
        s += f'<rect x="30" y="{y - 26}" width="740" height="40" fill="#fff" stroke="#ddd"/>'
        for i, t in enumerate(z):
            s += f'<text x="{45 + i * 148}" y="{y}" font-size="14">{t}</text>'
    s += f'<text x="30" y="270" font-size="14" fill="#a33">Forward only {"these ports" if ports != "443" else "this port"} ({ports}). No other ports, no “exposed host”/DMZ.</text>'
    return svg(s, 'What a port forwarding rule looks like (schematic). On a FRITZ!Box: Internet, Permit Access, Port Sharing, “Add Device for Sharing”.', '0 0 800 300')

def grafik_dns():
    s = '<rect x="10" y="10" width="780" height="200" rx="12" fill="#f4f6f9" stroke="#999"/>'
    s += '<text x="30" y="45" font-size="18" font-weight="700">DNS settings of your domain (example at the domain provider)</text>'
    s += '<rect x="30" y="65" width="740" height="40" fill="#dde4ee"/>'
    for i, t in enumerate(['Name / host', 'Type', 'Value / target', 'TTL']):
        s += f'<text x="{[45, 190, 290, 690][i]}" y="91" font-size="14" font-weight="700">{t}</text>'
    for r, z in enumerate([['notes', 'A', '203.0.113.10 (IPv4 of your server)', '3600'], ['notes', 'AAAA', '2001:db8::10 (IPv6, if any)', '3600']]):
        y = 135 + r * 42
        s += f'<rect x="30" y="{y - 25}" width="740" height="38" fill="#fff" stroke="#ddd"/>'
        for i, t in enumerate(z):
            s += f'<text x="{[45, 190, 290, 690][i]}" y="{y}" font-size="14">{t}</text>'
    return svg(s, 'An A record “notes” turns notes.my-company.com into the address of your server. The numbers are examples only.', '0 0 800 220')

def grafik_proxy():
    s = DEFS
    s += kasten(20, 90, 160, 80, 'Visitors|browser, app, Claude')
    s += kasten(270, 70, 220, 120, 'Your web server|nginx, Apache, Caddy,|Traefik or IIS|port 443 with certificate', '#fff7e0', '#d9a400', 14)
    s += kasten(580, 80, 200, 100, 'backsAIde|internal only|127.0.0.1:8484', '#e6f6ea', '#2e8b57')
    s += pfeil(180, 130, 270, 130, 'https://') + pfeil(490, 130, 580, 130, 'internal http')
    s += '<text x="400" y="225" text-anchor="middle" font-size="13" fill="#333">The web server passes on Host, X-Forwarded-For and X-Forwarded-Proto,</text>'
    s += '<text x="400" y="243" text-anchor="middle" font-size="13" fill="#333">lets WebSocket through and sends the secret X-Backsaide-Proxy along.</text>'
    return svg(s, 'With an existing web server: it accepts HTTPS and passes requests on to backsAIde. backsAIde cannot be reached directly from outside.', '0 0 800 260')

# ---------------------------------------------------------------- chapters
def kap_einleitung(pf):
    P = PLATTFORMEN[pf]
    s = merke('<b>backsAIde is free software and costs nothing.</b> There is no trial, there are no licence codes and no locks. Browser, phone app and Claude run with no time limit and with all features. The program sends no telemetry and no usage data.')
    s += p('This handbook takes you step by step from the unopened box to a working notes server, with phone app, browser and Claude. You need no prior knowledge. Read each step completely before you do it, then tick it off.')
    s += h2('What is backsAIde?')
    s += p('backsAIde is your own notes store. All notes are kept <b>encrypted on your own server</b>, not at some other company. Phone, browser, PC and Claude (the AI by Anthropic) read and write the same notes. What you jot down on your phone, Claude sees at once, and what Claude writes down for you appears on your phone right away. If you like, there are also shared vaults for family, club or company, a chat, tasks, your own email mailboxes and the agent cockpit for Claude.')
    s += grafik_ueberblick(pf)
    s += h2('What this handbook covers')
    s += ul('What to buy or prepare (“Preparation”, chapter 2)',
            f'The installation: {P["titel"]} (chapter 3), plus running behind an existing web server and running in the home network only',
            'The first sign-in with two-factor protection (“First sign-in”)',
            'Working with notes: interface, writing, searching, import and export, phone app',
            'Working together, connecting Claude, agent cockpit, email, keys and security',
            'Backup, updates, removal and help with problems')
    s += h2('Free software, people and devices')
    s += ul('By default at most <b>10 people</b> can have a user account on your server; you as the owner count too. An admin changes the number in the browser under <b>Menu, Administration, tab “Users”</b> (1 to 200). If you lower the number, nobody is removed; only no new people can join.',
            'Each member has at most <b>30 keys</b> for devices and Claude connections together (the reserve key does not count, and the limit does not apply to admins). If the limit is reached, revoke a device you no longer need under <b>Menu, Keys</b>.',
            'Version, licence and the link to the source code are under <b>Menu, “About backsAIde and export”</b>. What you may do with the software is in the chapter “Legal and contact”.')
    s += h2('How to read this handbook')
    s += ul('<b>Numbered steps</b> are done in order.', f'Text in {k("typewriter font")} is typed exactly like that (or copied).', 'Dark boxes labelled “Input” are commands for a terminal window.', '<b>Yellow boxes</b> are tips, <b>red boxes</b> are warnings you should take seriously.', 'Words like <i>domain</i>, <i>port</i> or <i>access key</i> are explained in chapter 1 “Terms explained simply”.', 'Names like ' + k('notes.my-company.com') + ' or ' + k('meinpi.ipv64.net') + ' are examples. Put in your own address there.', 'The program itself speaks English. The setup page, the sign-in page and the installers speak German; for them this handbook gives the German wording with the English meaning in brackets.')
    return s

def kap_begriffe(pf):
    s = p('A few words come up again and again. Here they are explained simply.')
    begriffe = [
        ('Server', 'A computer that runs around the clock and provides your notes. In your case: ' + {'PI': 'the Raspberry Pi 4.', 'LX': 'a Linux computer, at home or rented in a data centre (cloud).', 'MAC': 'a Mac that is always on.', 'MS': 'a Windows computer that is always on.'}[pf]),
        ('Domain / address', 'The name under which your server can be found on the internet, for example ' + k('notes.my-company.com') + ' or ' + k('meinpi.ipv64.net') + '. The domain points to the internet address (IP) of your server.'),
        ('DynDNS', 'At home, the internet address of your connection changes regularly. A DynDNS service (for example the free ipv64.net) keeps your domain pointing to the current address.'),
        ('Fixed IP address', 'Some connections (mostly business lines) have an internet address that never changes. Then you need no DynDNS: one entry at your domain provider is enough. You still need a domain, because the HTTPS certificate and Claude require a name, not a bare number.'),
        ('Port', 'A “door” of a computer. HTTPS uses door 443. Door 80 is sometimes needed to check the certificate.'),
        ('Port forwarding', 'A setting in your home router: requests from the internet to door 443 are passed on to your server. Without it your server cannot be reached from outside.'),
        ('HTTPS and certificate', 'HTTPS is the encrypted connection (the padlock in the browser). The server needs a certificate for it. backsAIde gets one free of charge from Let\'s Encrypt and renews it by itself.'),
        ('Setup code (Einrichtungscode)', 'A short code such as ' + k('ABCD-EFGH-JKMN') + ' that the installation shows at the end. You enter it once in the browser and get your access key for it. It works only once.' + (' On the Raspberry Pi you usually do not need it, because the installer already creates the first access key on the PC.' if pf == 'PI' else '')),
        ('Access key', 'A long password of 43 characters. It is also the key to your encrypted notes. <b>If it is lost, the notes cannot be recovered.</b> It is not stored on the server. Every device gets its own key.'),
        ('Two-factor sign-in (2FA)', 'In addition to the key, backsAIde asks for a 6-digit code from an authenticator app on your phone. A stolen key alone is then not enough. For the owner it is mandatory.'),
        ('Authenticator app', 'A free phone app that shows a new 6-digit code every 30 seconds, for example Google Authenticator, Microsoft Authenticator, Aegis or 2FAS.'),
        ('Pairing code', 'A short code such as ' + k('ABCD-EFGH') + ' to connect a new device without typing the long key. Valid for 10 minutes and once only.'),
        ('Reserve key', 'An emergency key for the case that all devices are gone. It shows no notes, but can connect new devices. Keep it like the key to a safe.'),
        ('Connector / MCP', 'The connection between Claude and your server. MCP is the name of the technique behind it. The address for Claude always ends in ' + k('/mcp') + '.'),
        ('Web server / reverse proxy', 'A program that already runs on your server and delivers websites, for example nginx, Apache or IIS. ' + ('On the Raspberry Pi you need none: backsAIde delivers its pages itself.' if pf == 'PI' else 'backsAIde can sit behind it (chapter 4). If you have none, you need none.')),
        ('Member', 'A person with a user account of their own on your server. By default at most 10 people are possible; you as the owner count too.'),
        ('Terminal', {'PI': 'A window for typing commands. On Windows it is called “PowerShell” or “Terminal”. You do not need it for the Pi installation.', 'LX': 'A window for typing commands. You connect to the server with SSH (see chapter 3).', 'MAC': 'The app “Terminal” (Applications, Utilities, Terminal), where you type commands.', 'MS': 'The “PowerShell”. You only need it for the installation in special cases.'}[pf]),
    ]
    s += '<dl class="begriffe">' + ''.join(f'<dt>{a}</dt><dd>{b}</dd>' for a, b in begriffe) + '</dl>'
    return s

def feste_ip(pf):
    s = h2('You already have a fixed IP address?')
    if pf == 'PI':
        s += p('Then the address of your connection never changes. For access from outside the Pi installer still works with an address at ipv64.net, because it also sets up the HTTPS certificate through it. That does no harm: the Pi simply reports the same address to ipv64 every time. So create the ipv64 domain as usual.')
        s += p('If you would rather use your own domain (for example ' + k('notes.my-company.com') + ') with the fixed IP, use a Linux computer with the “Lx” package instead of the Pi installer. A Raspberry Pi with plain Raspberry Pi OS is such a Linux computer too.')
    else:
        s += p('Then you need <b>no DynDNS</b>. Proceed like this:')
        s += schritte('Ask your provider for your fixed <b>IPv4 address</b> (for example ' + k('203.0.113.10') + ') if you do not know it. It is often in the contract or in the router under “Internet”.', 'Sign in at your <b>domain provider</b> and create an <b>A record</b>: name for example ' + k('notes') + ', value your fixed IP. If you also have a fixed IPv6 address, add an <b>AAAA record</b> for the server (with IPv6 this is the address of the server itself, not of the router).', 'After a while check on your PC with ' + k('nslookup notes.my-company.com') + ' that the fixed IP appears.', 'You still need the <b>port forwarding</b> in the router (ports 443 and 80 to the server).')
        s += grafik_dns()
    s += achtung('An IP address without a domain is not enough: the Let\'s Encrypt HTTPS certificate and the Claude connector need a name. A domain costs only a few euros a year at many providers; a free subdomain at ipv64.net also works and can point to a fixed IP as well. If you want no domain at all, run backsAIde in your home network only (chapter 5).')
    return s


def kap_vorbereitung(pf):
    s = p('Have these things ready before you start. Tick off what you have.')
    if pf == 'PI':
        s += h2('What you need')
        s += checkliste('<b>Raspberry Pi 4</b>, preferably with 4 GB or 8 GB of memory. The installer is built and tested <b>for the Pi 4 only</b>, not for Pi 3, Pi 5, Zero or Pi 400.', '<b>Original power supply</b> for the Pi 4 (USB-C, 5.1 V, 3 A). Weak phone chargers cause crashes.', '<b>microSD card</b> with at least 16 GB, better 32 to 128 GB, as fast as possible (marked “A1” or “A2”). A USB stick also works but is slower.', 'A <b>case</b> with heat sink or fan.', 'A <b>network cable</b> from the router to the Pi (recommended; Wi-Fi works too).', 'A <b>Windows PC</b> (Windows 10 or 11) with card reader and internet.', 'A phone with an <b>authenticator app</b> (see chapter 1).', 'Only for access from outside: access to your <b>router</b> (for example a FRITZ!Box) for port forwarding and a free account at <b>ipv64.net</b> (below).', 'Optional: a second <b>USB stick</b> for the daily backup (chapter “Backup”).')
        s += h2('Only at home or also on the go?')
        s += p('The installer first asks where you want to use backsAIde:')
        s += ul('<b>1. Only at home</b> in your own Wi-Fi (default, the simplest): no account at ipv64.net, no setting in the router. On the go the phone app keeps writing and syncs when you are back home. Claude then only works on the PC (chapter 5).', '<b>2. Also on the go</b> and with Claude on the phone: for this you need a free ipv64 account and port forwarding in the router.')
        s += h2('Free internet address at ipv64.net (only for “also on the go”)')
        s += p('To reach your Pi when you are out, it needs an address on the internet. The installer works with the free service ipv64.net for this.')
        s += schritte('Open ' + k('https://ipv64.net') + ' in a browser and create a free account (email and password).', 'Create a <b>domain</b>, for example ' + k('meinpi.ipv64.net') + '. You can choose the name before the dot freely if it is still available.', 'Look in the details of this domain for the <b>update token</b>. It will later report the internet address of your Pi. Write it down.', 'Look in your account (account settings) for the <b>API key</b>. It only creates the check entries for the HTTPS certificate. Write it down. Note: update token and API key are <b>two different</b> keys.')
        s += achtung('Update token and API key are credentials. Enter them only into the backsAIde installer, never into emails or chats.')
        s += feste_ip(pf)
    elif pf == 'LX':
        s += h2('What you need')
        s += checkliste('A <b>Linux server</b> with <b>Debian 12 or newer</b> or <b>Ubuntu 22.04 or newer</b>, at a hosting provider (for example a small cloud server with 1 to 2 GB of memory) or your own computer at home.', 'Access as a normal user with <b>sudo</b> rights (administrator) via <b>SSH</b>. This user manages backsAIde later.', 'Your <b>own domain</b> or subdomain, for example ' + k('notes.my-company.com') + ', whose DNS records you can change. Without a domain backsAIde runs in the home network only (chapter 5).', 'For a server at home: access to the <b>router</b> for port forwarding (443 and 80).', 'A phone with an <b>authenticator app</b>.', 'The package ' + k(f'backsAIde-{VERSION}-Lx.tar.gz') + '.')
        s += h2('Renting a cloud server (if you have none yet)')
        s += p('At a hosting provider you order a “cloud server” or “VPS”. Choose <b>Ubuntu 24.04</b> or <b>Debian 12</b> as operating system. After ordering you get the <b>IP address</b> of the server and a password, or you set up an SSH key. A server in a data centre in Germany is the simplest choice for data protection.')
        s += h2('Point your domain to the server')
        s += p('Sign in at the provider of your domain and open the DNS settings. Create an <b>A record</b> for the name backsAIde shall run under, with the IP address of your server. If the server also has an IPv6 address, add an <b>AAAA record</b> as well.')
        s += grafik_dns()
        s += tipp('It can take up to an hour until a new DNS record is known everywhere. Check it on your PC in the command prompt with ' + k('nslookup notes.my-company.com') + '. The IP of your server must appear.')
        s += h2('Server at home with a fixed IP address')
        s += p('If the Linux computer is at your home and your connection has a fixed IP, the same applies as for a cloud server: A record to your fixed IP, plus port forwarding in the router. Without a fixed IP you need DynDNS (see chapter 1).')
    elif pf == 'MAC':
        s += h2('What you need')
        s += checkliste('A <b>Mac with macOS 12 (Monterey) or newer</b>, Apple chip or Intel, that stays switched on.', 'A <b>user account with administrator rights</b> on the Mac.', 'A <b>domain</b> pointing to your connection. At home you need a DynDNS service for it (for example free at ipv64.net, or the “MyFRITZ!” function of your FRITZ!Box). With a <b>fixed IP address</b> an A record at your domain provider is enough (see below). Without a domain backsAIde runs in the home network only (chapter 5).', 'Access to your <b>router</b> for port forwarding of <b>443 and 80</b>.', 'A phone with an <b>authenticator app</b>.', 'The package ' + k(f'backsAIde-{VERSION}-Mac.tar.gz') + '.')
        s += h2('Keep the Mac awake')
        s += p('backsAIde is only reachable while the Mac runs. Open <b>System Settings, Energy</b> (on notebooks: <b>Battery, Options</b>) and switch on <b>“Prevent automatic sleeping when the display is off”</b> and <b>“Start up automatically after a power failure”</b>.')
        s += h2('Fixed address in the home network')
        s += p('So that the port forwarding always reaches the right computer, the Mac should always get the same address in your home network. On a FRITZ!Box: Home Network, Network, at the Mac “Always assign this network device the same IPv4 address”.')
        s += feste_ip(pf)
    else:
        s += h2('What you need')
        s += checkliste('A computer with <b>Windows Server 2016 or newer</b> (or Windows 10/11) that runs permanently.', 'An account with <b>administrator rights</b>.', 'A <b>domain</b> pointing to the server (rented server or fixed IP address: DNS A record; at home without a fixed IP: DynDNS). Without a domain backsAIde runs in the home network only (chapter 5).', 'If the server is at home or in the office: access to the <b>router</b> for port forwarding of <b>443 and 80</b>.', 'A phone with an <b>authenticator app</b>.', 'The package ' + k(f'backsAIde-{VERSION}-MS.zip') + '.')
        s += feste_ip(pf)
        s += h2('Power options')
        s += p('Windows 10 and 11 would otherwise go to sleep. Under <b>Settings, System, Power</b> set sleep to <b>“Never”</b>. Windows Server does not sleep by default.')
    if pf in ('LX', 'MAC', 'MS'):
        s += skill_installieren(pf)
    s += h2('Time needed')
    s += p({'PI': 'About 15 minutes at the PC, then the Pi sets itself up for 30 to 60 minutes. Plan a good hour in total.', 'LX': 'About 20 to 30 minutes, a bit more with your own web server.', 'MAC': 'About 20 to 30 minutes.', 'MS': 'About 20 to 30 minutes, a bit more with IIS.'}[pf])
    return s

# ---------------------------------------------------------------- installation per platform
def einrichtungscode(pf, datei):
    """Common end of the installers for Linux, Mac and Windows: setup code instead of a first key."""
    s = p('At the end the installer shows your <b>setup code</b> (' + ui('Einrichtungscode', 'setup code') + '), for example ' + k('ABCD-EFGH-JKMN') + '. With it you get your access key in the browser (chapter “First sign-in”). The key is sent only to your browser and is stored nowhere on the server. The code works once.')
    s += p('If the server restarts before setup, or the installer reports ' + ui('Der Server ist noch nicht bereit', 'the server is not ready yet') + ', a new code applies. You find it here: ' + datei + '.')
    s += tipp('Set up backsAIde with the code right after the installation. Until that is done, anyone who knows the code and opens the address could set up the server for themselves.')
    return s

def kap_installation_pi():
    s = p('The installation runs almost by itself. A program on your Windows PC writes the memory card and creates your first access key on the way, then the Pi sets itself up. The installer speaks German; the questions are explained here.')
    s += h2('Step 1: Start the installer')
    s += schritte('Copy the folder ' + k(f'backsAIde-{VERSION}-PI') + ' to your PC, for example to the desktop.', 'Double-click ' + k('BacksAIde-Installer.cmd') + '.', 'Windows may show “Windows protected your PC”. Click <b>“More info”</b> and then <b>“Run anyway”</b>.', 'Windows asks for administrator rights (“Do you want to allow…”). Click <b>“Yes”</b>. The installer needs them to write the memory card.')
    s += h2('Step 2: Read the notes and agree')
    s += schritte('Read the notes in the window: which programs the Pi downloads, which data go to whom, and the licence.', 'Type ' + k('JA') + ' (yes) and press Enter if you agree with the data flows.', 'Confirm with ' + k('JA') + ' that you have a <b>Raspberry Pi 4</b>.')
    s += h2('Step 3: Only at home or also on the go')
    s += schritte('Choose ' + k('1') + ' for <b>only at home</b> (Enter is enough) or ' + k('2') + ' for <b>also on the go</b> (see chapter 2).', 'Only with ' + k('2') + ': enter your address, for example ' + k('meinpi.ipv64.net') + ', then the <b>update token</b> of the domain and the <b>API key</b> of your ipv64 account. The input stays invisible, on purpose. The installer checks the API key at once and reports ' + ui('API-Key ist gültig', 'API key is valid') + '.')
    s += h2('Step 4: Extra programs (all optional)')
    s += ul('<b>' + ui('Claude Desktop zusätzlich installieren?', 'also install Claude Desktop?') + '</b> backsAIde does not need it. Type ' + k('n') + ', unless you want to work with Claude Desktop on the Pi itself. Claude Code in the terminal is always included; you sign in there yourself.', '<b>' + ui('Homematic-Zentrale (debmatic) mitinstallieren?', 'also install the Homematic hub (debmatic)?') + '</b> Only useful if the radio module HM-MOD-RPI-PCB sits on the Pi. Otherwise ' + k('n') + '.', '<b>' + ui('WireGuard-VPN für den Zugang von unterwegs einrichten?', 'set up WireGuard VPN for access on the go?') + '</b> Only if you want to get into your home network from outside; then also forward UDP 51820 to the Pi in the router. Otherwise ' + k('n') + '.')
    s += h2('Step 5: Password for maintaining the Pi')
    s += p('You choose a password of your own for the Pi. It is only meant for maintenance via Remote Desktop (user ' + k('claude') + '), not for backsAIde. Rules: 12 to 64 characters, upper- and lower-case letters, a digit and a special character. Allowed special characters: ' + k('! @ # $ % & * _ + = . ? -') + '. No umlauts, no spaces, no character three times in a row. You enter it twice.')
    s += h2('Step 6: Download Raspberry Pi OS and choose the memory card')
    s += schritte('If the <b>Raspberry Pi Imager</b> is missing on your PC, the installer downloads and installs it. If Windows asks whether to install device software from Raspberry Pi Ltd, click <b>“Install”</b>.', 'The installer downloads and checks the program files of this version (they go onto the card too) and Raspberry Pi OS. This takes a few minutes.', 'Insert the <b>memory card</b> into the card reader when asked and press Enter.', 'It lists the drives with number, name and size. Type the <b>number of the memory card</b>.', 'Check name and size once more, carefully. <b>All data on this drive will be erased.</b> Type ' + k('JA') + '.', 'Network: if you use a cable, leave the Wi-Fi name empty and press Enter. Otherwise enter Wi-Fi name and Wi-Fi password.')
    s += achtung('Never choose your own hard disk. If the target is larger than 128 GB, the installer asks a second time for safety.')
    s += h2('Step 7: Your access key (very important)')
    s += p('Now the installer shows your address and your <b>access key</b> <b>once</b>. The key was just created on your PC and goes to nobody.')
    s += term('DEIN ZUGANGSSCHLÜSSEL (wird nur jetzt angezeigt)\n\n   Adresse:    https://meinpi.ipv64.net   (nur zu Hause: https://backsaide.local)\n   Schlüssel:  (43 Zeichen)', 'Example (“your access key, shown only now”)')
    s += schritte('<b>Write the key down on paper at once</b> or put it into your password manager. Mind upper and lower case.', 'The installer offers to write all credentials into a file (Enter = desktop, ' + k('-') + ' = no file). Do <b>not</b> put this file into a cloud folder (OneDrive, Google Drive, Dropbox).', 'As a check you type the <b>last 3 characters</b> of the key. Only then does the installer write the card.')
    s += achtung('The access key is also the key to your notes. Without it nobody can get at the notes, not even the maker. If it is lost and you have no reserve key, the notes are <b>gone for good</b>. Until the first start it is stored on the memory card; the Pi then deletes it.')
    s += h2('Step 8: Writing the memory card')
    s += schritte('Writing takes 5 to 10 minutes, then the installer checks the card and adds the program files.', 'If Windows asks in between whether to <b>format</b> a drive: <b>always click “Cancel”</b>.', 'At the end it says ' + ui('Fertig!', 'done') + ' with the next steps.')
    s += tipp('If the installer stops because it cannot find the card again after writing: pull the card out briefly, put it back in and start the installer again. It then writes the card anew and shows a <b>new</b> key; the one you wrote down no longer works.')
    s += h2('Step 9: Start the Pi and wait')
    s += schritte('Put the card into the switched-off Pi.', 'Connect the network cable (if no Wi-Fi), then power.', '<b>Wait 30 to 60 minutes.</b> The Pi downloads programs (among them Node.js 22), sets up backsAIde, the address and the certificate, and restarts at the end. <b>Do not switch it off.</b>')
    s += h2('Step 10: Port forwarding in the router (only “also on the go”)')
    s += p('To reach backsAIde from outside, set up a forwarding for <b>port 443 (TCP)</b> to the Pi in your router. In the home network the Pi is usually called <b>backsaide</b>. With “only at home” you leave the router as it is.')
    s += grafik_router('PI')
    s += schritte('Open your router (FRITZ!Box: ' + k('http://fritz.box') + ').', 'Internet, Permit Access, Port Sharing, “Add Device for Sharing”, choose the Pi.', 'New sharing: port sharing, protocol TCP, port to device 443 to 443, desired external port 443.', 'Save.')
    s += tipp('With IPv6 connections (for example some fibre or cable connections) there is no classic IPv4 forwarding. Then also enable “IPv6” for the sharing on a FRITZ!Box. If your provider uses “DS-Lite” (shown on a FRITZ!Box under Internet, Online Monitor), you have no IPv4 address of your own; then usually only your own IPv4 address or “real dual stack” from the provider helps. If you do not want to open a port, run backsAIde in the home network only (chapter 5).')
    s += h2('Step 11: Open')
    s += p('On the PC open your address in the browser: ' + k('https://meinpi.ipv64.net') + ' or, with “only at home”, ' + k('https://backsaide.local') + '. With “only at home” the browser warns once, because the Pi issues its certificate itself (chapter 5 shows how to click on). If the name does not work, use the IP address of the Pi from the device list of your router, for example ' + k('https://192.168.178.20') + '. Continue with the chapter “First sign-in”.')
    s += h2('Maintaining the Pi (only if needed)')
    s += p('You need no access to the Pi for backsAIde. If you want to do something on the Pi anyway: on the Windows PC open “Remote Desktop Connection”, computer ' + k('backsaide.local') + ', user ' + k('claude') + ' and the password from step 5. Remote Desktop is only reachable from your home network, not from the internet. The log of the setup is in ' + k('/var/log/backsaide-firstboot.log') + '.')
    return s

def kap_installation_lx():
    s = p('The installer sets up everything: Node.js, backsAIde as a service with signature check, HTTPS certificate and firewall. It detects whether a web server already runs on the machine. The installer speaks German; the questions are explained here.')
    s += wichtig('If the server is at home behind a router: first set up port forwarding for 443 and 80 (see the section “Server at home instead of the cloud” at the end of this chapter).')
    s += h2('Step 1: Connect to the server (SSH)')
    s += p('On a Windows PC open <b>PowerShell</b> (Start, type “PowerShell”). On a Mac open <b>Terminal</b>. Then connect to your server. Replace the example values with your own:')
    s += term('ssh user@203.0.113.10')
    s += p('The first time, SSH asks whether you trust the server. Type ' + k('yes') + '. Then enter the password (the input stays invisible).')
    s += h2('Step 2: Copy the package to the server')
    s += p('Open a <b>second</b> PowerShell or Terminal window on your PC (not on the server!) in the folder that holds the package, and copy it:')
    s += term(f'scp backsAIde-{VERSION}-Lx.tar.gz user@203.0.113.10:~/', 'Input on your PC')
    s += h2('Step 3: Unpack and start the installer')
    s += p('Back in the window connected to the server:')
    s += term(f'tar -xzf backsAIde-{VERSION}-Lx.tar.gz\ncd backsAIde-{VERSION}-Lx\nsudo bash install.sh', 'Input on the server')
    s += p(k('sudo') + ' asks for the password of your user. If you are signed in directly as ' + k('root') + ', the installer asks for the normal Linux user who manages backsAIde.')
    s += h2('Step 4: The installer\'s questions')
    s += schritte('<b>Domain:</b> enter the name you put into DNS, for example ' + k('notes.my-company.com') + '. If you only press Enter, backsAIde runs in the home network only (chapter 5).',
                  '<b>Web server:</b> the installer checks whether port 80 or 443 is in use. If both are free, it asks ' + ui('Soll backsAIde trotzdem hinter einem Webserver laufen, den du selbst betreibst?', 'shall backsAIde run behind a web server you run yourself anyway?') + ' If you have no other web server, type ' + k('n') + '. Then backsAIde answers on 443 itself, the simplest way. If only port 80 is taken (for example by the Homematic page) and 443 is free, it offers to set backsAIde up on 443 directly anyway; type ' + k('j') + '. The certificate then comes over a DNS record, and port 80 stays with the other program.',
                  'If a web server is there (for example for your website), you choose it: 1 nginx, 2 Apache, 3 Caddy, 4 Traefik, 5 other, 6 don\'t know. Then continue in chapter 4. If you choose nginx, Apache or Caddy and it is not installed at all, the installer offers to set up backsAIde without a web server (recommended) or, with nginx only, to install and set up nginx as well.',
                  '<b>Certificate (only without a web server):</b> the installer asks how Let\'s Encrypt checks that the domain is yours. ' + k('1') + ' = through port 80 (default). ' + k('2') + ' = through a DNS record, then port 80 stays closed; for this you enter the API key of your DNS provider (ipv64.net, DuckDNS, Cloudflare or deSEC). It is not shown while typing and afterwards is stored on the server readable for root only.',
                  '<b>Node.js:</b> if Node.js 22.13 or newer is missing (Debian 12 only brings version 18), the installer installs Node.js 22 from nodejs.org into ' + k('/opt/nodejs') + ' and checks the checksum. You need to do nothing.',
                  'It checks the <b>digital signature</b> of the program (it comes with the package) and sets up the service ' + k('backsaide2') + '. Before every start a start program of its own checks the signature once more.')
    s += tipp('If another backsAIde server (for example your Pi) already answers under your domain, the installer warns: if you point domain or router elsewhere, the other one can no longer be reached from outside. For a second server use a subdomain of its own.')
    s += h2('Step 5: Certificate and firewall (only without your own web server)')
    s += p('The installer gets the HTTPS certificate from Let\'s Encrypt. With the check through port 80, <b>port 80</b> must be reachable from the internet, also later for each renewal (every 60 to 90 days, automatic). If the firewall ' + k('ufw') + ' is active, it opens the ports needed itself. With a hosting provider that has its own firewall (in the customer menu), you must open 80 and 443 there.')
    s += h2('Step 6: Check and setup code')
    s += p('At the end the installer checks whether backsAIde answers over the domain and whether the sign-in for Claude shows the right address. Then it shows the address, the address for Claude (' + k('https://notes.my-company.com/mcp') + ') and your setup code.')
    s += einrichtungscode('LX', k('sudo cat /var/lib/backsaide2/einrichtungscode.txt'))
    s += h2('Server at home instead of the cloud')
    s += p('If the Linux computer is at your home, you need a DynDNS address, because the address of your connection changes, and port forwarding in the router (443 and 80 if backsAIde gets the certificate itself through port 80). <b>Set up the port forwarding before you start the installer</b>, otherwise it stops at the certificate. Then simply start it again; it takes over everything that is already there.')
    s += grafik_router('LX')
    s += h2('Useful commands')
    s += term('sudo systemctl status backsaide2      # is the service running?\nsudo systemctl restart backsaide2     # restart\nsudo journalctl -u backsaide2 -n 50   # the last 50 messages', 'For later')
    return s

def kap_installation_mac():
    s = p('The installer sets up backsAIde as a background service that starts with the Mac, even when nobody is signed in. The installer speaks German; the questions are explained here.')
    s += h2('Step 0: First the port forwarding in the router')
    s += p('<b>Before</b> the installer, set up forwarding for <b>port 443 and port 80</b> (TCP) to the Mac in the router (picture and instructions in step 4). Otherwise backsAIde cannot get its certificate and is only reachable later. If you only want to work in the home network, you need no forwarding (chapter 5).')
    s += h2('Step 1: Unpack the package')
    s += schritte('Put ' + k(f'backsAIde-{VERSION}-Mac.tar.gz') + ' into your “Downloads” folder.', 'Open <b>Terminal</b> (Finder, Applications, Utilities, Terminal).', 'Type these commands, each followed by Enter:')
    s += term(f'cd ~/Downloads\ntar -xzf backsAIde-{VERSION}-Mac.tar.gz\ncd backsAIde-{VERSION}-Mac')
    s += h2('Step 2: Start the installer')
    s += term('sudo bash install.sh')
    s += p(k('sudo') + ' asks for the password of your Mac user. No characters appear while typing; that is normal.')
    s += h2('Step 3: The installer\'s questions')
    s += schritte('<b>Domain:</b> your address, for example ' + k('notes.my-company.com') + ' or ' + k('meinmac.ipv64.net') + '. Only Enter means: home network only (chapter 5).', '<b>Web server:</b> if port 80 and 443 are free, the installer asks whether backsAIde shall still run behind a web server of your own. Type ' + k('n') + ', then backsAIde answers on 443 itself. If a web server already runs on the Mac (for example nginx via Homebrew), you choose it and read chapter 4.', '<b>Let\'s Encrypt:</b> backsAIde gets its certificate itself. With this you accept the terms of use of Let\'s Encrypt (the link is shown).', '<b>Email:</b> optional. Let\'s Encrypt sends only important notices there. Leaving it empty is fine.', '<b>Node.js:</b> the installer sets up its own Node.js 22 under ' + k('/usr/local/backsaide-node') + ' and checks the checksum. An existing Node.js (for example from Homebrew) stays untouched.', 'It checks the digital signature of the program, creates the hidden user ' + k('_backsaide') + ' and starts the service.')
    s += h2('Step 4: What the port forwarding looks like')
    s += p('The forwarding for <b>port 443 and port 80</b> (TCP) to the Mac (from step 0). Let\'s Encrypt needs port 80 for the check, also for every renewal.')
    s += grafik_router('MAC')
    s += h2('Step 5: Firewall of the Mac')
    s += p('If the macOS firewall is switched on (System Settings, Network, Firewall), the installer itself allows the Node.js of backsAIde to accept connections. If macOS still asks “Do you want the application node to accept incoming network connections?”, click <b>“Allow”</b>.')
    s += h2('Step 6: Check and setup code')
    s += p('At the end the installer asks whether it shall check over the domain. Press Enter. It reports ' + ui('backsAIde antwortet unter https://…', 'backsAIde answers at https://…') + ' as soon as everything is right. The first certificate usually takes less than a minute.')
    s += einrichtungscode('MAC', k('sudo cat /usr/local/var/backsaide2/einrichtungscode.txt'))
    s += h2('Useful commands')
    s += term('sudo launchctl kickstart -k system/de.backsaide.server   # restart\nsudo tail -n 50 /usr/local/var/log/backsaide2.log       # view messages', 'For later')
    return s

def kap_installation_ms():
    s = p('The installer sets up backsAIde as the <b>Windows service</b> “backsAIde”. It runs under its own invisible service account ' + k('NT SERVICE\\backsAIde') + ' without a password, used only by backsAIde, starts with Windows (even without anyone signing in) and restarts after a crash. The installer speaks German; the questions are explained here.')
    s += h2('Step 0: First the port forwarding')
    s += p('<b>Before</b> the installer, set up forwarding for <b>port 443 and port 80</b> (TCP) to the server (in the router or in the firewall of the hosting provider, see step 4). Otherwise backsAIde cannot get its certificate and is only reachable later. If you only want to work in the home network, you need no forwarding (chapter 5).')
    s += h2('Step 1: Unpack the package')
    s += schritte('Right-click ' + k(f'backsAIde-{VERSION}-MS.zip') + ' and choose <b>“Extract All…”</b>.', 'Open the unpacked folder ' + k(f'backsAIde-{VERSION}-MS') + '.')
    s += h2('Step 2: Start the installer')
    s += schritte('Double-click ' + k('BacksAIde-Server-Installer.cmd') + '.', 'Windows asks for administrator rights. Click <b>“Yes”</b>.', 'A window opens and guides you through the questions.')
    s += h2('Step 3: The installer\'s questions')
    s += schritte('<b>Domain:</b> your address, for example ' + k('notes.my-company.com') + '. Only Enter means: home network only (chapter 5).', '<b>Web server:</b> the installer checks port 80 and 443. If it says ' + ui('http.sys (IIS oder ein anderer Windows-Webdienst)', 'http.sys, IIS or another Windows web service') + ', it is usually the Microsoft web server IIS. Then you choose it (1 IIS, 2 nginx, 3 Apache, 4 Caddy, 5 other, 6 don\'t know) and read chapter 4. If the ports are free, it asks whether backsAIde shall still run behind a web server of your own: type ' + k('n') + ', then backsAIde answers itself.', '<b>Let\'s Encrypt:</b> backsAIde gets its certificate itself. With this you accept the terms of use.', '<b>Email:</b> optional, for notices from Let\'s Encrypt.', '<b>Node.js:</b> if Node.js 22.13 or newer is missing, the installer sets up its own Node.js 22 under ' + k('C:\\ProgramData\\backsAIde2\\node') + ' and checks the checksum.', 'It checks the digital signature, compiles the small service program from its supplied source code (with the C# compiler that comes with Windows), protects the folder (only SYSTEM, administrators and the service have access) and sets up the service “backsAIde”.', '<b>Firewall:</b> without your own web server it creates the rules “backsAIde HTTPS” (443) and “backsAIde HTTP (Zertifikat)” (80, for the certificate).')
    s += h2('Step 4: What the port forwarding looks like')
    s += p('If the server is at home or in the office behind a router: forwarding for <b>443 and 80</b> (TCP) to the server. With a rented server: open ports 80 and 443 in the customer menu of the hosting provider, if it has its own firewall.')
    s += grafik_router('MS')
    s += h2('Step 5: Check and setup code')
    s += p('At the end press Enter for the check over the domain. ' + ui('backsAIde antwortet unter https://…', 'backsAIde answers at https://…') + ' means: everything is right.')
    s += einrichtungscode('MS', 'in the file ' + k('C:\\ProgramData\\backsAIde2\\data\\einrichtungscode.txt') + ' (readable with administrator rights only)')
    s += h2('Where is what?')
    s += ul(k('C:\\ProgramData\\backsAIde2\\data') + ': your encrypted data', k('C:\\ProgramData\\backsAIde2\\sicherung') + ': the daily backup', k('C:\\ProgramData\\backsAIde2\\logs') + ': logs (' + k('backsaide2.log') + ' and ' + k('backsaide2.log.err') + ')', '<b>Services</b> (Start, ' + k('services.msc') + '): service “backsAIde”. There you stop and start it.', '<b>Removal:</b> see chapter “Removing backsAIde”.')
    return s

def kap_webserver(pf):
    s = p('You only need this chapter if another web server already runs on the server, for example for your website. Otherwise skip it.')
    s += grafik_proxy()
    s += p('The installer then sets up backsAIde so that it listens internally only, at ' + k('http://127.0.0.1:8484') + '. Your web server accepts the visitors and passes them on. The installer shows you a <b>completely filled-in entry</b> for your web server, with your domain and the secret. It never changes anything on a web server you already run. You make the entry yourself, as described here. The examples below show the structure; if in doubt, use the entry from the installer.')
    s += wichtig('The web server must pass on <b>Host</b> (the real name), <b>X-Forwarded-For</b> (the address of the visitor) and <b>X-Forwarded-Proto: https</b>, <b>not buffer</b> responses (otherwise live updating does not work), let <b>WebSocket</b> through (headers Upgrade and Connection; otherwise notes open only slowly and the agent cockpit not at all), have a timeout of at least one hour, allow uploads up to <b>310 MB</b> and send the <b>secret</b> along (next section).')
    s += h2('The secret between web server and backsAIde (since 8.2)')
    s += p('Behind a web server, backsAIde sees every request as if it came from its own computer. It learns the real address of the visitor only from the header ' + k('X-Forwarded-For') + '. backsAIde needs this address so that with wrong keys it slows down only the stranger and not everybody. In the past every other program on the same computer could have faked this header.')
    s += p('That is why the installer creates a random <b>secret</b>. Your web server sends it along with every request in the header ' + k('X-Backsaide-Proxy') + '. backsAIde believes the visitor address only for requests with the right secret.')
    wo = {'LX': 'in ' + k('/etc/backsaide/proxy-secret') + ' (only root and the service read it). For nginx the installer also creates the file ' + k('/etc/backsaide/nginx-proxy-secret.conf') + ' (root only); your nginx entry then holds only the line ' + k('include /etc/backsaide/nginx-proxy-secret.conf;') + '.',
          'MAC': 'in ' + k('/usr/local/etc/backsaide/proxy-secret') + ' (only root and the service user ' + k('_backsaide') + ' read it). The installer writes the value directly into the entry for your web server.',
          'MS': 'in ' + k('C:\\ProgramData\\backsAIde2\\proxy-secret.txt') + ' (only SYSTEM and administrators; the service may read it). The installer writes the value directly into the entry for your web server (with IIS as the server variable ' + k('HTTP_X_BACKSAIDE_PROXY') + ').'}[pf]
    s += p('The secret is stored ' + wo)
    s += schritte('Put the entry from the installer into your web server, with the line for ' + k('X-Backsaide-Proxy') + ', and reload the web server.', 'At the end the installer asks ' + ui('Hast du die Zeile mit X-Backsaide-Proxy in deinen Webserver eingetragen (und ihn neu geladen)?', 'have you put the line with X-Backsaide-Proxy into your web server and reloaded it?') + ' Answer ' + k('j') + ' (yes). Only then does backsAIde require the secret.', 'If you answer ' + k('n') + ', everything runs as before, but the log shows a warning. You can add it at any time: put in the line, reload the web server, start the installer once more and answer ' + k('j') + '. Your data stays.')
    if pf == 'LX':
        s += tipp('If the installer set up nginx itself (the offer in chapter 3), it also puts the line in itself on its next run. You need to do nothing.')
    else:
        s += achtung('The secret then stands in plain text in the settings of your web server. Keep this file readable for yourself (or for administrators) only and do not pass it on.')
    dom = 'notes.my-company.com'
    if pf in ('LX', 'MAC'):
        s += h2('nginx')
        if pf == 'MAC':
            s += p('Create the file ' + k('backsaide.conf') + ' in the folder ' + k('servers') + ' of your nginx configuration: on Macs with Apple chip ' + k('/opt/homebrew/etc/nginx/servers/') + ', on Intel Macs ' + k('/usr/local/etc/nginx/servers/') + '. You need the block with ' + k('map') + ' only once (for the live connections):')
            geheim = '        proxy_set_header X-Backsaide-Proxy "YOUR-SECRET";'
        else:
            s += p('Once, create the file ' + k('/etc/nginx/conf.d/backsaide-upgrade.conf') + ' with the ' + k('map') + ' block (for the live connections) and then the file ' + k(f'/etc/nginx/sites-available/backsaide-{dom}.conf') + ' with the ' + k('server') + ' block:')
            geheim = '        include /etc/backsaide/nginx-proxy-secret.conf;'
        s += code(f'''map $http_upgrade $connection_upgrade {{
    default upgrade;
    ''      '';
}}

server {{
    listen 80;
    server_name {dom};
    client_max_body_size 310m;
    location / {{
        proxy_pass http://127.0.0.1:8484;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection $connection_upgrade;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;
{geheim}
        proxy_buffering off;
        proxy_read_timeout 1h;
        proxy_send_timeout 1h;
    }}
}}''')
        if pf == 'LX':
            s += p('Switch it on, check it, add HTTPS:')
            s += term(f'sudo ln -s /etc/nginx/sites-available/backsaide-{dom}.conf /etc/nginx/sites-enabled/\nsudo nginx -t && sudo systemctl reload nginx\nsudo apt install certbot python3-certbot-nginx\nsudo certbot --nginx -d {dom} --redirect')
        else:
            s += p('In the entry it shows, the installer replaces ' + k('YOUR-SECRET') + ' with the real value. Check and reload nginx. You set up the HTTPS certificate the same way you already do for your other sites on this nginx (for that the entry above still needs a block with ' + k('listen 443 ssl') + ' and your certificate):')
            s += term('sudo nginx -t && sudo nginx -s reload')
            s += tipp('An nginx from Homebrew may not listen on port 80 and 443 as a normal user. If it already runs for a website on your Mac, this is solved already.')
        s += h2('Apache')
        if pf == 'LX':
            s += p(f'Create the file {k("/etc/apache2/sites-available/backsaide-" + dom + ".conf")}. Apache needs at least version 2.4.47 (because of ' + k('upgrade=websocket') + '):')
        else:
            s += p('Put the entry into the configuration of your Apache (with Homebrew ' + k('/opt/homebrew/etc/httpd/extra/') + ' or ' + k('/usr/local/etc/httpd/extra/') + ', included in ' + k('httpd.conf') + '). The modules mod_proxy, mod_proxy_http, mod_proxy_wstunnel and mod_headers must be loaded (Apache 2.4.47 or newer):')
        s += code(f'''<VirtualHost *:80>
    ServerName {dom}
    ProxyPreserveHost On
    ProxyPass / http://127.0.0.1:8484/ flushpackets=on timeout=3600 upgrade=websocket
    ProxyPassReverse / http://127.0.0.1:8484/
    RequestHeader set X-Forwarded-Proto "https"
    RequestHeader set X-Backsaide-Proxy "YOUR-SECRET"
    LimitRequestBody 325058560
</VirtualHost>''')
        if pf == 'LX':
            s += term(f'sudo a2enmod proxy proxy_http proxy_wstunnel headers\nsudo a2ensite backsaide-{dom}\nsudo apache2ctl configtest && sudo systemctl reload apache2\nsudo apt install certbot python3-certbot-apache\nsudo certbot --apache -d {dom} --redirect')
        s += h2('Caddy')
        s += p('Caddy gets the certificate itself. Into the Caddyfile:')
        s += code(f'''{dom} {{
    request_body {{
        max_size 310MB
    }}
    reverse_proxy 127.0.0.1:8484 {{
        flush_interval -1
        header_up X-Backsaide-Proxy "YOUR-SECRET"
    }}
}}''')
        s += term('sudo systemctl reload caddy' if pf == 'LX' else 'caddy reload')
        s += h2('Traefik')
        s += p('Dynamic configuration (file provider), for example ' + k('backsaide.yml') + '. Put in the name of your certificate resolver:')
        s += code(f'''http:
  routers:
    backsaide:
      rule: "Host(`{dom}`)"
      entryPoints: [websecure]
      service: backsaide
      tls:
        certResolver: YOUR-RESOLVER
      middlewares: [backsaide-proxy]
  middlewares:
    backsaide-proxy:
      headers:
        customRequestHeaders:
          X-Backsaide-Proxy: "YOUR-SECRET"
  services:
    backsaide:
      loadBalancer:
        servers:
          - url: "http://127.0.0.1:8484"''')
        s += p('In all examples the installer replaces ' + k('YOUR-SECRET') + ' with the real value (64 characters).')
        if pf == 'LX':
            s += h2('Web server in Docker (only with a fixed address)')
            s += p('If Traefik, nginx or another web server runs in a <b>Docker container</b>, ' + k('127.0.0.1') + ' is the container itself. Since 8.2 the following then applies:')
            s += schritte('Give the container a <b>fixed address</b> in a Docker network of its own, for example ' + k('172.29.86.2') + ' in the network ' + k('172.29.86.0/24') + ' with gateway ' + k('172.29.86.1') + ' (in its compose file with ' + k('ipv4_address') + ').',
                          'Let backsAIde listen on the gateway and trust exactly this one address: in ' + k('/etc/systemd/system/backsaide2.service.d/proxy.conf') + ' set the lines ' + k('Environment=BSA_HOST=172.29.86.1') + ' and ' + k('Environment=BSA_TRUSTED_PROXIES=172.29.86.2') + '.',
                          'In the web server change the target to ' + k('http://172.29.86.1:8484') + '.',
                          'Apply: ' + k('sudo systemctl daemon-reload && sudo systemctl restart backsaide2') + '.')
            s += achtung('Never enter the standard bridge ' + k('172.17.0.1') + ' or a whole network. Otherwise backsAIde believes the visitor address from every other container in it. For a NAS there is a package of its own with a ready setup (fixed address ' + k('172.29.85.2') + ', see the NAS handbook).')
    if pf == 'MS':
        s += h2('IIS (Microsoft web server)')
        s += schritte('Once, install the two free extensions from Microsoft: <b>“URL Rewrite”</b> and <b>“Application Request Routing” (ARR)</b>. Also switch on the feature <b>“WebSocket Protocol”</b> for the role Web Server (IIS) in Server Manager, otherwise the live connections do not work.',
                      'Open <b>IIS Manager</b>. Click the server name on the left, then double-click <b>“Application Request Routing Cache”</b>, on the right <b>“Server Proxy Settings”</b>. Tick <b>“Enable proxy”</b>, enter 0 at <b>“Response buffer threshold”</b> and 3600 at <b>“Time-out (seconds)”</b> (otherwise a long connection breaks off after a short time), then “Apply” on the right.',
                      'Create a new <b>website</b> for ' + k(dom) + ' with an HTTPS binding (port 443 and certificate). You can get a certificate for example with the free program “win-acme”.',
                      'Put the file ' + k('web.config') + ' from the installer into the folder of this website. This is how it is built:')
        s += code(f'''<?xml version="1.0" encoding="UTF-8"?>
<configuration>
  <system.webServer>
    <rewrite>
      <rules>
        <rule name="backsAIde" stopProcessing="true">
          <match url="(.*)" />
          <serverVariables>
            <set name="HTTP_X_FORWARDED_FOR" value="{{REMOTE_ADDR}}" />
            <set name="HTTP_X_FORWARDED_PROTO" value="https" />
            <set name="HTTP_X_BACKSAIDE_PROXY" value="YOUR-SECRET" />
          </serverVariables>
          <action type="Rewrite" url="http://127.0.0.1:8484/{{R:1}}" />
        </rule>
      </rules>
    </rewrite>
    <security>
      <requestFiltering>
        <requestLimits maxAllowedContentLength="325058560" />
      </requestFiltering>
    </security>
  </system.webServer>
</configuration>''')
        s += p('You must allow the three server variables from the file once for the whole server. In the ' + k('web.config') + ' of a website they are locked by default, otherwise IIS shows error 500.19. '
               'In IIS Manager: click the server name on the left, double-click <b>“URL Rewrite”</b>, on the right <b>“View Server Variables”</b>, then use “Add” to enter ' + k('HTTP_X_FORWARDED_FOR') + ', ' + k('HTTP_X_FORWARDED_PROTO') + ' and ' + k('HTTP_X_BACKSAIDE_PROXY') + ' one after the other.')
        s += p('It is quicker in a <b>Command Prompt (cmd) as administrator</b>. The last line is always needed: it makes sure backsAIde sees the right name and sets the time limit to one hour.')
        s += term(IIS_APPCMD, 'Command Prompt as administrator')
        s += h2('nginx, Apache or Caddy on Windows')
        s += p('The same applies here: forward to ' + k('http://127.0.0.1:8484') + ', pass on the headers, let WebSocket through, no buffering, long timeouts, uploads up to 310 MB, send the secret along. The installer shows the matching block with your domain and the secret. Example for nginx (in ' + k('nginx.conf') + ', section ' + k('http') + '):')
        s += code(f'''map $http_upgrade $connection_upgrade {{
    default upgrade;
    ''      '';
}}
server {{
    listen 443 ssl;
    server_name {dom};
    ssl_certificate     fullchain.pem;
    ssl_certificate_key privkey.pem;
    client_max_body_size 310m;
    location / {{
        proxy_pass http://127.0.0.1:8484;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection $connection_upgrade;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Forwarded-Proto https;
        proxy_set_header X-Backsaide-Proxy "YOUR-SECRET";
        proxy_buffering off;
        proxy_read_timeout 1h;
        proxy_send_timeout 1h;
    }}
}}''')
        s += p('With Apache on Windows: ' + k('upgrade=websocket') + ' at ' + k('ProxyPass') + ' and the modules mod_proxy_wstunnel and mod_headers (Apache 2.4.47 or newer). In all examples the installer replaces ' + k('YOUR-SECRET') + ' with the real value.')
    s += h2('Check')
    s += p('When the entry is ready (with HTTPS), press Enter in the installer. It checks two things: ' + k(f'https://{dom}/v2/health') + ' must answer, and the sign-in for Claude must name ' + k(f'https://{dom}/mcp') + '. If it reports ' + ui('Host-Kopfzeile prüfen', 'check the Host header') + ', your web server does not pass on the name correctly. With ' + k('s') + ' you skip the check and do it later.')
    s += merke('The installer sets the settings ' + k('BSA_PUBLIC_URL') + ' (your address) and ' + k('BSA_TRUST_PROXY') + ' itself. They always belong together. If they are missing, sign-in links could point to a wrong address, and all visitors would look the same to backsAIde.')
    return s

def kap_erste_anmeldung(pf):
    s = p('Now you open backsAIde for the first time. Best use a PC with a browser (Chrome, Edge, Firefox or Safari). The setup page and the sign-in page are in German; the English meaning is given in brackets.')
    if pf == 'PI':
        s += h2('Step 1: Sign in with the key from the installer')
        s += schritte('Open your address in the browser, for example ' + k('https://meinpi.ipv64.net') + ' or at home ' + k('https://backsaide.local') + '.', 'On the welcome screen click <b>' + ui('Weiter', 'Next') + '</b>.', 'Enter the <b>access key</b> the installer showed you on the PC and click <b>' + ui('Öffnen', 'Open') + '</b>.')
        s += bild('en-v8-anmeldung', 'The sign-in page (always in German). backsAIde does not store the key in the browser.', 80)
        s += tipp('If the Pi asks for a <b>setup code</b> instead (for example because the key file was missing on the card), the code is on the Pi in the file ' + k('BacksAIde-Einrichtung.txt') + ' in the user folder of ' + k('claude') + ' (open it via Remote Desktop). Then proceed as described for the setup code below.')
    else:
        s += h2('Step 1: Enter the setup code')
        s += schritte('Open your address in the browser on <b>your own computer</b>, for example ' + k('https://notes.my-company.com') + '.', 'The page ' + ui('backsAIde einrichten', 'set up backsAIde') + ' appears. Enter the <b>setup code</b> from the end of the installation and click <b>' + ui('Einrichten', 'Set up') + '</b>.')
        s += bild('en-v8-einrichtung-code', 'The first setup in the browser (always in German): here you enter the setup code.', 80)
        s += h2('Step 2: Keep your access key safe')
        s += schritte('Now ' + ui('Dein Zugangsschlüssel', 'your access key') + ' appears. It is shown only this one time.', '<b>Write it down or save it</b> with the button <b>' + ui('Als Datei speichern', 'Save as file') + '</b>. Do not put the file into a cloud folder.', 'Click <b>' + ui('Weiter zur Anmeldung', 'Continue to sign-in') + '</b> and sign in with the key right away (welcome screen ' + ui('Weiter', 'Next') + ', enter the key, ' + ui('Öffnen', 'Open') + '). That way you know for sure that you have it right.')
        s += bild('en-v8-anmeldung', 'The sign-in page (always in German). backsAIde does not store the key in the browser.', 80)
        s += achtung('The access key is also the key to your notes. It is not stored on the server. Without it the notes cannot be recovered.')
        s += tipp('If the page reports ' + ui('Dieser Server ist schon eingerichtet', 'this server is already set up') + ' although it was not you, someone else used the code. Then reinstall the server before you put notes into it.')
    s += p('Under <b>' + ui('Weitere Möglichkeiten', 'More options') + '</b> on the sign-in page you find: read the key from a file, sign in with a pairing code, and ' + ui('Schlüssel verloren?', 'Lost your key?') + '.')
    s += h2('Operator details (once)')
    s += p('The first time, backsAIde asks about you as the <b>operator</b> of the server. Choose “Private person” or “Company / club”, fill in name, address and email, tick that you have read the licence and taken note of the privacy notice, and click <b>“Complete setup”</b>.')
    s += ul('For a <b>company or club</b> the details appear publicly as the imprint.', 'For a <b>private person</b> they stay encrypted on the server by default; publicly it only says “Private server”.', 'If your server serves not only you and your family (for example friends, a club, customers), you need an imprint (§ 5 DDG, § 18 (1) MStV under German law). Then tick the box to show your details publicly as the imprint; you can also do this later under <b>Menu, About backsAIde and export, Operator</b>.', 'Changing the details themselves is only possible with a new installation (new server ID). So check them carefully before you click.')
    s += h2('Set up two-factor (mandatory)')
    s += p('So that a stolen key alone is not enough, you now set up the two-factor sign-in. For you as the owner it is mandatory and cannot be switched off afterwards. It takes one minute.')
    s += schritte('Install an authenticator app on your phone (Google Authenticator, Microsoft Authenticator, Aegis or 2FAS), if you have not done so yet.', 'In the browser click <b>“Set up two-factor”</b>.', 'Open the authenticator app, tap “+” or “Add account”, then “Scan QR code”, and hold the phone up to the QR code on the screen.', 'The app now shows an entry “backsAIde” with a 6-digit code. Type this code into the browser and click <b>“Confirm and switch on”</b>.')
    s += bild('en-v8-zweifaktor-einrichten', 'The QR code for the authenticator app. If scanning does not work, you can type the key below it into the app by hand (type “time-based”).', 70)
    s += h2('Write down the backup codes')
    s += p('Now <b>10 backup codes</b> appear. Each one replaces the code from the app once, in case your phone is gone. Write them down or print the page (“Print”) and keep them <b>separate from the phone</b>.')
    s += h2('Create a reserve key (strongly recommended)')
    s += p('At the top a notice appears that you have no reserve key yet (if several notices are due, it may wait behind the bell at the top right). Create it right away: click <b>“Create now”</b> in the notice (or Menu, Keys, tab “Reserve key”), write it down or print it, then confirm with <b>“Written down”</b>. Only then is it valid. More about it in the chapter on keys, devices and security.')
    s += merke('Keep these together in a safe place: address, access key, backup codes, reserve key. Not in a cloud, not unencrypted on the PC.')
    s += h2('Choose a start suggestion')
    s += p('On a freshly set-up server backsAIde asks you as admin what you want to start with: <b>“Notes only”</b>, <b>“With AI agent”</b> (adds Claude, skills and the agent cockpit), <b>“Team”</b> (adds chat and Claude) or <b>“Choose yourself”</b>. This only switches modules on or off; it never deletes data. You can change it at any time under <b>Menu, Administration, tab “Modules”</b>.')
    s += h2('Good to know')
    s += ul('From now on every sign-in in the browser also needs the code from the authenticator app.', 'In the browser you are signed out after <b>10 minutes without input</b>; one minute before, a warning with “Stay signed in” appears. The phone app and Claude are not affected.', 'After every <b>restart</b> of the server it is locked until an admin signs in with a valid key. This is on purpose: the key to your data is never stored on the disk.', 'How to connect the phone and how the interface works is in the next chapters.')
    return s

def kap_heimnetz(pf):
    s = p('You can also run backsAIde <b>in your own home network only</b>: without a domain, without port forwarding and without an account at any provider. The server can then only be reached while your device is in the same network (Wi-Fi or cable). This is the simplest way if you do not want to open a port in the router or your connection has no IPv4 address of its own (DS-Lite).')
    s += merke('<b>When does the server go on the internet?</b> backsAIde only becomes reachable from outside if you set up both: a domain <b>and</b> port forwarding in the router. If one of them is missing, your server stays in your home network. The program itself calls nobody, except the update search at the push of a button and (only with a domain) the certificate renewal.')
    s += h2('Choose the home network mode')
    if pf == 'PI':
        s += p('At the start the Pi installer asks whether you want to use backsAIde <b>“only at home”</b> (default, ' + k('1') + ') or <b>“also on the go”</b> (' + k('2') + '). For the home network mode choose ' + k('1') + '. Then you need no ipv64 account, no update token and no port forwarding. The Pi is then called ' + k('backsaide.local') + '.')
    else:
        extra = {'LX': ' If port 443 is already in use, backsAIde takes port 8443 automatically.',
                 'MAC': ' If port 443 is already in use, backsAIde takes port 8443. The Mac opens its firewall for your own home network only; a MacBook, however, can be reached in every Wi-Fi it is currently in (café, hotel). If needed, switch the service off on the go: ' + k('sudo launchctl bootout system /Library/LaunchDaemons/de.backsaide.server.plist') + ' (on again: ' + k('sudo launchctl bootstrap system /Library/LaunchDaemons/de.backsaide.server.plist') + ').',
                 'MS': ' If port 443 is already in use, backsAIde takes port 8443. Windows opens the port (rule “backsAIde Heimnetz”) only for private networks and only for your own subnet; in a public Wi-Fi it stays closed. If your network is set to “Public” in Windows, change it to “Private network” under Settings, Network &amp; internet.'}[pf]
        s += p('In the installer simply leave the question for the <b>domain empty</b> (only Enter). Then backsAIde runs in the home network only, issues its HTTPS certificate itself and gets none from Let\'s Encrypt.' + extra)
        s += p('At the end the installer shows the address (name and IP address), the <b>fingerprint</b> of the server and the setup code.')
    s += p('backsAIde then issues its HTTPS certificate <b>itself</b>. The key for it is created once and stays; it gives a <b>fingerprint</b> by which your devices recognise the server. It never changes, even when the certificate is reissued with the same key after 825 days.')
    s += h2('Confirm the browser warning once')
    s += p('Because the certificate comes from your server itself and not from a well-known authority, the browser shows a warning the first time (“Your connection is not private” or “Warning: Potential Security Risk Ahead”). This is normal here and not an error.')
    s += schritte('Open the address of your server in the home network, for example ' + k('https://192.168.178.40') + ' (the installer shows you the address at the end).', 'In the warning click <b>“Advanced”</b> and then <b>“Proceed to … (unsafe)”</b> (Safari: “Show Details”, “visit this website”). The connection is still encrypted.', 'Then the normal backsAIde page appears.')
    s += tipp('If you want to get rid of the warning completely, you can install the certificate of your server on your PC, if you like (next section). It is not necessary.')
    s += h2('Install and remove the certificate (optional)')
    s += p('Under <b>Menu, Keys, tab “Connect device”</b> backsAIde shows the fingerprint and the link <b>“Download certificate for this PC”</b>. If you install this file on your PC, the browser shows no more warning.')
    s += ul('<b>Windows:</b> double-click the file, “Install Certificate”, “Current User”, “Place all certificates in the following store”, “Trusted Root Certification Authorities”.', '<b>Mac:</b> drag the file into “Keychain Access”, double-click it, under “Trust” set it to “Always Trust”.')
    s += p('<b>Removing it again:</b> on Windows via ' + k('certmgr.msc') + ' (Trusted Root Certification Authorities, Certificates, delete the entry of your server), on a Mac delete the entry in Keychain Access. Remove it when you no longer use the server.')
    s += h2('Access by IP address instead of the name')
    s += p('The easiest way to reach the server is by its <b>IP address</b> in the home network, for example ' + k('https://192.168.178.40') + '. Phones often do not find names like ' + k('backsaide.local') + ' reliably, which is why backsAIde always puts the IP address into the QR code.')
    s += achtung('A name ending in ' + k('.local') + ' gets <b>no</b> certificate from Let\'s Encrypt and is only known in your own network. In the home network use the IP address (with the self-issued certificate).')
    s += h2('Give the server a fixed address in the router')
    s += p('So that the IP address of your server does not change, give it <b>always the same address</b> in the router. On a FRITZ!Box: Home Network, Network, at the device “Always assign this network device the same IPv4 address”. Otherwise the server can be at a different address after a restart.')
    s += h2('Phone app in the home network')
    s += p('On the PC you create the QR code as usual (Menu, Keys, tab “Connect device”). In the home network the QR code also carries the <b>fingerprint</b> of the server. The app shows it to you before connecting; only connect if it matches the fingerprint on the PC. After that the app trusts exactly this server. On the go you keep writing in the app offline; syncing happens again at home.')
    s += h2('Claude in the home network: only on the PC')
    s += wichtig('The <b>Claude connector in claude.ai and in the Claude app on the phone does not work in the home network.</b> Anthropic calls your server from the cloud and cannot get to a server in your home network. In the home network use Claude through <b>Claude Code on the PC</b> (or Claude Desktop with the bridge).')
    s += p('For this the bridge checks the fingerprint of your server. Create a key of its own for Claude in the browser (chapter on Claude) and enter it together with the fingerprint (' + k('BACKSAIDE_PIN') + '):')
    s += term('claude mcp add --scope user --env BACKSAIDE_URL=https://192.168.178.40 --env BACKSAIDE_TOKEN=YOUR-CLAUDE-KEY --env BACKSAIDE_PIN=YOUR-FINGERPRINT backsaide -- node /path/backsaide-server.cjs mcp')
    s += p('The page “Connect device” shows you the fingerprint for ' + k('BACKSAIDE_PIN') + '. That way the bridge checks on every connection that it really talks to your server. The bridge needs Node.js on the PC and the file ' + k('backsaide-server.cjs') + ' from the package.')
    s += h2('Limits of running in the home network')
    s += ul('The server can only be reached in your own network. <b>On the go</b> you cannot get to it (the app keeps writing offline and syncs at home).', 'The <b>Claude connector</b> through claude.ai or the phone does not work (see above).', 'If your needs grow later, you can switch to running with a domain and port forwarding at any time: start the installer once more and this time enter the domain (on the Pi: the Linux package, or a new installation with “also on the go” and restoring the backup). Your data stays.')
    s += h2('If access in the home network does not work (router help)')
    s += ul('<b>Rebind protection:</b> some routers (FRITZ!Box: “DNS rebind protection”) block names that point to a private address. Then use the IP address or enter your name as an exception (FRITZ!Box: Home Network, Network, Network Settings).', '<b>NAT loopback (hairpin):</b> some routers cannot reach a server of your own in the home network by its outside name. In the home network the IP address helps then.', '<b>Router of the provider:</b> simple provider routers (cable, LTE/5G) often allow fewer settings. The IP address still always works.', '<b>Pi-hole or a DNS filter of your own:</b> an ad filter in the network can block names. Then use the IP address or take the server name off the block list.')
    return s

def kap_sicherung(pf):
    s = p('Your notes are stored encrypted on the server. The access key is never stored there, only with you. So if the server breaks, it is not the keys that are missing but the data. Two ways that belong together help against that: the downloaded backup and the automatic backup on the server.')
    s += h2('Download a backup (most important)')
    s += p('In the browser under <b>Menu, About backsAIde and export, Backup</b> click <b>“Download backup”</b>. You get a file ' + k('backsAIde-Sicherung-YYYY-MM-DD_HH-MM.bsa') + ' with all notes, versions, attachments, skills, key entries, two-factor data and the device list, encrypted as on the server. Without one of your keys nobody can read it. Put it on your PC, a USB stick or into cloud storage, but not only on the server itself. If you have never downloaded a backup, or not for more than 30 days, backsAIde reminds you at the top of the start page.')
    s += h2('Automatic backup on the server')
    s += p('Every day the server writes a backup itself into the folder ' + k(SICHERUNG[pf]) + '. By default the newest 14 are kept; if nothing has changed, no new file is made. The backup starts only when no write is running any more, and afterwards it is read back completely and compared with its checksums. So there is never a half-written backup.')
    s += p('Under <b>Menu, About backsAIde and export, Backup</b> you set after how many days backsAIde offers to delete older backups (default 7 days, 0 = never ask). Deleting happens only after your “Yes, delete”; the newest backup always stays.')
    s += h2('The backup centre (for admins)')
    s += p('Under <b>Menu, Administration, tab “Backup”</b> you see when the last automatic backup was written and checked, whether it worked (otherwise with the reason, for example ' + k('ENOSPC') + ' for a full disk), how big it is, and the history of the last 30 days.')
    s += ul('<b>Back up now</b> makes a backup at once, on exactly the same way as the daily one (at most every two minutes).',
            '<b>Test restore</b> unpacks the newest backup into an empty folder, checks every file, the key file and every database, and deletes the folder again afterwards. The test does not touch your running data. It needs free space of about the size of one backup.',
            '<b>Retention:</b> how many backups are kept (1 to 60, owner only). Every backup is a complete copy; on a cloud server with little space a few are worth it, for example 3.',
            '<b>Second place:</b> a USB stick or a network folder (for example ' + ({'MS': k('E:\\Sicherung') + ' or ' + k('\\\\nas\\sicherung')}.get(pf, k('/media/usb/backsaide'))) + '). After every checked backup the server puts a copy there and checks it. If the stick is missing, there is a warning, and the newest backup is copied the next time. The folder must already exist and be writable for the service.' + (' The service does not see network drives of your user: use the full path ' + k('\\\\server\\share') + ' and give the service account ' + k('NT SERVICE\\backsAIde') + ' write permission there.' if pf == 'MS' else ''),
            'Only backups that the server wrote itself count, are checked and cleaned up. It never touches other files in the folder. The backup folders must not be writable for other users of the computer.')
    s += bild('en-v8-zustand', 'Administration, tab “Health”: at the top what needs you, below the checks that are fine, switched-off ones folded, at the bottom the history.')
    s += h2('The health of your server')
    s += p('Under <b>Menu, Administration, tab “Health”</b> the server checks itself every 10 minutes and at every start: backup (older than 26 hours or failed: critical), second place, disk space, memory, HTTPS certificate, computer agent, failed sign-ins, restarts, the last restore test, its own address (if another backsAIde answers there: critical), the time, the disk' + (' and on the Raspberry Pi temperature and power supply (undervoltage)' if pf == 'PI' else '') + '. What needs you to act is at the very top with the warning sign (a deep red disc with a light triangle) and a next step; checks that are fine follow with a green tick, switched-off ones are folded. As admin you then also see a notice at the top with “View health”.')
    s += tipp('For monitoring from outside (for example with Uptime Kuma) create a secret <b>status address</b> under Administration, Health (“Make status address”). It reveals only the overall health, no content. Do not post it in public chats; “Make new” makes the old one invalid at once.')
    s += lebenszeichen()
    s += h2('Restoring on a new server')
    s += schritte('Install the new server as usual (chapter 3).', 'On the setup page choose <b>' + ui('Stattdessen aus einer Sicherung wiederherstellen', 'Restore from a backup instead') + '</b> at the bottom.', 'Enter the setup code, the backup file (.bsa) and one of your <b>previous</b> access keys (or ' + ui('Schlüsseldatei wählen', 'Choose key file') + ') and click <b>' + ui('Wiederherstellen', 'Restore') + '</b>.', 'Then sign in with the previous key and the previous code from the authenticator app. Notes and device keys are back. Check the devices under Menu, Keys: the backup brings back all keys from back then, also those you revoked later.')
    if pf == 'PI':
        s += p('On the Pi the installer already sets a key. For a restore, it is therefore best to set up the new server with the Linux package (setup code), or you put the data folder back by hand (below).')
    s += wichtig('Without a backup and without a key nobody can restore your notes, not even the maker. The automatic backup is stored on the same device as the server; against disk failure, theft or a deleted cloud server only a copy in another place helps.')
    if pf == 'PI':
        s += h2('Daily backup to a USB stick')
        s += p('Every day at 03:30 the Pi can write the whole data folder to a second USB stick. The last 14 are kept, each is checked after writing. Setting it up (once, via Remote Desktop on the Pi, open a terminal there):')
        s += schritte('Plug in the stick. In the terminal type ' + k('sudo blkid') + ' and read the <b>UUID</b> of the stick (for example ' + k('UUID="1234-ABCD"') + ').', 'Open the file: ' + k('sudo nano /etc/backsaide/backup.env'), 'Complete the line ' + k('BSA_BACKUP_UUID=') + ', for example ' + k('BSA_BACKUP_UUID=1234-ABCD') + '. Save with Ctrl+O, Enter, Ctrl+X.', 'Test at once: ' + k('sudo systemctl start backsaide2-backup.service') + ', result: ' + k('sudo journalctl -t backsaide2-backup -n 20'))
        s += h2('Putting the data folder back by hand')
        s += term('sudo systemctl stop backsaide2\nsudo mv /var/lib/backsaide2 /var/lib/backsaide2.alt\nsudo mount -o ro /dev/sda1 /mnt\nsudo tar -C /var/lib -xf /mnt/Sicherungen/backsaide2/backsaide2-YYYY-MM-DD-HHMM.tar\nsudo umount /mnt\nsudo chown -R backsaide:backsaide /var/lib/backsaide2\nsudo systemctl start backsaide2', 'On the Pi')
        s += p('Instead of ' + k('/dev/sda1') + ' use the drive of your stick (' + k('lsblk') + ' shows it).')
    elif pf == 'LX':
        s += h2('In addition: back up the whole data folder')
        s += term('sudo systemctl stop backsaide2\nsudo tar -C /var/lib -cf ~/backsaide2-$(date +%F).tar backsaide2\nsudo systemctl start backsaide2', 'On the server')
        s += p('Then copy the file to another computer, for example with ' + k('scp') + '. Many hosting providers also offer automatic snapshots of the whole server; that is a good addition.')
        s += h3('Putting it back')
        s += term('sudo systemctl stop backsaide2\nsudo mv /var/lib/backsaide2 /var/lib/backsaide2.alt\nsudo tar -C /var/lib -xf ~/backsaide2-YYYY-MM-DD.tar\nsudo chown -R backsaide:backsaide /var/lib/backsaide2\nsudo systemctl start backsaide2')
    elif pf == 'MAC':
        s += h2('In addition: back up the whole data folder')
        s += term('sudo launchctl bootout system /Library/LaunchDaemons/de.backsaide.server.plist\nsudo tar -C /usr/local/var -cf ~/backsaide2-$(date +%F).tar backsaide2\nsudo launchctl bootstrap system /Library/LaunchDaemons/de.backsaide.server.plist', 'In Terminal')
        s += p('The file is then in your user folder. Also copy it to another drive.')
        s += h3('Putting it back')
        s += term('sudo launchctl bootout system /Library/LaunchDaemons/de.backsaide.server.plist\nsudo mv /usr/local/var/backsaide2 /usr/local/var/backsaide2.alt\nsudo tar -C /usr/local/var -xf ~/backsaide2-YYYY-MM-DD.tar\nsudo chown -R _backsaide:_backsaide /usr/local/var/backsaide2\nsudo launchctl bootstrap system /Library/LaunchDaemons/de.backsaide.server.plist', 'In Terminal')
    else:
        s += h2('In addition: back up the whole data folder')
        s += schritte('Open Services (' + k('services.msc') + '), stop the service “backsAIde”.', 'In Task Manager (Ctrl+Shift+Esc, tab “Details”) check that no ' + k('node.exe') + ' of backsAIde is running any more; otherwise end this entry.', 'Copy the folder ' + k('C:\\ProgramData\\backsAIde2\\data') + ' to a safe place (external hard disk, network drive).', 'Start the service “backsAIde” again.')
        s += h3('Putting it back')
        s += schritte('Stop the service “backsAIde” and check that no ' + k('node.exe') + ' of backsAIde is running any more.', 'Rename the folder ' + k('C:\\ProgramData\\backsAIde2\\data') + ', for example to ' + k('data.alt') + '.', 'Copy your backup back as ' + k('C:\\ProgramData\\backsAIde2\\data') + '.', 'Start the installer once more (it sets the permissions of the folder right and keeps your data) or start the service “backsAIde”.')
        s += p('Windows Server Backup or your usual backup software can also back up the folder automatically.')
    s += merke('A backup attached to the same device does not help against fire or theft. Now and then put a copy in another place. Keep your keys separate from it.')
    return s

def kap_update(pf):
    s = h2('Program update')
    s += p('Under <b>Menu, Settings, tab “Update”</b> click <b>“Check for updates”</b>. Only then does your server ask GitHub for a newer version. If there is one, click <b>“Install now”</b> and confirm.')
    s += ul('Only a file with a valid <b>digital signature</b> of the rights holder is installed.', 'The server swaps the program and restarts. Your notes stay untouched. Afterwards it is locked until an admin signs in (as after every restart).', 'If the new program fails to start three times, the service goes back to the old version by itself.', 'Without the push of a button the server never asks for updates, unless you switch on the automatic update (below).')
    s += tipp('<b>Never let an update touch your notes.</b> An update only swaps the program; your notes stay as they are. When you let Claude or another AI helper build, update or change software, give it this rule for good, for example in your ' + k('CLAUDE.md') + ': “Never touch notes or files with entries that already exist in backsAIde, Obsidian or any other second-brain software when you update or change a program. Before every update, check the new software for changes to notes, folders or the storage format, so this rule is kept.” The same goes for Obsidian and other note apps.')
    s += was_ist_neu()
    s += auto_update(pf)
    s += h2('Signature check at every start')
    wo = {'PI': k('/usr/local/lib/backsaide2'), 'LX': k('/usr/local/lib/backsaide2'), 'MAC': k('/usr/local/lib/backsaide2'), 'MS': 'the folder ' + k('C:\\ProgramData\\backsAIde2\\bin')}[pf]
    s += p('Before <b>every start</b> a start program of the service itself checks checksum and signature of the program. The start program, the check and the public key are stored in ' + wo + ', which only the administrator can change. A changed program never starts: if there is a signed previous program, the service takes that one, otherwise it stays off and reports “no valid signature” in the log.')
    s += p('<b>Remedy in this case:</b> install backsAIde once more with the installer. Your data is kept.')
    s += h2('Node.js 22.13 or newer')
    s += p('Since 7.5 backsAIde needs Node.js 22.13 or newer. If your server still runs an older Node.js, the update page shows a notice instead of “Install now”, and the server refuses the update before it changes anything. Remedy: run the backsAIde installer once more. It sets up Node.js 22, and the data is kept. Then install the update.')
    if pf in ('LX', 'MAC', 'MS'):
        s += h2('After the update to 8.2: start the installer once')
        s += p('If backsAIde runs behind your own web server, the secret between web server and backsAIde (chapter 4) only comes when you run the installer of the new version once more. Until then everything runs as before, with a warning in the log.')
    if pf in ('PI', 'LX'):
        s += systemteile(pf)
    s += h2('Computer agent and phone app')
    s += ul('<b>Phone app:</b> if the app reports a new version, open your address with ' + k('/download') + ' in the phone browser and install the new app over the old one. Your notes are kept.', '<b>Computer agent</b> (for the agent cockpit on your PC): run the new installer ' + k('backsAIde-Rechner-<version>-Setup.exe') + '. It replaces the old version; the pairing stays.')
    s += h2('Certificate')
    s += p({'PI': 'The Pi renews the HTTPS certificate itself. You need to do nothing. In the home network mode it issues its certificate itself anyway.', 'LX': 'Without your own web server the server renews the certificate itself (port 80 must stay reachable). With your own web server its certificate program (for example certbot) takes care of it.', 'MAC': 'backsAIde checks twice a day and renews the certificate itself 30 days before it expires. Port 80 must stay reachable for this.', 'MS': 'backsAIde checks twice a day and renews the certificate itself 30 days before it expires. Port 80 must stay reachable for this. With IIS its certificate program takes care of it.'}[pf])
    s += p('If the renewal fails, you see it in the health view (chapter “Backup”): with less than 25 days left there is a notice.')
    return s

def entfernen_verbindungen():
    """Before removing: disconnect while the server still runs (all platforms, NAS too)."""
    s = h2('First: disconnect while the server still runs')
    s += p('Do these steps before you remove the server. Afterwards it can no longer be reached and cannot revoke anything any more.')
    s += schritte('<b>Download a backup</b> (Menu, About backsAIde and export, Backup) and, if you move to another program, the <b>export</b> as ZIP (Menu, About backsAIde and export). Both are your way back.',
                  '<b>Remove the Claude connections:</b> in backsAIde under Menu, Keys, tab “Claude”, section “What Claude may do”, “Remove” on every card. In Claude itself remove the connector backsAIde under Settings, Connectors. In Claude Code on the PC: ' + k('claude mcp remove backsaide --scope user') + '.',
                  '<b>Computer agent on the PC:</b> first choose ' + ui('Entkoppeln …', 'Unpair …') + ' in the symbol (the server then revokes the keys of this computer), then Windows Settings › Apps › ' + k('backsAIde Rechner') + ' › Uninstall. The pairing data (' + k('%APPDATA%\\backsAIde-Rechner') + ') and your work folder (' + k('%USERPROFILE%\\backsAIde-Arbeit') + ') stay; delete them yourself if needed.',
                  '<b>Phone app:</b> in backsAIde under Menu, Keys, tab “Devices” revoke the phone, then uninstall the app on the phone like any other app. On an iPhone delete the icon on the home screen.',
                  'Tell <b>other members</b> in good time, so that they can export their notes.')
    return s

def entfernen_aufraeumen(pf):
    s = h2('Then tidy up')
    punkte = ['<b>Authenticator app:</b> delete the entry “backsAIde” when you no longer use the server.',
              '<b>Home network certificate</b> (if installed): remove it as described in chapter 5.' if pf != 'NAS' else '<b>Reverse proxy:</b> delete the rule for backsAIde in the NAS.']
    if pf == 'PI':
        punkte += ['<b>Router:</b> delete the port forwarding 443 (and with WireGuard UDP 51820) to the Pi.', '<b>ipv64.net:</b> delete the domain if you no longer need it. Reporting the address to the DynDNS service belongs to the base system of the Pi and otherwise keeps running as long as the Pi runs.']
    else:
        punkte += ['<b>Router or hosting provider:</b> delete the port forwarding 443 and 80 to the server.', '<b>Domain:</b> delete the DNS record for backsAIde or let it point to something else.']
    s += ul(*punkte)
    s += merke('Notes you want to keep are in the backup (.bsa) and in the export (ZIP). Only a new backsAIde server with your previous key opens the backup; the export can be opened directly as a vault by Obsidian, for example.')
    return s

def kap_entfernen(pf):
    s = p('This is how you take backsAIde off your device again. <b>Your notes are kept by default</b> (encrypted), so that a later installer run takes them over again. They are only deleted if you confirm it expressly. The uninstallers speak German; the questions are explained here.')
    s += entfernen_verbindungen()
    s += h2('Remove backsAIde from the server')
    if pf in ('PI', 'LX'):
        if pf == 'PI':
            s += p('You have two ways:')
            s += ul('<b>The Pi was only there for backsAIde:</b> download a backup (above), shut the Pi down and write or format the memory card anew. The encrypted notes on the card are then gone; your backup stays.', '<b>The Pi shall keep running</b> (for example for Homematic): use the uninstaller from the Linux package ' + k(f'backsAIde-{VERSION}-Lx.tar.gz') + '. On the Pi it also removes the daily backup and the Pi helper programs.')
            s += schritte('Copy the Linux package to the Pi, for example with a USB stick: plug the stick into the Pi, in the Remote Desktop session drag the file into your user folder in the file manager.', 'Open a terminal on the Pi and type:')
            s += term(f'tar -xzf backsAIde-{VERSION}-Lx.tar.gz\ncd backsAIde-{VERSION}-Lx\nsudo bash uninstall.sh', 'On the Pi')
            s += p(k('sudo') + ' asks for the password for the Pi (installation, step 5).')
        else:
            s += p('In the unpacked package (the same one you installed with, or a newer one):')
            s += term(f'cd backsAIde-{VERSION}-Lx\nsudo bash uninstall.sh', 'On the server')
        s += schritte(ui('Weiter?', 'continue?') + ': ' + k('j') + ' (yes).', ui('Auch alle Notizen und Sicherungen löschen?', 'also delete all notes and backups?') + ': if you want to keep them, ' + k('n') + '. Only if you say ' + k('j') + ' <b>and</b> also answer the second question ' + ui('Wirklich alle Notizen … löschen?', 'really delete all notes …?') + ' with ' + k('j') + ' are they deleted.', 'The uninstaller removes services, program, start program, settings, certificate and the stored credentials for Let\'s Encrypt. At the end it reports ' + ui('backsAIde ist entfernt', 'backsAIde is removed') + '.')
        s += p('<b>What stays:</b> your notes and backups in ' + k('/var/lib/backsaide2') + ' and ' + k('/var/backups/backsaide2') + ' (encrypted; a new installer run takes them over), Node.js in ' + k('/opt/nodejs') + ' (other programs might use it) and the work folders of the agent cockpit people (accounts ' + k('bsu-…') + '). To delete later: ' + k('sudo rm -rf /var/lib/backsaide2 /var/backups/backsaide2') + '.')
        s += h3('If you set up nginx yourself')
        s += p('The uninstaller does not touch a web server you run yourself. It only removes nginx files the installer created itself. If your own nginx settings still include the line ' + k('include /etc/backsaide/nginx-proxy-secret.conf;') + ', it leaves this file <b>standing empty</b>, so that nginx and all your other sites keep running, and names the file with the line. Then:')
        s += schritte('In the file named, delete the line ' + k('include /etc/backsaide/nginx-proxy-secret.conf;') + ' (best delete the whole entry for backsAIde at the same time).', 'Check and reload nginx: ' + k('sudo nginx -t && sudo systemctl reload nginx') + '.', 'Finally: ' + k('sudo rm -rf /etc/backsaide') + '.')
        s += p('At the end the uninstaller checks nginx itself and reports ' + ui('nginx-Prüfung: in Ordnung', 'nginx check: all right') + ' or an error with the line you must correct. With Apache, Caddy or Traefik you remove the entry for backsAIde yourself. A certificate that certbot got for backsAIde is deleted with ' + k('sudo certbot delete --cert-name notes.my-company.com') + '.')
    elif pf == 'MAC':
        s += p('In the unpacked Mac package, in Terminal:')
        s += term(f'cd ~/Downloads/backsAIde-{VERSION}-Mac\nsudo bash uninstall.sh', 'In Terminal')
        s += schritte(ui('Weiter?', 'continue?') + ': ' + k('j') + ' (yes).', ui('Auch alle Notizen und Sicherungen löschen?', 'also delete all notes and backups?') + ': if you want to keep them, ' + k('n') + '. They are only deleted if you also answer the second question with ' + k('j') + '.', 'The uninstaller removes the service, the program, the own Node.js of backsAIde, the settings (with the secret for the web server) and the logs.')
        s += p('<b>What stays:</b> your notes and backups in ' + k('/usr/local/var/backsaide2') + ' and ' + k('/usr/local/var/backsaide2-sicherung') + ' (encrypted) and the hidden user ' + k('_backsaide') + ', so that the notes keep belonging to it. If you delete the notes too, the user disappears as well. To delete later: ' + k('sudo rm -rf /usr/local/var/backsaide2 /usr/local/var/backsaide2-sicherung') + '.')
        s += p('The uninstaller does not touch a web server you set up for backsAIde: remove the entry for backsAIde there yourself (it points to ' + k('127.0.0.1:8484') + ' and holds the line with ' + k('X-Backsaide-Proxy') + ') and reload the web server.')
    else:
        s += schritte('In the unpacked package double-click ' + k('BacksAIde-Server-Deinstallieren.cmd') + ' and answer the question for administrator rights with “Yes”.', ui('Fortfahren?', 'continue?') + ': ' + k('j') + ' (yes). The uninstaller removes the service “backsAIde”, the firewall rules and the program files (folders ' + k('bin') + ', ' + k('program') + ', ' + k('node') + ', ' + k('logs') + ').', 'Then it asks whether your notes shall be deleted too. If you want to keep them, just press <b>Enter</b>. Only if you type exactly ' + k('LÖSCHEN') + ' (delete) does it delete the whole folder ' + k('C:\\ProgramData\\backsAIde2') + ' with all notes and backups.')
        s += p('<b>What stays</b> (without LÖSCHEN): ' + k('C:\\ProgramData\\backsAIde2\\data') + ' with your notes, ' + k('C:\\ProgramData\\backsAIde2\\sicherung') + ' with the backups and, if created, the secret for the web server. A new installer run takes over the data. You can delete the folder later as administrator in Explorer.')
        s += p('An IIS website or another web server you set up for backsAIde you remove yourself (IIS Manager: delete the website). A certificate from win-acme you remove there.')
    s += entfernen_aufraeumen(pf)
    return s

def hilfe_fragen(pf):
    """Common problems. pf: PI, LX, MAC, MS or NAS (then only the general questions without platform details)."""
    log = PROTOKOLL.get(pf)
    logtext = (k(log) if pf != 'MS' else 'the file ' + k(log)) if log else 'the log of the container'
    fragen = [
        ('The address shows “This site can’t be reached”.', 'Check one by one: is the server running? Is the port forwarding in the router right (443' + (', 80' if pf != 'PI' else '') + ')? Does the domain point to your current address? Test with the phone over mobile data, not in your own Wi-Fi. When running in the home network, use the IP address instead of the name.'),
    ]
    if pf in PROTOKOLL:
        fragen.append(('The browser warns “connection not secure”.', 'When running in the home network this is normal the first time (chapter 5). Otherwise the certificate is still missing or does not match the address. ' + {'PI': 'Wait up to an hour after the first start.', 'LX': 'Check that port 80 is reachable and look at ' + k('sudo journalctl -u backsaide2 -n 50') + '.', 'MAC': 'Check that port 80 is reachable and look into ' + k('/usr/local/var/log/backsaide2.log') + '.', 'MS': 'Check that port 80 is reachable and look into ' + k('C:\\ProgramData\\backsAIde2\\logs') + '. Without a certificate backsAIde tries again after 10 minutes, then at longer intervals.'}[pf]))
    fragen += [
        ('After a restart or power cut nobody gets in any more.', 'After every restart (also after an update) the server is locked until an <b>admin</b> signs in with a valid key. This is on purpose: the key to the data is never stored on the disk. Open the app as admin or sign in in the browser; afterwards everyone else gets in again too. Members without admin rights cannot unlock the server.'),
        ('“Der Schlüssel stimmt nicht.” (The key is wrong.)', 'Mind upper and lower case and spaces at the beginning or end. Copy and paste is safer than typing. From the third failed attempt on backsAIde shows how many attempts are left; from the fifth on your address has to wait longer and longer (up to 60 minutes). Devices that are already signed in are not affected.'),
        ('“The code is wrong.” (two-factor)', 'Check the time of your phone (switch on automatic time) and use the current code. Every code works only once. Phone gone: enter one of your backup codes.'),
        ('I was signed out in the browser.', 'After 10 minutes without input backsAIde signs the browser out. Simply sign in again. You can switch this off under Settings, Session (with two-factor, at your own risk).'),
        ('A new key is refused: “mehr geht für ein Mitglied nicht” (no more for one member).', 'You already have 30 devices and Claude connections. Revoke a device you no longer need under Menu, Keys (it shows “last used” there) and try again.'),
    ]
    if pf != 'PI':
        fragen.append(('Notes open very slowly, the agent cockpit does not open at all.', 'Your web server does not let the live connections (WebSocket) through. ' + {'NAS': 'Switch on “WebSocket” in the reverse proxy of the NAS (chapter 4).', 'MS': 'With IIS: switch on the feature “WebSocket Protocol”. With nginx: add the ' + k('map') + ' block and the lines ' + k('Upgrade') + ' and ' + k('Connection') + '. With Apache: ' + k('upgrade=websocket') + ' (chapter 4).'}.get(pf, 'With nginx: add the ' + k('map') + ' block and the lines ' + k('proxy_set_header Upgrade') + ' and ' + k('Connection') + '. With Apache: ' + k('upgrade=websocket') + ' and the module proxy_wstunnel (chapter 4).') + ' Then reload the web server. If backsAIde runs without a web server of your own, that is not the cause: then check the connection and the log.'))
    if pf in ('LX', 'MAC', 'MS'):
        fragen.append(('The log says “Warnung: BSA_TRUST_PROXY=1 ohne BSA_PROXY_SECRET_FILE” (warning: trust proxy without secret file).', 'backsAIde runs behind your web server, but still without the secret (chapter 4). It works, but is less protected. Remedy: put the line with ' + k('X-Backsaide-Proxy') + ' into your web server, reload it, start the installer once more and answer the question about the line with ' + k('j') + '. You find the log with ' + logtext + '.'))
        fragen.append(('Since the secret was switched on, one wrong key locks everybody out, or the Claude confirmation shows the address of the server instead of yours.', 'Then the secret does not arrive at the server correctly (wrong value, line forgotten, web server not reloaded) or the file cannot be read (in the log: “BSA_PROXY_SECRET_FILE ist nicht lesbar oder zu kurz”, not readable or too short). backsAIde then believes no passed-on address and sees all visitors the same. Check the line in the web server, reload it or start the installer once more; it creates a valid secret and shows the entry again.'))
    fragen += [
        ('Claude says it cannot reach backsAIde.', 'Your server must be reachable from the internet over HTTPS on port 443 (in a pure home network the connector does not work, chapter 5). Check the connector in Claude (Settings, Connectors) and the tool permissions. If need be, disconnect the connector and connect it again.'),
        ('Claude asks on every access.', 'Give the tool permissions: in Claude under Settings, Connectors, backsAIde, “Always allow”.'),
        ('The agent cockpit reports that the computer is not connected.', 'The computer agent on your PC is not running or has lost the connection (after one day the health view warns). Check: is the PC on and is the backsAIde icon visible at the bottom right? Right-clicking the icon shows the status; ' + ui('Neu starten', 'restart') + ' usually helps. If the icon is missing, start “backsAIde Rechner” from the Start menu and switch on ' + ui('Mit Windows starten', 'start with Windows') + ' in the icon menu. If that does not help, pair again (Menu, Keys, tab “Connect device”, “Computer for the agent”). The log is in ' + k('%LOCALAPPDATA%\\backsAIde-Rechner.log') + '.'),
        ('Claude may not run commands on my PC.', 'Since 8.2 commands on the computer agent are blocked by default (since 8.6.0 PowerShell and Bash together). You can only allow them on the PC itself: right-click the icon, ' + ui('Claude darf auf diesem PC Befehle ausführen (PowerShell und Bash)', 'Claude may run commands on this PC (PowerShell and Bash)') + '. It applies from the next session on. In addition, before every new session the cockpit asks for the current code of your authenticator app.'),
        ('An email mailbox reports “Sign-in refused”.', 'Many providers require a separate <b>app password</b> for other programs instead of your normal password (for example AOL, and every provider with two-factor sign-in switched on). With GMX and WEB.DE “POP3- und IMAP-Zugriff erlauben” (allow POP3 and IMAP access) must be switched on in the webmail; GMX switches it off again after a longer break. Outlook.com and Hotmail do not work; set up forwarding to another mailbox there and enter that one. For protection, backsAIde does not allow a mail server in your own home network, and an admin cannot unlock it either. Your way: let your own mail server forward the mails to a mailbox at a provider on the internet (for example GMX, WEB.DE or mail.de) and enter that mailbox in backsAIde.'),
        ('The app does not sync.', 'Check the server address in the app (https://…, without /download). Allow the app to run in the background in the battery menu of the phone.'),
        ('I have lost all keys.', 'Use the reserve key (sign-in page, ' + ui('Schlüssel verloren?', 'Lost your key?') + '). Without it: emergency exit directly on the server (next section).'),
    ]
    return fragen

def notausgang(pf):
    """Pairing code and emergency code directly on the server (platform commands)."""
    s = h2('All keys lost: emergency exit on the server')
    s += p('As long as the server runs and is open (an admin has signed in at least once since the last restart), you create a <b>pairing code</b> for a new device directly on the server:')
    s += term(SERVERBEFEHL[pf] + 'pair', WO_BEFEHL[pf])
    if pf in ('PI', 'LX'):
        s += p('If the command reports that Node.js is too old, write ' + k('/usr/local/bin/node') + ' instead of ' + k('node') + '.')
    s += p('This pairing code gets you into the account <b>without a code from the authenticator app</b>. That is on purpose: it is meant to help exactly when the phone with the authenticator app is gone. That is why only someone who runs commands on the server can create it. Open the sign-in page over your server\'s address, not its IP address, or the server refuses the pairing.')
    s += p('If you have also lost the reserve key, the same command, only with ' + k('emergency-code') + ' instead of ' + k('pair') + ' at the end, creates an <b>emergency code</b>. Nobody else can create it, not even the developers of backsAIde. It is valid for 24 hours and once only. Enter it on the sign-in page under ' + ui('Schlüssel verloren?', 'Lost your key?') + '. This creates a reserve key that only becomes valid <b>after 48 hours</b>; during this time all signed-in devices see a notice and can cancel.')
    s += achtung('After a <b>restart</b> the server is locked until an admin signs in with a valid key. Then neither pairing code nor emergency code help, only a valid key or the reserve key. So do not restart the server as long as you have no key.')
    return s

def kap_hilfe(pf):
    s = p('The most common problems and what you can do.')
    s += faq(hilfe_fragen(pf))
    s += notausgang(pf)
    s += h2('Getting help')
    s += p('Write to ' + k('info@backsaide.de') + '. Give your server ID (Menu, About backsAIde and export), your platform (' + PLATTFORMEN[pf]['titel'] + '), the version and what you did. The last lines from the log help. <b>Never send your access key, reserve key, backup codes or the secret for the web server</b>, not even when asked.')
    return s

def kap_recht(pf):
    s = p('backsAIde is free software under the GNU Affero General Public License, version 3 or (at your option) any later version (file ' + k('LICENSE.txt') + ' in the package, copyright notice in ' + k('NOTICE') + ', source code at ' + k('https://github.com/backsAIde/backsAIde') + '). You may use, pass on and change it, privately and commercially, without a fee. You do not have to accept the licence to use the program; it is given to you for your information. The privacy notice (' + k('DATENSCHUTZ.md') + ') also applies.')
    s += p('<b>Warranty and liability:</b> backsAIde is provided free of charge and without warranty, to the extent permitted by law (AGPL sections 15 and 16). Statutory liability for intent and gross negligence, for injury to life, body or health and under product liability law remains unaffected. There is no promise of support; updates appear voluntarily, without commitment.')
    s += h2('Imprint and privacy notice of your server')
    s += p('Your server shows legal pages of its own: ' + k('/legal/impressum') + ', ' + k('/legal/datenschutz') + ' and ' + k('/legal/bedingungen') + ' (the licence text of the GNU AGPL-3.0), also linked in the footer of the download page. They use your operator details from the first sign-in. For a private person, publicly it only says “Private server” until you switch the imprint on (Menu, About backsAIde and export, Operator). The texts supplied are drafts; check them for your case.')
    if pf == 'PI':
        geladen = ('During setup and in operation the Pi connects to third-party services: it downloads programs from the package sources of Debian and Raspberry Pi OS, Node.js from nodejs.org, Google Chrome and Claude Code; the installer downloads the backsAIde files from GitHub. Only with “also on the go” does it get and renew the HTTPS certificate at Let\'s Encrypt and keep reporting its internet address to ipv64.net (DynDNS). If you had Claude Desktop, Homematic or WireGuard installed as well, the Pi also downloads parts for them. These services see the address of your server.')
    else:
        geladen = ('During setup, programs and certificates are loaded from third parties (for example GitHub, nodejs.org, Let\'s Encrypt). They see the address of your server. Later, too, the server renews the HTTPS certificate by itself, and an update search asks GitHub.')
    s += h2('Your role and your data')
    s += ul('You are the <b>operator</b> of your server and thus responsible for the data on it, also for the data of the members you give access to. The rights holder does not run your server, has no access to your notes and cannot decrypt them.', 'The program sends no data to the rights holder by itself. There is no telemetry, no advertising, no usage statistics and no licence check over the internet.', geladen, 'What Claude reads from your notes and from mailboxes you released goes to Anthropic. That is why Claude is off by default in shared vaults.', 'Components of other makers used and their licences are listed in ' + k('LIZENZEN.md') + '.')
    s += p('Trademarks: Raspberry Pi is a trademark of Raspberry Pi Ltd. Claude is a trademark of Anthropic, PBC. Apple, Mac, macOS, iPhone and Safari are trademarks of Apple Inc. Microsoft, Windows and IIS are trademarks of Microsoft Corporation. Android and Chrome are trademarks of Google LLC. Let\'s Encrypt is a trademark of ISRG. Node.js is a trademark of the OpenJS Foundation. FRITZ!Box is a trademark of AVM GmbH (FRITZ! Technology). Other names mentioned (for example ipv64.net, DuckDNS, Cloudflare, deSEC, Google Authenticator, Microsoft Authenticator, Aegis, 2FAS, Obsidian, AOL, GMX, WEB.DE, mail.de, Outlook.com, Homematic, debmatic, WireGuard, Uptime Kuma, nginx, Apache, Caddy, Traefik, Docker, Homebrew, win-acme, certbot) belong to their respective owners. All trademarks and names are used for description only; backsAIde is not affiliated with these companies.')
    s += h2('Services and programs of other providers')
    s += p('This handbook names services and programs of other providers (for example ipv64.net, hosting providers, routers, authenticator apps, web servers, win-acme, Homebrew, certbot) as examples only. backsAIde is not affiliated with these providers. The providers alone are responsible for their offers, terms, costs and data protection; check them yourself before you use them. Menus of other programs and devices may look different from the description here, depending on the version.')
    s += h2('Reporting security issues')
    s += p('If you have found a security issue in backsAIde, please report it confidentially to ' + k('info@backsaide.de') + ' with the subject “Sicherheit” (security) (details in ' + k('SECURITY.md') + ' in the source code). Do not send any access keys. Fixed issues come as a signed update (chapter “Updates”).')
    s += h2('Notes on this handbook')
    s += p('The information was checked carefully against the program. The licence and terms of use are authoritative; statutory rights, especially as a consumer, remain unaffected. This handbook is not legal advice, for example on whether you need an imprint for your server.')
    s += p('Rights holder: Timo Kaepplinger, ' + k('info@backsaide.de') + ', legal notice on backsaide.de.')
    return s

def kap_zugriff_pi(pf):
    s = p('Before you go on, check once that everything can be reached.')
    s += h2('With “also on the go”')
    s += schritte('Switch <b>Wi-Fi off</b> on the phone, so that it uses mobile data.', 'Open your address in the phone browser, for example ' + k('https://meinpi.ipv64.net') + '.', 'If the backsAIde page appears with the padlock in the address bar, everything is right.')
    s += p('If it does not work: wait a little longer (up to 60 minutes after switching on), check the port forwarding 443 in the router and whether the router shows the Pi as connected. If you get no connection at all over mobile data (for example because of DS-Lite), use backsAIde at home only (chapter 5).')
    s += h2('With “only at home”')
    s += p('On the PC in the same Wi-Fi open ' + k('https://backsaide.local') + ' or the IP address of the Pi from the device list of your router. The browser warning the first time is normal (chapter 5).')
    s += p('The Pi installer does not provide for a web server of your own in front of backsAIde; that is why the chapter “With an existing web server” is left out here. If you need that, use a Linux computer with the “Lx” package.')
    return s

# ---------------------------------------------------------------- putting it together
BENUTZER_MODULE = ('kap_arbeiten_en', 'kap_team_claude_en')

# ---------------------------------------------------------------- 8.3.0: new building blocks (NAS handbook too)
def neu_830(pf):
    """Short overview of 8.3 at the end of the introduction. pf 'NAS' leaves out the cockpit on the server."""
    s = h2('New in version 8.3')
    punkte = ['<b>“What\'s new”:</b> after an update you see once what has changed (chapter “Updates”).',
              '<b>Automatic update</b> if you want it, at night and only with the owner\'s consent (chapter “Updates”).',
              '<b>Heartbeat and alerts:</b> your server checks in with a monitoring service. If it fails, you get a message (chapter “Backup”).']
    if pf in ('PI', 'LX'):
        punkte += ['<b>Home network for the agent cockpit:</b> the owner can allow single people to let Claude reach devices in the home network (chapter “Agent cockpit and computer agent”).',
                   '<b>System parts of the cockpit</b> come with the update. They are installed with one fixed command of the admin (chapter “Updates”).']
    punkte += ['A restart of the server now takes only a few seconds (before, it sometimes hung for up to 90 seconds).',
               'The “AI” in the name backsAIde is now in colour everywhere in the interface.']
    s += ul(*punkte)
    return s

def was_ist_neu():
    s = h2('“What\'s new” after an update (since 8.3)')
    s += p('After an update backsAIde shows every person a window <b>“What\'s new”</b> <b>once</b>, the next time they open it. At the top it says whether it is a <b>“Security update”</b>, brings <b>“New features”</b> or both. If you missed several versions, they are all shown together.')
    s += ul('<b>“Got it”</b> closes the window. It does not come back for this version.',
            'Later you find the notes under <b>Menu, “About backsAIde and export”, “What\'s new”</b>.',
            'The server only remembers up to which version you have seen the notes. Nothing goes to third parties.')
    return s

def auto_update(pf):
    s = h2('Automatic update (since 8.3)')
    s += p('If you want, your server installs updates by itself. It is <b>off</b> by default. Only the <b>owner of the server</b> can switch it on, in the browser.')
    s += schritte('Open <b>Menu, Settings, tab “Update”</b>, section <b>“Automatic update”</b>.',
                  'Read the text and tick <b>“I agree that this server asks GitHub (USA) for updates once a day …”</b>. This is your consent.',
                  'Click <b>“Turn on”</b>. You see “Automatic update switched on.”')
    s += p('Then fixed rules apply:')
    s += ul('The server asks GitHub <b>at most once a day</b>. GitHub sees the address of your server, nothing else.',
            'Only an update with a valid <b>signature</b> that has been published for <b>at least 48 hours</b> is installed. That way a faulty update is noticed first.',
            'Only <b>at night between 3 and 5 a.m.</b> (server time) and only while <b>no terminal runs in the agent cockpit</b>. Otherwise it tries again in the next round.',
            'First the server makes a <b>fresh backup</b>. If that fails, it installs nothing.',
            'If the new version does not start, the server goes back to the old one by itself.',
            'As after every restart, the server is then <b>locked until an admin signs in</b>. So sign in once in the morning.')
    s += p('<b>Switching it off:</b> click <b>“Switch off”</b> in the same place. This also withdraws your consent, and the stored time is deleted. Checking for updates by hand keeps working as above.')
    s += tipp('If it says “Not possible on this server”, the update function is switched off, or the service does not start the server again by itself after an update. Then keep installing updates by hand.')
    return s

def systemteile(pf):
    """8.3.0: cockpit system parts with one fixed admin command (Linux and Pi only, where the cockpit runs on the server)."""
    s = h2('New system parts for the agent cockpit (since 8.3)')
    s += p('The agent cockpit on the server needs a few <b>system parts</b>: a helper, a starter and the port rule. Since 8.3 they come signed inside the update. '
           'But the server <b>never</b> installs them by itself. That is on purpose: even someone who stole the signing key would not get administrator rights on your server this way.')
    s += p('When new system parts are there, the administration shows the admin a notice, and under <b>Menu, Administration, tab “Health”</b> the check <b>“System parts of the agent cockpit”</b> says “new version ready”. Then:')
    wo = 'On the Pi (terminal)' if pf == 'PI' else 'On the server'
    s += schritte(('Open a terminal on the Pi (through Remote Desktop or SSH, see “Maintenance on the Pi”).' if pf == 'PI' else 'Connect to the server with SSH.'),
                  'Type <b>exactly this command</b>:' + term('sudo backsaide-systemteile', wo),
                  'The command checks the signature on a copy of the program and installs the parts. The server keeps running. A second run reports that everything is up to date.')
    s += achtung('Only run exactly the command ' + k('sudo backsaide-systemteile') + ', as it is printed here in the handbook. If a page, an email or a chat shows you a different or longer command (for example with a web address, ' + k('curl') + ' or more characters after it), do <b>not</b> run it. A forged server or a foreign page could try to get administrator rights that way.')
    s += h3('Once for installations from before 8.3')
    s += p('If the health view says “run the backsAIde installer once more”, the command is still missing. The easiest way: run the installer of the new version once more (your data is kept). '
           'Without reinstalling you create the command once yourself. The file ' + k('backsaide-systemteile.sh') + ' is in the Linux package ' + k(f'backsAIde-{VERSION}-Lx.tar.gz') + ' in the folder ' + k('files') + '. In the unpacked package folder:')
    s += term(f'cd backsAIde-{VERSION}-Lx/files\nsudo install -o root -g root -m 0755 backsaide-systemteile.sh /usr/local/sbin/backsaide-systemteile\nsudo backsaide-systemteile', wo)
    s += p('Until then the home network switch reports that the system parts are older than 8.3.0.')
    return s

def lebenszeichen():
    s = h2('Heartbeat and alerts (since 8.3)')
    s += p('Your server can check in with a monitoring service <b>every 5 minutes</b>, even while it is locked. If the message does not come (server off, power cut, network gone), the service raises the alarm, for example by email or a message to your phone. '
           'In addition the server sends short alerts for many failed sign-ins, a critical health state, a failed update and after an unexpected restart, at most one per kind and hour. '
           'The messages contain <b>no names, no IP addresses and no content</b>. It is off by default; only the <b>owner of the server</b> can set it up.')
    s += p('Suitable services are <b>Healthchecks</b> (healthchecks.io or your own Healthchecks server) and <b>Uptime Kuma</b>.')
    s += schritte('Create a new check at the service. <b>Healthchecks:</b> add a new “check” with a period of 5 minutes and copy its ping URL. <b>Uptime Kuma:</b> add a new monitor of the type “Push” and copy the push URL.',
                  'In backsAIde open <b>Menu, Administration, tab “Health”</b>, section <b>“Heartbeat and alerts”</b>.',
                  'At <b>“Service”</b> choose Healthchecks or Uptime Kuma (push) and paste the address at <b>“Ping address”</b>.',
                  'Read the consent text, tick it and click <b>“Save”</b>.',
                  'Click <b>“Send test”</b>. The service shows the first message. Without a test it goes out within 5 minutes at the latest.')
    s += ul('The address must start with ' + k('https://') + '. ' + k('http://') + ' only works to a device in your own home network.',
            'The address is stored only on the server, never in the browser, and is only shown shortened.',
            '<b>Switching it off:</b> click <b>“Switch off”</b> in the same section. The address is deleted, and nothing goes out any more.')
    s += tipp('The service sees the address of your server and the time of every message. If you run your own Uptime Kuma or Healthchecks in the home network, everything stays in the house. For a club or company server with an account at healthchecks.io, make a data processing agreement with the provider, where it offers one.')
    s += merke('Status address and heartbeat complement each other: with the status address your monitoring tool asks, with the heartbeat the server reports by itself. Only the heartbeat also notices when the server is gone completely.')
    return s

def skill_installieren(pf):
    """8.2.3: install skill for Claude in the packages (Linux, Mac, Windows, NAS)."""
    pfad = {'LX': 'agenten-cockpit/skills/backsaide-installieren'}.get(pf, 'skills/backsaide-installieren')
    return tipp('Claude can help you with the installation. The package contains the skill ' + k(pfad) + ' for this. Give it to Claude (for example Claude Code on your PC) and ask for the next step. Commands with ' + k('sudo') + ' or as administrator you still type yourself.')

def benutzer_kapitel(pf):
    """The chapters on daily use from kap_arbeiten_en.py and kap_team_claude_en.py (the same for all platforms).
    KAPITEL there is a list of (title, content); the content is HTML or a function that gets pf."""
    import importlib
    liste = []
    for name in BENUTZER_MODULE:
        try:
            modul = importlib.import_module(name)
        except ModuleNotFoundError as e:
            if e.name != name:
                raise
            raise SystemExit(f'Handbook: the chapter module {name}.py is missing in docs/handbuch. It must exist before building.') from None
        kap = getattr(modul, 'KAPITEL', None)
        if not kap:
            raise SystemExit(f'Handbook: {name}.py has no list KAPITEL with (title, content).')
        for titel, inhalt in kap:
            liste.append((titel, inhalt(pf) if callable(inhalt) else inhalt))
    return liste

def kapitel(pf):
    inst = {'PI': kap_installation_pi, 'LX': kap_installation_lx, 'MAC': kap_installation_mac, 'MS': kap_installation_ms}[pf]()
    liste = [
        ('Introduction', kap_einleitung(pf) + neu_830(pf)),
        ('Terms explained simply', kap_begriffe(pf)),
        ('Preparation', kap_vorbereitung(pf)),
        ('Installation: ' + PLATTFORMEN[pf]['titel'], inst),
        ('Checking access', kap_zugriff_pi(pf)) if pf == 'PI' else ('With an existing web server', kap_webserver(pf)),
        ('Home network only', kap_heimnetz(pf)),
        ('First sign-in', kap_erste_anmeldung(pf)),
    ]
    liste += benutzer_kapitel(pf)
    liste += [
        ('Backup', kap_sicherung(pf)),
        ('Updates', kap_update(pf)),
        ('Removing backsAIde', kap_entfernen(pf)),
        ('Troubleshooting', kap_hilfe(pf)),
        ('Legal and contact', kap_recht(pf)),
    ]
    return liste
