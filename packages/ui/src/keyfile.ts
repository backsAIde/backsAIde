/** Key files: a key that was shown once can be saved as a small text file, and read in again at the login. Nothing is kept in the browser. */

import { t, ts } from './i18n.js';

export type KeyKind = 'key' | 'reserve' | 'claude' | 'codes';

const TITLES: Record<KeyKind, string> = {
  key: 'backsAIde Zugangsschlüssel',
  reserve: 'backsAIde Reserveschlüssel',
  claude: 'backsAIde Zugangsschlüssel für Claude',
  codes: 'backsAIde Notfall-Codes (Zwei-Faktor)',
};

/** The text of the file. The secret stands alone on its own line so it can be found again. */
export function keyFileText(kind: KeyKind, label: string, secret: string, now = new Date()): string {
  const lines = [
    t(TITLES[kind]), // translated here, not in the constant (that would freeze the language at import)
    t('Bezeichnung: {l}', { l: label.replace(/[\r\n]+/g, ' ') }),
    t('Erstellt: {d}', { d: now.toLocaleString('de-DE') }),
    '',
    kind === 'codes' ? t('Jeder Code gilt einmal:') : t('Schlüssel:'),
    ...(kind === 'codes' ? secret.split(/\s+/).filter(Boolean) : [secret]),
    '',
    ts('WICHTIG: Wer diese Datei hat, hat den Schlüssel. Lege sie auf einen USB-Stick oder in deinen Passwort-Manager'),
    ts('und lösche sie danach aus dem Download-Ordner. Nicht in eine Cloud legen, nicht per E-Mail schicken.'),
    '',
  ];
  return lines.join('\r\n');
}

export function keyFileName(kind: KeyKind, now = new Date()): string {
  const d = now.toISOString().slice(0, 10);
  return `backsaide-${{ key: 'schluessel', reserve: 'reserveschluessel', claude: 'claude-schluessel', codes: 'notfall-codes' }[kind]}-${d}.txt`;
}

/** Finds the key in a key file (or in a file that holds just the key). Returns null when nothing looks like a key. */
export function parseKeyFile(text: string): string | null {
  for (const line of text.split(/\r?\n/)) {
    const t = line.trim();
    // 6.0 keys carry their key id in front (16 hex characters and a dot); keys of 5.x are the 43 characters alone.
    if (/^([0-9a-f]{16}\.)?[A-Za-z0-9_-]{43}$/.test(t)) return t;
  }
  return null;
}

/** Hands the text to the browser as a download. The text is not stored anywhere. */
export function saveTextFile(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
