# -*- coding: utf-8 -*-
"""User part A of the backsAIde 8.2 handbook (English): working with notes. Same structure as kap_arbeiten.py.
Each chapter function takes the platform code pf ('PI', 'LX', 'MAC', 'MS'); the content is the same everywhere.
UI wording checked against packages/ui/src/i18n-en.ts (8.2.2)."""

from inhalt import p, h2, h3, ul, schritte, code, k, bild, checkliste  # noqa: F401

try:  # English boxes; inhalt_en may still be loading (it imports this module), then use the same definitions here
    from inhalt_en import tipp, achtung, wichtig, merke, ui  # noqa: F401
except ImportError:
    def ui(de, en): return f'„{de}“ ({en})'
    def tipp(t): return f'<div class="box tipp"><b>Tip:</b> {t}</div>'
    def achtung(t): return f'<div class="box achtung"><b>Warning:</b> {t}</div>'
    def wichtig(t): return f'<div class="box wichtig"><b>Important:</b> {t}</div>'
    def merke(t): return f'<div class="box merke"><b>Remember:</b> {t}</div>'


def kap_oberflaeche(pf):
    s = p("After signing in you see the <b>workspace</b>. It is laid out much like the notes program Obsidian: the folders on the left, your note in the middle, helpers for the note on the right. Everything you see here lives on your own server.")
    s += bild('en-v8-arbeitsbereich', 'The workspace: ribbon and file tree on the left, the open note in the middle, the sidebar with the links on the right.')
    s += h2('The parts at a glance')
    s += ul(
        "<b>Top left: “Menu”.</b> There you find Notes, Overview, Graph, Trash, Skills, Keys, Administration (only for admins and owners of shared vaults), “About backsAIde and export” and the Settings. Next to it are the logo and your vault; if you have several vaults, you pick it there from the list. This top bar is the same on every page; on its right, “Notes” takes you back to your notes.",
        "<b>Below the top bar: notices.</b> At most one notice shows, warnings always. Further notices wait behind the <b>bell</b> on the right of the top bar, with their number in orange. “Later” hides a notice on all your devices until its content changes.",
        "<b>Far left: the ribbon.</b> A narrow column with icons for frequent tasks.",
        "<b>Left sidebar:</b> the file tree and further tabs.",
        "<b>Middle:</b> the open notes as tabs, like in a browser.",
        "<b>Right sidebar:</b> links, outline and calendar for the open note.",
        "<b>Top right: “Agent”.</b> This button only appears when the agent cockpit is switched on. It opens Claude in the cockpit (chapter of its own).",
    )
    s += h2('The ribbon on the far left')
    s += p("When you move the mouse over an icon, it tells you what it does. The arrow at the end of the ribbon (“Show labels”) writes the names next to the icons for good. Out of the box these include: Quick switcher (magnifier), Graph, Local graph, Random note, Homepage, Bookmarks, Recently opened, Workspaces, Commands, Open today's daily note, Calendar, Quick capture (pencil) and Read aloud (speaker). Right-click the ribbon to open “Customise ribbon” and hide or show icons.")
    s += bild('en-v8-seitenleiste', 'The ribbon on the far left.', 30)
    s += h2('The left sidebar')
    s += p('At the top of the left sidebar there are six tabs:')
    s += ul(
        "<b>Files:</b> all folders and notes as a tree, like in Windows Explorer.",
        "<b>Search:</b> search in all notes (chapter “Finding and overview”).",
        "<b>Tags:</b> all tags with the number of notes.",
        "<b>Bookmarks:</b> notes and searches you have saved.",
        "<b>Recent:</b> the notes you opened last.",
        "<b>Tasks:</b> all open tasks (checkboxes) from all notes.",
    )
    s += h2('Tabs for open notes')
    s += p("Every note opens in a tab of its own. The × closes it. With the three dots (⋯) at the top of the tab bar you can <b>split right or split down</b> and see two notes side by side. There you can also <b>pin</b> an important tab, then it stays open. The arrows ← and → go back and forward like in a browser. The “Full screen” button (two arrows pointing outwards) shows only the writing area and hides everything else.")
    s += h2('The right sidebar')
    s += ul(
        "<b>Links:</b> which notes point to the open note (backlinks). Below them are the “Unlinked mentions”: notes that only contain the name as text. “Link” turns such a mention into a real link.",
        "<b>Outgoing:</b> what the open note itself points to.",
        "<b>Outline:</b> all headings of the note. One click jumps there.",
        "<b>Calendar:</b> a month calendar for daily notes.",
        "In shared vaults there is also the <b>Chat</b> (chapter “Working together”).",
    )
    s += p("You hide and show both sidebars with the buttons “Left sidebar” (far left) and “Right sidebar” (far right) in the tab bar. To change the width, drag the edge with the mouse.")
    s += h2('Quick switcher and commands')
    s += p('Two windows help you get where you want without hunting with the mouse:')
    s += ul(
        "<b>Quick switcher</b> with " + k('Ctrl+O') + ": type a few letters of a note name and press Enter. If the note does not exist yet, Enter creates it. Ctrl+Enter opens it in a new tab.",
        "<b>Commands</b> with " + k('Ctrl+P') + ": a list of all commands with a search box. Type for example “trash” or “daily note”. If you do not know where something is, you find it here.",
    )
    s += '<div class="nebeneinander">' + bild('en-v8-schnellwechsler', 'The quick switcher (Ctrl+O).', 48) + bild('en-v8-befehle', 'The commands (Ctrl+P).', 48) + '</div>'
    s += h2('The most important keys')
    s += p('On a Mac use the ⌘ key (Cmd) instead of Ctrl.')
    s += ul(
        k('Ctrl+O') + ' open a note (quick switcher), ' + k('Ctrl+P') + ' commands',
        k('Alt+N') + ' new note, ' + k('Alt+W') + ' close tab',
        k('Ctrl+E') + ' switch between reading and editing, ' + k('Ctrl+Shift+E') + ' source',
        k('Ctrl+Shift+F') + ' search in all notes',
        k('F2') + ' rename a note or folder',
        k('Alt+←') + ' and ' + k('Alt+→') + ' back and forward',
        k('Ctrl+Shift+L') + ' and ' + k('Ctrl+Shift+R') + ' left and right sidebar',
        k('Ctrl+,') + ' settings',
    )
    s += p("The tabs of the Settings and the Administration are a list on the left on a wide screen and sit at the top on a narrower one; on the phone you pick them from a drop-down list.")
    s += p("You can change all shortcuts under Menu, Settings, tab “Hotkeys”. Ctrl+N, Ctrl+T and Ctrl+W belong to the browser, which is why backsAIde uses Alt for them.")
    s += tipp("Is a button or tab described here missing for you? Then the matching module may be switched off. Under Menu, Settings, tab “Modules” you switch it on again. Nothing is ever lost by this.")
    return s


def kap_schreiben(pf):
    s = p("A note is a text with a name. It sits in a folder or at the top level. You simply write, and backsAIde saves by itself. At the top of the note you see “Saved” as soon as everything is on the server.")
    s += h2('Create a new note')
    s += schritte(
        "In the file tree on the left, select the folder the note should go into (or none, then it goes to the top level).",
        "Click the <b>plus</b> (“New note”) at the top of the file tree or press " + k('Alt+N') + ".",
        "Enter a name, for example " + k('Shopping') + ", and click “Create”. With a slash you create a subfolder at the same time, for example " + k('Kitchen/Shopping') + ".",
    )
    s += p("It is even quicker with the quick switcher (" + k('Ctrl+O') + "): type the name, press Enter.")
    s += h2('Three views: Edit, Source, Read')
    s += p('At the top right of every note there are three buttons:')
    s += ul(
        "<b>Edit</b> (live preview): you write, and the formatting appears right away. A heading looks like a heading at once. For most people this is the best view.",
        "<b>Source:</b> you see every character, including the formatting characters and the properties. Good for checking.",
        "<b>Read:</b> read only, so nothing changes by accident. Links and tasks can be clicked.",
    )
    s += '<div class="nebeneinander">' + bild('en-v8-notiz-bearbeiten', 'While editing (live preview).', 48) + bild('en-v8-notiz-lesen', 'The same note in the reading view.', 48) + '</div>'
    s += p("Which view notes open in is set under Menu, Settings, tab “Vault” (“View when opening a note”).")
    s += h2('Formatting with Markdown')
    s += p("backsAIde writes notes in <b>Markdown</b>. That is a few simple characters in the text. This keeps the file readable, in any other program too.")
    s += ul(
        k('# Heading') + ' large heading, ' + k('## Subheading') + ' smaller one',
        k('**bold**') + ' for <b>bold</b>, ' + k('*italic*') + ' for <i>italic</i>',
        k('- item') + ' for a list, ' + k('1. item') + ' for a numbered list',
        k('- [ ] task') + ' for a checkbox. One click ticks it, then it reads ' + k('- [x]') + '.',
        k('#tag') + ' for a tag, for example ' + k('#recipe'),
        k('> text') + ' for a quote',
    )
    s += p("On the phone, while editing, a bar appears above the keyboard with buttons for bold, italic, heading, list, task, link and tag.")
    s += h2('Linking notes')
    s += p("What makes backsAIde special are links between notes. Type two square brackets " + k('[[') + " and backsAIde suggests matching notes. This gives you, for example, " + k('[[Shopping]]') + ".")
    s += ul(
        k('[[Shopping|my list]]') + ' shows the text “my list” and leads to the note “Shopping”.',
        k('[[Shopping#Fruit]]') + ' jumps straight to the heading “Fruit”.',
        k('![[Shopping]]') + ' shows the whole other note at this spot (embedding).',
        "A link to a note that does not exist yet is allowed. One click on it creates the note.",
        "If you rename a note, backsAIde adjusts all links in other notes by itself.",
    )
    s += h2('Properties')
    s += p("At the very top of a note there can be <b>properties</b>, for example a date, a status or tags. They appear as a small table above the text; on the phone it is folded, a tap on “Properties” opens it. Via the note's three dots (⋯) choose “Add property”, enter a name and then the value. The × removes a property again.")
    s += bild('en-v8-eigenschaften', 'Properties of a note.', 80)
    s += p("In the source, the properties sit between two lines with " + k('---') + ". That is the same format as in Obsidian. You will need properties later for queries and views (chapter “Finding and overview”).")
    s += h2('Templates')
    s += p("If you often write similar notes (meeting, recipe, invoice), a template is worth it.")
    s += schritte(
        "Create a folder, for example " + k('Templates') + ", and write a note in it as a pattern.",
        "Under Menu, Settings, tab “Templates”, enter this folder as the <b>template folder location</b>.",
        "In the commands (" + k('Ctrl+P') + ") choose “Templates: Insert template” or “Templates: New note from template”.",
    )
    s += p("In a template you can use placeholders: " + k('{{title}}') + " becomes the name of the note, " + k('{{date}}') + " today's date, " + k('{{time}}') + " the time.")
    s += h2('Attaching pictures and files')
    s += p("Simply drag a picture or a file into the note while you are editing it, or paste a copied picture with " + k('Ctrl+V') + ". backsAIde stores the file encrypted on the server. Pictures (PNG, JPEG, GIF, WebP) are shown in the note. Other files (PDF, Word and so on) appear as a download link.")
    s += ul(
        "A file may be up to 50 MB in size.",
        "Photos can contain the place where they were taken. backsAIde does not change the pictures. If you do not want that, remove the location beforehand on the phone or PC.",
        "In the Android app you upload pictures with “Share” (chapter “Phone app”); for that the phone needs a connection to the server.",
    )
    s += h2('Folders')
    s += p("You create a new folder at the top of the file tree with the <b>folder icon</b> (“New folder”). A folder stays once the first note is in it. An empty folder without a note disappears again.")
    s += h3('Move a note')
    s += p("Drag a note in the file tree onto another folder with the mouse. Or select the note and press " + k('F2') + ", or in the note ⋯, “Rename or move”. With a slash you give the new folder, for example " + k('Archive/Shopping') + ". Links in other notes are adjusted.")
    s += h3('Rename or move a whole folder')
    s += schritte(
        "Click the folder in the file tree.",
        "Press " + k('F2') + " or click the <b>pencil</b> (“Rename or move folder”) at the top of the file tree.",
        "Enter the new name. With a slash you move the folder into another one, for example " + k('Archive/2026') + ". Then “Rename”.",
    )
    s += '<div class="nebeneinander">' + bild('en-v8-dateibaum', 'File tree with a selected folder and the pencil button.', 40) + bild('en-v8-ordner-umbenennen', 'The dialog “Rename or move folder”.', 56) + '</div>'
    s += p("All notes in the folder go with it, and so do the folder's <b>rights</b> (who may see or change it). Rights that you yourself could not grant at the new place are limited there. A single note you move gets the rights of its new folder. Renaming a folder needs a connection to the server. If you are offline right now, do it as soon as the connection is back.")
    s += h2('Versions: get earlier states back')
    s += p("backsAIde keeps earlier versions of every note. If you deleted or overwrote something by accident:")
    s += schritte(
        "In the note, click the three dots ⋯ and then <b>“Versions”</b>.",
        "Choose an earlier version. “Show changes” shows you what is different since then.",
        "<b>“Restore”</b> brings this state back. The current state is kept as a version, so you lose nothing.",
    )
    s += bild('en-v8-versionen', 'Earlier versions of a note.', 80)
    s += h2('Deleting and the trash')
    s += p("With ⋯, <b>“Move to trash”</b> you delete a note. It is not gone by that: under Menu, Trash you find all deleted notes and get them back with <b>“Restore”</b>. “Delete for good” removes a note with all its versions; this cannot be undone. It is still contained in backup files until those are deleted.")
    s += bild('en-v8-papierkorb', 'The trash.', 80)
    return s


def kap_finden(pf):
    s = p("The more notes you have, the more finding matters. backsAIde offers several ways, from the simple search to a table over all notes.")
    s += h2('Searching')
    s += p("Click the <b>“Search”</b> tab on the left or press " + k('Ctrl+Shift+F') + ". Just type words; the results appear at once, with the folder and the matching passage.")
    s += bild('en-v8-suche', 'The “Search” tab with results.', 80)
    s += p('For more precise searches there are small additions:')
    s += ul(
        k('tag:#recipe') + ' only notes with this tag',
        k('file:Shopping') + ' search only in the name of the note',
        k('[status:open]') + ' only notes whose property “status” has the value “open”',
        k('"exactly this"') + ' in quotation marks searches for exactly this sequence of words',
        "The <b>Aa</b> button pays attention to upper and lower case. With “Fuzzy search” you also find words with typos.",
    )
    s += p("If you know your way around, you can search for a pattern between slashes (regular expression), for example " + k('/[0-9]{5}/') + " for five-digit numbers such as postcodes. This search runs on the server and therefore needs a connection; offline the normal search keeps working. “Explain search” shows you how backsAIde understood your input. A search you need often can be saved as a bookmark with ☆.")
    s += h2('Tags')
    s += p("The <b>“Tags”</b> tab on the left shows all tags with the number of notes. One click searches for all notes with this tag. Tags may have levels, for example " + k('#house/garden') + ". You can also rename a tag there; backsAIde then changes it in all notes you are allowed to write in.")
    s += h2('Bookmarks and recently opened')
    s += ul(
        "<b>Bookmarks:</b> with ⋯ in the note or the command “Bookmark” you save a note. Searches and headings can be saved too. In the “Bookmarks” tab you sort them into groups.",
        "<b>Recent:</b> this tab shows the notes you had open last.",
    )
    s += h2('Graph: your notes as a network')
    s += p("The <b>graph</b> shows every note as a dot and every link as a line. This lets you see what belongs together and which notes stand alone. You open it with the “Open graph view” icon in the ribbon or via Menu, Graph.")
    s += bild('en-v8-graph', 'The graph: notes as dots, links as lines.')
    s += ul(
        "One click on a dot opens the note. The mouse wheel zooms.",
        "With the gear (“Graph settings”) you filter, for example only certain folders or tags, show or hide tags, attachments or notes without links, and colour groups.",
        "The <b>local graph</b> (icon “Open local graph”, or in the note ⋯, “Open linked view: local graph”) shows only the open note and its neighbours. It follows you when you open another note. “Depth” sets how many steps it reaches.",
    )
    s += h2('Calendar and daily note')
    s += p("A <b>daily note</b> is one note per day, with the date as its name. It suits a diary, phone notes or a list for today.")
    s += ul(
        "The “Open today's daily note” icon in the ribbon opens today's daily note. If it does not exist yet, backsAIde creates it.",
        "On the right, in the <b>“Calendar”</b> tab, you see the month. Days with a note are marked. One click on a day opens its note.",
        "Under Menu, Settings, tab “Templates”, you set the folder, the date format and a template for daily notes. There you can also switch on weekly notes; then a click on the calendar week leads to the weekly note.",
    )
    s += bild('en-v8-kalender', 'The calendar on the right with daily notes.', 50)
    s += p("For quick thoughts there is <b>“Quick capture”</b> (pencil in the ribbon): type the text, and backsAIde appends it at the bottom of today's daily note.")
    s += h2('Queries and views')
    s += p("A <b>query</b> collects notes automatically in one place. To do so, write a block like this into a note:")
    s += code('```query\ntag:#recipe\n```')
    s += p("In the reading view this spot then shows the current list of all notes with the tag “recipe”. When a new recipe is added, it appears by itself. A query uses the same notation as the search.")
    s += p("A <b>view</b> goes further: it shows notes as a table, with their properties as columns, for example all books with author, year and rating. In the commands (" + k('Ctrl+P') + ") choose “Create new view”. This creates a file with the extension " + k('.ansicht') + ". You set columns, filters and sorting with “Edit source”. Besides the table there is also a list and a Kanban board with columns.")
    s += bild('en-v8-abfrage', 'A view as a table over several notes.')
    s += p("If you come from Obsidian: backsAIde shows base files (" + k('.base') + "). With “Convert to view” you turn one into a view that you keep working on in backsAIde.")
    s += h2('Pinboard')
    s += p("A <b>pinboard</b> is a free surface on which you arrange cards and connect them with arrows, for example for collecting ideas, a process plan or a project. In Obsidian this is called a canvas.")
    s += schritte(
        "Open the commands (" + k('Ctrl+P') + ") and choose “Create new pinboard”.",
        "With the pinboard's buttons you add cards: a text card, an existing note, a picture (media), a whole folder or a web page.",
        "Drag the cards into place. From the edge of a card you drag a connection to another card.",
        "Select several cards and combine them with “Group”. The align buttons put them in a row.",
    )
    s += bild('en-v8-pinnwand', 'A pinboard with cards and connections.')
    s += p("backsAIde opens Obsidian canvases (" + k('.canvas') + ") as well. How to save a pinboard as a picture or PDF is described in the next chapter.")
    return s


def kap_import_export(pf):
    s = p("You can bring notes from other programs into backsAIde and, the other way round, take everything with you at any time. Your notes belong to you.")
    s += h2('Bringing notes in (import)')
    s += p("backsAIde reads the exports of these programs: <b>Obsidian, Logseq, Joplin, Evernote, Notion, Google Keep, Roam, Simplenote, Standard Notes, Bear</b> (as Markdown or TextBundle) as well as ordinary Markdown and HTML files. Pictures, PDFs and other files come along as attachments.")
    s += schritte(
        "Create an export in the old program. Pack a folder (for example an Obsidian vault) into a ZIP file first.",
        "In backsAIde open Menu, Settings, tab <b>“Import”</b>.",
        "Choose the file (ZIP, ENEX, JEX, JSON, HTML or MD, up to 300 MB).",
        "First click <b>“Check (dry run)”</b>. Nothing is written yet. You get a report of what would be taken over, converted or skipped.",
        "Read the report. If everything is right, click <b>“Import now”</b>.",
        "At the end backsAIde compares every note with the conversion once more. “Cross-check passed” means: everything arrived correctly.",
    )
    s += bild('en-v8-import', 'Import with dry run and report.', 80)
    s += ul(
        "Existing notes are <b>never overwritten</b>. If a note already exists with different content, the imported one is placed next to it as “Name (Import)”. So you can import several times without worry.",
        "Your originals stay unchanged. Keep them until you have checked everything.",
        "Not taken over are, for example, plugin settings, Logseq whiteboards and Bear backups with a database. For Bear, choose the export as Markdown or TextBundle there. backsAIde does not read Apple Notes and Word files; export them as Markdown or HTML first, for example with an export tool for Apple Notes or with “Save As, Web Page” in Word.",
        "With the tick “Write the source's modification date into the note” the old date is kept as a property.",
    )
    s += tipp("If your export is larger than 300 MB, split it into several ZIP files (for example one per folder) and import them one after the other.")
    s += h2('Exporting')
    s += p("What you export is <b>not encrypted</b>. Only what you are allowed to read is ever exported.")
    s += h3('One note')
    s += p("In the note click ⋯, <b>“Export …”</b>. You can choose Markdown (" + k('.md') + "), plain text (" + k('.txt') + "), web page (" + k('.html') + "), PDF and Word (" + k('.docx') + "). For PDF the print dialog opens; choose “Save as PDF” there.")
    s += h3('A pinboard or view')
    s += ul(
        "<b>Pinboard:</b> the pinboard's “Export” button (⇩): picture (PNG), vector picture (SVG), PDF, Obsidian canvas (" + k('.canvas') + ") or Markdown outline.",
        "<b>View:</b> the “Export” button above the table: CSV, Excel (" + k('.xlsx') + "), Markdown table, JSON, HTML table, PDF or Obsidian base (" + k('.base') + "). The rows you currently see are exported (at most 5,000).",
    )
    s += h3('A folder')
    s += p("Select the folder in the file tree and click the <b>download icon</b> (“Export folder”) at the top. Without a selected folder this exports the whole vault. It is quicker with Shift and a right-click on the folder.")
    s += h2('Moving to another program')
    s += p("For the whole vault: Menu, Settings, tab “Vault”, section <b>“Move to another program”</b>. Choose the target and click “Create package”.")
    s += bild('en-v8-export', 'Moving to another program.', 80)
    s += ul(
        "<b>Obsidian:</b> unpack the ZIP, in Obsidian “Open folder as vault”. Pinboards become canvases, views become bases.",
        "<b>Logseq:</b> unpack the ZIP into an empty folder and open it in Logseq as a graph (“Add a graph”).",
        "<b>Notion:</b> in Notion choose “Import” and the ZIP file. Views become databases.",
        "<b>Joplin:</b> unpack the ZIP, in Joplin “File, Import, MD - Markdown + Front Matter” and choose the folder.",
        "<b>Evernote:</b> an " + k('.enex') + " file; in Evernote “File, Import notes”. Links between notes remain only as text there.",
        "<b>Markdown with attachments:</b> all notes as files in their folders, with all attachments. This is also a good extra backup to take with you.",
    )
    s += p("In the Android app the phone's “Save as” dialog opens for saving. Create a package over 20 MB in the browser on the PC.")
    s += achtung("An export file is not encrypted. Whoever has it can read everything. Do not put it into a shared cloud folder, and delete it when you no longer need it. Best test the move with a small folder first.")
    return s


def kap_handy(pf):
    s = p("There is an app of its own for Android. It stores your notes encrypted on the phone, works without internet and syncs with the server by itself. On the iPhone you use backsAIde in the Safari browser.")
    s += h2('Download and install the app (Android)')
    s += schritte(
        "On the phone, open your address in Chrome with " + k('/download') + " at the end, for example " + k('https://notes.my-company.com/download') + ".",
        "Tap the download button and then open the file.",
        "The first time, Android asks whether Chrome may install apps. Tap “Settings”, switch on <b>“Allow from this source”</b> and go back. Afterwards you can switch it off again.",
        "Tap <b>“Install”</b>. If Google Play Protect asks, choose “Install anyway”. The app comes from your own server, which is why Google does not know it.",
    )
    s += h2('Connect the phone (with a QR code)')
    s += schritte(
        "On the PC in the browser: Menu, Keys, tab <b>“Connect device”</b>, then click <b>“Android phone”</b>.",
        "If two-factor sign-in is on (always on new servers), backsAIde now asks for a <b>fresh code from your authenticator app</b>. A backup code does not count here. This protects you in case someone gets to your signed-in PC for a moment.",
        "A QR code appears. It is valid for 10 minutes and only once.",
        "Scan it with the phone's camera and open the link. The backsAIde app opens.",
        "In the app, tap " + ui('Anmelden', 'sign in') + ". The phone gets a key of its own.",
    )
    s += bild('en-v8-koppeln-code', 'Connect a new device: first backsAIde asks for the code from the authenticator app.', 80)
    s += achtung("Until it is used, the QR code is a way into your notes. Show it to nobody and do not let anyone photograph it.")
    s += p("<b>Without a camera:</b> on the PC, choose the button “Other device (code)” instead of “Android phone”. You get a pairing code like " + k('ABCD-EFGH') + ". In the app, under " + ui('Mit dem PC verbinden', 'connect with the PC') + ", enter the server address (without " + k('/download') + ") and the pairing code and tap " + ui('Koppeln', 'pair') + ". The sign-in pages are always in German.")
    s += p("If the connection does not work, check the address first: in the phone's browser it must show the backsAIde sign-in page. Then create a new QR code, because the old one has expired after 10 minutes.")
    s += h2('Working in the app')
    s += p("The app looks like backsAIde in the browser, only narrower. The sidebars open as a drawer from the edge: the folder icon on the left of the tab bar for files, search and tags, the icon on the far right (“Right sidebar”) for links, outline and calendar.")
    s += bild('en-v8-handy-start', 'backsAIde on the phone.', 35, True)
    s += ul(
        "<b>Offline:</b> without internet you simply keep writing. The app remembers new and changed notes and sends them to the server as soon as there is a connection again. Some things need the server: renaming folders, the search with regular expressions and uploading pictures. Do those when you are online again.",
        "<b>Background sync:</b> the app syncs about every 30 seconds. The notification “Abgleich aktiv” (sync active) is intended. If your phone slows the app down, allow it “Unrestricted” battery use in the Android settings under Apps, backsAIde, Battery.",
        "<b>Sharing:</b> you send text or pictures from another app (for example a photo from the gallery) to backsAIde with “Share”. A window asks which note it goes into. Pictures are saved as attachments.",
        "<b>Dictation:</b> tap into the note and use the keyboard's microphone.",
    )
    s += h2('App lock')
    s += p("The app can protect itself with your phone's screen lock. Switch it on in the app under Menu, Settings, tab “Appearance”, at <b>“App lock”</b>. After 30 seconds in the background backsAIde then asks for your PIN, pattern or fingerprint before the notes become visible. If your phone has no screen lock yet, set one up in the Android settings first.")
    s += h2('iPhone and iPad')
    s += p("There is no app of its own for iPhone and iPad. You use backsAIde in <b>Safari</b> with all features, as long as you are online.")
    s += schritte(
        "On the PC: Menu, Keys, tab “Connect device”, button <b>“iPhone”</b> (with a fresh code from the authenticator app).",
        "Scan the QR code with the iPhone's camera and open the link. backsAIde opens in Safari and signs in.",
        "For an icon like an app: in Safari tap <b>“Share”</b> (square with an arrow pointing up), then <b>“Add to Home Screen”</b>.",
    )
    s += p("A browser stays signed in for at most 30 days and, out of the box, signs out after 10 minutes without input. After that you sign in again with your access key and the code from the authenticator app, or you connect the iPhone with a new QR code.")
    s += merke("A phone can get lost. Then revoke its key on the PC under Menu, Keys, tab “Devices”. Your notes stay safe on your server.")
    return s


def kap_aussehen(pf):
    s = p("You decide yourself how backsAIde looks. Your choice is stored on the server and therefore applies on every device you sign in on.")
    s += h2('Setting the appearance')
    s += p("Open Menu, Settings (or " + k('Ctrl+,') + "), tab <b>“Appearance”</b>.")
    s += bild('en-v8-einstellungen', 'The settings, tab “Appearance”.', 80)
    s += ul(
        "<b>Brightness:</b> Light, Dark or Automatic (follows your device).",
        "<b>Accent colour:</b> the colour of buttons and links. Out of the box violet like the logo, also green, turquoise, blue and slate. With “Custom colour” you pick any colour. backsAIde then shows you the contrast and adjusts the colour so that text stays readable.",
        "<b>Font of the notes:</b> Serif, Sans serif or Typewriter.",
        "<b>Font size</b> of the notes and of the interface, each with a slider. If the text is small or your eyes are tired, try this first.",
        "<b>Spacing</b> (Airy or Compact) and <b>corner rounding</b>.",
        "<b>Interface language:</b> Deutsch or English. An admin can install further languages on the server.",
    )
    s += p("If you no longer like something, “Reset to defaults” puts everything back to the starting state.")
    s += p("The <b>“Vault”</b> tab holds settings that apply only to you and only in this vault: which view notes open in, the folder for new notes, a narrow column for easier reading, the browser's spell check and whether the properties are shown above the text.")
    s += h2('Logo and colour')
    s += p("The logo shows a bust with a fingerprint and the lettering “backsAIde · your private Second Brain”. It sits small at the top left next to “Menu” (icon and name), large on the sign-in and setup pages and under “About backsAIde and export”. One click on it takes you back to the notes. The accent colour is violet out of the box, matching the logo. If you prefer blue, pick it under “Accent colour”.")
    s += h2('Dictation')
    s += p("backsAIde accepts dictation just like a keyboard. Click into the note and start speaking:")
    s += ul(
        "<b>Windows:</b> " + k('Win+H') + " or a dictation program such as Wispr Flow.",
        "<b>Mac:</b> the macOS dictation feature (System Settings, Keyboard, Dictation).",
        "<b>Phone:</b> the microphone on the keyboard (for example Gboard).",
    )
    s += p("backsAIde itself does not listen in and does not send any recording away. What happens with your voice is up to the dictation program of your device. Read its privacy notices if needed.")
    s += h2('Read aloud')
    s += p("backsAIde reads notes aloud to you. Click the <b>speaker</b> (“Read aloud”) in the ribbon on the left or choose the entry “Read aloud (selection or whole note)” in the commands. If you have selected text, backsAIde reads only that, otherwise the whole note. It leaves out formatting characters, properties, link addresses and code. A second click on the speaker or “Stop reading aloud” ends it. You set a shortcut of your own under Settings, tab “Hotkeys”.")
    s += p("backsAIde only uses voices that are installed on your device. It deliberately does not use online voices, because the text would then go to Google or Microsoft. If backsAIde reports that no German reading voice is installed:")
    s += ul(
        "<b>Windows:</b> Settings, Time and language, Language and region, German, “Language options”, add the speech there. After that there are voices such as Hedda, Katja or Stefan.",
        "<b>Android:</b> Settings, Text-to-speech output (on some phones under Accessibility), download German there.",
        "<b>Mac:</b> System Settings, Accessibility, Spoken Content, System voice, load a German voice there.",
    )
    return s


KAPITEL = [
    ('The interface', kap_oberflaeche),
    ('Writing notes', kap_schreiben),
    ('Finding and overview', kap_finden),
    ('Import and export', kap_import_export),
    ('Phone app', kap_handy),
    ('Appearance, dictation and read aloud', kap_aussehen),
]
