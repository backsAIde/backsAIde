import { parsePermission } from '@backsaide/core';
import { t } from '../i18n.js';

/** What a permission means, in plain words for the permission dialog (6.9). */
export function permissionText(raw: string): { text: string; high: boolean } {
  let p;
  try {
    p = parsePermission(raw);
  } catch {
    return { text: raw, high: false };
  }
  switch (p.kind) {
    case 'notes:read':
      return { text: p.folder === '' ? t('Alle Notizen dieses Tresors lesen, die du lesen darfst') : t('Notizen im Ordner „{f}“ lesen', { f: p.folder }), high: false };
    case 'notes:write':
      return { text: p.folder === '' ? t('Alle Notizen dieses Tresors lesen und ändern, die du ändern darfst') : t('Notizen im Ordner „{f}“ lesen, anlegen und ändern', { f: p.folder }), high: false };
    case 'index:read':
      return { text: t('Tags, Aufgaben und Rückverweise der Notizen sehen, die sie lesen darf'), high: false };
    case 'ui:view':
      return { text: t('Eigene Ansichten, Seitenleisten und Statusleiste zeigen'), high: false };
    case 'ui:command':
      return { text: t('Befehle und Menüeinträge anbieten'), high: false };
    case 'ui:codeblock':
      return { text: t('Codeblöcke und die Leseansicht ergänzen'), high: false };
    case 'editor:decorate':
      return { text: t('Text im Editor hervorheben und Vorschläge machen'), high: false };
    case 'schedule':
      return { text: t('Geplante Läufe ausführen'), high: false };
    case 'net':
      return { text: t('Über den Server mit {h} sprechen (nur HTTPS)', { h: p.host }), high: false };
    case 'secret':
      return { text: t('Dein Geheimnis „{n}“ nur in Anfragen an {h} einsetzen lassen (sie sieht den Wert nie)', { n: p.name, h: p.host }), high: false };
    case 'process:terminal':
      return { text: t('Ein Terminal auf dem Server öffnen: volle Rechte deines Systemkontos dort, mit Internet'), high: true };
    case 'process:run':
      // 7.1: Claude Code started by the server gets the person's notes over the agent gateway; say so where it is agreed.
      return p.program === 'claude'
        ? { text: t('Das Programm „claude“ (Claude Code) auf dem Server starten (nur wenn der Admin es freigegeben hat). Claude bekommt dabei Zugriff auf alle deine Notizen mit deinen Rechten; was Claude liest, geht an Anthropic'), high: true }
        : { text: t('Das Programm „{p}“ auf dem Server starten (nur wenn der Admin es freigegeben hat)', { p: p.program }), high: true };
    case 'agent:config':
      return { text: t('Deinen Agenten-Ordner lesen und schreiben (Skills, Befehle, Agenten)'), high: true };
  }
}
