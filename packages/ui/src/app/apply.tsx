import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import type { MailAccountView } from '@backsaide/core';
import { ApiError, api } from '../api.js';
import { useConfirm, type Say } from '../common.js';
import { fmtDate, getLang, t, tl, ts } from '../i18n.js';
import { CopyButton } from './auth.js';
import { LogoCard } from './brand.js';
import { VideoButton } from './help-videos.js';
import { browserOnlyText } from './browser-only.js';
import { useShareOrigin } from '../public-origin.js';

/**
 * 7.5 "Bewerbung mit Freigabe" in the browser: the public application page (`/bewerben`), the private status page
 * (`/bewerben-status#<token>`, the token stays in the address fragment, which the browser never sends to a server) and
 * the admin view in the Verwaltung. Nothing of it is kept in the browser: the status link is shown once to be saved by
 * the person, the server keeps only its hash. Every check (consent, lengths, characters, limits) is the server's.
 */

interface ConsentText { text: string; sha256: string }
interface PublicInfo {
  available: boolean;
  reason?: 'locked' | 'off';
  intro?: string;
  consent?: { version: string; de: ConsentText; en: ConsentText; age?: { de: string; en: string } };
  max?: { name: number; message: number; contact: number };
  /** 9.1.16: a probe server: an accepted application leads to an invitation (trial access with the agent). */
  probe?: boolean;
}

interface StatusView {
  status: 'eingegangen' | 'angenommen' | 'abgelehnt';
  name?: string;
  eingegangen: string;
  entschieden?: string;
  abholbar: boolean;
  abgeholt: boolean;
  zurueckziehbar: boolean;
  einladung?: true;
}

// German wording; translated where it is shown.
const FIELD = { name: 'Name', message: 'Nachricht', contact: 'Kontakt' } as const;

function applyError(e: unknown, probe = false): string {
  // 9.1.18: on a probe server the request asks for 18, like the trial access.
  if (e instanceof ApiError && e.code === 'age' && probe) return t('Eine Einladung anfordern kann nur, wer mindestens 18 Jahre alt ist.');
  if (!(e instanceof ApiError)) return t('Server nicht erreichbar.');
  if (e.code === 'member_limit' && typeof e.body.message === 'string') return e.body.message;
  if (e.code === 'invalid') {
    const f = typeof e.body.field === 'string' && e.body.field in FIELD ? t(FIELD[e.body.field as keyof typeof FIELD]) : '';
    return f ? t('Bitte das Feld „{f}“ prüfen: zu lang, leer oder mit nicht erlaubten Zeichen.', { f }) : t('Die Angaben wurden nicht angenommen.');
  }
  const msgs: Record<string, string> = {
    consent: 'Ohne deine Einwilligung kann die Bewerbung nicht gespeichert werden.',
    age: 'Bewerben kann sich nur, wer mindestens 16 Jahre alt ist.',
    consent_changed: 'Der Einwilligungstext wurde inzwischen geändert. Bitte lade die Seite neu und lies ihn noch einmal.',
    rate: 'Gerade kommen zu viele Anfragen. Bitte versuche es später noch einmal.',
    full: 'Zurzeit sind zu viele Bewerbungen offen. Bitte versuche es später noch einmal.',
    applications_off: 'Bewerbungen sind auf diesem Server gerade nicht möglich.',
    applications_unavailable: 'Bewerbungen sind nicht verfügbar: Die Datei community.sqlite stammt von einer neueren Version von backsAIde. Näheres steht im Server-Protokoll.',
    server_locked: 'Bewerbungen sind zurzeit nicht möglich, weil der Server nach einem Neustart noch nicht geöffnet wurde. Bitte versuche es später noch einmal.',
    not_found: 'Diese Bewerbung gibt es nicht (mehr). Der Link ist falsch, oder sie wurde gelöscht.',
    picked_up: 'Der Koppelcode wurde schon abgeholt. Brauchst du einen neuen, wende dich an den Betreiber.',
    not_accepted: 'Die Bewerbung ist noch nicht angenommen.',
    gone: 'Das Konto gibt es nicht mehr. Wende dich an den Betreiber.',
    account_active: 'Dein Konto ist schon in Gebrauch. Um es zu löschen, wende dich an den Betreiber.',
    codes: 'Gerade sind zu viele Koppelcodes offen. Bitte in ein paar Minuten noch einmal versuchen.',
    not_open: 'Diese Bewerbung ist schon entschieden.',
    forbidden: 'Dafür fehlt dir das Recht.',
  };
  if (e.code === 'browser_only') return browserOnlyText('Verwaltung › Bewerbungen');
  const m = msgs[e.code];
  return m ? t(m) : t('Das ging nicht ({s}).', { s: e.status });
}

const consentOf = (info: PublicInfo): ConsentText | null => (info.consent ? (getLang() === 'de' ? info.consent.de : info.consent.en) : null);

/** The public application page. */
export function ApplyPage() {
  const [info, setInfo] = useState<PublicInfo | null>(null);
  const [loadErr, setLoadErr] = useState('');
  const [name, setName] = useState('');
  const [message, setMessage] = useState('');
  const [contact, setContact] = useState('');
  const [website, setWebsite] = useState('');
  const [agree, setAgree] = useState(false);
  // 7.5.0 (owner, legal review): the second box, at least 16 years old (Art. 8 DSGVO).
  const [adult, setAdult] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [token, setToken] = useState('');
  useEffect(() => {
    api<PublicInfo>('GET', '/v3/apply').then(setInfo).catch((e: unknown) => setLoadErr(applyError(e)));
  }, []);
  const send = async (e: Event): Promise<void> => {
    e.preventDefault();
    if (!info || busy) return;
    const consent = consentOf(info);
    if (!agree || !consent) return setErr(applyError(new ApiError(400, 'consent', {})));
    if (!adult) return setErr(applyError(new ApiError(400, 'age', {}), info?.probe === true));
    setBusy(true);
    setErr('');
    try {
      const r = await api<{ token: string }>('POST', '/v3/apply', { name, message, contact, website, consent: true, age16: true, consentHash: consent.sha256 });
      setToken(r.token);
    } catch (x) {
      setErr(applyError(x, info?.probe === true));
    } finally {
      setBusy(false);
    }
  };
  if (token) {
    const link = `${location.origin}/bewerben-status#${token}`;
    return (
      <div class="center">
        <section class="card login apply-page" aria-labelledby="apply-done">
          <LogoCard small onHome={() => location.assign('/')} />
          <h1 id="apply-done">{info?.probe ? t('Anfrage gesendet') : t('Bewerbung gesendet')}</h1>
          <p>{t('Der Betreiber prüft deine Bewerbung. Über deinen privaten Link siehst du, wie sie entschieden wurde.')}</p>
          <p class="err"><strong>{ts('Speichere diesen Link jetzt (Lesezeichen oder kopieren). Er wird nur dieses eine Mal angezeigt und ist der einzige Weg zu deiner Bewerbung. Gib ihn niemandem weiter.')}</strong></p>
          <p><code class="secret" data-status-link>{link}</code> <CopyButton text={link} what={t('Status-Link')} /></p>
          <p><a href={link}>{t('Status jetzt ansehen')}</a></p>
        </section>
      </div>
    );
  }
  const consent = info ? consentOf(info) : null;
  return (
    <div class="center">
      <section class="card login apply-page" aria-labelledby="apply-title">
        <LogoCard small onHome={() => location.assign('/')} />
        <h1 id="apply-title">{info?.probe ? t('Einladung anfordern') : t('Bewerben')}</h1>
        {info?.probe && <p data-apply-probe>{t('Das ist ein Probe-Server. Nimmt der Betreiber deine Anfrage an, bekommst du über deinen privaten Link eine Einladung: einen Testzugang mit Agent, der nach einigen Tagen endet. Einrichten kann ihn nur, wer mindestens 18 Jahre alt ist.')}</p>}
        {info?.probe ? <VideoButton id="erste-anmeldung" /> : <VideoButton id="bewerbung" />}
        {loadErr && <p class="err" role="alert">{loadErr}</p>}
        {!info && !loadErr && <p class="muted" role="status">{t('Lade …')}</p>}
        {info && !info.available && <p role="status">{info.reason === 'locked' ? applyError(new ApiError(503, 'server_locked', {})) : applyError(new ApiError(404, 'applications_off', {}))}</p>}
        {info?.available && consent && (
          <form onSubmit={(e) => void send(e)}>
            {info.intro && <p class="apply-intro">{info.intro}</p>}
            <p class="muted">{t('Hier bittest du den Betreiber dieses Servers um ein Konto. Es gibt keine E-Mail: Nach dem Senden bekommst du einen privaten Link, über den du die Entscheidung siehst.')}</p>
            <label for="ap-name">{t('Name')} *</label>
            <input id="ap-name" type="text" autocomplete="name" maxlength={info.max?.name ?? 80} required value={name} onInput={(e) => setName(e.currentTarget.value)} aria-describedby="ap-name-why" />
            <p id="ap-name-why" class="tiny muted">{t('Damit der Betreiber weiß, wer sich bewirbt. Wirst du angenommen, ist das dein Anzeigename.')}</p>
            <label for="ap-msg">{t('Nachricht (freiwillig)')}</label>
            <textarea id="ap-msg" rows={4} maxlength={info.max?.message ?? 1000} value={message} onInput={(e) => setMessage(e.currentTarget.value)} aria-describedby="ap-msg-why" />
            <p id="ap-msg-why" class="tiny muted">{t('Ein paar Worte, warum du dabei sein möchtest. Höchstens {n} Zeichen.', { n: info.max?.message ?? 1000 })}</p>
            <label for="ap-contact">{t('Kontakt (freiwillig)')}</label>
            <input id="ap-contact" type="text" autocomplete="off" maxlength={info.max?.contact ?? 200} value={contact} onInput={(e) => setContact(e.currentTarget.value)} aria-describedby="ap-contact-why" />
            <p id="ap-contact-why" class="tiny muted">{t('Nur falls der Betreiber dich erreichen soll, zum Beispiel E-Mail oder Telefon. Der Server selbst schickt dir nichts.')}</p>
            {/* Honeypot: people never see or reach it; a program that fills every field is refused. */}
            <div class="sr-only" aria-hidden="true">
              <label for="ap-website">Website</label>
              <input id="ap-website" name="website" type="text" tabIndex={-1} autocomplete="off" value={website} onInput={(e) => setWebsite(e.currentTarget.value)} />
            </div>
            <label class="check apply-consent">
              <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.currentTarget.checked)} required />
              <span>{consent.text} * <a href="/legal/datenschutz" target="_blank" rel="noopener">{tl('Datenschutz')}</a></span>
            </label>
            <label class="check apply-consent">
              <input type="checkbox" checked={adult} onChange={(e) => setAdult(e.currentTarget.checked)} required />
              <span>{getLang() === 'de' ? (info?.consent?.age?.de ?? 'Ich bin mindestens 16 Jahre alt.') : (info?.consent?.age?.en ?? 'I am at least 16 years old.')} *</span>
            </label>
            <p class="tiny muted">{t('Du kannst die Einwilligung jederzeit über deinen privaten Link widerrufen; die Bewerbung wird dann sofort gelöscht. Nicht entschiedene Bewerbungen löscht der Server nach 30 Tagen.')}</p>
            {err && <p class="err" role="alert">{err}</p>}
            <button class="primary" type="submit" disabled={busy || !agree || !adult}>{busy ? t('Sende …') : info?.probe ? t('Anfrage senden') : t('Bewerbung senden')}</button>
          </form>
        )}
        <p class="tiny"><a href="/">{t('Zur Anmeldung')}</a> · <a href="/legal/impressum">{tl('Impressum')}</a> · <a href="/legal/datenschutz">{tl('Datenschutz')}</a></p>
      </section>
    </div>
  );
}

// German wording; translated where it is shown.
const STATUS_TEXT = { eingegangen: 'Eingegangen, noch nicht entschieden', angenommen: 'Angenommen', abgelehnt: 'Abgelehnt' } as const;

/** The private status page (`/bewerben-status#<token>`; 7.5.0: one path level, so the page's own files load). */
export function ApplyStatusPage() {
  const [token] = useState(() => location.hash.slice(1).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64));
  const [st, setSt] = useState<StatusView | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState<{ code: string; expiresAt: number } | null>(null);
  const [gone, setGone] = useState(false);
  const [ask, askEl] = useConfirm();
  const load = useCallback(() => {
    if (!token) return;
    api<StatusView>('POST', '/v3/apply/status', { token }).then((r) => { setSt(r); setErr(''); }).catch((e: unknown) => setErr(applyError(e)));
  }, [token]);
  useEffect(load, [load]);
  const withdraw = async (): Promise<void> => {
    const text = st?.status === 'angenommen' && !st.einladung
      ? t('Einwilligung widerrufen? Dein noch unbenutztes Konto und alle Angaben werden sofort gelöscht.')
      : t('Einwilligung widerrufen und Bewerbung zurückziehen? Deine Angaben werden sofort gelöscht.');
    if (!(await ask({ text, okText: t('Widerrufen und löschen'), danger: true }))) return;
    setBusy(true);
    try {
      await api('POST', '/v3/apply/withdraw', { token });
      setGone(true);
    } catch (x) {
      setErr(applyError(x));
    } finally {
      setBusy(false);
    }
  };
  const pickup = async (): Promise<void> => {
    setBusy(true);
    try {
      const r = await api<{ code: string; expiresAt: number } | { invite: string }>('POST', '/v3/apply/pickup', { token });
      // 9.1.16: a probe server hands out an invitation: straight on to the invitation page (the token stays in the fragment).
      if ('invite' in r) {
        location.assign(`/einladung#${r.invite}`);
        return;
      }
      setCode(r);
      load();
    } catch (x) {
      setErr(applyError(x));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div class="center">
      <section class="card login apply-page" aria-labelledby="apply-status">
        <LogoCard small onHome={() => location.assign('/')} />
        <h1 id="apply-status">{t('Deine Bewerbung')}</h1>
        {!token && <p class="err">{t('Dieser Link enthält keine Bewerbung.')}</p>}
        {gone && <p class="ok" role="status">{t('Widerrufen. Deine Angaben sind gelöscht.')}</p>}
        {err && !gone && <p class="err" role="alert">{err}</p>}
        {st && !gone && (
          <>
            <p><strong>{t(STATUS_TEXT[st.status])}</strong>{st.name ? ` · ${st.name}` : ''}</p>
            <p class="muted tiny">{t('Eingegangen am {d}', { d: fmtDate(st.eingegangen, { day: '2-digit', month: '2-digit', year: 'numeric' }) })}{st.entschieden ? ` · ${t('entschieden am {d}', { d: fmtDate(st.entschieden, { day: '2-digit', month: '2-digit', year: 'numeric' }) })}` : ''}</p>
            {st.status === 'eingegangen' && <p>{t('Der Betreiber hat noch nicht entschieden. Schau später wieder über diesen Link vorbei.')}</p>}
            {st.status === 'abgelehnt' && <p>{t('Der Betreiber hat die Bewerbung abgelehnt. Deine Angaben sind gelöscht.')}</p>}
            {st.status === 'angenommen' && st.abholbar && st.einladung && (
              <>
                <p>{t('Willkommen! Hole jetzt deine Einladung ab. Das geht nur ein einziges Mal; danach richtest du deinen Testzugang ein.')}</p>
                <p class="warn">{ts('Wer diesen Link hat, kann die Einladung abholen. Hole sie selbst ab und gib den Link niemandem weiter.')}</p>
                <button class="primary" type="button" disabled={busy} onClick={() => void pickup()} data-pickup-invite>{t('Einladung abholen')}</button>
              </>
            )}
            {st.status === 'angenommen' && st.abholbar && !st.einladung && !code && (
              <>
                <p>{t('Willkommen! Hole jetzt deinen Koppelcode ab. Das geht nur ein einziges Mal; der Code gilt danach nur kurze Zeit (die Uhrzeit steht dabei).')}</p>
                <p class="warn">{ts('Wer diesen Link hat, kann den Koppelcode abholen und damit dein Konto übernehmen. Hole ihn selbst ab und gib den Link niemandem weiter.')}</p>
                <button class="primary" type="button" disabled={busy} onClick={() => void pickup()}>{t('Koppelcode abholen')}</button>
              </>
            )}
            {code && (
              <div class="card" role="region" aria-label={t('Koppelcode')}>
                <p><strong>{t('Dein Koppelcode:')}</strong> <code class="secret" data-pairing-code>{code.code}</code> <CopyButton text={code.code} what={t('Koppelcode')} /></p>
                <p>{ts('Gültig bis {time} Uhr, einmalig. Gib ihn niemandem weiter. Melde dich jetzt damit an und richte danach als Erstes die Zwei-Faktor-Anmeldung ein.', { time: fmtDate(code.expiresAt, { hour: '2-digit', minute: '2-digit' }) })}</p>
                <a class="btn primary" href={`/koppeln#${code.code}`}>{t('Jetzt anmelden')}</a>
              </div>
            )}
            {st.status === 'angenommen' && st.abgeholt && st.einladung && <p>{t('Die Einladung wurde abgeholt. Brauchst du eine neue, wende dich an den Betreiber.')}</p>}
            {st.status === 'angenommen' && st.abgeholt && !st.einladung && !code && <p>{t('Der Koppelcode wurde abgeholt. Melde dich mit deinem Gerät an; brauchst du einen neuen Code, wende dich an den Betreiber.')}</p>}
            {st.zurueckziehbar && <p><button type="button" class="link danger" disabled={busy} onClick={() => void withdraw()}>{t('Einwilligung widerrufen und Bewerbung löschen')}</button></p>}
          </>
        )}
        <p class="tiny"><a href="/">{t('Zur Anmeldung')}</a> · <a href="/legal/datenschutz">{tl('Datenschutz')}</a></p>
      </section>
      {askEl}
    </div>
  );
}

// ---- Verwaltung (admins) ----

interface AdminApplication { id: string; name: string; message: string; contact: string; createdAt: string; consent: { at: string; version: string; lang: 'de' | 'en'; age?: boolean; ageText?: string } | null }
interface NoticeSetting { userId: string; accountId: string; to: string }
/**
 * 9.1.19 (owner): a mail for every new application, from one of the admin's own mailboxes (the password stays in the
 * server). The mail names nobody; it only says that there is a new application.
 */
function NoticeMail({ notify, say, onSaved }: { notify: NoticeSetting | null; say: Say; onSaved(): void }) {
  const [boxes, setBoxes] = useState<MailAccountView[] | null>(null);
  const [account, setAccount] = useState(notify?.accountId ?? '');
  const [to, setTo] = useState(notify?.to ?? '');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api<{ accounts: MailAccountView[] }>('GET', '/v3/me/mail/accounts').then((r) => {
      setBoxes(r.accounts);
      const first = r.accounts[0];
      if (!first) return;
      // Security review 9.1.19: another admin's notice names a mailbox that is not ours: start with our own instead.
      if (!r.accounts.some((a) => a.id === notify?.accountId)) setAccount(first.id);
      if (!notify) setTo(first.address);
    }).catch(() => setBoxes([]));
  }, []);
  const put = async (n: { accountId: string; to: string } | null): Promise<void> => {
    setBusy(true);
    try {
      await api('PUT', '/v3/admin/applications/settings', { notify: n });
      say(n ? t('Du bekommst jetzt bei jeder neuen Bewerbung eine Mail (höchstens eine alle 10 Minuten).') : t('Keine Mail mehr bei neuen Bewerbungen.'));
      onSaved();
    } catch (x) {
      say(x instanceof ApiError && x.code === 'invalid' ? t('Postfach oder Adresse stimmen nicht. Bitte ein eigenes Postfach wählen und eine gültige Adresse eintragen.') : applyError(x));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div class="card" data-notice-mail>
      <h3>{t('Mail bei neuer Bewerbung')}</h3>
      <p class="muted tiny">{t('Die Mail sagt nur, dass eine Bewerbung eingegangen ist, ohne Namen oder Kontakt der Person. Sie geht aus einem deiner eigenen Postfächer; das Passwort bleibt im Server.')}</p>
      {boxes === null ? <p class="muted">{t('Lade …')}</p> : boxes.length === 0 ? (
        <p>{t('Dafür brauchst du ein eigenes Postfach in backsAIde: im Bereich Mail unter „Postfächer“ auf „Postfach hinzufügen“.')}</p>
      ) : (
        <>
          <label for="ap-notice-box">{t('Senden über')}</label>
          <select id="ap-notice-box" value={account} disabled={busy} onChange={(e) => setAccount(e.currentTarget.value)}>
            {boxes.map((b) => <option key={b.id} value={b.id}>{b.label ? `${b.label} (${b.address})` : b.address}</option>)}
          </select>
          <label for="ap-notice-to">{t('An diese Adresse')}</label>
          <input id="ap-notice-to" type="email" autocomplete="email" maxlength={254} value={to} disabled={busy} onInput={(e) => setTo(e.currentTarget.value)} />
          <div class="actions">
            <button type="button" class="primary" disabled={busy || !account || !to.trim()} onClick={() => void put({ accountId: account, to: to.trim() })}>{notify ? t('Speichern') : t('Mail einschalten')}</button>
            {notify && <button type="button" disabled={busy} onClick={() => void put(null)}>{t('Ausschalten')}</button>}
          </div>
          {notify && <p class="tiny" role="status">{t('Eingeschaltet: Mail an {to}.', { to: notify.to })}</p>}
        </>
      )}
    </div>
  );
}

interface AdminData { notify?: NoticeSetting; enabled: boolean; intro: string;open: AdminApplication[]; outcomes: Record<'angenommen' | 'abgelehnt' | 'abgelaufen' | 'zurueckgezogen', number>; people: number; maxMembers: number }

const dt = (iso: string): string => fmtDate(iso, { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });

/** The number of open applications for the tab of the Verwaltung (null while unknown or switched off with none open). */
export function useApplicationCount(isAdmin: boolean): [number | null, () => void] {
  const [n, setN] = useState<number | null>(null);
  const load = useCallback(() => {
    if (!isAdmin) return;
    api<{ enabled: boolean; open: number }>('GET', '/v3/admin/applications/count').then((r) => setN(r.enabled || r.open > 0 ? r.open : null)).catch(() => setN(null));
  }, [isAdmin]);
  useEffect(load, [load]);
  return [n, load];
}

export function AdminApplications({ say, onChange }: { say: Say; onChange(): void }) {
  // 8.6.0: the link goes to other people, so it carries the server's public address when there is one.
  const origin = useShareOrigin();
  const [d, setD] = useState<AdminData | null>(null);
  const [intro, setIntro] = useState('');
  const loadedIntro = useRef('');
  const [busy, setBusy] = useState(false);
  const [ask, askEl] = useConfirm();
  const load = useCallback(() => {
    // The number on the tab follows what this view shows.
    api<AdminData>('GET', '/v3/admin/applications').then((r) => {
      // 9.0.0: a reload that comes back late (after the switch) keeps a text typed in the meantime.
      const before = loadedIntro.current;
      loadedIntro.current = r.intro;
      setIntro((cur) => (cur === before ? r.intro : cur));
      setD(r);
      onChange();
    }).catch((e: unknown) => say(applyError(e)));
  }, [say, onChange]);
  useEffect(load, [load]);
  const save = async (change: { enabled?: boolean; intro?: string }): Promise<void> => {
    // 7.5.0: the switch shows the new state at once (it is controlled by the server's answer); on an error the reload
    // below puts the server's state back.
    if (change.enabled !== undefined) setD((x) => (x ? { ...x, enabled: change.enabled === true } : x));
    setBusy(true);
    try {
      await api('PUT', '/v3/admin/applications/settings', change);
      say(change.enabled === undefined ? t('Gespeichert.') : change.enabled ? t('Bewerbungen sind eingeschaltet.') : t('Bewerbungen sind ausgeschaltet.'));
      load();
      onChange();
    } catch (x) {
      say(applyError(x));
      load();
    } finally {
      setBusy(false);
    }
  };
  const decide = async (a: AdminApplication, accept: boolean): Promise<void> => {
    const ok = await ask(accept
      ? { text: t('{n} annehmen? {n} wird Mitglied dieses Servers mit eigenem Tresor und holt den Koppelcode über den privaten Link ab.', { n: a.name }), okText: t('Annehmen') }
      : { text: t('Die Bewerbung von {n} ablehnen? Die Angaben werden sofort gelöscht.', { n: a.name }), okText: t('Ablehnen'), danger: true });
    if (!ok) return;
    setBusy(true);
    try {
      const r = await api<{ userId?: string }>('POST', `/v3/admin/applications/${a.id}/${accept ? 'accept' : 'reject'}`, {});
      // 9.1.16: on a probe server no account is made yet (userId ''): the person picks up an invitation.
      say(!accept ? t('Abgelehnt und gelöscht.') : r.userId === '' ? t('{n} ist angenommen. Die Person holt ihre Einladung (Testzugang mit Agent) über ihren privaten Link ab.', { n: a.name }) : t('{n} ist angenommen. Die Person holt den Koppelcode über ihren privaten Link ab.', { n: a.name }));
      load();
      onChange();
    } catch (x) {
      say(applyError(x));
    } finally {
      setBusy(false);
    }
  };
  if (!d) return <p class="muted" role="status">{t('Lade …')}</p>;
  const link = `${origin}/bewerben`;
  return (
    <div class="applications">
      <p class="muted">{t('Wer den Link kennt, kann sich hier um ein Konto bewerben. Du nimmst an oder lehnst ab; angenommene Personen holen ihren Koppelcode über ihren privaten Link ab und richten dann die Zwei-Faktor-Anmeldung ein. Ab Werk aus.')}</p>
      <label class="check"><input type="checkbox" checked={d.enabled} disabled={busy} onChange={(e) => void save({ enabled: e.currentTarget.checked })} /> {t('Bewerbungen annehmen')}</label>
      {d.enabled && <p>{t('Link zur Bewerbung:')} <code>{link}</code> <CopyButton text={link} what={t('Link zur Bewerbung')} /></p>}
      <label for="ap-intro">{t('Kurzer Begrüßungstext auf der Bewerbungsseite (freiwillig)')}</label>
      <textarea id="ap-intro" rows={3} maxlength={500} value={intro} onInput={(e) => setIntro(e.currentTarget.value)} />
      <div class="actions"><button type="button" disabled={busy || intro === d.intro} onClick={() => void save({ intro })}>{t('Text speichern')}</button></div>
      <NoticeMail notify={d.notify ?? null} say={say} onSaved={load} />
      <h3>{t('Offene Bewerbungen ({n})', { n: d.open.length })}</h3>
      <p class="muted tiny">{t('Personen: {p} von höchstens {m}. Nicht entschiedene Bewerbungen löscht der Server nach 30 Tagen.', { p: d.people, m: d.maxMembers })}</p>
      {d.open.length === 0 ? <p class="muted">{t('Keine offenen Bewerbungen.')}</p> : (
        <ul class="plain list">
          {d.open.map((a) => (
            <li key={a.id} class="card application" data-application={a.id}>
              <p><strong>{a.name}</strong> <span class="muted tiny">{t('eingegangen {d}', { d: dt(a.createdAt) })}</span></p>
              {a.message && <p class="application-message">{a.message}</p>}
              {a.contact && <p class="tiny">{t('Kontakt:')} {a.contact}</p>}
              <p class="tiny muted">{a.consent ? t('Einwilligung erteilt am {d}, Textversion {v}', { d: dt(a.consent.at), v: a.consent.version }) : t('Keine Einwilligung gespeichert')}{a.consent?.age ? ` · ${a.consent.ageText?.includes('18') ? t('mindestens 18 Jahre bestätigt') : t('mindestens 16 Jahre bestätigt')}` : ''}</p>
              <div class="actions">
                <button type="button" class="primary" disabled={busy} onClick={() => void decide(a, true)}>{t('Annehmen')}</button>
                <button type="button" class="danger" disabled={busy} onClick={() => void decide(a, false)}>{t('Ablehnen')}</button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <p class="muted tiny">{t('Im letzten Jahr: {a} angenommen, {r} abgelehnt, {e} abgelaufen, {w} zurückgezogen (ohne Personendaten).', { a: d.outcomes.angenommen, r: d.outcomes.abgelehnt, e: d.outcomes.abgelaufen, w: d.outcomes.zurueckgezogen })}</p>
      {askEl}
    </div>
  );
}
