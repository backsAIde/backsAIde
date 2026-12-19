import { createHash, randomBytes } from 'node:crypto';
import { LEGAL_TEXT_VERSION } from '../operator.js';
import type { Service } from '../service.js';
import { newId } from '../users/directory.js';
import type { Application, ApplyNotify, CommunitySettings, CommunityStore, ConsentRecord, Outcome, OutcomeKind } from '../storage/community.js';
import { mailService } from '../mail/service.js';
import { mailAddressOk, mailIdOk } from '@backsaide/core';

/**
 * 7.5 "Bewerbung mit Freigabe" (community, no e-mail). Off by default; an admin switches it on. A person applies on a
 * public page with a name (required), an optional short message and an optional contact, and must tick the consent box
 * (the server checks it again and records the exact text, its version and SHA-256, and the time). The person gets a
 * private status link (a long random token, only its hash is stored): there they see the status, can withdraw (the
 * application is deleted at once) and, once accepted, pick up their pairing code exactly once; the existing pairing
 * and the mandatory second factor follow.
 *
 * Data minimisation: no IP address is stored (the rate limits count senders in memory only, as a peppered hash); the
 * name, message and contact exist only while the application is open. A decision deletes them: on acceptance the name
 * becomes the account's display name and the consent record moves to the account (kept while the account exists); on
 * rejection, expiry (30 days undecided) or withdrawal nothing personal stays, only an outcome entry (day, text
 * version, outcome), kept one year. A decided application keeps a stub without personal data for 30 days, so the status
 * link can still say "angenommen"/"abgelehnt".
 */

export const CONSENT_TEXT = {
  de: 'Ich mache diese Angaben freiwillig und willige ein, dass der Betreiber sie zur Prüfung meiner Bewerbung speichert.',
  en: 'I give this information voluntarily and consent to the operator storing it to review my application.',
} as const;

/** 7.5.0 (owner, legal review): applicants confirm they are at least 16 (Art. 8 DSGVO; consent of a child). */
export const AGE_TEXT = {
  de: 'Ich bin mindestens 16 Jahre alt.',
  en: 'I am at least 16 years old.',
} as const;

/**
 * 9.1.18 (owner, legal review): on a probe server an accepted request leads to a trial access, whose rules ask for 18
 * (probe.tsx), so the request asks for 18 too. Nobody under 18 leaves name and contact for an access they cannot get.
 */
/** 9.1.19: at most one notice mail about new applications per 10 minutes (no flood when many come at once). */
export const NOTICE_GAP = 10 * 60_000;

export const AGE_TEXT_PROBE = {
  de: 'Ich bin mindestens 18 Jahre alt.',
  en: 'I am at least 18 years old.',
} as const;

export const APPLY_MAX = { name: 80, message: 1000, contact: 200, intro: 500 } as const;
/** Undecided applications are deleted after this time. */
export const APPLY_OPEN_DAYS = 30;
/** A decided application's stub (status only, no personal data) is kept this long for the status link. */
export const APPLY_STUB_DAYS = 30;
/** The anonymous outcome entries are kept this long. */
export const APPLY_OUTCOME_DAYS = 365;

export interface ApplyLimits {
  /** Applications one sender may send per hour (every try counts). */
  perSenderHour: number;
  /** Applications the server takes per day in total. */
  perDay: number;
  /** Open applications at most. */
  maxOpen: number;
  /** Wrong status links one sender may try per hour. */
  statusPerSenderHour: number;
}

export const DEFAULT_APPLY_LIMITS: ApplyLimits = { perSenderHour: 5, perDay: 50, maxOpen: 200, statusPerSenderHour: 30 };

export type ApplyErrorCode = 'unavailable' | 'off' | 'invalid' | 'consent' | 'age' | 'consent_changed' | 'rate' | 'full' | 'not_found' | 'not_open' | 'not_accepted' | 'picked_up' | 'gone' | 'account_active' | 'codes';

export class ApplyError extends Error {
  constructor(
    readonly code: ApplyErrorCode,
    readonly field?: string,
  ) {
    super(`application ${code}${field ? ` (${field})` : ''}`);
  }
}

const DAY = 86_400_000;
const HOUR = 3_600_000;
/** Senders kept in memory per rate map (7.5.1). */
export const SENDERS_MAX = 10_000;

const sha256 = (s: string): string => createHash('sha256').update(s, 'utf8').digest('hex');
export const consentHash = (lang: 'de' | 'en'): string => sha256(CONSENT_TEXT[lang]);
const tokenHash = (token: string): string => sha256(`bsa-apply:${token}`);
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

/** Control characters (newlines only where allowed), bidi controls, invisible marks and lone surrogates. */
const CONTROL = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/;
const INVISIBLE = /[\u00ad\u061c\u115f\u1160\u17b4\u17b5\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\u3164\ufe00-\ufe0f\ufeff\ufff9-\ufffb]/;
const SURROGATE = /\p{Cs}/u;

/**
 * A text field of the form: a string, NFC, trimmed, at most `max` characters, newlines only when `multiline` (then
 * `\r\n` becomes `\n`), never control or bidi characters. Refused, never bent (the person sees what is wrong).
 * Returns '' for a missing optional field.
 */
export function cleanApplyText(v: unknown, field: string, max: number, opts: { required?: boolean; multiline?: boolean } = {}): string {
  if (v === undefined || v === null || v === '') {
    if (opts.required) throw new ApplyError('invalid', field);
    return '';
  }
  if (typeof v !== 'string' || v.length > max * 4) throw new ApplyError('invalid', field);
  const s = v.normalize('NFC').replace(/\r\n?/g, '\n').trim();
  if (SURROGATE.test(s) || CONTROL.test(s) || INVISIBLE.test(s) || (!opts.multiline && s.includes('\n'))) throw new ApplyError('invalid', field);
  if ([...s].length > max) throw new ApplyError('invalid', field);
  if (opts.required && !s) throw new ApplyError('invalid', field);
  return s;
}

const day = (t: number): string => new Date(t).toISOString().slice(0, 10);

export interface PublicApplyInfo {
  available: boolean;
  reason?: 'locked' | 'off';
  intro?: string;
  consent?: { version: string; de: { text: string; sha256: string }; en: { text: string; sha256: string }; age: { de: string; en: string } };
  max?: typeof APPLY_MAX;
  /** 9.1.16: a probe server; an accepted application leads to an invitation (a trial access), not a member account. */
  probe?: boolean;
}

/** 9.1.16: what an accepted person picks up: a pairing code, or on a probe server an invitation token (redeemed on /einladung). */
export type ApplyPickup = { code: string; expiresAt: number } | { invite: string; linkUntil: string; accessDays: number };

export interface ApplyStatusView {
  status: 'eingegangen' | 'angenommen' | 'abgelehnt';
  name?: string;
  eingegangen: string;
  entschieden?: string;
  /** Accepted and the pairing code not picked up yet. */
  abholbar: boolean;
  abgeholt: boolean;
  /** The person can withdraw here (open, rejected, or accepted without a device yet). */
  zurueckziehbar: boolean;
  /** 9.1.16: accepted on a probe server: the person picks up an invitation instead of a pairing code. */
  einladung?: true;
}

export interface AdminApplication {
  id: string;
  name: string;
  message: string;
  contact: string;
  createdAt: string;
  /** `age`: the age box was confirmed; `ageText` (9.1.18): its exact wording (16, or 18 on a probe server). */
  consent: { at: string; version: string; lang: 'de' | 'en'; sha256: string; age?: boolean; ageText?: string } | null;
}

export class ApplicationService {
  readonly limits: ApplyLimits = { ...DEFAULT_APPLY_LIMITS };
  private readonly pepper = randomBytes(16);
  /** Tries per sender (peppered hash) and the times of stored applications: memory only, never on disk. */
  private readonly tries = new Map<string, number[]>();
  private readonly statusFails = new Map<string, number[]>();
  private taken: number[] = [];
  private queue: Promise<unknown> = Promise.resolve();
  /** 9.1.19: the time of the last notice mail (memory only); at most one mail per NOTICE_GAP. */
  private lastNotice = -Infinity;
  /** 9.1.19: sends the notice mail; the tests put a fake here. */
  sendNotice: (n: ApplyNotify, subject: string, text: string) => Promise<void> = (n, subject, text) =>
    mailService(this.service).send(n.userId, n.accountId, { to: [n.to], cc: [], bcc: [], subject, text });

  constructor(
    private readonly service: Service,
    private readonly store: CommunityStore,
    private readonly now: () => number = Date.now,
  ) {}

  /** One change at a time (two admins deciding at once, a person withdrawing meanwhile). */
  private serial<T>(fn: () => Promise<T> | T): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => undefined);
    return run;
  }

  get settings(): CommunitySettings {
    return this.store.settings;
  }

  /**
   * `notify` (9.1.19): `null` switches the notice mail off; `{ accountId, to }` switches it on for the calling admin
   * (`by`), from one of their own mailboxes. Missing keeps it as it is.
   */
  setSettings(v: { enabled?: unknown; intro?: unknown; notify?: unknown }, by?: string): CommunitySettings {
    const cur = this.store.settings;
    if (v.enabled !== undefined && typeof v.enabled !== 'boolean') throw new ApplyError('invalid', 'enabled');
    let notify = cur.notify;
    if (v.notify === null) notify = undefined;
    else if (v.notify !== undefined) {
      const n = v.notify as Record<string, unknown>;
      if (typeof n !== 'object' || by === undefined) throw new ApplyError('invalid', 'notify');
      const accountId = n.accountId;
      const to = typeof n.to === 'string' ? n.to.trim() : '';
      if (!mailIdOk(accountId) || !this.service.users.mailAccount(by, accountId) || !mailAddressOk(to)) throw new ApplyError('invalid', 'notify');
      notify = { userId: by, accountId, to };
    }
    const next: CommunitySettings = {
      enabled: v.enabled === undefined ? cur.enabled : (v.enabled as boolean),
      intro: v.intro === undefined ? cur.intro : cleanApplyText(v.intro, 'intro', APPLY_MAX.intro, { multiline: true }),
      ...(notify ? { notify } : {}),
    };
    this.store.saveSettings(next);
    return next;
  }

  /**
   * 9.1.19 (owner): tells the admin who switched it on that an application came in. Data minimisation: no name, message
   * or contact in the mail, only that there is one. At most one mail per NOTICE_GAP; a failing mail never refuses the
   * application (it is stored already), it only goes to the server log.
   */
  private notice(t: number): void {
    const n = this.store.settings.notify;
    if (!n || t - this.lastNotice < NOTICE_GAP) return;
    // The admin may have lost the role, removed the mailbox or switched mail off since: then nothing is sent from it.
    const users = this.service.users;
    if (!users.isAdmin(n.userId) || !users.moduleOn(n.userId, 'mail') || !users.mailAccount(n.userId, n.accountId)) {
      console.error('backsAIde: the notice mail about new applications is off: its admin or mailbox is gone, or mail is switched off (Verwaltung, Bewerbungen).');
      return;
    }
    this.lastNotice = t;
    const probe = this.service.probe.enabled;
    const subject = probe ? 'backsAIde: neue Anfrage einer Einladung' : 'backsAIde: neue Bewerbung';
    const text = `${probe ? 'Auf deinem Probe-Server ist eine neue Anfrage einer Einladung eingegangen.' : 'Auf deinem backsAIde-Server ist eine neue Bewerbung eingegangen.'}\n\nAnsehen und entscheiden: in backsAIde unter Verwaltung, Bewerbungen.\n\nDiese Mail enthält bewusst keine Angaben zur Person. Abschalten: Verwaltung, Bewerbungen, „Mail bei neuer Bewerbung“.\n`;
    void this.sendNotice(n, subject, text).catch((e: unknown) => {
      console.error(`backsAIde: the notice mail about a new application was not sent (${e instanceof Error ? e.message : String(e)}).`);
    });
  }

  /** The age box of this server: 18 on a probe server, else 16. */
  private ageText(): { de: string; en: string } {
    return this.service.probe.enabled ? AGE_TEXT_PROBE : AGE_TEXT;
  }

  publicInfo(): PublicApplyInfo {
    const s = this.store.settings;
    if (!s.enabled) return { available: false, reason: 'off', ...(this.service.probe.enabled ? { probe: true } : {}) };
    const age = this.ageText();
    return {
      available: true,
      intro: s.intro,
      consent: { version: LEGAL_TEXT_VERSION, de: { text: CONSENT_TEXT.de, sha256: consentHash('de') }, en: { text: CONSENT_TEXT.en, sha256: consentHash('en') }, age: { de: age.de, en: age.en } },
      max: APPLY_MAX,
      ...(this.service.probe.enabled ? { probe: true } : {}),
    };
  }

  private senderKey(sender: string): string {
    return createHash('sha256').update(this.pepper).update(sender).digest('hex');
  }

  /** Room for one more sender in a map of try times (at most SENDERS_MAX): senders without a try in the last hour go first. */
  private static room(m: Map<string, number[]>, t: number): boolean {
    if (m.size < SENDERS_MAX) return true;
    for (const [k, v] of m) if (!v.some((x) => x > t - HOUR)) m.delete(k);
    return m.size < SENDERS_MAX;
  }

  private static within(list: number[] | undefined, since: number): number[] {
    return (list ?? []).filter((t) => t > since);
  }

  /** Takes an application. Returns the token of the private status link (shown once). */
  apply(body: Record<string, unknown>, sender: string): Promise<{ token: string }> {
    return this.serial(() => {
      if (!this.store.settings.enabled) throw new ApplyError('off');
      const t = this.now();
      const key = this.senderKey(sender);
      const mine = ApplicationService.within(this.tries.get(key), t - HOUR);
      if (mine.length >= this.limits.perSenderHour) throw new ApplyError('rate');
      // Bounded memory (7.5.1): expired senders go; while all of them are still counting a new sender waits (an
      // active limit is never reset to make room).
      if (!this.tries.has(key) && !ApplicationService.room(this.tries, t)) throw new ApplyError('rate');
      mine.push(t);
      this.tries.set(key, mine);
      // Honeypot: a field people never see; a program that fills every field is refused.
      if (body.website !== undefined && body.website !== '') throw new ApplyError('invalid', 'website');
      const name = cleanApplyText(body.name, 'name', APPLY_MAX.name, { required: true });
      const message = cleanApplyText(body.message, 'message', APPLY_MAX.message, { multiline: true });
      const contact = cleanApplyText(body.contact, 'contact', APPLY_MAX.contact);
      if (body.consent !== true) throw new ApplyError('consent');
      if (body.age16 !== true) throw new ApplyError('age');
      const lang = body.consentHash === consentHash('de') ? 'de' : body.consentHash === consentHash('en') ? 'en' : null;
      // The page showed another text (an older version): the person must see the current one first.
      if (!lang) throw new ApplyError('consent_changed');
      this.taken = this.taken.filter((x) => x > t - DAY);
      if (this.taken.length >= this.limits.perDay) throw new ApplyError('rate');
      if (this.store.applications().filter((a) => a.status === 'eingegangen').length >= this.limits.maxOpen) throw new ApplyError('full');
      const token = randomBytes(32).toString('base64url');
      const ageText = this.ageText()[lang];
      const consent: ConsentRecord = { at: new Date(t).toISOString(), text: CONSENT_TEXT[lang], lang, version: LEGAL_TEXT_VERSION, sha256: consentHash(lang), age: { text: ageText, sha256: sha256(ageText) } };
      const a: Application = { id: newId(), tokenHash: tokenHash(token), createdAt: t, status: 'eingegangen', name, ...(message ? { message } : {}), ...(contact ? { contact } : {}), consent };
      this.store.change({ put: [a] });
      this.taken.push(t);
      this.notice(t);
      return { token };
    });
  }

  /** The application of a status link; wrong tokens count per sender (a token cannot be guessed, this only slows scans). */
  private byToken(token: unknown, sender: string): Application {
    const t = this.now();
    const key = this.senderKey(sender);
    const fails = ApplicationService.within(this.statusFails.get(key), t - HOUR);
    if (fails.length >= this.limits.statusPerSenderHour) throw new ApplyError('rate');
    const a = typeof token === 'string' && TOKEN.test(token) ? this.store.byTokenHash(tokenHash(token)) : null;
    if (!a) {
      // Pruned like the tries (7.5.1): bounded, without resetting a sender that is still counting.
      if (!this.statusFails.has(key) && !ApplicationService.room(this.statusFails, t)) throw new ApplyError('rate');
      fails.push(t);
      this.statusFails.set(key, fails);
      throw new ApplyError('not_found');
    }
    return a;
  }

  private view(a: Application): ApplyStatusView {
    const user = a.userId ? this.service.users.user(a.userId) : null;
    const noDevice = user !== null && this.service.users.devicesOf(user.id).length === 0;
    // 9.1.16: accepted on a probe server: no account yet, the person picks up an invitation.
    const invite = a.status === 'angenommen' && !a.userId;
    return {
      status: a.status,
      ...(a.status === 'eingegangen' && a.name ? { name: a.name } : {}),
      eingegangen: day(a.createdAt),
      ...(a.decidedAt ? { entschieden: day(a.decidedAt) } : {}),
      abholbar: a.status === 'angenommen' && !a.pickedUp && (invite || noDevice),
      abgeholt: a.status === 'angenommen' && a.pickedUp === true,
      zurueckziehbar: a.status !== 'angenommen' || noDevice || (invite && !a.pickedUp),
      ...(invite ? { einladung: true as const } : {}),
    };
  }

  status(token: unknown, sender: string): ApplyStatusView {
    return this.view(this.byToken(token, sender));
  }

  /**
   * Withdraws through the status link: an open or rejected application is deleted at once. After acceptance, as long
   * as the person has no device yet, the new account goes too (they never used it); afterwards it is a matter for the
   * account (the operator deletes it).
   */
  withdraw(token: unknown, sender: string): Promise<void> {
    return this.serial(async () => {
      const a = this.byToken(token, sender);
      if (a.status === 'angenommen' && a.userId) {
        const user = this.service.users.user(a.userId);
        if (user && this.service.users.devicesOf(user.id).length > 0) throw new ApplyError('account_active');
        if (user) await this.service.deleteUser(user.id);
        this.store.change({ remove: [a.id] });
        return;
      }
      // 9.1.16: the invitation of a probe server was picked up; from now on it is a matter for the operator.
      if (a.status === 'angenommen' && a.pickedUp) throw new ApplyError('picked_up');
      const outcome = a.status === 'eingegangen' ? [this.outcome('zurueckgezogen', a)] : [];
      this.store.change({ remove: [a.id], outcomes: outcome });
    });
  }

  /** The pairing code of an accepted person, exactly once (valid 10 minutes, like every pairing code). */
  pickup(token: unknown, sender: string): Promise<ApplyPickup> {
    return this.serial(async () => {
      const a = this.byToken(token, sender);
      if (a.status !== 'angenommen') throw new ApplyError('not_accepted');
      if (a.pickedUp) throw new ApplyError('picked_up');
      if (!a.userId) {
        // 9.1.16: a probe server: an invitation, exactly once, with the usual link time and access length.
        if (!this.service.probe.enabled) throw new ApplyError('gone');
        this.store.change({ put: [{ ...a, pickedUp: true }] });
        try {
          const inv = await this.service.probe.create('Bewerbung');
          return { invite: inv.token, linkUntil: inv.linkUntil, accessDays: inv.accessDays };
        } catch {
          this.store.change({ put: [{ ...a, pickedUp: false }] });
          throw new ApplyError('codes');
        }
      }
      const user = this.service.users.user(a.userId);
      if (!user) throw new ApplyError('gone');
      if (this.service.users.devicesOf(user.id).length > 0) throw new ApplyError('picked_up');
      // Marked first: a second request can never get a second code, whatever happens after.
      this.store.change({ put: [{ ...a, pickedUp: true }] });
      try {
        return await this.service.pairings.create(user.id, true);
      } catch {
        this.store.change({ put: [{ ...a, pickedUp: false }] });
        throw new ApplyError('codes');
      }
    });
  }

  // ---- admins ----

  list(): { open: AdminApplication[]; outcomes: Record<OutcomeKind, number> } {
    const open = this.store.applications().filter((a) => a.status === 'eingegangen').sort((x, y) => x.createdAt - y.createdAt);
    const counts: Record<OutcomeKind, number> = { angenommen: 0, abgelehnt: 0, abgelaufen: 0, zurueckgezogen: 0 };
    for (const o of this.store.outcomes()) if (o.outcome in counts) counts[o.outcome] += 1;
    return {
      open: open.map((a) => ({
        id: a.id,
        name: a.name ?? '',
        message: a.message ?? '',
        contact: a.contact ?? '',
        createdAt: new Date(a.createdAt).toISOString(),
        consent: a.consent ? { at: a.consent.at, version: a.consent.version, lang: a.consent.lang, sha256: a.consent.sha256, age: a.consent.age !== undefined, ...(a.consent.age ? { ageText: a.consent.age.text } : {}) } : null,
      })),
      outcomes: counts,
    };
  }

  openCount(): number {
    return this.store.applications().filter((a) => a.status === 'eingegangen').length;
  }

  /**
   * Accepts: makes the person a member (the member limit applies; then the application stays open), with a personal
   * vault, and moves the consent record to the account. The personal data of the application is deleted; a stub
   * remains for the status link, where the person picks up the pairing code.
   */
  accept(id: string): Promise<{ userId: string; name: string }> {
    return this.serial(async () => {
      const a = this.store.application(id);
      if (!a) throw new ApplyError('not_found');
      if (a.status !== 'eingegangen' || !a.name) throw new ApplyError('not_open');
      if (this.service.probe.enabled) {
        // 9.1.16: on a probe server the person becomes a tester through an invitation (with the agent, reset and
        // expiry); the account is made when it is redeemed. The personal data goes now, as with every decision; the
        // consent record (text, version, hash, time; no name) stays with the stub as proof until the stub expires.
        this.store.change({ put: [{ id: a.id, tokenHash: a.tokenHash, createdAt: a.createdAt, status: 'angenommen', decidedAt: this.now(), ...(a.consent ? { consent: a.consent } : {}) }], outcomes: [this.outcome('angenommen', a)] });
        return { userId: '', name: a.name };
      }
      const user = await this.service.users.create(a.name, 'member');
      try {
        await this.service.vaults.create('Notizen', 'personal', user.id);
        if (a.consent) {
          const consent = a.consent;
          await this.service.users.directory.update((s) => {
            const u = s.users.find((x) => x.id === user.id);
            if (u) u.einwilligung = { ...consent };
          });
        }
      } catch (e) {
        await this.service.deleteUser(user.id).catch(() => undefined);
        throw e;
      }
      const t = this.now();
      this.store.change({ put: [{ id: a.id, tokenHash: a.tokenHash, createdAt: a.createdAt, status: 'angenommen', decidedAt: t, userId: user.id }], outcomes: [this.outcome('angenommen', a)] });
      return { userId: user.id, name: user.name };
    });
  }

  /** Rejects: the personal data is deleted at once; the status link says "abgelehnt" for 30 days. */
  reject(id: string): Promise<void> {
    return this.serial(() => {
      const a = this.store.application(id);
      if (!a) throw new ApplyError('not_found');
      if (a.status !== 'eingegangen') throw new ApplyError('not_open');
      this.store.change({ put: [{ id: a.id, tokenHash: a.tokenHash, createdAt: a.createdAt, status: 'abgelehnt', decidedAt: this.now() }], outcomes: [this.outcome('abgelehnt', a)] });
    });
  }

  /**
   * The retention (at the start and hourly): undecided applications after 30 days, stubs 30 days after the decision,
   * outcome entries after a year. Returns how many applications went.
   */
  purge(now: number = this.now()): Promise<number> {
    return this.serial(() => {
      const expired: Application[] = [];
      const stubs: string[] = [];
      for (const a of this.store.applications()) {
        if (a.status === 'eingegangen' && a.createdAt < now - APPLY_OPEN_DAYS * DAY) expired.push(a);
        else if (a.status !== 'eingegangen' && (a.decidedAt ?? a.createdAt) < now - APPLY_STUB_DAYS * DAY) stubs.push(a.id);
      }
      const oldDay = day(now - APPLY_OUTCOME_DAYS * DAY);
      const dropOutcomes = this.store.outcomes().filter((o) => o.day < oldDay).map((o) => o.id);
      if (expired.length + stubs.length + dropOutcomes.length === 0) return 0;
      this.store.change({ remove: [...expired.map((a) => a.id), ...stubs], outcomes: expired.map((a) => this.outcome('abgelaufen', a, now)), dropOutcomes });
      return expired.length + stubs.length;
    });
  }

  private outcome(kind: OutcomeKind, a: Application, at: number = this.now()): Outcome {
    return { id: newId(), day: day(at), textVersion: a.consent?.version ?? LEGAL_TEXT_VERSION, outcome: kind };
  }

  close(): void {
    this.store.close();
  }
}
