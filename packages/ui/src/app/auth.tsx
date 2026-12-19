import { sourceUrlFor } from '@backsaide/core';
import { APP_VERSION } from '../version.js';
import { useEffect, useRef, useState } from 'preact/hooks';
import { ApiError, OTHER_SERVER, api, nativeBridge, nativeLogin, nativePair, nativePairCode } from '../api.js';
import { Confirm, DialogGrip, SaveFileButton, copyText } from '../common.js';
import { fmtDate, t, tl, ts } from '../i18n.js';
import { useMovable } from '../movable.js';
import { UNSENT } from '../native.js';
import { parseKeyFile } from '../keyfile.js';
import type { Operator } from './types.js';
import { LogoCard, branded } from './brand.js';
import { healthOnce, publicUrlOf } from '../public-origin.js';

export const NOT_SET_UP = 'Dieser Server ist noch nicht eingerichtet. Öffne seine Adresse im Browser am PC und gib dort den Einrichtungscode ein.';

/** The app reached a server whose certificate it does not trust (home network server, signed in without the QR code). */
export const CERT_UNKNOWN = 'Dieser Server läuft nur im Heimnetz und hat kein öffentliches Zertifikat. Verbinde das Handy über den QR-Code: am PC im Menü, Schlüssel, „Neues Gerät verbinden“, Android-Handy.';
/** The server answered with a different key than the fingerprint from the QR code. */
export const PIN_WRONG = 'Der Fingerabdruck passt nicht: Das ist nicht dein Server oder der QR-Code ist veraltet. Nichts wurde gesendet. Erzeuge am PC einen neuen QR-Code und vergleiche den Fingerabdruck.';

/** The member already has the most keys a member may have (7.0; the server answers the pairing with 403 device_limit). */
export const DEVICE_LIMIT = 'Für dein Benutzerkonto sind schon so viele Geräte und Claude-Anbindungen eingetragen, wie ein Mitglied haben darf. Sperre an einem anderen Gerät unter Menü, Schlüssel eines, das du nicht mehr brauchst, und lass dir dann einen neuen Koppelcode geben.';

/** 8.5.0: the server could not show the Server-Ausweis the app expects (status 498). */
export const OTHER_SERVER_TEXT = 'Das ist nicht dein backsAIde-Server: Er kann den gespeicherten Server-Ausweis nicht vorweisen. Es wurde nichts gesendet, weder Schlüssel noch Notizen. Prüfe die Adresse und dein Netz (fremdes WLAN?) und vergleiche den Ausweis mit dem in backsAIde am PC unter Menü › Über.';

/** 9.1.12: the page was opened over another address than the server's own (its IP instead of its name): 403 cross_origin. */
export const WRONG_ADDRESS = 'Diese Seite ist über eine andere Adresse geöffnet als die deines Servers (zum Beispiel über die IP-Adresse). Anmelden und Koppeln gehen nur über die Adresse des Servers. Öffne sie und versuche es dort noch einmal.';

/** 9.1.14: the server took the key but refused the first request for a reason the app does not know (never "too many devices"). */
export const REFUSED_AFTER_PAIR = 'Der Server hat die Anmeldung dieses Geräts abgelehnt. Melde dich einmal im Browser an und sieh nach, ob dort etwas zu erledigen ist; frag sonst den Betreiber des Servers.';

/** 9.1.15: the server field was filled in from the app file (unsigned there): the person confirms it. */
export const APK_SERVER_NOTE = 'Diese Adresse kam mit der App vom Server, von dem du sie geladen hast. Verbinde nur, wenn das dein Server ist.';

/** 9.1.14: the pairing that waited for the authenticator code is gone (app closed in between). */
export const PAIR_WAIT_GONE = 'Die Kopplung ist nicht mehr offen (die App wurde zwischendurch geschlossen). Lass dir bitte einen neuen Koppelcode geben.';

/** `code`: the server's error code; the app only hands on the status (empty code). */
export function pairError(status: number, code = ''): string {
  if (status === OTHER_SERVER) return t(OTHER_SERVER_TEXT);
  if (status === 409) return t(NOT_SET_UP);
  if (code === 'cross_origin') return t(WRONG_ADDRESS);
  // 403 here comes only from POST /v2/pair (device_limit); the app reports every other refusal after pairing as 463 (9.1.14).
  if (status === 403) return t(DEVICE_LIMIT);
  if (status === 463) return t(REFUSED_AFTER_PAIR);
  if (status === 429) return t('Zu viele Versuche. Bitte eine Minute warten.');
  if (status === 503) return t('Der Server ist gerade ausgelastet oder nach einem Neustart noch gesperrt. Bitte in ein paar Sekunden noch einmal versuchen; hilft das nicht, melde dich einmal mit einem Zugangsschlüssel an.');
  if (status === 495) return ts(CERT_UNKNOWN);
  if (status === 496) return ts(PIN_WRONG);
  if (status === 599) return t('Server nicht erreichbar. Adresse prüfen (zum Beispiel https://dein-name.ipv64.de, bei älteren Einrichtungen mit :8443) und das Netz.');
  // 9.1.19 (owner): a code from another server (another tab, an old bookmark) looks the same here; say so.
  return `${t('Koppelcode nicht gültig oder abgelaufen.')} ${t('Ein Koppelcode gilt nur auf dem Server, der ihn erzeugt hat: Prüfe, dass oben in der Adresszeile dieselbe Adresse steht wie in der App.')}`;
}

/**
 * 9.1.12: a warning on the sign-in page when it was opened over another address than the server's public one (seen on
 * the Pi: opened over its IP, every sign-in and pairing failed with 403 cross_origin and looked like a device limit).
 */
export function WrongAddress() {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (nativeBridge()) return;
    void healthOnce().then((h) => {
      const u = publicUrlOf(h);
      try {
        if (u && new URL(u).host.toLowerCase() !== location.host.toLowerCase()) setUrl(u);
      } catch {
        /* a port beyond 65535: no warning */
      }
    });
  }, []);
  if (!url) return null;
  return <p class="err" role="alert" data-wrong-address>{t('Diese Seite ist über eine andere Adresse geöffnet als die deines Servers. Anmelden und Koppeln gehen nur über:')} <a href={url}>{url}</a></p>;
}

/** Text for a refused try: how long to wait, how many tries are left. */
export function waitText(x: ApiError): string {
  if (x.code === 'cross_origin') return t(WRONG_ADDRESS);
  if (x.code === 'busy') return t('Der Server ist gerade ausgelastet. Bitte in ein paar Sekunden noch einmal versuchen.');
  const b = x.body;
  const secs = typeof b.retryAfter === 'number' ? b.retryAfter : 0;
  if (x.status === 429 || secs > 0) {
    const m = Math.max(1, Math.ceil(secs / 60));
    return m === 1 ? t('Zu viele falsche Versuche. Bitte warte {m} Minute.', { m }) : t('Zu viele falsche Versuche. Bitte warte {m} Minuten.', { m });
  }
  const left = typeof b.attemptsLeft === 'number' ? b.attemptsLeft : null;
  if (left === null) return t('Zugangsschlüssel nicht gültig.');
  return left === 1 ? t('Zugangsschlüssel nicht gültig. Noch {left} Versuch, danach musst du warten.', { left }) : t('Zugangsschlüssel nicht gültig. Noch {left} Versuche, danach musst du warten.', { left });
}

/** 9.0.0 (counter-check 14): what to do after a refused key or code. */
export const KEY_NEXT = 'Prüfe, ob du den Schlüssel vollständig eingefügt hast, oder lies ihn unter „Weitere Möglichkeiten“ aus deiner Schlüsseldatei ein.';
export const KEY_NEXT_APP = 'Prüfe, ob er vollständig ist, oder verbinde das Handy einfacher über den QR-Code am PC.';
export const CODE_NEXT = 'Nimm den aktuellen Code aus der App (er wechselt alle 30 Sekunden) oder einen Notfall-Code.';

/** Was the key itself refused (not a wait after too many tries, not a busy server)? */
export function keyRefused(x: ApiError): boolean {
  if (x.code === 'busy' || x.status === 429) return false;
  const secs = typeof x.body.retryAfter === 'number' ? x.body.retryAfter : 0;
  return secs <= 0;
}

export const EMERGENCY_ERRORS: Record<string, string> = {
  server_locked: 'Der Server ist nach einem Neustart gesperrt. Ein Notfallcode wirkt nur, solange der Server offen ist. Wer ihn neu gestartet hat, muss ihn mit einem Zugangsschlüssel öffnen.',
  emergency_off: 'Der Betreiber hat den Notfallzugang abgeschaltet.',
  emergency_waiting: 'Es wartet schon ein Notfallschlüssel. Bitte warte, bis er aktiv ist.',
  code_used: 'Dieser Code wurde schon benutzt.',
  code_unknown: 'Diesen Code kennt der Server nicht, oder er ist abgelaufen (24 Stunden). Bitte genau abschreiben oder am Server einen neuen erzeugen.',
  code_vendor: 'Notfallcodes des Herstellers gelten seit Version 7.0 nicht mehr. Erzeuge den Code direkt am Server (Befehl „emergency-code“).',
  code_format: 'Der Code ist nicht gültig. Bitte genau abschreiben.',
};

/**
 * 7.4.4: copy button for a key, code or address on screen. Copies only on the click (works on plain http too) and
 * keeps nothing; `what` names the item for screen readers. The result is announced in a live region.
 */
// Security review 7.4.4: a copied key stays in the clipboard (and in the clipboard history, Windows+V); `secret` says so.
export function CopyButton({ text, what, secret }: { text: string; what?: string; secret?: boolean }) {
  const [state, setState] = useState<'' | 'ok' | 'fail'>('');
  useEffect(() => setState(''), [text]);
  return (
    <>
      <button type="button" aria-label={what ? t('{what} kopieren', { what }) : undefined} onClick={() => void copyText(text).then((ok) => setState(ok ? 'ok' : 'fail'))}>{state === 'ok' ? t('Kopiert') : t('Kopieren')}</button>
      <span class="sr-only" role="status">{state === 'ok' ? t('Kopiert.') : state === 'fail' ? t('Kopieren ging nicht. Bitte von Hand abschreiben.') : ''}</span>
      {state === 'fail' && <span class="tiny err" aria-hidden="true"> {t('Kopieren ging nicht. Bitte von Hand abschreiben.')}</span>}
      {state === 'ok' && secret && <span class="tiny muted"> {ts('Nach dem Einfügen die Zwischenablage leeren: Der Schlüssel bleibt sonst dort und im Verlauf (Windows+V).')}</span>}
    </>
  );
}

const TIMEOUT = Symbol('timeout');
/** Resolves with the promise's value, or with TIMEOUT after `ms` (the promise itself goes on). */
function within<T>(p: Promise<T>, ms: number): Promise<T | typeof TIMEOUT> {
  return Promise.race([p, new Promise<typeof TIMEOUT>((r) => window.setTimeout(() => r(TIMEOUT), ms))]);
}

/** Web only: for an owner who lost every key. Says how to make an emergency code on the server and takes it. */
export function LostKey({ readyAt }: { readyAt: number | null }) {
  const [code, setCode] = useState('');
  const [err, setErr] = useState('');
  // 7.4.2 (counter-check): one request at a time.
  const [busy, setBusy] = useState(false);
  const [made, setMade] = useState<{ token: string; readyAt: number } | null>(null);
  const when = (t: number): string => fmtDate(t); // 7.4.4: language of the person
  const submit = async (e: Event): Promise<void> => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setErr('');
    try {
      const r = await api<{ token: string; readyAt: number }>('POST', '/v2/emergency', { code: code.trim() });
      setCode('');
      setMade(r);
    } catch (x) {
      if (x instanceof ApiError) setErr(x.status === 429 ? waitText(x) : t(EMERGENCY_ERRORS[x.code] ?? 'Der Code wurde nicht angenommen.'));
      else setErr(t('Server nicht erreichbar.'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div class="lost">
      <p class="tiny">{ts('Hast du einen Reserveschlüssel, gib ihn im Feld „Zugangsschlüssel“ ein. Sonst erzeuge direkt am Server einen Notfallcode: in der Konsole des Servers mit dem Befehl')} <code>emergency-code</code> {ts('(siehe Anleitung, „Alle Schlüssel verloren“). Der Code gilt 24 Stunden und nur einmal.')}</p>
      {readyAt && readyAt > Date.now() && <p class="tiny err">{ts('Ein Notfallschlüssel wurde beantragt und gilt ab {d}. Warst du das nicht, melde dich mit einem normalen Schlüssel an und brich ihn über den Hinweis oben im Fenster ab.', { d: when(readyAt) })}</p>}
      {made ? (
        <div class="card">
          <p><strong>{ts('Notfall-Reserveschlüssel (wird nur jetzt angezeigt):')}</strong></p>
          <code class="secret">{made.token}</code>
          {/* 7.4.4: copy button next to saving as a file */}
          <CopyButton text={made.token} what={t('Notfall-Reserveschlüssel')} secret />
          <SaveFileButton kind="reserve" label={t('Notfall-Zugang')} secret={made.token} />
          <p class="tiny">{ts('Schreibe ihn auf. Er funktioniert erst ab')} <strong>{when(made.readyAt)}</strong>{ts(', damit der Besitzer Zeit hat, einen Missbrauch zu stoppen. Danach melde dich hier damit an.')}</p>
          <button type="button" onClick={() => setMade(null)}>{t('Aufgeschrieben')}</button>
        </div>
      ) : (
        <form onSubmit={(e) => { e.preventDefault(); if (code.trim()) void submit(e); }}>
          <label for="emc">{t('Notfallcode')}</label>
          <input id="emc" type="text" autocomplete="off" autocapitalize="characters" spellcheck={false} value={code} onInput={(e) => setCode(e.currentTarget.value)} />
          {err && <p class="err" role="alert">{err}</p>}
          <button type="submit" disabled={busy || !code.trim()}>{busy ? t('Fordere an …') : t('Notfallschlüssel anfordern')}</button>
        </form>
      )}
    </div>
  );
}

/**
 * First start of a new server: the owner types the setup code from the installer, gets the access key once,
 * writes it down or saves it as a file on this computer, and then signs in with it. The key is kept nowhere else.
 */
export function FirstSetup({ onDone }: { onDone(restored: boolean): void }) {
  const [code, setCode] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [key, setKey] = useState('');
  const [restoring, setRestoring] = useState(false);
  const [backup, setBackup] = useState<File | null>(null);
  const [oldKey, setOldKey] = useState('');
  const pickKeyFile = (e: Event & { currentTarget: HTMLInputElement }): void => {
    const f = e.currentTarget.files?.[0];
    e.currentTarget.value = '';
    if (!f || f.size > 20_000) return setErr(t('Diese Datei ist kein Schlüssel.'));
    void f.text().then((s) => {
      const k = parseKeyFile(s);
      if (k) { setOldKey(k); setErr(''); } else setErr(t('In der Datei steht kein Schlüssel.'));
    });
  };
  /** The backup goes to the server as it is; code and key travel in headers, never in the address. */
  const restore = async (e: Event): Promise<void> => {
    e.preventDefault();
    // 7.4.4: the button stays enabled and names what is missing instead of staying grey without a reason.
    if (!code.trim()) return setErr(t('Bitte oben den Einrichtungscode eingeben.'));
    if (!backup) return setErr(t('Bitte die Sicherungsdatei wählen.'));
    if (!oldKey.trim()) return setErr(t('Bitte den bisherigen Zugangsschlüssel eingeben oder die Schlüsseldatei wählen.'));
    setErr('');
    setBusy(true);
    try {
      const res = await fetch('/v2/setup/restore', { method: 'POST', headers: { 'content-type': 'application/octet-stream', 'x-setup-code': code.trim(), 'x-restore-key': oldKey.trim() }, body: backup });
      if (res.status === 201) {
        setCode('');
        setOldKey('');
        return onDone(true);
      }
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      const texts: Record<string, string> = {
        invalid_code: 'Der Einrichtungscode stimmt nicht. Er steht am Ende der Installation (oder im Protokoll des Servers).',
        wrong_key: 'Dieser Schlüssel öffnet die Sicherung nicht. Nimm einen Zugangsschlüssel, der auf dem alten Server galt.',
        too_many_attempts: 'Zu viele falsche Versuche. Bitte eine Minute warten.',
        busy: 'Der Server ist gerade ausgelastet. Bitte in ein paar Sekunden noch einmal versuchen.',
        already_set_up: 'Dieser Server ist schon eingerichtet. Eine Sicherung kann nur ein neuer Server übernehmen.',
        too_large: 'Die Sicherung ist zu groß für diesen Server.',
        backup_damaged: 'Die Sicherungsdatei ist beschädigt (Prüfsumme stimmt nicht). Nimm eine andere Sicherung.',
        backup_truncated: 'Die Sicherungsdatei ist unvollständig. Nimm eine andere Sicherung.',
        backup_no_keys: 'In dieser Datei fehlen die Schlüssel. Das ist keine vollständige Sicherung.',
        backup_format: 'Das ist keine backsAIde-Sicherung (Dateiendung .bsa).',
      };
      setErr(t(texts[body.error ?? ''] ?? 'Die Wiederherstellung ist fehlgeschlagen. Bitte noch einmal versuchen.'));
    } catch {
      setErr(t('Server nicht erreichbar.'));
    } finally {
      setBusy(false);
    }
  };
  const submit = async (e: Event): Promise<void> => {
    e.preventDefault();
    setErr('');
    setBusy(true);
    try {
      setKey((await api<{ token: string }>('POST', '/v2/setup', { code: code.trim() })).token);
      setCode('');
    } catch (x) {
      const st = x instanceof ApiError ? x.status : 599;
      if (st === 409) return setErr(ts('Dieser Server ist schon eingerichtet. Warst du das nicht selbst, hat jemand anderes den Code benutzt: dann den Server neu installieren.'));
      setErr(st === 401 ? t('Der Einrichtungscode stimmt nicht. Er steht am Ende der Installation (oder im Protokoll des Servers).') : st === 429 ? t('Zu viele falsche Versuche. Bitte eine Minute warten.') : t('Server nicht erreichbar.'));
    } finally {
      setBusy(false);
    }
  };
  if (key) {
    return (
      <div class="center">
        <div class="card login">
          <h1>{t('Dein Zugangsschlüssel')}</h1>
          <p>{branded(ts('Mit diesem Schlüssel öffnest du backsAIde. Er ist zugleich der Schlüssel zu deinen verschlüsselten Notizen und wird nur jetzt angezeigt.'))}</p>
          <p><code class="secret">{key}</code></p>
          <p><strong>{ts('Schreib ihn auf oder speichere ihn als Datei.')}</strong> {ts('Geht er verloren, sind deine Notizen nicht wiederherstellbar. Auf dem Server liegt er nicht.')}</p>
          {/* 7.4.4: copy button next to saving as a file */}
          <div><CopyButton text={key} what={t('Zugangsschlüssel')} secret /></div>
          <SaveFileButton kind="key" label={t('Erstes Gerät')} secret={key} />
          <button class="primary" type="button" onClick={() => { setKey(''); onDone(false); }}>{t('Weiter zur Anmeldung')}</button>
        </div>
      </div>
    );
  }
  return (
    <div class="center">
      <form class="card login" onSubmit={(e) => void submit(e)}>
        <LogoCard small onHome={() => window.scrollTo(0, 0)} />
        <h1>{branded(t('backsAIde einrichten'))}</h1>
        <p>{ts('Dieser Server ist neu. Gib den Einrichtungscode ein, den dir die Installation am Ende angezeigt hat.')}</p>
        <label for="setupcode">{t('Einrichtungscode')}</label>
        <input id="setupcode" type="text" autocomplete="off" autocapitalize="characters" spellcheck={false} placeholder="XXXX-XXXX-XXXX …" maxLength={20} value={code} onInput={(e) => setCode(e.currentTarget.value)} required />
        {err && <p class="err" role="alert">{err}</p>}
        {!restoring && (
          <>
            <button class="primary" type="submit" disabled={busy}>{t('Einrichten')}</button>
            <p class="tiny muted">{ts('Danach bekommst du deinen Zugangsschlüssel. Er geht nur an diesen Browser und wird auf dem Server nicht gespeichert.')}</p>
            <button type="button" class="link" onClick={() => { setErr(''); setRestoring(true); }}>{t('Stattdessen aus einer Sicherung wiederherstellen')}</button>
          </>
        )}
        {restoring && (
          <>
            <h3>{t('Aus Sicherung wiederherstellen')}</h3>
            <p class="tiny muted">{t('Der neue Server übernimmt alle Notizen, Anhänge, Skills und Schlüssel aus der Sicherung. Danach meldest du dich mit deinem bisherigen Zugangsschlüssel an.')}</p>
            <label for="backupfile">{t('Sicherungsdatei (.bsa)')}</label>
            <input id="backupfile" type="file" accept=".bsa,application/octet-stream" onChange={(e) => setBackup(e.currentTarget.files?.[0] ?? null)} />
            <label for="oldkey">{t('Bisheriger Zugangsschlüssel')}</label>
            <input id="oldkey" type="password" autocomplete="off" spellcheck={false} data-1p-ignore data-lpignore="true" value={oldKey} onInput={(e) => setOldKey(e.currentTarget.value)} />
            <div><button type="button" onClick={() => document.getElementById('restorekeyfile')?.click()}>{t('Schlüsseldatei wählen')}</button></div>
            <input id="restorekeyfile" type="file" accept=".txt,text/plain" hidden onChange={pickKeyFile} />
            <button class="primary" type="button" disabled={busy} onClick={(e) => void restore(e)}>{busy ? t('Sicherung wird geprüft und übernommen …') : t('Wiederherstellen')}</button>
            <button type="button" class="link" disabled={busy} onClick={() => { setErr(''); setRestoring(false); }}>{t('Zurück zur neuen Einrichtung')}</button>
          </>
        )}
      </form>
    </div>
  );
}

/** 7.2: the first page in the browser: the logo, what to have at hand, then "Weiter" (Enter works at once). */
export function Welcome({ onNext, apply = false, probe = false }: { onNext(): void; apply?: boolean; probe?: boolean }) {
  const next = useRef<HTMLButtonElement>(null);
  useEffect(() => next.current?.focus(), []);
  return (
    <div class="center">
      <section class="card login welcome-page" aria-labelledby="welcome-title">
        <LogoCard onHome={() => next.current?.focus()} />
        <h1 id="welcome-title" class="sr-only">backsAIde</h1>
        <p class="muted">{t('Deine Notizen, überall auf demselben Stand.')}</p>
        <p class="welcome-text">{t('Halte deinen Zugangsschlüssel und deine Authenticator-App bereit.')}</p>
        <button ref={next} class="primary welcome-next" type="button" onClick={onNext}>{t('Weiter')}</button>
        {/* 7.5: only when an admin switched on applications to join. */}
        {apply && <p class="tiny welcome-apply"><a href="/bewerben">{probe ? t('Noch kein Zugang? Einladung anfordern') : t('Noch kein Konto? Hier bewerben')}</a></p>}
      </section>
    </div>
  );
}

export function Login({ onDone, notice }: { onDone: () => Promise<void>; notice?: string | undefined }) {
  const [token, setToken] = useState('');
  const [server, setServer] = useState('');
  const [more, setMore] = useState(false); // dialog with the other ways to sign in
  const [code, setCode] = useState('');
  const [codeErr, setCodeErr] = useState('');
  const [err, setErr] = useState('');
  // 9.0.0 (counter-check 13, 14): the request for the code is a calm hint, not an error; an error names the field it is
  // about (aria-invalid) and says what to do next.
  const [info, setInfo] = useState('');
  const [errField, setErrField] = useState<'token' | 'totp' | null>(null);
  const [needCode, setNeedCode] = useState(false); // the server asks for a code from the authenticator app
  /** 9.1.14 (app): a pairing went through and its new key waits in the app for a code of the authenticator app. */
  const [pairWait, setPairWait] = useState(false);
  // 8.3.1: whenever the code is asked for (first time or after a wrong one), the cursor goes into its field.
  const totpField = useRef<HTMLInputElement>(null);
  const [askCode, setAskCode] = useState(0);
  const focusCode = (): void => setAskCode((n) => n + 1);
  useEffect(() => {
    if (askCode === 0) return;
    const f = totpField.current;
    if (!f) return;
    f.focus();
    f.select();
  }, [askCode]);
  // 7.4.2 (UI review): one sign-in at a time (a double click would use a one-time code twice).
  const [busy, setBusy] = useState(false);
  const [pairBusy, setPairBusy] = useState(false);
  const [totp, setTotp] = useState('');
  const [who, setWho] = useState('');
  const [lostReadyAt, setLostReadyAt] = useState<number | null>(null);
  /** A new server waits for its setup code (shown by the installer) before anyone can sign in. */
  const [setup, setSetup] = useState(false);
  const [hint, setHint] = useState('');
  const isNative = nativeBridge() !== undefined;
  const [welcome, setWelcome] = useState(true);
  /** 7.5: the server takes applications to join (switched on by an admin). */
  const [applyOpen, setApplyOpen] = useState(false);
  /** 9.1.16: on a probe server an accepted application becomes an invitation. */
  const [applyProbe, setApplyProbe] = useState(false);
  /** The logo was clicked: back to the welcome page, also from a notice or hint. */
  const [home, setHome] = useState(false);
  /** The app has changes the server does not have yet, and the sign-in would delete them (6.4, review 6.3b L2). */
  const [unsent, setUnsent] = useState<'login' | 'pair' | null>(null);
  useEffect(() => {
    if (!isNative) {
      void api<{ operator: Operator | null; emergencyReadyAt?: number | null; setup?: boolean }>('GET', '/v2/operator').then((r) => {
        setWho(r.operator?.name ?? '');
        setLostReadyAt(r.emergencyReadyAt ?? null);
        setSetup(r.setup === true);
      }).catch(() => undefined);
      void api<{ available: boolean; probe?: boolean }>('GET', '/v3/apply').then((r) => { setApplyOpen(r.available === true); setApplyProbe(r.probe === true); }).catch(() => undefined);
    }
  }, [isNative]);
  // 9.1.15: the app knows the server it was downloaded from; it only fills in an empty field (a QR link wins).
  useEffect(() => {
    if (!isNative) return;
    void nativeBridge()?.apkServer().then((v) => {
      if (!v) return;
      setServer((s) => s || v);
      setFromApk(v);
    }).catch(() => undefined);
  }, [isNative]);
  const [fromApk, setFromApk] = useState('');
  /** 9.1.16: the application page of the server in the field (https only; the same shape the app takes from its file). */
  const srvTrim = server.trim().replace(/\/+$/, '');
  const applyUrl = /^https:\/\/[A-Za-z0-9.\-[\]:]{1,250}$/.test(srvTrim) ? `${srvTrim}/bewerben` : '';
  // The app was opened from the QR code of a PC: fill in server and code, the owner confirms with one tap.
  // Never automatic, so a foreign web page cannot connect the app to a foreign server.
  const [linked, setLinked] = useState(false);
  const [linkPin, setLinkPin] = useState('');
  useEffect(() => {
    const take = async (): Promise<void> => {
      const raw = await nativeBridge()?.pendingPair();
      if (!raw) return;
      try {
        const v = JSON.parse(raw) as { server?: string; code?: string; pin?: string };
        if (typeof v.server === 'string' && typeof v.code === 'string') {
          setServer(v.server);
          setCode(v.code);
          setLinkPin(typeof v.pin === 'string' && /^[A-Za-z0-9_-]{43}$/.test(v.pin) ? v.pin : '');
          setMore(true);
          setLinked(true);
        }
      } catch {
        /* not a link of ours */
      }
    };
    void take();
    window.__bsaLinked = () => void take();
    return () => { window.__bsaLinked = undefined; };
  }, []);
  /** Sign in with a short pairing code (from the dialog). */
  const submitCode = async (e: Event | null, discard = false): Promise<void> => {
    e?.preventDefault();
    if (pairBusy) return;
    setPairBusy(true);
    try {
      await submitCodeNow(discard);
    } finally {
      setPairBusy(false);
    }
  };
  const submitCodeNow = async (discard: boolean): Promise<void> => {
    setCodeErr('');
    const c = code.trim();
    if (isNative) {
      if (!server.trim()) return setCodeErr(t('Bitte zuerst oben die Serveradresse eintragen.'));
      const status = pairWait ? await nativePairCode(totp.trim(), discard) : await nativePair(server, c, discard);
      if (status === UNSENT) return setUnsent('pair');
      if (status === 200 || status === 402) {
        setCode('');
        setTotp('');
        setPairWait(false);
        await onDone();
      } else if (status === 460) {
        // 9.1.14: the code is spent and the new key waits in the app for a code of the authenticator app.
        setPairWait(true);
        setMore(false);
        setCodeErr('');
        setInfo(t('Gekoppelt. Dieses Gerät ist neu: Gib noch den Code aus deiner Authenticator-App ein (oder einen Notfall-Code).'));
        focusCode();
      } else if (pairWait && status === 461) {
        setCodeErr(`${t('Der Code stimmt nicht.')} ${t(CODE_NEXT)}`);
        focusCode();
      } else if (pairWait && status === 401) {
        // The waiting key is gone (the app was closed in between): only a new pairing code helps.
        setPairWait(false);
        setInfo('');
        setCodeErr(t(PAIR_WAIT_GONE));
      } else {
        if (pairWait && status !== 429 && status !== 599 && status !== 503) setPairWait(false);
        setCodeErr(pairError(status));
      }
      return;
    }
    try {
      const r = await api<{ token: string }>('POST', '/v2/pair', { code: c, label: `Browser ${fmtDate(new Date(), { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}` });
      setCode('');
      try {
        await api('POST', '/v2/session', { token: r.token });
      } catch (x) {
        // 9.1.12: a code an admin made for this person does not get the new key past the second factor. The code is
        // spent by now, so the new key waits in the key field (this page only, never stored) for the authenticator code.
        if (!(x instanceof ApiError && x.code === 'totp_required')) throw x;
        setToken(r.token);
        setMore(false);
        setNeedCode(true);
        focusCode();
        setInfo(t('Gib den Code aus deiner Authenticator-App ein (oder einen Notfall-Code).'));
        return;
      }
      await onDone();
    } catch (x) {
      setCodeErr(pairError(x instanceof ApiError ? x.status : 599, x instanceof ApiError ? x.code : ''));
    }
  };
  const submit = async (e: Event | null, discard = false): Promise<void> => {
    e?.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      // Counter-check 7.4.2: a reply that never comes must not keep the button locked (the app bridge has no timeout).
      if ((await within(submitNow(discard), 20_000)) === TIMEOUT) setErr(t('Der Server antwortet gerade nicht. Bitte noch einmal versuchen.'));
    } finally {
      setBusy(false);
    }
  };
  const submitNow = async (discard: boolean): Promise<void> => {
    setErr('');
    setErrField(null);
    if (isNative) {
      if (!server.trim()) return setErr(t('Bitte zuerst oben die Serveradresse eintragen.'));
      const status = await nativeLogin(server, token, needCode ? totp.trim() : '', discard);
      if (status === UNSENT) return setUnsent('login');
      if (status === 200 || status === 402) {
        setToken('');
        setTotp('');
        setInfo('');
        await onDone();
      } else if (status === 460) {
        setNeedCode(true);
        focusCode();
        setInfo(t('Dieses Gerät ist neu. Gib den Code aus deiner Authenticator-App ein (oder einen Notfall-Code).'));
      } else if (status === 461) {
        setErr(`${t('Der Code stimmt nicht.')} ${t(CODE_NEXT)}`);
        setErrField('totp');
        focusCode();
      }
      else if (status === 409) setErr(t(NOT_SET_UP));
      else if (status === 463) setErr(t(REFUSED_AFTER_PAIR));
      else if (status === OTHER_SERVER || status === 495 || status === 496 || status === 599 || status === 429 || status === 403) setErr(status === OTHER_SERVER ? t(OTHER_SERVER_TEXT) : status === 495 ? ts(CERT_UNKNOWN) : status === 496 ? ts(PIN_WRONG) : status === 599 ? t('Server nicht erreichbar. Adresse prüfen (zum Beispiel https://dein-name.ipv64.de, bei älteren Einrichtungen mit :8443) und das WLAN.') : status === 429 ? t('Zu viele Versuche. Bitte eine Minute warten.') : t('Das ist ein Reserveschlüssel. Er funktioniert nur im Browser, nicht in der App.'));
      else {
        setErr(`${t('Zugangsschlüssel nicht gültig.')} ${t(KEY_NEXT_APP)}`);
        setErrField('token');
      }
      return;
    }
    try {
      await api('POST', '/v2/session', { token: token.trim(), ...(needCode ? { code: totp.trim() } : {}) });
      setToken('');
      setTotp('');
      setInfo('');
      await onDone();
    } catch (x) {
      if (x instanceof ApiError && x.code === 'totp_required') {
        setNeedCode(true);
        focusCode();
        setInfo(t('Gib den Code aus deiner Authenticator-App ein (oder einen Notfall-Code).'));
      } else if (x instanceof ApiError && x.code === 'totp_invalid') {
        setErr(`${t('Der Code stimmt nicht.')} ${t(CODE_NEXT)}`);
        setErrField('totp');
        focusCode();
      } else if (x instanceof ApiError) {
        const text = waitText(x);
        // A refused key (not a wait): the field is marked and the next step named.
        if (keyRefused(x)) {
          setErr(`${text} ${t(KEY_NEXT)}`);
          setErrField('token');
        } else setErr(text);
      } else setErr(t('Server nicht erreichbar.'));
    }
  };
  const pickFile = (e: Event & { currentTarget: HTMLInputElement }): void => {
    const f = e.currentTarget.files?.[0];
    e.currentTarget.value = '';
    if (!f || f.size > 20_000) return setErr(t('Diese Datei ist kein Schlüssel.'));
    void f.text().then((s) => {
      const k = parseKeyFile(s);
      if (k) { setToken(k); setErr(''); setMore(false); } else setErr(t('In der Datei steht kein Schlüssel.'));
    });
  };
  const dialog = useRef<HTMLDivElement>(null);
  // 7.4.4: closing the dialog puts the focus back on "Weitere Möglichkeiten" (not on the page body).
  const moreBtn = useRef<HTMLButtonElement>(null);
  const wasMore = useRef(false);
  useEffect(() => {
    if (wasMore.current && !more) moreBtn.current?.focus();
    wasMore.current = more;
  }, [more]);
  useMovable(dialog, 'login-more', more);
  useEffect(() => {
    if (!more) return;
    const box = dialog.current;
    box?.querySelector<HTMLElement>('input:not([hidden]), button')?.focus();
    const keys = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') return setMore(false);
      if (e.key !== 'Tab' || !box) return;
      const f = [...box.querySelectorAll<HTMLElement>('button, input:not([type=hidden]):not([hidden]), summary, a[href]')].filter((x) => x.offsetParent !== null);
      const first = f[0];
      const last = f[f.length - 1];
      if (!first || !last) return;
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      else if (!box.contains(document.activeElement)) { e.preventDefault(); first.focus(); }
    };
    window.addEventListener('keydown', keys);
    return () => window.removeEventListener('keydown', keys);
  }, [more]);
  if (setup) return <FirstSetup onDone={(restored) => { setSetup(false); setHint(restored ? ts('Die Sicherung ist übernommen. Melde dich jetzt mit deinem bisherigen Zugangsschlüssel an. Prüfe danach unter Menü, Schlüssel die Geräte: Die Sicherung bringt alle Schlüssel von damals zurück, auch solche, die du später gesperrt hast.') : t('Melde dich jetzt mit deinem neuen Zugangsschlüssel an. So prüfst du gleich, dass du ihn hast.')); }} />;
  // 7.2: a calm welcome page first (browser only; the app keeps its key). A notice (signed out) or a hint goes
  // straight to the form, the person is already in the middle of signing in. This is presentation, not protection.
  if (welcome && !isNative && (home || (!notice && !hint))) return <Welcome apply={applyOpen} probe={applyProbe} onNext={() => { setWelcome(false); setHome(false); }} />;
  const keyFields = (
    <>
      <label for="tok">{t('Zugangsschlüssel')}</label>
      {/* 7.4.2: the browser is not asked to keep the access key (backend rule: no secrets kept in the browser); the
          same as in the settings. A browser may still offer it on its own; the key file or the app are the way to keep it. */}
      <input id="tok" type="password" autocomplete="off" spellcheck={false} data-1p-ignore data-lpignore="true" autoFocus={!isNative} value={token} onInput={(e) => setToken(e.currentTarget.value)} required
        aria-invalid={errField === 'token' ? true : undefined} aria-describedby={errField === 'token' ? 'login-err' : undefined} />
      {needCode && (
        <>
          <label for="totp">{t('Code aus der Authenticator-App')}</label>
          <input ref={totpField} id="totp" type="text" inputMode="text" autocapitalize="characters" autocomplete="one-time-code" spellcheck={false} maxlength={20} value={totp} onInput={(e) => setTotp(e.currentTarget.value)} required
            aria-invalid={errField === 'totp' ? true : undefined} aria-describedby={errField === 'totp' ? 'login-err' : info ? 'login-info' : undefined} />
        </>
      )}
      {info && !err && <p class="info" id="login-info" role="status">{info}</p>}
      {err && <p class="err" id="login-err" role="alert">{err}</p>}
    </>
  );
  const pairNote = <p class="info">{branded(t('backsAIde zeigt eine stille Benachrichtigung, solange Notizen im Hintergrund abgeglichen werden.'))}</p>;
  return (
    <div class="center">
      {isNative ? (
        // 9.0.0 (app audit P2.3): in the app pairing with the PC comes first (scanning the QR code is the usual way);
        // the access key is the second way, folded away. One main button on the screen.
        <div class="card login login-app">
          <LogoCard onHome={() => { setErr(''); setHint(''); }} />
          <h1 class="sr-only">backsAIde</h1>
          <p class="muted login-lead">{t('Deine Notizen, überall auf demselben Stand.')}</p>
          {notice && <p class="err" role="alert">{notice}</p>}
          {hint && <p class="ok" role="status">{hint}</p>}
          {pairWait ? (
            <form class="login-pair" onSubmit={(e) => void submitCode(e)} data-pair-wait>
              <h2>{t('Noch ein Schritt')}</h2>
              {info && <p class="info" role="status">{info}</p>}
              <label for="pair-totp">{t('Code aus der Authenticator-App')}</label>
              <input ref={totpField} id="pair-totp" type="text" inputMode="text" autocapitalize="characters" autocomplete="one-time-code" spellcheck={false} maxlength={20} value={totp} onInput={(e) => setTotp(e.currentTarget.value)} required
                aria-invalid={codeErr ? true : undefined} />
              {codeErr && <p class="err" role="alert">{codeErr}</p>}
              <button class="primary wide" type="submit" disabled={pairBusy}>{pairBusy ? t('Melde an …') : t('Bestätigen')}</button>
              <button type="button" class="link" onClick={() => { setPairWait(false); setInfo(''); setCodeErr(''); setTotp(''); }}>{t('Abbrechen')}</button>
            </form>
          ) : (
          <form class="login-pair" onSubmit={(e) => void submitCode(e)}>
            <h2>{t('Mit dem PC verbinden')}</h2>
            <p class="muted">{t('Am PC: Menü › Schlüssel › „Neues Gerät verbinden“. Scanne den QR-Code mit der Kamera des Handys, dann öffnet sich diese App. Oder gib hier Adresse und Koppelcode ein.')}</p>
            <label for="srv">{t('Serveradresse')}</label>
            {fromApk && server === fromApk && <p class={server.startsWith('https://') ? 'info' : 'err'} data-apk-server>{t(APK_SERVER_NOTE)}</p>}
            <input id="srv" type="text" inputMode="url" autocapitalize="none" spellcheck={false} autocomplete="url" placeholder={t('https://dein-name.example.org')} value={server} onInput={(e) => setServer(e.currentTarget.value)} required />
            <label for="pcode-main">{t('Koppelcode (z. B. ABCD-EFGH)')}</label>
            <input id="pcode-main" type="text" autocomplete="off" autocapitalize="characters" spellcheck={false} value={code} onInput={(e) => setCode(e.currentTarget.value)} required aria-invalid={codeErr ? true : undefined} />
            {codeErr && !more && <p class="err" role="alert">{codeErr}</p>}
            {pairNote}
            <button class="primary wide" type="submit" disabled={pairBusy}>{pairBusy ? t('Melde an …') : t('Koppeln')}</button>
          </form>
          )}
          {/* 9.1.16 (owner): no access yet: ask the server in the address for an invitation. Its own page opens in the
              phone's browser (the form, the consent and the private status link stay the server's); once accepted, the
              invitation page brings address and code back into this app with one tap. */}
          {!pairWait && applyUrl && (
            <p class="login-apply" data-app-apply>
              <a class="btn wide" href={applyUrl} target="_blank" rel="noopener">{t('Noch kein Zugang? Einladung anfordern')}</a>
              <span class="tiny muted">{t('Öffnet die Anfrage-Seite dieses Servers im Browser. Nimmt der Betreiber an, richtest du dort deinen Zugang ein und kommst mit einem Tipp in die App zurück.')}</span>
            </p>
          )}
          <details class="login-key" open={err !== '' || needCode}>
            <summary>{t('Mit Zugangsschlüssel anmelden')}</summary>
            <form onSubmit={(e) => void submit(e)}>
              {keyFields}
              <button type="submit" disabled={busy}>{busy ? t('Öffne …') : t('Öffnen')}</button>
            </form>
          </details>
          <p class="tiny muted login-lead">{t('Der Schlüssel wird verschlüsselt auf dem Handy gespeichert.')}</p>
        </div>
      ) : (
        <form class="card login" onSubmit={(e) => void submit(e)}>
          <LogoCard onHome={() => { setErr(''); setHint(''); setHome(true); setWelcome(true); }} />
          <h1 class="sr-only">backsAIde</h1>
          <p class="muted login-lead">{t('Deine Notizen, überall auf demselben Stand.')}</p>
          {notice && <p class="err" role="alert">{notice}</p>}
          <WrongAddress />
          {hint && <p class="ok" role="status">{hint}</p>}
          {keyFields}
          <button class="primary wide" type="submit" disabled={busy}>{busy ? t('Öffne …') : t('Öffnen')}</button>
          {/* 9.0.0 (design audit P2.11): one main button; the other ways are a text link. */}
          <button ref={moreBtn} type="button" class="link more-ways" onClick={() => setMore(true)}>{t('Weitere Möglichkeiten')}</button>
          <p class="tiny muted login-lead">{branded(t('backsAIde speichert den Schlüssel nicht im Browser.'))}</p>
          <p class="tiny login-lead"><a href="/download">{t('App laden (Android)')}</a></p>
          <p class="tiny muted login-lead">
            {who ? `${tl('Betreiber: {who}', { who })} · ` : ''}<a href="/legal/impressum">{tl('Impressum')}</a> · <a href="/legal/datenschutz">{tl('Datenschutz')}</a> · <a href="/legal/bedingungen">{tl('Lizenz')}</a> · <a href={sourceUrlFor(APP_VERSION)} target="_blank" rel="noopener noreferrer">{t('Quellcode')}</a>
          </p>
        </form>
      )}
      {more && (
        // 7.4.2 (UI review): close only on a press that starts outside (a text selection ending outside keeps it open).
        <div class="overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) setMore(false); }}>
          <div class="card dialog sizable" ref={dialog} role="dialog" aria-modal="true" aria-label={isNative ? t('Mit Koppelcode anmelden') : t('Weitere Möglichkeiten')}>
            <DialogGrip />
            <h2>{isNative ? t('Mit Koppelcode anmelden') : t('Weitere Möglichkeiten')}</h2>
            {!isNative && (
              <section>
                <h3>{t('Schlüssel aus Datei einlesen')}</h3>
                <p class="tiny muted">{t('Wähle die Textdatei, in der du deinen Zugangsschlüssel gespeichert hast.')}</p>
                <div><button type="button" onClick={() => document.getElementById('keyfile')?.click()}>{t('Datei wählen')}</button></div>
                <input id="keyfile" type="file" accept=".txt,text/plain" hidden onChange={pickFile} />
              </section>
            )}
            <section>
              {!isNative && <h3>{t('Mit Koppelcode anmelden')}</h3>}
              {/* 9.0.0 (app audit P2.4): a neutral hint ("please check"), not green ("all good"). */}
              {linked && <p class={server.startsWith('https://') ? 'info' : 'err'}>{ts('Vom QR-Code übernommen. Verbinde nur, wenn das dein Server ist:')} <strong>{server}</strong>{server.startsWith('https://') ? '' : ` ${ts('(ohne Verschlüsselung, nur im eigenen Heimnetz sinnvoll)')}`}</p>}
              {linked && linkPin && <p class="info">{ts('Heimnetz-Server. Fingerabdruck:')} <strong><code>{linkPin.slice(0, 16).replace(/(.{4})(?=.)/g, '$1 ')} …</code></strong> {ts('Er muss mit dem am PC angezeigten übereinstimmen, sonst nicht verbinden.')}</p>}
              <form onSubmit={(e) => void submitCode(e)} class="lost">
                <label for="pcode">{t('Koppelcode (z. B. ABCD-EFGH)')}</label>
                <input id="pcode" type="text" autocomplete="off" autocapitalize="characters" spellcheck={false} value={code} onInput={(e) => setCode(e.currentTarget.value)} required aria-invalid={codeErr ? true : undefined} />
                {codeErr && <p class="err" role="alert">{codeErr}</p>}
                {isNative && pairNote}
                <button class="primary wide" type="submit" disabled={pairBusy}>{pairBusy ? t('Melde an …') : t('Anmelden')}</button>
              </form>
            </section>
            {!isNative && (
              <section>
                <h3>{t('Schlüssel verloren?')}</h3>
                <details class="more"><summary>{t('Hilfe anzeigen')}</summary><LostKey readyAt={lostReadyAt} /></details>
              </section>
            )}
            <div class="dialog-foot"><button type="button" class="link" onClick={() => setMore(false)}>{t('Schließen')}</button></div>
          </div>
        </div>
      )}
      {unsent && <Confirm danger okText={t('Trotzdem anmelden')} text={t('Auf diesem Gerät liegen noch Änderungen der bisherigen Anmeldung, die der Server noch nicht hat. Meldest du dich als andere Person oder bei einem anderen Server an, werden sie gelöscht. (Als dieselbe Person bleiben sie erhalten.) Trotzdem anmelden?')} onClose={() => setUnsent(null)} onOk={() => { const k = unsent; setUnsent(null); void (k === 'pair' ? submitCode(null, true) : submit(null, true)); }} />}
    </div>
  );
}

/**
 * The page the QR code opens on the phone (`/koppeln#CODE`). Android: open the app with server and code
 * (or load the app first). iPhone and other browsers: sign in right here with the code.
 */
export function PairLanding() {
  const [code] = useState(() => decodeURIComponent(location.hash.slice(1)).replace(/[^A-Za-z0-9]/g, '').slice(0, 20));
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    // The code leaves the address bar and the history at once.
    history.replaceState(null, '', '/koppeln');
  }, []);
  // No fingerprint is handed on from here: this page itself came over a connection the phone could not check.
  // A home network server gives the app its fingerprint in the QR code of the PC (see PairTab).
  const android = /Android/i.test(navigator.userAgent);
  // 9.1.19 (owner): the first sign-in also sends a PC here ("Jetzt im Browser anmelden"); it said "Handy verbinden".
  const phone = android || /iPhone|iPad|Mobile/i.test(navigator.userAgent);
  const fallback = encodeURIComponent(`${location.origin}/download`);
  const intent = `intent://pair?server=${encodeURIComponent(location.origin)}&code=${encodeURIComponent(code)}#Intent;scheme=backsaide;package=de.backsaide.app;S.browser_fallback_url=${fallback};end`;
  const here = async (): Promise<void> => {
    setErr('');
    setBusy(true);
    try {
      const r = await api<{ token: string }>('POST', '/v2/pair', { code, label: `${/iPhone|iPad/i.test(navigator.userAgent) ? 'iPhone' : 'Browser'} ${fmtDate(new Date(), { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}` });
      await api('POST', '/v2/session', { token: r.token });
      location.replace('/');
    } catch (x) {
      setErr(pairError(x instanceof ApiError ? x.status : 599, x instanceof ApiError ? x.code : ''));
    } finally {
      setBusy(false);
    }
  };
  if (!code) return <div class="center"><div class="card login"><h1>{t('Kein Koppelcode')}</h1><p>{t('Dieser Link enthält keinen Code. Erzeuge am PC einen neuen QR-Code (Menü, Schlüssel, Gerät verbinden).')}</p></div></div>;
  return (
    <div class="center">
      <div class="card login">
        <h1>{phone ? t('Handy verbinden') : t('Diesen Browser anmelden')}</h1>
        {android ? (
          <>
            <p>{branded(t('Hast du die backsAIde-App schon? Dann tippe auf „In der App verbinden“. Sonst lädt das Handy die App zuerst; danach scannst du den QR-Code noch einmal.'))}</p>
            <a class="btn primary" href={intent}>{t('In der App verbinden')}</a>
            <a class="btn" href="/download">{t('App laden')}</a>
            <button type="button" class="link" disabled={busy} onClick={() => void here()}>{t('Ohne App hier im Browser anmelden')}</button>
          </>
        ) : (
          <>
            <p>{phone ? t('Dein Handy meldet sich hier im Browser an und bekommt dabei einen eigenen Schlüssel.') : t('Dieser Browser meldet sich mit dem Koppelcode an und bekommt dabei einen eigenen Schlüssel.')}</p>
            <button class="primary" type="button" disabled={busy} onClick={() => void here()}>{busy ? t('Verbinde …') : t('Jetzt verbinden')}</button>
            {phone && <p class="tiny muted">{branded(t('Auf dem iPhone danach „Teilen“ und „Zum Home-Bildschirm“ tippen, dann startet backsAIde wie eine App.'))}</p>}
          </>
        )}
        {err && <p class="err" role="alert">{err}</p>}
      </div>
    </div>
  );
}
