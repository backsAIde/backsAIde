import { useEffect, useState } from 'preact/hooks';
import { ApiError, api } from '../api.js';
import { Dialog, Hint, useConfirm, type Say } from '../common.js';
import { t } from '../i18n.js';
import { branded } from './brand.js';

/**
 * 7.2: switching off the browser's idle sign-out (idle.tsx). The server keeps the choice per person and decides alone:
 * off needs one of the person's own access keys and a code of the authenticator app, checked there (throttled like a
 * sign-in). The page only passes the two fields on and forgets them; nothing is stored in the browser. Windows of the
 * same browser hear about a change over a BroadcastChannel (only the flag), so none of them signs the others out.
 */

const EVENT = 'bsa-auto-signout';
const CHANNEL = 'bsa-auto-signout';

/** Tells this window and the other windows of the browser that the idle sign-out is now on or off. */
function announce(on: boolean): void {
  window.dispatchEvent(new CustomEvent<boolean>(EVENT, { detail: on }));
  try {
    const ch = new BroadcastChannel(CHANNEL);
    ch.postMessage({ on });
    ch.close();
  } catch {
    /* no BroadcastChannel */
  }
}

/** Calls `f` when the idle sign-out is switched on or off (this window or another); returns the unsubscribe. */
export function onAutoSignOut(f: (on: boolean) => void): () => void {
  const local = (e: Event): void => {
    const on = (e as CustomEvent<unknown>).detail;
    if (typeof on === 'boolean') f(on);
  };
  window.addEventListener(EVENT, local);
  const ch = typeof BroadcastChannel === 'function' ? new BroadcastChannel(CHANNEL) : null;
  if (ch) {
    ch.onmessage = (e: MessageEvent) => {
      const on = (e.data as { on?: unknown } | null)?.on;
      if (typeof on === 'boolean') f(on);
    };
  }
  return () => {
    window.removeEventListener(EVENT, local);
    ch?.close();
  };
}

interface Status { an: boolean; gewaehlt: boolean; erlaubt: boolean; zweiFaktor: boolean; lang?: 'aus' | 'beantragt' | 'frei' }

function errText(e: unknown): string {
  if (!(e instanceof ApiError)) return t('Server nicht erreichbar. Ohne Verbindung lässt es sich nicht ändern.');
  if (e.code === 'too_many_attempts') {
    const s = typeof e.body.retryAfter === 'number' ? e.body.retryAfter : 0;
    const m = Math.ceil(s / 60);
    if (s <= 0) return t('Zu viele Fehlversuche. Bitte später noch einmal versuchen.');
    return m === 1 ? t('Zu viele Fehlversuche. Bitte in {n} Minute noch einmal versuchen.', { n: m }) : t('Zu viele Fehlversuche. Bitte in {n} Minuten noch einmal versuchen.', { n: m });
  }
  if (typeof e.body.message === 'string') return e.body.message;
  return t('Das ging nicht ({s}).', { s: e.status });
}

/** The switch in Einstellungen, Sitzung (browser only; the app has no idle sign-out). */
export function AutoSignOutSetting({ say }: { say: Say }) {
  const [st, setSt] = useState<Status | null>(null);
  const [ask, setAsk] = useState(false);
  const [msg, setMsg] = useState('');
  useEffect(() => void api<Status>('GET', '/v3/me/auto-abmeldung').then(setSt).catch(() => setSt(null)), []);
  if (!st) return null;
  const turnOn = (): void => {
    setMsg('');
    void api<Status>('PUT', '/v3/me/auto-abmeldung', { on: true }).then((r) => {
      setSt(r);
      announce(true);
      say(t('Automatische Abmeldung wieder an.'));
    }).catch((e) => setMsg(errText(e)));
  };
  const canOff = st.erlaubt && st.zweiFaktor;
  return (
    <>
      <h3>{t('Automatische Abmeldung bei Untätigkeit')}</h3>
      <Hint more={branded(t('Ist sie an, meldet backsAIde den Browser nach 5 Minuten ohne Eingabe ab (30 Minuten, solange im Agenten-Cockpit Claude Code verbunden ist); eine Minute vorher kommt eine Warnung. Ausschalten geht nur mit deinem Zugangsschlüssel und einem Code aus der Authenticator-App, einschalten jederzeit. Auch ohne automatische Abmeldung endet eine Browser-Anmeldung spätestens nach 30 Tagen, beim Abmelden, wenn der Server neu startet oder wenn der Schlüssel gesperrt wird. Die App auf dem Handy meldet nicht wegen Untätigkeit ab.'))}>
        {t('Schützt deine Notizen, wenn du vom Gerät weggehst.')}
      </Hint>
      <p role="status" data-auto-signout-state={st.an ? 'on' : 'off'}>
        <strong>{st.an ? t('An') : t('Aus')}</strong>
        {': '}{st.an ? t('Dieser Browser meldet sich nach einer Weile ohne Eingabe ab.') : branded(t('backsAIde bleibt in deinen Browsern angemeldet, bis du dich abmeldest.'))}
      </p>
      {!st.erlaubt && <p class="muted">{t('Der Admin dieses Servers erlaubt nicht, die automatische Abmeldung abzuschalten. Sie gilt deshalb für alle.')}</p>}
      {st.erlaubt && !st.zweiFaktor && st.an && <p class="muted">{t('Abschalten geht nur mit eingerichteter Zwei-Faktor-Anmeldung (Authenticator-App). Richte sie zuerst unter Schlüssel ein.')}</p>}
      <div class="row">
        {st.an
          ? <button data-auto-signout-off disabled={!canOff} onClick={() => { setMsg(''); setAsk(true); }}>{t('Automatische Abmeldung ausschalten …')}</button>
          : <button class="primary" data-auto-signout-on onClick={turnOn}>{t('Automatische Abmeldung einschalten')}</button>}
      </div>
      {msg && <p class="err" role="alert">{msg}</p>}
      {st.an && <LongIdle lang={st.lang ?? 'aus'} onStatus={setSt} say={say} />}
      {ask && <TurnOffDialog onClose={() => setAsk(false)} onDone={(r) => {
        setSt(r);
        setAsk(false);
        announce(r.an);
        say(t('Automatische Abmeldung ausgeschaltet. Melde dich ab, wenn du das Gerät verlässt.'));
      }} />}
    </>
  );
}

/**
 * 7.4.2: 30 minutes instead of 5 before the idle sign-out. The person asks the server owner; only an admin grants it
 * (Verwaltung, Benutzer). The person can withdraw the request or give the time back at any time. The server alone
 * decides and keeps the state; the page asks it and shows it.
 */
function LongIdle({ lang, onStatus, say }: { lang: 'aus' | 'beantragt' | 'frei'; onStatus(s: Status): void; say: Say }) {
  const send = (antrag: boolean, done: string): void => {
    void api<Status>('PUT', '/v3/me/auto-abmeldung/lang', { antrag }).then((r) => {
      onStatus(r);
      say(done);
    }).catch((e) => say(errText(e)));
  };
  return (
    <>
      <h3>{t('Längere Zeit bis zur Abmeldung')}</h3>
      <Hint more={branded(t('Statt nach 5 Minuten meldet backsAIde dich erst nach 30 Minuten ohne Eingabe ab. Das schaltet nur der Inhaber oder ein Admin dieses Servers frei; du stellst hier den Antrag. Die Änderung wirkt nach dem nächsten Neuladen der Seite.'))}>
        {t('30 Minuten statt 5 Minuten, auf Antrag beim Serverinhaber.')}
      </Hint>
      <p role="status" data-long-idle-state={lang}>
        {lang === 'aus' && t('Es gilt die normale Zeit (5 Minuten).')}
        {lang === 'beantragt' && t('Beantragt. Der Serverinhaber entscheidet darüber.')}
        {lang === 'frei' && t('Freigeschaltet: Abmeldung erst nach 30 Minuten ohne Eingabe.')}
      </p>
      <div class="row">
        {lang === 'aus' && <button data-long-idle-ask onClick={() => send(true, t('Antrag gestellt. Der Serverinhaber sieht ihn in der Verwaltung.'))}>{t('Beim Serverinhaber beantragen')}</button>}
        {lang === 'beantragt' && <button data-long-idle-withdraw onClick={() => send(false, t('Antrag zurückgezogen.'))}>{t('Antrag zurückziehen')}</button>}
        {lang === 'frei' && <button data-long-idle-giveback onClick={() => send(false, t('Wieder 5 Minuten.'))}>{t('Wieder 5 Minuten')}</button>}
      </div>
    </>
  );
}

function TurnOffDialog({ onClose, onDone }: { onClose(): void; onDone(r: Status): void }) {
  const [token, setToken] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const submit = async (e: Event): Promise<void> => {
    e.preventDefault();
    if (busy) return;
    // 7.4.4: the button stays enabled (the fields are required); only blanks are caught here.
    if (!token.trim() || !code.trim()) {
      setErr(t('Bitte Zugangsschlüssel und Code eingeben.'));
      return;
    }
    setBusy(true);
    setErr('');
    try {
      const r = await api<Status>('PUT', '/v3/me/auto-abmeldung', { on: false, token: token.trim(), code: code.trim() });
      setToken('');
      setCode('');
      onDone(r);
    } catch (x) {
      // The code is used up or wrong either way: a new one is needed; the key stays for the next try.
      setCode('');
      setErr(errText(x));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog label={t('Automatische Abmeldung ausschalten')} kind="auto-abmeldung-aus" onClose={onClose}>
      <form onSubmit={(e) => void submit(e)} autocomplete="off">
        <h2>{t('Automatische Abmeldung ausschalten?')}</h2>
        <p class="warn" role="note" data-auto-signout-warning>
          <strong>{t('Auf eigene Gefahr.')}</strong> {branded(t('Ohne automatische Abmeldung bleibt backsAIde in diesem Browser offen, bis du dich selbst abmeldest. Jeder, der an dieses Gerät kommt, kann deine Notizen lesen, ändern und löschen. Schalte das nur aus, wenn das Gerät nur von dir benutzt wird und mit einer eigenen Bildschirmsperre geschützt ist. Du handelst auf eigene Gefahr.'))}
        </p>
        <p class="muted">{t('Das gilt für alle Browser, in denen du angemeldet bist. Einschalten kannst du es jederzeit wieder.')}</p>
        <label for="as-token">{t('Dein Zugangsschlüssel')}</label>
        <input id="as-token" type="password" autocomplete="off" spellcheck={false} value={token} onInput={(e) => setToken(e.currentTarget.value)} data-autofocus required />
        <label for="as-code">{t('Code aus der Authenticator-App')}</label>
        <input id="as-code" inputMode="numeric" autocomplete="one-time-code" maxLength={8} pattern="[0-9 ]*" value={code} onInput={(e) => setCode(e.currentTarget.value)} required />
        {err && <p class="err" role="alert">{err}</p>}
        <div class="row">
          <button class="danger" type="submit" disabled={busy}>{busy ? t('Schaltet aus …') : t('Abmeldung ausschalten')}</button>
          <button type="button" onClick={onClose}>{t('Abbrechen')}</button>
        </div>
      </form>
    </Dialog>
  );
}

/** The admin's switch in Verwaltung, Benutzer: may people switch the idle sign-out off? */
export function IdleOptOutPolicy({ allowed, onChanged, say }: { allowed: boolean; onChanged(): void; say: Say }) {
  // 7.4.2 (UI review): forbidding clears every person's opt-out at once, so it asks first.
  const [ask, askEl] = useConfirm();
  const set = async (v: boolean): Promise<void> => {
    if (!v && allowed && !(await ask({ text: t('Abschalten nicht mehr erlauben? Bei allen, die die automatische Abmeldung ausgeschaltet haben, gilt sie dann sofort wieder; sie müssen es neu bestätigen.'), okText: t('Nicht mehr erlauben'), danger: true }))) return;
    void api('PUT', '/v3/admin/auto-abmeldung', { allowed: v }).then(() => {
      say(v ? t('Personen dürfen die automatische Abmeldung abschalten.') : t('Die automatische Abmeldung gilt jetzt wieder für alle.'));
      onChanged();
    }).catch((e) => say(errText(e)));
  };
  return (
    <>
      <h3>{t('Automatische Abmeldung')}</h3>
      <Hint more={t('Erlaubt: Jede Person kann in ihren Einstellungen (Sitzung) die Abmeldung bei Untätigkeit im Browser abschalten, bestätigt mit ihrem Zugangsschlüssel und einem Code aus der Authenticator-App. Nicht erlaubt: Die Abmeldung gilt sofort wieder für alle, und alle bisherigen Abschaltungen werden gelöscht; wer sie später wieder abschalten will, bestätigt das neu. Ab Werk ist es nur erlaubt, solange du allein auf dem Server bist; sobald eine zweite Person dazukommt, gilt ohne deine ausdrückliche Wahl „nicht erlaubt“.')}>
        {t('Personen dürfen die automatische Abmeldung abschalten.')}
      </Hint>
      <div class="seg" role="group" aria-label={t('Personen dürfen die automatische Abmeldung abschalten')}>
        <button class={allowed ? 'on' : ''} aria-pressed={allowed} data-idle-optout="on" onClick={() => void set(true)}>{t('Erlaubt')}</button>
        <button class={allowed ? '' : 'on'} aria-pressed={!allowed} data-idle-optout="off" onClick={() => void set(false)}>{t('Nicht erlaubt')}</button>
      </div>
      {askEl}
    </>
  );
}
