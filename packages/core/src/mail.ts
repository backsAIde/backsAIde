/**
 * 8.1.0: the module E-Mail. A person keeps up to MAIL_ACCOUNT_LIMIT mailboxes of their own providers (IMAP to read,
 * SMTP to send). The password stays encrypted on the server and never goes back to the page. Claude reads a mailbox only
 * when the person switched that on for it (default off). 8.2.0: what Claude sends waits for the person's click, unless
 * the person switched on sending without confirmation for that mailbox (again only in the signed-in browser).
 */

export type MailSecurity = 'tls' | 'starttls';

export interface MailServer {
  host: string;
  port: number;
  security: MailSecurity;
}

export interface MailAccount {
  /** Short stable id (a-z0-9, 1-24). */
  id: string;
  /** What the person calls it ("Privat", "AOL"). */
  label: string;
  /** The sender address. */
  address: string;
  /** The display name for sent mail ('' = none). */
  sender: string;
  imap: MailServer;
  smtp: MailServer;
  /** The login name (mostly the address). */
  user: string;
  /** App password or password. Never sent to the page. */
  password?: string;
  /**
   * Claude may use this mailbox (owner's decision: per account, default off). 8.2.0: read, search, mark, move, put into
   * the trash, keep as a note, read text attachments and prepare mails to send (they wait for the person's click).
   */
  claudeRead?: true;
  /** 8.2.0: Claude may send without the person's confirmation (only with claudeRead; switched on only in the browser). */
  claudeSend?: true;
}

/** 8.2.0: a mail Claude prepared; it waits until the person sends or drops it in the interface. */
export interface MailPending {
  id: string;
  account: string;
  createdAt: string;
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  text: string;
  inReplyTo?: string;
  references?: string[];
  /** 8.5.0: attachments of the person's vaults, sent with the person's rights when they click "Senden". */
  attachments?: MailAttachmentRef[];
}

/** 8.5.0: an attachment of a vault, named for the mail. */
export interface MailAttachmentRef {
  vault: string;
  hash: string;
  name: string;
}

/** 8.5.0: checked attachment references (at most 30; anything else is dropped). */
export function cleanAttachmentRefs(x: unknown): MailAttachmentRef[] {
  if (!Array.isArray(x)) return [];
  const out: MailAttachmentRef[] = [];
  for (const a of x.slice(0, 30)) {
    if (typeof a !== 'object' || a === null) continue;
    const r = a as Record<string, unknown>;
    if (typeof r.vault === 'string' && /^[0-9a-f]{16}$/.test(r.vault) && typeof r.hash === 'string' && /^[0-9a-f]{64}$/.test(r.hash)) out.push({ vault: r.vault, hash: r.hash, name: typeof r.name === 'string' ? r.name.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 200) : '' });
  }
  return out;
}

/**
 * 8.5.0: attachments per mail, raw. Providers count the encoded mail (base64 adds a third): Outlook.com, iCloud, web.de and
 * GMX free refuse at 20 MB, so 14 MB of files (about 19 MB encoded) pass everywhere. More goes in several mails, a
 * larger single file as a download link.
 */
export const MAIL_PART_BYTES = 14 * 1024 * 1024;

export const MAIL_PENDING_LIMIT = 20;
/** Prepared mails are dropped after this long. */
export const MAIL_PENDING_DAYS = 7;
/**
 * Text of a mail Claude prepares, at most this many characters (they are kept in the one encrypted directory, which
 * every change writes twice; review 8.2.0 M3). Longer texts go into a draft.
 */
export const MAIL_PENDING_TEXT = 20_000;

/** A Message-ID as it may go into In-Reply-To / References. */
export const MAIL_MESSAGE_ID = /^<[^<>\s]{1,250}>$/;
const MSGID = MAIL_MESSAGE_ID;

/** A checked list of prepared mails (bad or expired entries are dropped). */
export function cleanMailPending(raw: unknown, now = Date.now()): MailPending[] {
  if (!Array.isArray(raw)) return [];
  const out: MailPending[] = [];
  for (const e of raw) {
    // Claude adds at most MAIL_PENDING_LIMIT; a mail whose sending failed may come back on top (counter-check L2).
    if (out.length >= MAIL_PENDING_LIMIT * 2) break;
    if (typeof e !== 'object' || e === null) continue;
    const r = e as Record<string, unknown>;
    if (!mailIdOk(r.id) || !mailIdOk(r.account) || typeof r.createdAt !== 'string') continue;
    const at = Date.parse(r.createdAt);
    if (Number.isNaN(at) || now - at > MAIL_PENDING_DAYS * 86_400_000) continue;
    const list = (x: unknown): string[] | null => (x === undefined ? [] : Array.isArray(x) && x.length <= 50 && x.every(mailAddressOk) ? (x as string[]) : null);
    const [to, cc, bcc] = [list(r.to), list(r.cc), list(r.bcc)];
    if (!to || !cc || !bcc || to.length + cc.length + bcc.length === 0) continue;
    if (typeof r.subject !== 'string' || r.subject.length > 300 || /[\r\n]/.test(r.subject)) continue;
    if (typeof r.text !== 'string' || r.text.length > MAIL_PENDING_TEXT) continue;
    const refs = Array.isArray(r.references) ? r.references.filter((x): x is string => typeof x === 'string' && MSGID.test(x)).slice(-30) : [];
    out.push({
      id: r.id,
      account: r.account,
      createdAt: r.createdAt,
      to,
      cc,
      bcc,
      subject: r.subject,
      text: r.text,
      ...(typeof r.inReplyTo === 'string' && MSGID.test(r.inReplyTo) ? { inReplyTo: r.inReplyTo } : {}),
      ...(refs.length ? { references: refs } : {}),
      ...(cleanAttachmentRefs(r.attachments).length ? { attachments: cleanAttachmentRefs(r.attachments) } : {}),
    });
  }
  return out;
}

export const MAIL_ACCOUNT_LIMIT = 10;

export interface MailProvider {
  id: string;
  name: string;
  /** Address domains that belong to it. */
  domains: readonly string[];
  imap: MailServer;
  smtp: MailServer;
  /** What the person has to do at the provider first (German, shown in the form). */
  hint: string;
}

/**
 * Server settings from the providers' own help pages (checked 25.11.2026: AOL help.aol.com, GMX hilfe.gmx.net,
 * mail.de mail.de/de/hilfe). The others are the well-known published values; the form lets the person change them.
 */
export const MAIL_PROVIDERS: readonly MailProvider[] = Object.freeze([
  { id: 'aol', name: 'AOL', domains: ['aol.com', 'aol.de', 'aim.com'], imap: { host: 'imap.aol.com', port: 993, security: 'tls' }, smtp: { host: 'smtp.aol.com', port: 465, security: 'tls' }, hint: 'AOL verlangt ein App-Passwort: AOL-Kontoeinstellungen, Kontosicherheit, „App-Passwort erzeugen“. Am besten in einem Browser, in dem du schon einige Tage bei AOL angemeldet bist.' },
  { id: 'gmx', name: 'GMX', domains: ['gmx.de', 'gmx.net', 'gmx.at', 'gmx.ch'], imap: { host: 'imap.gmx.net', port: 993, security: 'tls' }, smtp: { host: 'mail.gmx.net', port: 587, security: 'starttls' }, hint: 'Bei GMX zuerst im Webmail: E-Mail-Einstellungen, POP3/IMAP, „POP3- und IMAP-Zugriff erlauben“. GMX schaltet das nach längerer Pause wieder ab. Mit Zwei-Faktor-Anmeldung brauchst du ein anwendungsspezifisches Passwort.' },
  { id: 'gmxcom', name: 'GMX (international)', domains: ['gmx.com'], imap: { host: 'imap.gmx.com', port: 993, security: 'tls' }, smtp: { host: 'mail.gmx.com', port: 587, security: 'starttls' }, hint: 'Im GMX-Webmail zuerst POP3/IMAP erlauben.' },
  { id: 'webde', name: 'WEB.DE', domains: ['web.de'], imap: { host: 'imap.web.de', port: 993, security: 'tls' }, smtp: { host: 'smtp.web.de', port: 587, security: 'starttls' }, hint: 'Bei WEB.DE zuerst im Webmail: Einstellungen, POP3/IMAP, Zugriff erlauben.' },
  { id: 'mailde', name: 'mail.de', domains: ['mail.de'], imap: { host: 'imap.mail.de', port: 993, security: 'tls' }, smtp: { host: 'smtp.mail.de', port: 465, security: 'tls' }, hint: 'mail.de: Anmeldung mit der vollen Adresse und deinem Passwort (bei Zwei-Faktor-Anmeldung ein App-Passwort).' },
  { id: 'tonline', name: 'T-Online', domains: ['t-online.de', 'magenta.de'], imap: { host: 'secureimap.t-online.de', port: 993, security: 'tls' }, smtp: { host: 'securesmtp.t-online.de', port: 465, security: 'tls' }, hint: 'T-Online braucht ein eigenes E-Mail-Passwort (Kundencenter, E-Mail-Einstellungen), nicht das Login-Passwort.' },
  { id: 'gmail', name: 'Gmail', domains: ['gmail.com', 'googlemail.com'], imap: { host: 'imap.gmail.com', port: 993, security: 'tls' }, smtp: { host: 'smtp.gmail.com', port: 465, security: 'tls' }, hint: 'Gmail: nur mit Zwei-Faktor-Anmeldung und einem App-Passwort (Google-Konto, Sicherheit, App-Passwörter).' },
  { id: 'icloud', name: 'iCloud', domains: ['icloud.com', 'me.com', 'mac.com'], imap: { host: 'imap.mail.me.com', port: 993, security: 'tls' }, smtp: { host: 'smtp.mail.me.com', port: 587, security: 'starttls' }, hint: 'iCloud: App-spezifisches Passwort unter account.apple.com, Anmeldung und Sicherheit.' },
  { id: 'yahoo', name: 'Yahoo', domains: ['yahoo.com', 'yahoo.de'], imap: { host: 'imap.mail.yahoo.com', port: 993, security: 'tls' }, smtp: { host: 'smtp.mail.yahoo.com', port: 465, security: 'tls' }, hint: 'Yahoo verlangt ein App-Passwort (Kontosicherheit, App-Passwort erzeugen).' },
  { id: 'posteo', name: 'Posteo', domains: ['posteo.de', 'posteo.net'], imap: { host: 'posteo.de', port: 993, security: 'tls' }, smtp: { host: 'posteo.de', port: 587, security: 'starttls' }, hint: 'Posteo: Anmeldung mit Adresse und Passwort.' },
  { id: 'mailboxorg', name: 'mailbox.org', domains: ['mailbox.org'], imap: { host: 'imap.mailbox.org', port: 993, security: 'tls' }, smtp: { host: 'smtp.mailbox.org', port: 465, security: 'tls' }, hint: 'mailbox.org: Anmeldung mit Adresse und Passwort.' },
]);

/** The provider for an address, by its domain. */
export function mailProviderFor(address: string): MailProvider | undefined {
  const domain = address.split('@').pop()?.toLowerCase() ?? '';
  return MAIL_PROVIDERS.find((p) => p.domains.includes(domain));
}

const ID = /^[a-z0-9]{1,24}$/;
/** A plain address: no spaces, no angle brackets, no line breaks (it ends up in mail headers). */
const ADDRESS = /^[^\s@<>()",;:\\[\]]{1,64}@[a-z0-9.-]{1,253}\.[a-z]{2,63}$/i;
/** A DNS name (no IP literal: the server checks the resolved addresses itself). */
const HOST = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;

export function mailIdOk(x: unknown): x is string {
  return typeof x === 'string' && ID.test(x);
}

export function mailAddressOk(x: unknown): x is string {
  return typeof x === 'string' && x.length <= 320 && ADDRESS.test(x);
}

/** A label or sender name: printable, one line, at most 80 characters. */
export function mailTextOk(x: unknown, empty = false): x is string {
  return typeof x === 'string' && x.length <= 80 && (empty || x.trim().length > 0) && !/[\u0000-\u001f\u007f]/.test(x);
}

export function mailServerOk(x: unknown): x is MailServer {
  if (typeof x !== 'object' || x === null) return false;
  const s = x as Record<string, unknown>;
  return typeof s.host === 'string' && HOST.test(s.host) && Number.isInteger(s.port) && (s.port as number) > 0 && (s.port as number) < 65536 && (s.security === 'tls' || s.security === 'starttls');
}

/** Printable, one line, 1-256 characters (passwords may contain spaces: Google shows them in groups). */
export function mailPasswordOk(x: unknown): x is string {
  return typeof x === 'string' && x.length >= 1 && x.length <= 256 && !/[\u0000-\u001f\u007f]/.test(x);
}

/** A checked list (bad entries are dropped, ids unique, at most MAIL_ACCOUNT_LIMIT). */
export function cleanMailAccounts(raw: unknown): MailAccount[] {
  if (!Array.isArray(raw)) return [];
  const out: MailAccount[] = [];
  for (const e of raw) {
    if (out.length >= MAIL_ACCOUNT_LIMIT) break;
    if (typeof e !== 'object' || e === null) continue;
    const r = e as Record<string, unknown>;
    if (!mailIdOk(r.id) || out.some((a) => a.id === r.id)) continue;
    if (!mailTextOk(r.label) || !mailAddressOk(r.address) || !mailTextOk(r.sender ?? '', true) || !mailServerOk(r.imap) || !mailServerOk(r.smtp) || !mailTextOk(r.user)) continue;
    if (r.password !== undefined && !mailPasswordOk(r.password)) continue;
    const imap = r.imap as MailServer;
    const smtp = r.smtp as MailServer;
    out.push({
      id: r.id,
      label: r.label,
      address: r.address,
      sender: (r.sender as string | undefined) ?? '',
      imap: { host: imap.host.toLowerCase(), port: imap.port, security: imap.security },
      smtp: { host: smtp.host.toLowerCase(), port: smtp.port, security: smtp.security },
      user: r.user,
      ...(typeof r.password === 'string' ? { password: r.password } : {}),
      ...(r.claudeRead === true ? { claudeRead: true as const } : {}),
      ...(r.claudeRead === true && r.claudeSend === true ? { claudeSend: true as const } : {}),
    });
  }
  return out;
}

/** What the page may see of an account: everything but the password. */
export type MailAccountView = Omit<MailAccount, 'password'> & { hasPassword: boolean };

export function mailAccountView(a: MailAccount): MailAccountView {
  const { password, ...rest } = a;
  return { ...rest, hasPassword: typeof password === 'string' && password.length > 0 };
}
