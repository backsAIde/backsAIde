// Example data of the handbook screenshots (shots.mjs), German and English. All made up: no real people, addresses or keys.

const today = new Date();
const day = (n) => {
  const d = new Date(today.getTime() + n * 86400000);
  return d.toISOString().slice(0, 10);
};
const iso = (h, dayOffset = 0) => new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + dayOffset, h, 12)).toISOString();

const board = (cards, links) => `${JSON.stringify({ format: 'backsaide-pinnwand', version: 1, karten: cards, verbindungen: links }, null, 2)}\n`;

const de = {
  operator: { name: 'Anna Beispiel', street: 'Musterweg 1', zip: '12345', city: 'Musterstadt', country: 'Deutschland', email: 'anna@meine-firma.de' },
  owner: 'Anna',
  ben: 'Ben',
  benDevice: 'Ben Laptop',
  third: 'Carla',
  phone: 'Handy Anna',
  teamVault: 'Team Garten',
  claudeFolder: 'Projekte',
  mainNote: 'Gartenhaus',
  propsNote: 'Gartenhaus',
  folderToRename: 'Projekte',
  switcherQuery: 'garten',
  commandQuery: 'tagesnotiz',
  searchQuery: 'Holz',
  boardName: 'Ideen.pinnwand',
  baseName: 'Rezepte.base',
  taskNote: 'Gartenplan',
  versionNote: 'Einkauf.md',
  trashNote: 'Alte Liste.md',
  trashContent: '# Alte Liste\n\nBrauche ich nicht mehr.\n',
  importFile: 'Notizen-Export.md',
  importContent: '# Aus dem alten Programm\n\nDiese Notiz kommt aus einem Export. Siehe [[Gartenhaus]].\n',
  briefing: '# Briefing\n\n## Heute wichtig\n- Holzliste mit dem Baumarkt abgleichen\n- Rezept für Sonntag aussuchen\n',
  notes: {
    'Start.md': '# Willkommen\n\nDas ist meine Startseite. Wichtig sind gerade das Projekt [[Gartenhaus]], der [[Einkauf]] und die [[Rezepte/Pfannkuchen|Pfannkuchen]] für Sonntag.\n\n- [x] backsAIde eingerichtet\n- [ ] Handy verbunden\n- [ ] Claude verbinden\n',
    'Projekte/Gartenhaus.md': `---\ntags: [projekt, garten]\nstatus: in Arbeit\nfällig: ${day(30)}\nbudget: 1800\n---\n# Gartenhaus\n\nZiel: bis zum Frühjahr fertig. Das Material steht in der [[Holzliste]], Ideen dazu in [[Ideen]].\n\n## Nächste Schritte\n\n- [x] Fundament ausmessen\n- [ ] Holz bestellen 📅 ${day(7)}\n- [ ] Nachbarn wegen Baulärm fragen\n\n## Notizen\n\n> Tipp aus dem Baumarkt: Lärche hält ohne Anstrich am längsten.\n\nKosten bisher: **1.250 €** von 1.800 €. #garten\n`,
    'Projekte/Holzliste.md': '---\ntags: [projekt]\n---\n# Holzliste\n\n| Teil | Maß | Anzahl |\n|---|---|---|\n| Balken | 9 x 9 cm | 8 |\n| Bretter Lärche | 2 x 14 cm | 40 |\n| Dachlatten | 3 x 5 cm | 12 |\n\nGehört zu [[Gartenhaus]].\n',
    'Projekte/Website.md': '---\ntags: [projekt]\nstatus: Idee\n---\n# Website\n\nNeue Seite unter notizen.meine-firma.de. Texte sammeln in [[Ideen]].\n',
    'Rezepte/Pfannkuchen.md': '---\ntags: [rezept]\ndauer: 20\nportionen: 4\n---\n# Pfannkuchen\n\n**Zutaten:** 250 g Mehl, 3 Eier, 500 ml Milch, 1 Prise Salz.\n\n1. Alles verrühren, 10 Minuten ruhen lassen.\n2. In wenig Öl dünn ausbacken.\n\nPasst zu [[Apfelmus]].\n',
    'Rezepte/Apfelmus.md': '---\ntags: [rezept]\ndauer: 30\nportionen: 6\n---\n# Apfelmus\n\nÄpfel schälen, kochen, pürieren. Zutaten stehen im [[Einkauf]].\n',
    'Rezepte/Gemüsesuppe.md': '---\ntags: [rezept]\ndauer: 45\nportionen: 4\n---\n# Gemüsesuppe\n\nKarotten, Lauch, Kartoffeln, Sellerie. Eine Stunde köcheln.\n',
    'Einkauf.md': '# Einkauf\n\n- [ ] Milch\n- [ ] Eier (für [[Pfannkuchen]])\n',
    'Ideen.md': '# Ideen\n\n- Kräuterbeet neben dem [[Gartenhaus]]\n- Texte für die [[Website]]\n',
    [`Tagesnotizen/${day(-1)}.md`]: `# ${day(-1)}\n\n- Baumarkt angerufen, Lärche ist vorrätig.\n- [[Holzliste]] ergänzt.\n`,
    [`Tagesnotizen/${day(-2)}.md`]: `# ${day(-2)}\n\nRegen. Fundament ausgemessen, siehe [[Gartenhaus]].\n`,
    'Ideen.pinnwand': board(
      [
        { id: 'a1', art: 'text', text: '## Gartenhaus\nBis zum Frühjahr fertig', x: 0, y: 0, breite: 260, hoehe: 130 },
        { id: 'b2', art: 'text', text: 'Holz bestellen\n(Lärche, 40 Bretter)', x: 380, y: -80, breite: 240, hoehe: 110 },
        { id: 'c3', art: 'text', text: 'Fundament\nausmessen ✓', x: 380, y: 110, breite: 240, hoehe: 110 },
        { id: 'd4', art: 'text', text: 'Kräuterbeet\nneben der Tür', x: 0, y: 240, breite: 260, hoehe: 110 },
        { id: 'e5', art: 'text', text: 'Nachbarn fragen', x: 720, y: 20, breite: 220, hoehe: 90 },
      ],
      [
        { id: 'v1', von: 'a1', nach: 'b2' },
        { id: 'v2', von: 'a1', nach: 'c3' },
        { id: 'v3', von: 'a1', nach: 'd4' },
        { id: 'v4', von: 'b2', nach: 'e5' },
      ],
    ),
    'Rezepte.base': 'filters: file.hasTag("rezept")\nviews:\n  - type: table\n    name: Alle Rezepte\n    order: [file.name, dauer, portionen]\n',
  },
  versions: ['# Einkauf\n\n- [ ] Milch\n- [ ] Eier (für [[Pfannkuchen]])\n- [ ] Mehl\n', '# Einkauf\n\n- [ ] Milch\n- [ ] Eier (für [[Pfannkuchen]])\n- [ ] Mehl\n- [ ] Äpfel (für [[Apfelmus]])\n'],
  teamNotes: (owner, ben) => ({
    'Gartenplan.md': `# Gartenplan\n\nGemeinsame Liste für den Garten.\n\n- [ ] @[${ben}] Rasenmäher zur Wartung bringen 📅 ${day(5)}\n- [ ] @[${owner}] Saatgut bestellen 📅 ${day(3)}\n- [ ] @[${ben}] Zaun streichen 📅 ${day(14)}\n- [x] @[${owner}] Kompost umsetzen\n`,
    'Termine.md': '# Termine\n\n- Samstag 10 Uhr: Arbeitseinsatz\n- Erster Sonntag im Monat: Treffen\n',
  }),
  chat: [
    ['ben', 'Hallo! Ich habe den [[Gartenplan]] ergänzt.'],
    ['owner', 'Danke, Ben! Das Saatgut bestelle ich morgen.'],
    ['ben', 'Super. Samstag bringe ich den Rasenmäher weg.'],
  ],
  vorgaenge: [
    { quelle: 'pc', titel: 'Holzliste für den Baumarkt aufbereiten', befehle: [], eintraege: [{ wer: 'du', text: 'Mach aus der Holzliste eine Bestellung für den Baumarkt.' }, { wer: 'werkzeug', text: 'read_note Projekte/Holzliste.md' }, { wer: 'claude', text: 'Erledigt: Die Bestellung steht als Abschnitt „Bestellung“ unten in der Holzliste.' }] },
    { quelle: 'pc', titel: 'Rezepte nach Dauer sortieren', befehle: [], eintraege: [{ wer: 'du', text: 'Welche Rezepte gehen in unter 30 Minuten?' }, { wer: 'claude', text: 'Pfannkuchen (20 Minuten). Apfelmus braucht 30, Gemüsesuppe 45 Minuten.' }] },
  ],
  mail: {
    accounts: [
      { id: 'privat', label: 'Privat', address: 'anna@meine-firma.de', sender: 'Anna Beispiel', imap: { host: 'imap.meine-firma.de', port: 993, security: 'tls' }, smtp: { host: 'smtp.meine-firma.de', port: 465, security: 'tls' }, user: 'anna@meine-firma.de', hasPassword: true, claudeRead: true },
    ],
    folders: [
      { path: 'INBOX', name: 'Posteingang', special: '\\Inbox' },
      { path: 'Entwurf', name: 'Entwürfe', special: '\\Drafts' },
      { path: 'Gesendet', name: 'Gesendet', special: '\\Sent' },
      { path: 'Archiv', name: 'Archiv', special: '' },
      { path: 'Papierkorb', name: 'Papierkorb', special: '\\Trash' },
    ],
    items: [
      { uid: 12, from: 'Baumarkt Beispiel', subject: 'Ihre Anfrage: Lärchenholz', date: iso(8), seen: false, flagged: false, size: 4200 },
      { uid: 11, from: 'Ben', subject: 'Arbeitseinsatz am Samstag', date: iso(7, -1), seen: true, flagged: false, size: 1800 },
      { uid: 10, from: 'Gartenverein', subject: 'Einladung zum Treffen', date: iso(15, -2), seen: true, flagged: false, size: 2600 },
      { uid: 9, from: 'Carla', subject: 'Rezept Gemüsesuppe', date: iso(10, -4), seen: true, flagged: false, size: 1500 },
    ],
    message: {
      uid: 12, folder: 'INBOX', from: [{ name: 'Baumarkt Beispiel', address: 'service@baumarkt.example' }], to: [{ name: 'Anna Beispiel', address: 'anna@meine-firma.de' }], cc: [], replyTo: [],
      subject: 'Ihre Anfrage: Lärchenholz', date: iso(8), text: 'Guten Tag Frau Beispiel, ...', hasHtml: true, remoteImages: false, messageId: '<anfrage-12@baumarkt.example>', references: [],
      attachments: [{ n: 0, filename: 'Angebot.pdf', contentType: 'application/pdf', size: 48000 }],
    },
    html: '<!doctype html><html><head><meta charset="utf-8"><style>body{font:15px/1.5 system-ui,sans-serif;color:#222;margin:16px}</style></head><body><p>Guten Tag Frau Beispiel,</p><p>vielen Dank für Ihre Anfrage. Lärchenbretter 2 x 14 cm haben wir vorrätig. Im Anhang finden Sie unser Angebot für 40 Bretter und 8 Balken.</p><p>Abholung ist ab Donnerstag möglich.</p><p>Freundliche Grüße<br>Ihr Baumarkt-Team</p></body></html>',
    pending: [
      { id: 'p1', account: 'privat', createdAt: iso(9), to: ['service@baumarkt.example'], cc: [], bcc: [], subject: 'AW: Ihre Anfrage: Lärchenholz', text: 'Guten Tag,\n\nvielen Dank für das Angebot. Ich nehme die 40 Bretter und 8 Balken und hole sie am Donnerstag ab.\n\nFreundliche Grüße\nAnna Beispiel', inReplyTo: '<anfrage-12@baumarkt.example>' },
    ],
  },
};

const en = {
  operator: { name: 'Anna Example', street: '1 Sample Street', zip: '12345', city: 'Sampletown', country: 'Deutschland', email: 'anna@meine-firma.de' },
  owner: 'Anna',
  personalVault: 'Notes',
  ben: 'Ben',
  benDevice: 'Ben laptop',
  third: 'Carla',
  phone: 'Anna phone',
  teamVault: 'Team garden',
  claudeFolder: 'Projects',
  mainNote: 'Garden shed',
  propsNote: 'Garden shed',
  folderToRename: 'Projects',
  switcherQuery: 'garden',
  commandQuery: 'daily note',
  searchQuery: 'wood',
  boardName: 'Ideas.pinnwand',
  baseName: 'Recipes.base',
  taskNote: 'Garden plan',
  versionNote: 'Shopping.md',
  trashNote: 'Old list.md',
  trashContent: '# Old list\n\nNot needed any more.\n',
  importFile: 'notes-export.md',
  importContent: '# From the old program\n\nThis note comes from an export. See [[Garden shed]].\n',
  briefing: '# Briefing\n\n## Important today\n- Check the wood list with the hardware store\n- Pick a recipe for Sunday\n',
  notes: {
    'Start.md': '# Welcome\n\nThis is my start page. Important right now: the project [[Garden shed]], the [[Shopping]] list and the [[Recipes/Pancakes|pancakes]] for Sunday.\n\n- [x] backsAIde set up\n- [ ] Phone connected\n- [ ] Connect Claude\n',
    'Projects/Garden shed.md': `---\ntags: [project, garden]\nstatus: in progress\ndue: ${day(30)}\nbudget: 1800\n---\n# Garden shed\n\nGoal: finished by spring. The material is in the [[Wood list]], ideas in [[Ideas]].\n\n## Next steps\n\n- [x] Measure the foundation\n- [ ] Order the wood 📅 ${day(7)}\n- [ ] Ask the neighbours about the noise\n\n## Notes\n\n> Tip from the hardware store: larch lasts longest without paint.\n\nCost so far: **€1,250** of €1,800. #garden\n`,
    'Projects/Wood list.md': '---\ntags: [project]\n---\n# Wood list\n\n| Part | Size | Count |\n|---|---|---|\n| Beams | 9 x 9 cm | 8 |\n| Larch boards | 2 x 14 cm | 40 |\n| Battens | 3 x 5 cm | 12 |\n\nBelongs to [[Garden shed]].\n',
    'Projects/Website.md': '---\ntags: [project]\nstatus: idea\n---\n# Website\n\nNew site at notizen.meine-firma.de. Collect texts in [[Ideas]].\n',
    'Recipes/Pancakes.md': '---\ntags: [recipe]\nminutes: 20\nservings: 4\n---\n# Pancakes\n\n**Ingredients:** 250 g flour, 3 eggs, 500 ml milk, a pinch of salt.\n\n1. Mix everything, let it rest for 10 minutes.\n2. Fry thin in a little oil.\n\nGoes with [[Apple sauce]].\n',
    'Recipes/Apple sauce.md': '---\ntags: [recipe]\nminutes: 30\nservings: 6\n---\n# Apple sauce\n\nPeel the apples, cook, puree. The ingredients are on the [[Shopping]] list.\n',
    'Recipes/Vegetable soup.md': '---\ntags: [recipe]\nminutes: 45\nservings: 4\n---\n# Vegetable soup\n\nCarrots, leek, potatoes, celery. Simmer for an hour.\n',
    'Shopping.md': '# Shopping\n\n- [ ] Milk\n- [ ] Eggs (for [[Pancakes]])\n',
    'Ideas.md': '# Ideas\n\n- Herb bed next to the [[Garden shed]]\n- Texts for the [[Website]]\n',
    [`Daily notes/${day(-1)}.md`]: `# ${day(-1)}\n\n- Called the hardware store, larch is in stock.\n- Updated the [[Wood list]].\n`,
    [`Daily notes/${day(-2)}.md`]: `# ${day(-2)}\n\nRain. Measured the foundation, see [[Garden shed]].\n`,
    'Ideas.pinnwand': board(
      [
        { id: 'a1', art: 'text', text: '## Garden shed\nFinished by spring', x: 0, y: 0, breite: 260, hoehe: 130 },
        { id: 'b2', art: 'text', text: 'Order the wood\n(larch, 40 boards)', x: 380, y: -80, breite: 240, hoehe: 110 },
        { id: 'c3', art: 'text', text: 'Measure the\nfoundation ✓', x: 380, y: 110, breite: 240, hoehe: 110 },
        { id: 'd4', art: 'text', text: 'Herb bed\nby the door', x: 0, y: 240, breite: 260, hoehe: 110 },
        { id: 'e5', art: 'text', text: 'Ask the neighbours', x: 720, y: 20, breite: 220, hoehe: 90 },
      ],
      [
        { id: 'v1', von: 'a1', nach: 'b2' },
        { id: 'v2', von: 'a1', nach: 'c3' },
        { id: 'v3', von: 'a1', nach: 'd4' },
        { id: 'v4', von: 'b2', nach: 'e5' },
      ],
    ),
    'Recipes.base': 'filters: file.hasTag("recipe")\nviews:\n  - type: table\n    name: All recipes\n    order: [file.name, minutes, servings]\n',
  },
  versions: ['# Shopping\n\n- [ ] Milk\n- [ ] Eggs (for [[Pancakes]])\n- [ ] Flour\n', '# Shopping\n\n- [ ] Milk\n- [ ] Eggs (for [[Pancakes]])\n- [ ] Flour\n- [ ] Apples (for [[Apple sauce]])\n'],
  teamNotes: (owner, ben) => ({
    'Garden plan.md': `# Garden plan\n\nShared list for the garden.\n\n- [ ] @[${ben}] Take the lawn mower to the service 📅 ${day(5)}\n- [ ] @[${owner}] Order seeds 📅 ${day(3)}\n- [ ] @[${ben}] Paint the fence 📅 ${day(14)}\n- [x] @[${owner}] Turn the compost\n`,
    'Dates.md': '# Dates\n\n- Saturday 10 am: work day\n- First Sunday of the month: meeting\n',
  }),
  chat: [
    ['ben', 'Hi! I added to the [[Garden plan]].'],
    ['owner', 'Thanks, Ben! I will order the seeds tomorrow.'],
    ['ben', 'Great. I will take the lawn mower in on Saturday.'],
  ],
  vorgaenge: [
    { quelle: 'pc', titel: 'Turn the wood list into an order', befehle: [], eintraege: [{ wer: 'du', text: 'Make an order for the hardware store from the wood list.' }, { wer: 'werkzeug', text: 'read_note Projects/Wood list.md' }, { wer: 'claude', text: 'Done: the order is a new section "Order" at the end of the wood list.' }] },
    { quelle: 'pc', titel: 'Sort the recipes by time', befehle: [], eintraege: [{ wer: 'du', text: 'Which recipes take less than 30 minutes?' }, { wer: 'claude', text: 'Pancakes (20 minutes). Apple sauce takes 30, vegetable soup 45 minutes.' }] },
  ],
  mail: {
    accounts: [
      { id: 'privat', label: 'Personal', address: 'anna@meine-firma.de', sender: 'Anna Example', imap: { host: 'imap.meine-firma.de', port: 993, security: 'tls' }, smtp: { host: 'smtp.meine-firma.de', port: 465, security: 'tls' }, user: 'anna@meine-firma.de', hasPassword: true, claudeRead: true },
    ],
    folders: [
      { path: 'INBOX', name: 'Inbox', special: '\\Inbox' },
      { path: 'Drafts', name: 'Drafts', special: '\\Drafts' },
      { path: 'Sent', name: 'Sent', special: '\\Sent' },
      { path: 'Archive', name: 'Archive', special: '' },
      { path: 'Trash', name: 'Trash', special: '\\Trash' },
    ],
    items: [
      { uid: 12, from: 'Sample Hardware', subject: 'Your enquiry: larch wood', date: iso(8), seen: false, flagged: false, size: 4200 },
      { uid: 11, from: 'Ben', subject: 'Work day on Saturday', date: iso(7, -1), seen: true, flagged: false, size: 1800 },
      { uid: 10, from: 'Garden club', subject: 'Invitation to the meeting', date: iso(15, -2), seen: true, flagged: false, size: 2600 },
      { uid: 9, from: 'Carla', subject: 'Vegetable soup recipe', date: iso(10, -4), seen: true, flagged: false, size: 1500 },
    ],
    message: {
      uid: 12, folder: 'INBOX', from: [{ name: 'Sample Hardware', address: 'service@hardware.example' }], to: [{ name: 'Anna Example', address: 'anna@meine-firma.de' }], cc: [], replyTo: [],
      subject: 'Your enquiry: larch wood', date: iso(8), text: 'Dear Ms Example, ...', hasHtml: true, remoteImages: false, messageId: '<enquiry-12@hardware.example>', references: [],
      attachments: [{ n: 0, filename: 'Offer.pdf', contentType: 'application/pdf', size: 48000 }],
    },
    html: '<!doctype html><html><head><meta charset="utf-8"><style>body{font:15px/1.5 system-ui,sans-serif;color:#222;margin:16px}</style></head><body><p>Dear Ms Example,</p><p>thank you for your enquiry. We have larch boards 2 x 14 cm in stock. Please find attached our offer for 40 boards and 8 beams.</p><p>You can pick them up from Thursday.</p><p>Kind regards<br>Your hardware store team</p></body></html>',
    pending: [
      { id: 'p1', account: 'privat', createdAt: iso(9), to: ['service@hardware.example'], cc: [], bcc: [], subject: 'Re: Your enquiry: larch wood', text: 'Hello,\n\nthank you for the offer. I will take the 40 boards and 8 beams and pick them up on Thursday.\n\nKind regards\nAnna Example', inReplyTo: '<enquiry-12@hardware.example>' },
    ],
  },
};

export const C = { de, en };
