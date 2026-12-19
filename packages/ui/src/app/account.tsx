import type { HelpSlot } from '@backsaide/core';
import { mod } from './modules.js';
import { useCallback, useEffect, useState } from 'preact/hooks';
import { ApiError, api, nativeBridge } from '../api.js';
import { copyText, freshCodeError, Hint, SaveFileButton, Tabs, useConfirm, usePrompt, withFreshCode } from '../common.js';
import { qrSvg } from '../qr.js';
import { lastUsedText } from '../lastused.js';
import { CopyButton, WRONG_ADDRESS, WrongAddress, waitText } from './auth.js';
import { fmtDate, t, ts } from '../i18n.js';
import { branded } from './brand.js';
import { browserOnlyText } from './browser-only.js';
import { VideoButton } from './help-videos.js';
import { kindText, type KeyRow } from './about.js';
import type { KeysTab, MfaState } from './types.js';
import { ClaudeConnectConfirm, ClaudeRules } from './claude.js';
import { healthOnce, publicUrlOf, shareOrigin, useShareOrigin } from '../public-origin.js';

/**
 * 9.1.12: why a pairing code was not made. Until 9.1.11 every failure read "too many codes open"; on the Pi after a
 * restore that hid the real cause.
 */
export function pairCodeError(x: unknown): string {
  if (!(x instanceof ApiError)) return t('Server nicht erreichbar.');
  if (x.code === 'device_limit' && typeof x.body.message === 'string') return x.body.message;
  if (x.code === 'too_many_open_codes') return t('Es sind schon zu viele Koppelcodes offen. Bitte kurz warten.');
  if (x.code === 'cross_origin') return t(WRONG_ADDRESS);
  if (x.status === 401) return t('Deine Anmeldung gilt nicht mehr (etwa nach „Aufgeschrieben“ bei einem neuen Reserveschlüssel). Lade die Seite neu und melde dich wieder an.');
  return t('Der Koppelcode wurde nicht erzeugt (Fehler {s}). Lade die Seite neu und versuche es noch einmal.', { s: x.code || x.status });
}

/** Own page for everything about keys: one tab per kind of key. */
const KEYS_VIDEO: Partial<Record<KeysTab, HelpSlot>> = { devices: 'schluessel-geraete', mfa: 'schluessel-zwei-faktor', reserve: 'schluessel-reserve', claude: 'schluessel-claude' };

export function KeysView(props: { tab: KeysTab; onTab(t: KeysTab): void; mfa: MfaState | null; onMfa(): void; onReserve(): void; say(t: string): void }) {
  // 8.6.0: Claude reaches the server from its cloud, so the connector address is the public one when there is one.
  const origin = useShareOrigin();
  const tabs: { id: KeysTab; label: string }[] = [
    { id: 'devices', label: t('Geräte') },
    { id: 'pair', label: t('Gerät verbinden') },
    { id: 'reserve', label: t('Reserveschlüssel') },
    { id: 'mfa', label: t('Zwei-Faktor') },
    // 8.0.0: only with the Claude module.
    ...(mod('claude') ? [{ id: 'claude' as const, label: 'Claude' }] : []),
  ];
  return (
    <section class="page">
      <h2>{t('Schlüssel')}</h2>
      {/* 7.4.4: named tab list and tab panel, as on the settings page */}
      <Tabs tabs={tabs} value={props.tab} onChange={props.onTab} label={t('Schlüssel')} />
      <div class="sub" role="tabpanel">
        {props.tab === 'devices' && <DevicesTab mfa={props.mfa} say={props.say} />}
        {props.tab === 'pair' && <PairTab say={props.say} mfaOn={props.mfa?.enabled === true} />}
        {props.tab === 'reserve' && (
          <>
            <h3>{t('Reserveschlüssel')}</h3>
            <Hint more={ts('Er zeigt keine Notizen, kann aber Schlüssel sperren und einen Koppelcode für ein neues Gerät erzeugen. Wer ihn besitzt, kann sich damit ein neues Gerät koppeln und so an deine Notizen kommen, behandle ihn also wie ein Passwort. Drucke ihn aus oder schreibe ihn auf und bewahre ihn getrennt vom Handy auf. Nach jeder Benutzung bekommst du einen neuen.')}>{ts('Für den Notfall: Er öffnet deinen Server, wenn du alle Geräte und Schlüssel verloren hast.')}</Hint>
            {/* The reserve key signs in without the second factor: never made in the app (review 6.4b, R64B-4). */}
            <p class="muted" data-own-key-pointer>{t('Einen normalen Zugangsschlüssel zum Aufschreiben erzeugst du im Reiter „Geräte“ unter „Neuen Schlüssel erzeugen“.')}</p>
            {nativeBridge() ? <p class="info" data-reserve-browser-only>{browserOnlyText('Menü › Schlüssel › Reserveschlüssel')}</p> : <ReserveKeyPanel onChanged={props.onReserve} />}
            <EmergencySwitch onChanged={props.onReserve} />
          </>
        )}
        {props.tab === 'mfa' && <MfaPanel mfa={props.mfa} onChanged={props.onMfa} say={props.say} />}
        {props.tab === 'claude' && mod('claude') && (
          <>
            <h3>Claude (Web, Desktop, Android, iPhone)</h3>
            <Hint more={t('Öffne in Claude die Einstellungen, dann „Konnektoren“, dann „Eigenen Konnektor hinzufügen“. Trage diese Adresse ein. Claude öffnet danach eine Seite dieses Servers: Tippe dort auf „Code anzeigen“ und gib den Code unten bei „Anmeldung bestätigen“ ein (oder melde dich dort mit deinem normalen Schlüssel an). Dann erlaube den Zugriff. Der Konnektor gilt dann auch in der Claude-App auf dem Handy. Der Zugang erscheint im Reiter „Geräte“ als „Claude …“ und lässt sich dort jederzeit sperren.')}>{t('Verbinde Claude über die Serveradresse, ohne Datei und ohne Schlüssel einzutippen.')}</Hint>
            <div><code class="secret">{`${origin}/mcp`}</code><CopyButton text={`${origin}/mcp`} what={t('Konnektor-Adresse')} /></div>
            <ClaudeConnectConfirm say={props.say} />
            <ClaudeRules say={props.say} />
          </>
        )}
        {/* 9.2.0: the help video place of the tab (shown only when it has a video; "pair" has its own above). */}
        {KEYS_VIDEO[props.tab] && <VideoButton id={KEYS_VIDEO[props.tab] as HelpSlot} />}
      </div>
    </section>
  );
}


export function DevicesTab({ mfa, say }: { mfa: MfaState | null; say(t: string): void }) {
  const [tokens, setTokens] = useState<KeyRow[]>([]);
  const [current, setCurrent] = useState('');
  const [fresh, setFresh] = useState<string | null>(null);
  const [label, setLabel] = useState('');
  const [forClaude, setForClaude] = useState(false);
  const [freshInfo, setFreshInfo] = useState<{ label: string; claude: boolean }>({ label: '', claude: false });
  const [ask, askEl] = useConfirm();
  const [prompt, promptEl] = usePrompt();
  // 7.4.4: one request at a time (a double click made two keys).
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => void api<{ tokens: KeyRow[]; current: string }>('GET', '/v2/tokens').then((r) => { setTokens(r.tokens); setCurrent(r.current); }), []);
  useEffect(load, [load]);
  return (
    <>
      <h3>{t('Geräte und Zugangsschlüssel')}</h3>
      <Hint>{t('Jedes Gerät und jede Claude-Anbindung hat einen eigenen Schlüssel. Einen verlorenen Schlüssel sperrst du hier. Wer lange nicht benutzt wurde, kann meist weg.')}</Hint>
      {tokens.map((k) => (
        <div class="row" key={k.id}>
          <span>
            {k.label}
            {k.id === current && <small class="muted"> · {t('dieses Gerät')}</small>}
            <small class="muted"> · {kindText(k.kind)} · {lastUsedText(k.lastUsed)}</small>
            {k.finger !== undefined && <small class="muted"> · {t('Displaysperre eingerichtet seit {d}', { d: fmtDate(k.finger, { day: '2-digit', month: '2-digit', year: 'numeric' }) })}</small>}
          </span>
          {k.finger !== undefined && <button aria-label={t('Displaysperre von {n} entfernen', { n: k.label })} onClick={async () => { if (!(await ask({ text: t('Displaysperre von „{n}“ entfernen? Starts am PC brauchen auf diesem Gerät dann wieder den Code.', { n: k.label }), okText: t('Entfernen'), danger: true }))) return; try { await api('DELETE', `/v3/devices/${k.id}/finger`); load(); } catch { say(t('Das ging nicht.')); } }}>{t('Displaysperre entfernen')}</button>}
          {k.id !== current && <button class="danger" aria-label={t('{n} sperren', { n: k.label })} onClick={async () => { if (!(await ask({ text: t('Schlüssel „{n}“ sperren?', { n: k.label }), okText: t('Sperren'), danger: true }))) return; try { await api('DELETE', `/v2/tokens/${k.id}`); load(); } catch { say(t('Sperren nicht möglich.')); } }}>{t('Sperren')}</button>}
        </div>
      ))}
      <h3>{t('Neuen Schlüssel erzeugen')}</h3>
      {/* In the app the page never holds a key (review 6.3b, I1): new keys are made in the browser. */}
      {nativeBridge() ? <p class="muted">{t('Neue Schlüssel erzeugst du im Browser (Menü, Schlüssel). Die App selbst gibt keine Schlüssel heraus.')}</p> : (
        <>
          {/* 9.1.12: the owner on the Pi did not find this and thought a key to write down existed only at setup. */}
          <p class="muted" data-own-key-hint>{t('Zum Beispiel einen eigenen Schlüssel zum Aufschreiben: Damit meldest du dich in jedem Browser an, zusammen mit dem Code aus der Authenticator-App.')}</p>
          <div class="inline-form">
            <input aria-label={t('Bezeichnung des neuen Schlüssels')} name="bezeichnung" autocomplete="off" placeholder={t('Bezeichnung, z. B. Handy')} value={label} onInput={(e) => setLabel(e.currentTarget.value)} />
            <button class="primary" disabled={busy} onClick={async () => { if (busy) return; setBusy(true); let r: { token: string }; try { const made = await withFreshCode(prompt, (code) => api<{ token: string }>('POST', '/v2/tokens', { label, ...(forClaude ? { mcp: true } : {}), ...(code !== undefined ? { code } : {}) })); if (!made) return; r = made; } catch (x) { say(freshCodeError(x) ?? (x instanceof ApiError && x.code === 'device_limit' && typeof x.body.message === 'string' ? x.body.message : t('Schlüssel nicht erzeugt.'))); return; } finally { setBusy(false); } setFresh(r.token); setFreshInfo({ label: label || 'Schlüssel', claude: forClaude }); setLabel(''); setForClaude(false); load(); }}>{busy ? t('Erzeuge …') : t('Erzeugen')}</button>
          </div>
          {mfa?.enabled && <label class="check"><input type="checkbox" checked={forClaude} onChange={(e) => setForClaude(e.currentTarget.checked)} /> {t('Für Claude (gilt ohne Code, nur für die Claude-Anbindung, nicht für Browser und App)')}</label>}
        </>
      )}
      {fresh && <div class="card"><p><strong>{ts('Neuer Schlüssel (wird nur jetzt angezeigt):')}</strong></p><code class="secret">{fresh}</code><div class="actions"><CopyButton text={fresh} what={t('Neuen Schlüssel')} secret /><SaveFileButton kind={freshInfo.claude ? 'claude' : 'key'} label={freshInfo.label} secret={fresh} /><button onClick={() => setFresh(null)}>{t('Notiert, ausblenden')}</button></div></div>}
      {askEl}
      {promptEl}
    </>
  );
}

export type PairFor = 'android' | 'iphone' | 'other' | 'rechner';

export function PairTab({ say, mfaOn = false }: { say(t: string): void; mfaOn?: boolean }) {
  const [pairCode, setPairCode] = useState<{ code: string; until: string; kind: PairFor } | null>(null);
  // 7.4.4: one pairing request at a time (every click used up one of the few open codes).
  const [busy, setBusy] = useState(false);
  const [prompt, promptEl] = usePrompt();
  const make = async (kind: PairFor): Promise<void> => {
    if (busy) return;
    setBusy(true);
    try {
      // 8.2.1: with the second factor on, the server asks for a fresh code (the new device gets past the factor).
      const r = await withFreshCode(prompt, (code) => api<{ code: string; expiresAt: number }>('POST', '/v2/pairings', code !== undefined ? { code } : {}));
      if (r) setPairCode({ code: r.code, until: fmtDate(r.expiresAt, { hour: '2-digit', minute: '2-digit' }), kind });
    } catch (x) {
      say(freshCodeError(x) ?? pairCodeError(x));
    } finally {
      setBusy(false);
    }
  };
  // Home network server: phones often cannot resolve names like backsaide.local, so the QR code uses the server's IP address.
  const [lanIp, setLanIp] = useState('');
  const [pin, setPin] = useState('');
  // 8.5.0: the server's identity, handed to the Rechner-Agent and the app with the pairing so they can check it later.
  const [ausweis, setAusweis] = useState('');
  // 8.6.0: the server's public address; when there is one, every link and QR code uses it (not the address of this PC's browser).
  const [publicUrl, setPublicUrl] = useState<string | null>(null);
  useEffect(() => {
    void healthOnce().then((h) => {
      if (!h) return;
      if (typeof h.ausweis === 'string' && /^[A-Za-z0-9_-]{43}$/.test(h.ausweis)) setAusweis(h.ausweis);
      setPublicUrl(publicUrlOf(h));
      if (typeof h.pin !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(h.pin)) return;
      setPin(h.pin);
      // The PC already uses an IP address the phone can reach too (not 127.x or ::1, which mean "this PC itself").
      if ((/^[\d.]+$|^\[/.test(location.hostname)) && !/^127\.|^\[::1\]$/.test(location.hostname)) return;
      // Only usual home network ranges: a 172.x address is mostly Docker's internal network, which the phone cannot reach.
      const ip = Array.isArray(h.lan) ? h.lan.find((x) => typeof x === 'string' && /^(192\.168|10)(\.\d{1,3}){2,3}$/.test(x) && /^\d{1,3}(\.\d{1,3}){3}$/.test(x)) : undefined;
      if (ip) setLanIp(ip);
    }).catch(() => undefined);
  }, []);
  const shared = shareOrigin(publicUrl, pin !== '', location.origin);
  const origin = lanIp ? `${location.protocol}//${lanIp}${location.port ? `:${location.port}` : ''}` : shared;
  // The code goes after "#": browsers never send that part to the server, so it lands in no log.
  // Home network server and Android: the QR code is the app link itself, with the fingerprint seen by this PC. Code and pin
  // then never pass the phone's browser, where an attacker in the network could swap the certificate behind a clicked-away warning.
  // The plain app link: Android hands it from the camera straight to the app (tested); an intent:// link is refused from outside Chrome.
  const appLink = pairCode && pin ? `backsaide://pair?server=${encodeURIComponent(origin)}&code=${encodeURIComponent(pairCode.code.replace(/[^A-Za-z0-9]/g, ''))}&pin=${pin}${ausweis ? `&ausweis=${ausweis}` : ''}` : '';
  const link = !pairCode ? '' : pairCode.kind === 'android' && appLink ? appLink : `${origin}/koppeln#${pairCode.code}`;
  const qr = pairCode && pairCode.kind !== 'other' && !nativeBridge();
  return (
    <>
      <h3>{t('Neues Gerät verbinden')}</h3>
      <VideoButton id="geraet-verbinden" />
      {pin && !nativeBridge() && (
        <p class="muted">
          {ts('Heimnetz-Server mit eigenem Zertifikat. Fingerabdruck:')} <code>{pin.slice(0, 16).replace(/(.{4})(?=.)/g, '$1 ')} …</code> {ts('(gleich wie bei der Installation, sonst nicht weitermachen).')}{' '}
          <a href="/v2/tls/cert.pem" download="backsAIde-Heimnetz.crt">{t('Zertifikat für diesen PC laden')}</a> {t('(freiwillig, gegen die Browser-Warnung, siehe Anleitung).')}
        </p>
      )}
      <Hint more={ts('Der Code gilt nur kurz (die Uhrzeit steht dabei) und nur einmal. Das neue Gerät bekommt dabei seinen eigenen Schlüssel. Nicht mehr gebrauchte Schlüssel sperrst du im Reiter „Geräte“.')}>{t('Wähle das Gerät. Für ein Handy erscheint ein QR-Code: mit der Handy-Kamera scannen, den Rest erledigt das Handy.')}</Hint>
      {/* Pairing codes hand out a key (review 6.3b, I1): 9.1.18 the app makes one only to sign in on a PC. The page offers it
          only with the second factor on; the server then asks for a fresh authenticator code (8.2.1). It cannot tell the
          app from other keyed devices, so without the factor it would not refuse (docs/versionen/9.1.18.md). Nothing is
          kept in the app. */}
      {nativeBridge() && (
        <>
          <p class="muted">{t('Am PC anmelden: Die App holt mit einem frischen Code aus deiner Authenticator-App einen neuen Koppelcode. Er gilt nur kurz (die Uhrzeit steht dabei) und nur einmal, und nur für diesen Server; die App merkt ihn sich nicht.')}</p>
          {mfaOn
            ? <div class="actions"><button class="primary" disabled={busy} onClick={() => void make('other')}>{t('Am PC anmelden')}</button></div>
            : <p>{t('Am PC anmelden über die App geht nur mit Zwei-Faktor. Richte zuerst unter Schlüssel, Zwei-Faktor die Authenticator-App ein.')}</p>}
        </>
      )}
      {!nativeBridge() && <div class="actions">
        <button disabled={busy} onClick={() => void make('android')}>{t('Android-Handy')}</button>
        <button disabled={busy} onClick={() => void make('iphone')}>iPhone</button>
        <button disabled={busy} onClick={() => void make('other')}>{t('Anderes Gerät (Code)')}</button>
        <button disabled={busy} onClick={() => void make('rechner')}>{t('Rechner für den Agenten')}</button>
      </div>}
      {pairCode && (
        <div class="card">
          {qr && <div class="qr" role="img" aria-label={t('QR-Code zum Verbinden des Handys')} dangerouslySetInnerHTML={{ __html: qrSvg(link) }} />}
          {pairCode.kind === 'android' && qr && !appLink && <p>{t('Scanne den Code mit der Kamera des Android-Handys und öffne den Link. Ist die App schon installiert, tippst du dort auf „In der App verbinden“. Sonst lädt das Handy zuerst die App; danach öffnest du den Link noch einmal.')}</p>}
          {pairCode.kind === 'android' && qr && appLink && <p>{branded(ts('Scanne den Code mit der Kamera des Android-Handys und öffne den Link: Die backsAIde-App öffnet sich und zeigt den Fingerabdruck. Er muss mit dem oben übereinstimmen, dann tippst du auf „Anmelden“. Die App muss dafür schon installiert sein: sonst zuerst auf dem Handy im Browser {url} öffnen, die Warnung bestätigen und die App laden.', { url: `${origin}/download` }))}</p>}
          {pairCode.kind === 'iphone' && qr && <p>{branded(t('Scanne den Code mit der Kamera des iPhones und öffne den Link. backsAIde öffnet sich in Safari und meldet sich an. Für ein Symbol auf dem Home-Bildschirm tippst du danach auf „Teilen“ und „Zum Home-Bildschirm“.'))}</p>}
          {pairCode.kind === 'rechner' && <RechnerPairing origin={shared} code={pairCode.code} pin={pin} ausweis={ausweis} say={say} />}
          {/* 9.1.19 (owner): a code works only on the server that made it; in the app the address comes first and large. */}
          {nativeBridge() && <p class="pair-host" data-pair-host>{t('Am PC im Browser diese Adresse öffnen:')} <strong>{new URL(origin).host}</strong></p>}
          <p><strong>{t('Koppelcode:')}</strong> <code class="secret">{pairCode.code}</code><CopyButton text={pairCode.code} what={t('Koppelcode')} /></p>
          {/* 7.4.4: without a QR code the link is shown to copy (it opens the sign-in with the code on the other device). */}
          {pairCode.kind === 'other' && <p><strong>{t('Oder diesen Link auf dem neuen Gerät öffnen:')}</strong> <code class="secret">{link}</code><CopyButton text={link} what={t('Koppel-Link')} /></p>}
          <p class="muted">{t('Gültig bis {u} Uhr, einmalig.', { u: pairCode.until })} {qr ? t('Ohne Kamera: auf dem Handy bei der Anmeldung „Weitere Möglichkeiten“, „Mit Koppelcode“ wählen und den Code eintippen.') : t('Auf dem neuen Gerät bei der Anmeldung „Weitere Möglichkeiten“ und dann „Mit Koppelcode“ wählen.')} {t('Zeige den QR-Code niemandem sonst: Er ist bis zum Einlösen ein Zugang.')}</p>
          <button onClick={() => setPairCode(null)}>{t('Ausblenden')}</button>
        </div>
      )}
      {promptEl}
    </>
  );
}

/**
 * 7.4: pairing the Rechner-Agent without a console. The person copies one line (server address, this one-time code, and
 * the home network fingerprint) and pastes it into the agent's tray symbol, which shows the server's host before it
 * pairs. Review 7.4 (finding 1): no file in the Downloads folder (a web page could plant one); the clipboard holds
 * only what the server just handed out, and the page stores nothing.
 */
export function rechnerPairText(origin: string, code: string, pin: string, ausweis = ''): string {
  // 8.5.0: "ausweis:<fingerprint>" as its own word, so it never mixes up with the home network pin.
  return `backsAIde-Rechner ${origin} ${code}${pin ? ` ${pin}` : ''}${ausweis ? ` ausweis:${ausweis}` : ''}`;
}

function RechnerPairing({ origin, code, pin, ausweis, say }: { origin: string; code: string; pin: string; ausweis: string; say(t: string): void }) {
  const copy = (): void => {
    void copyText(rechnerPairText(origin, code, pin, ausweis)).then((ok) => say(ok ? t('Koppel-Text kopiert. Jetzt im Symbol „backsAIde Rechner“ auf „Koppeln …“ klicken.') : t('Kopieren ging nicht. Bitte Adresse und Code von Hand eintragen.')));
  };
  return (
    <>
      <p>{t('So verbindest du diesen PC mit dem Agenten-Cockpit, ganz ohne Konsole:')}</p>
      <ol>
        <li>{branded(t('Den backsAIde Rechner-Agenten installieren (Doppelklick auf „Installieren“ im Paket). Unten rechts erscheint das backsAIde-Symbol.'))}</li>
        <li><button class="primary" onClick={copy}>{t('Koppel-Text kopieren')}</button></li>
        <li>{t('Rechtsklick auf das Symbol › „Koppeln …“. Der Text ist schon eingefügt; prüfe, dass dort')} <strong>{new URL(origin).host}</strong> {t('steht, und klicke „Verbinden“.')}</li>
      </ol>
      <p class="muted">{ts('Der Text gilt wie der Code nur bis zur angezeigten Uhrzeit und nur einmal. Das Symbol leert die Zwischenablage nach dem Koppeln.')}</p>
    </>
  );
}

/** Second factor: shows the authenticator QR code, asks for the first code, then shows the backup codes once. */
export function MfaEnroll({ onDone, say }: { onDone(): void; say(t: string): void }) {
  const [begin, setBegin] = useState<{ secret: string; uri: string } | null>(null);
  const [code, setCode] = useState('');
  const [backup, setBackup] = useState<string[] | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const start = async (): Promise<void> => {
    setErr('');
    try {
      setBegin(await api<{ secret: string; uri: string }>('POST', '/v2/mfa/begin'));
    } catch {
      setErr(t('Das Einrichten ging nicht. Bitte noch einmal versuchen.'));
    }
  };
  const activate = async (e: Event): Promise<void> => {
    e.preventDefault();
    setErr('');
    setBusy(true);
    try {
      const r = await api<{ backup: string[] }>('POST', '/v2/mfa/activate', { code: code.trim() });
      setBackup(r.backup);
      setCode('');
    } catch (x) {
      setErr(x instanceof ApiError && x.status === 429 ? waitText(x) : t('Der Code stimmt nicht. Prüfe die Uhrzeit deines Handys und gib den aktuellen Code ein.'));
    } finally {
      setBusy(false);
    }
  };
  if (backup) {
    return (
      <div class="card">
        <p><strong>{ts('Deine Notfall-Codes (werden nur jetzt angezeigt):')}</strong></p>
        {/* 7.4.4: one code per entry, never broken inside a code */}
        <ul class="secret" style="list-style:none" aria-label={t('Notfall-Codes')}>{backup.map((c) => <li key={c} style="display:inline-block;margin-right:1.5em;white-space:nowrap">{c}</li>)}</ul>
        <p class="muted">{ts('Jeder Code gilt einmal und ersetzt den Code aus der App, wenn dein Handy weg ist. Schreibe sie auf oder drucke diese Seite und bewahre sie getrennt vom Handy auf.')}</p>
        <SaveFileButton kind="codes" label={t('Notfall-Codes')} secret={backup.join(' ')} />
        <div class="actions"><button onClick={() => window.print()}>{t('Drucken')}</button><button class="primary" onClick={() => { setBackup(null); say(t('Zwei-Faktor ist eingeschaltet.')); onDone(); }}>{t('Aufgeschrieben')}</button></div>
      </div>
    );
  }
  if (!begin) {
    return (
      <>
        <div class="actions"><button class="primary" onClick={() => void start()}>{t('Zwei-Faktor einrichten')}</button></div>
        {err && <p class="err" role="alert">{err}</p>}
      </>
    );
  }
  return (
    <form class="card" onSubmit={(e) => void activate(e)}>
      <p><strong>{t('1. Authenticator-App öffnen und den Code scannen')}</strong> {t('(z. B. Google Authenticator, Microsoft Authenticator, Aegis, 2FAS).')}</p>
      <div class="qr" role="img" aria-label={t('QR-Code für die Authenticator-App')} dangerouslySetInnerHTML={{ __html: qrSvg(begin.uri) }} />
      <p class="muted">{ts('Scannen geht nicht? Dann trage diesen Schlüssel von Hand ein (Typ „zeitbasiert“):')}</p>
      <code class="secret">{begin.secret}</code>
      <div><CopyButton text={begin.secret} what={t('Schlüssel für die Authenticator-App')} secret /></div>
      <p class="tiny"><a href={begin.uri}>{t('Auf diesem Handy direkt in der App öffnen')}</a></p>
      <label for="mfa-code"><strong>{t('2. Den 6-stelligen Code aus der App eingeben')}</strong></label>
      {/* 8.3.1: the cursor waits in the code field (QR code, key and copy button above need no tab). */}
      <input autoFocus id="mfa-code" type="text" inputMode="numeric" autocomplete="one-time-code" maxlength={8} value={code} onInput={(e) => setCode(e.currentTarget.value)} required />
      {err && <p class="err" role="alert">{err}</p>}
      <button class="primary" type="submit" disabled={busy}>{t('Bestätigen und einschalten')}</button>
    </form>
  );
}

/** Settings block for the second factor. */
export function MfaPanel({ mfa, onChanged, say }: { mfa: MfaState | null; onChanged(): void; say(t: string): void }) {
  const [code, setCode] = useState('');
  const [err, setErr] = useState('');
  if (!mfa) return null;
  const off = async (e: Event): Promise<void> => {
    e.preventDefault();
    setErr('');
    try {
      await api('POST', '/v2/mfa/disable', { code: code.trim() });
      setCode('');
      say(t('Zwei-Faktor ist ausgeschaltet.'));
      onChanged();
    } catch (x) {
      setErr(x instanceof ApiError && x.status === 429 ? waitText(x) : t('Der Code stimmt nicht.'));
    }
  };
  return (
    <>
      <h3>{t('Zwei-Faktor-Anmeldung')}</h3>
      <Hint more={t('Bereits angemeldete Geräte bleiben angemeldet. Die Uhr des Servers (Raspberry Pi) muss richtig gehen, sonst stimmen die Codes nicht.')}>{t('Ein neues Gerät oder ein neuer Browser braucht neben dem Zugangsschlüssel einen Code aus deiner Authenticator-App. Ein gestohlener Schlüssel allein reicht dann nicht.')}</Hint>
      {mfa.enabled ? (
        <>
          <p><strong>{t('Eingeschaltet.')}</strong> {t('Noch {n} Notfall-Codes übrig.', { n: mfa.backupLeft })}</p>
          {mfa.required ? (
            <p class="muted">{t('Auf diesem Server ist Zwei-Faktor Pflicht und lässt sich nicht ausschalten.')}</p>
          ) : (
            <form class="inline-form" onSubmit={(e) => void off(e)}>
              <input aria-label={t('Aktueller Code zum Ausschalten')} spellcheck={false} placeholder={t('Aktueller Code zum Ausschalten')} inputMode="numeric" autocomplete="one-time-code" value={code} onInput={(e) => setCode(e.currentTarget.value)} required />
              <button class="danger" type="submit">{t('Ausschalten')}</button>
            </form>
          )}
          {err && <p class="err" role="alert">{err}</p>}
        </>
      ) : (
        <MfaEnroll onDone={onChanged} say={say} />
      )}
    </>
  );
}

/** Full screen right after the first-run setup of a new server: the second factor cannot be skipped. */
export function MfaRequired({ resetAt, onDone, say }: { resetAt: string | null; onDone(): void; say(t: string): void }) {
  return (
    <div class="center">
      <section class="card login setup">
        <h1>{t('Zwei-Faktor einrichten')}</h1>
        {resetAt && <p class="err" role="alert">{ts('Die Zwei-Faktor-Anmeldung wurde am {d} mit dem Reserveschlüssel oder einem Notfallcode zurückgesetzt. Warst du das nicht, ist jemand mit deinem Reserveschlüssel eingedrungen: richte Zwei-Faktor neu ein, sperre dann unter „Schlüssel“ alle fremden Schlüssel und erzeuge einen neuen Reserveschlüssel.', { d: fmtDate(resetAt) })}</p>}
        <p class="muted">{ts('Dein Server ist von außen erreichbar. Damit kein gestohlener Schlüssel genügt, ist ab jetzt zusätzlich ein Code aus einer Authenticator-App nötig. Das richtest du einmal ein, es dauert eine Minute. Danach lässt es sich nicht mehr abschalten; bewahre die Notfall-Codes und den Reserveschlüssel sicher auf.')}</p>
        <MfaEnroll onDone={onDone} say={say} />
      </section>
    </div>
  );
}

/** Creates a reserve key (shown once) and asks the owner to confirm it was written down. Confirming retires the older reserve key. */
export function ReserveKeyPanel({ onChanged, afterConfirm }: { onChanged(): void; afterConfirm?(): void }) {
  const [fresh, setFresh] = useState<{ id: string; token: string } | null>(null);
  const [err, setErr] = useState('');
  const create = async (): Promise<void> => {
    setErr('');
    try {
      setFresh(await api<{ id: string; token: string }>('POST', '/v2/reserve'));
      onChanged();
    } catch {
      setErr(t('Der Reserveschlüssel konnte nicht erzeugt werden.'));
    }
  };
  const confirm = async (): Promise<void> => {
    if (!fresh) return;
    try {
      await api('POST', '/v2/reserve/confirm', { id: fresh.id });
      setFresh(null);
      onChanged();
      afterConfirm?.();
    } catch {
      setErr(t('Bestätigen nicht möglich. Bitte einen neuen Reserveschlüssel erzeugen.'));
    }
  };
  return (
    <>
      {!fresh && <div class="actions"><button onClick={() => void create()}>{t('Neuen Reserveschlüssel erzeugen')}</button></div>}
      {fresh && (
        <div class="card">
          <p><strong>{ts('Neuer Reserveschlüssel (wird nur jetzt angezeigt):')}</strong></p>
          <code class="secret">{fresh.token}</code>
          <div><CopyButton text={fresh.token} what={t('Reserveschlüssel')} secret /></div>
          <p class="muted">{ts('Schreibe ihn auf oder drucke diese Seite. Erst nach „Aufgeschrieben“ gilt er, und ein älterer Reserveschlüssel wird dann ungültig.')}</p>
          <SaveFileButton kind="reserve" label={t('Reserveschlüssel')} secret={fresh.token} />
          <div class="actions"><button onClick={() => window.print()}>{t('Drucken')}</button><button class="primary" onClick={() => void confirm()}>{t('Aufgeschrieben')}</button></div>
        </div>
      )}
      {err && <p class="err" role="alert">{err}</p>}
    </>
  );
}

/** The owner can switch emergency codes off for this server. Off means: nobody can get in without a key, not even with a code. */
export function EmergencySwitch({ onChanged }: { onChanged(): void }) {
  const [on, setOn] = useState<boolean | null>(null);
  const [ask, askEl] = useConfirm();
  useEffect(() => void api<{ emergencyEnabled: boolean }>('GET', '/v2/reserve').then((r) => setOn(r.emergencyEnabled)).catch(() => undefined), []);
  if (on === null) return null;
  const toggle = async (): Promise<void> => {
    if (on && !(await ask({ text: ts('Notfallcodes abschalten? Dann hilft auch ein am Server erzeugter Notfallcode nicht mehr. Verlierst du alle Schlüssel und den Reserveschlüssel, kommst du nie wieder an deine Notizen.'), okText: t('Abschalten'), danger: true }))) return;
    try {
      await api('PUT', '/v2/emergency/enabled', { enabled: !on });
      setOn(!on);
      onChanged();
    } catch {
      /* the page keeps its state */
    }
  };
  return (
    <>
      <h3>{t('Notfallcode')}</h3>
      <Hint more={ts('Der Notfallcode erzeugt einen neuen Reserveschlüssel, der erst nach 48 Stunden gilt. In dieser Zeit siehst du einen Hinweis und kannst ihn abbrechen. Er wirkt nur, solange dein Server offen ist.')}>{ts('Hast du Schlüssel und Reserveschlüssel verloren, erzeugst du direkt am Server (Konsole, Befehl „emergency-code“) einen Notfallcode.')}</Hint>
      <label class="check"><input type="checkbox" checked={on} onChange={() => void toggle()} /> {t('Notfallcodes auf diesem Server erlauben')}</label>
      {askEl}
    </>
  );
}

/** Shown after login with a reserve key: only key management, no notes. */
export function ReserveMode({ onLogout }: { onLogout(): void }) {
  const [tokens, setTokens] = useState<{ id: string; label: string }[]>([]);
  const [pair, setPair] = useState<{ code: string; until: string } | null>(null);
  const [msg, setMsg] = useState('');
  const [ask, askEl] = useConfirm();
  const [pairBusy, setPairBusy] = useState(false);
  const load = useCallback(() => void api<{ tokens: { id: string; label: string }[] }>('GET', '/v2/tokens').then((r) => setTokens(r.tokens)).catch(() => undefined), []);
  useEffect(load, [load]);
  return (
    <div class="center">
      <section class="card page">
        <h2>{t('Notfall-Zugang')}</h2>
        <p>{ts('Du bist mit dem Reserveschlüssel angemeldet. Notizen siehst du hier nicht. Du kannst verlorene Schlüssel sperren und ein neues Gerät verbinden.')}</p>
        <WrongAddress />
        <h3>{t('1. Verlorene Schlüssel sperren')}</h3>
        {tokens.map((k) => (
          <div class="row" key={k.id}>
            <span>{k.label}</span>
            <button class="danger" aria-label={t('{n} sperren', { n: k.label })} onClick={async () => { if (!(await ask({ text: t('Schlüssel „{n}“ sperren?', { n: k.label }), okText: t('Sperren'), danger: true }))) return; try { await api('DELETE', `/v2/tokens/${k.id}`); load(); } catch { setMsg(t('Sperren nicht möglich. Der letzte normale Schlüssel bleibt immer bestehen.')); } }}>{t('Sperren')}</button>
          </div>
        ))}
        <h3>{t('2. Neues Gerät verbinden')}</h3>
        <div class="actions"><button disabled={pairBusy} onClick={async () => { if (pairBusy) return; setPairBusy(true); try { const r = await api<{ code: string; expiresAt: number }>('POST', '/v2/pairings', {}); setPair({ code: r.code, until: fmtDate(r.expiresAt, { hour: '2-digit', minute: '2-digit' }) }); } catch (x) { setMsg(pairCodeError(x)); } finally { setPairBusy(false); } }}>{t('Koppelcode erzeugen')}</button></div>
        {pair && <div class="card"><p><strong>{t('Koppelcode:')}</strong> <code class="secret">{pair.code}</code><CopyButton text={pair.code} what={t('Koppelcode')} /></p><p class="muted">{t('Gültig bis {u} Uhr, einmalig. Gib ihn auf dem neuen Gerät bei „Mit Koppelcode anmelden“ ein.', { u: pair.until })}</p></div>}
        <h3>{t('3. Neuen Reserveschlüssel sichern')}</h3>
        <p class="muted">{ts('Dieser Reserveschlüssel wurde benutzt. Erzeuge jetzt einen neuen, schreibe ihn auf und bestätige. Danach wird der benutzte ungültig und du wirst abgemeldet.')}</p>
        <ReserveKeyPanel onChanged={() => undefined} afterConfirm={onLogout} />
        {msg && <p class="err" role="alert">{msg}</p>}
        <button onClick={onLogout}>{t('Abmelden')}</button>
        {askEl}
      </section>
    </div>
  );
}

/** Phone only: lock the app with the phone's PIN, pattern or fingerprint. */
export function LockSetting() {
  const nb = nativeBridge();
  const [st, setSt] = useState<{ lock?: boolean; lockPossible?: boolean }>({});
  const read = (): void => void nb?.status().then(setSt);
  useEffect(read, []);
  if (!nb) return null;
  return (
    <>
      <h3>{t('App-Sperre')}</h3>
      {st.lockPossible === false ? (
        <p class="muted">{branded(t('Auf diesem Handy ist keine Displaysperre eingerichtet. Richte in den Android-Einstellungen eine PIN, ein Muster oder einen Fingerabdruck ein, dann kann backsAIde sich damit sperren.'))}</p>
      ) : (
        <>
          <p class="muted">{branded(t('Nach 30 Sekunden im Hintergrund verlangt backsAIde deine Displaysperre (PIN, Muster oder Fingerabdruck), bevor die Notizen sichtbar werden.'))}</p>
          <div class="seg" role="group" aria-label={t('App-Sperre')}>
            <button class={st.lock ? 'on' : ''} aria-pressed={st.lock === true} onClick={() => void nb.setLock(true).then(read)}>{t('An')}</button>
            <button class={st.lock ? '' : 'on'} aria-pressed={st.lock !== true} onClick={() => void nb.setLock(false).then(read)}>{t('Aus')}</button>
          </div>
        </>
      )}
    </>
  );
}
