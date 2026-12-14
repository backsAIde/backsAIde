import { useCallback, useEffect, useState } from 'preact/hooks';
import { FEEDBACK_URL, LICENSE_ID, SOURCE_URL, sourceUrlFor } from '@backsaide/core';
import { Loading, useConfirm } from '../common.js';
import { fmtDate, locale, t, tl } from '../i18n.js';
import { ApiError, api, nativeBridge } from '../api.js';
import { COUNTRIES, joinPhone, vatHint } from '../countries.js';
import { APP_EDITION, APP_INTERN, APP_VERSION, versionLabel } from '../version.js';
import type { LegalDoc, Operator } from './types.js';
import { LogoCard, Name, branded } from './brand.js';
import { AllNewsDialog } from './neuigkeiten.js';
import { AusweisPanel } from './ausweis.js';

export const CONTACT = 'info@backsaide.de';
/** 7.1: where security holes go (Cyber Resilience Act reporting channel), also in SECURITY.md and security.txt. */
export const SECURITY_CONTACT = 'sicherheit@backsaide.de';

/** Licence, source code (AGPL-3.0 § 13) and disclaimer: shown in the About page and in the administration. */
export function OpenSourceInfo() {
  const source = sourceUrlFor(APP_VERSION);
  const [thirdParty, setThirdParty] = useState(false);
  return (
    <>
      <p>{tl('Lizenz:')} <strong>{LICENSE_ID}</strong> · {tl('Quellcode:')} <a href={source} target="_blank" rel="noopener noreferrer">{source}</a></p>
      <p class="muted">{branded(tl('backsAIde ist freie Software unter der GNU AGPL-3.0. Es wird ohne jede Gewährleistung bereitgestellt, soweit gesetzlich zulässig. Kein Support- und kein Update-Versprechen.'))}</p>
      <details onToggle={(e) => setThirdParty(e.currentTarget.open)}><summary>{tl('Lizenzen der verwendeten Bausteine')}</summary>{thirdParty && <LegalText doc="lizenzen" />}</details>
    </>
  );
}

/** About backsAIde, the operator, the backup and the export (until 6.9 "Lizenz und Export"). */
export function AboutView({ onHome, onLegal }: { onHome(): void; onLegal?(d: LegalDoc): void }) {
  const [news, setNews] = useState(false);
  return (
    <section class="page">
      <LogoCard small onHome={onHome} />
      <h2>{branded(t('Über backsAIde und Export'))}</h2>
      <p><Name /> {versionLabel(APP_VERSION, APP_EDITION, APP_INTERN)} · <button class="link" onClick={() => setNews(true)}>{t('Was ist neu')}</button></p>
      {/* 9.0.0 (app audit P1.2): the legal texts at the top of this page, in the app as in the browser. */}
      {onLegal && (
        <p class="legal-links">
          {(['impressum', 'datenschutz', 'bedingungen'] as const).map((d, i) => (
            <span key={d}>{i > 0 && ' · '}<button class="link" onClick={() => onLegal(d)}>{t({ impressum: 'Impressum', datenschutz: 'Datenschutz', bedingungen: 'Lizenz' }[d])}</button></span>
          ))}
        </p>
      )}
      {news && <AllNewsDialog onClose={() => setNews(false)} />}
      <OpenSourceInfo />
      <AusweisPanel />
      <h3>{t('Bewerten und Rückmeldung')}</h3>
      <p>{branded(t('Gefällt dir backsAIde? Vergib auf GitHub einen Stern oder schreib in den Diskussionen, was gut ist und was fehlt. Dafür brauchst du ein GitHub-Konto.'))}</p>
      <div class="row">
        <a class="btn" href={FEEDBACK_URL} target="_blank" rel="noopener noreferrer">{t('Rückmeldung schreiben')}<span class="sr-only"> ({t('neues Fenster')})</span></a>
        <a class="btn" href={SOURCE_URL} target="_blank" rel="noopener noreferrer">{t('Stern vergeben')}<span class="sr-only"> ({t('neues Fenster')})</span></a>
      </div>
      <p class="muted">{branded(t('Die Knöpfe öffnen nur GitHub. backsAIde sendet dabei nichts; was du dort schreibst, ist öffentlich und gilt nach den Regeln von GitHub.'))}</p>
      <p class="muted">{branded(t('Nutzt du backsAIde im Verein oder in der Firma? Erzähl es uns gern:'))} <a href={`mailto:${CONTACT}`}>{CONTACT}</a></p>
      <p class="muted">{t('Sicherheitslücke gefunden? Bitte vertraulich an')} <a href={`mailto:${SECURITY_CONTACT}`}>{SECURITY_CONTACT}</a>{t(', nicht öffentlich. Keine Schlüssel oder Notizinhalte mitschicken.')}</p>
      <OperatorPanel />
      <BackupPanel />
      <h3>{t('Übergabe (Export)')}</h3>
      <p class="muted">{t('Alle Notizen als normale Markdown-Dateien in ihren Ordnern, mit allen Anhängen, in einer ZIP-Datei. Obsidian und andere Programme lesen sie direkt. Die Datei ist nicht verschlüsselt: sicher aufbewahren.')}</p>
      {nativeBridge() ? <p class="muted">{branded(t('Den Export erstellst du im Browser: öffne dort deinen Server, Menü, Über backsAIde und Export.'))}</p> : <div class="row"><a class="btn" href="/v2/export" download>{t('Export herunterladen')}</a></div>}
    </section>
  );
}

/** One row of the key list: the key, the kind of device that uses it and when it was last used. */
export interface KeyRow {
  id: string;
  label: string;
  kind: 'app' | 'browser' | 'claude' | null;
  lastUsed: string | null;
  /** 8.6.0: since when (ms) this own device confirms PC starts with its screen lock; missing when it does not. */
  finger?: number;
}

export interface BackupOffer { count: number; bytes: number; days: number }
export interface BackupState { automatic: boolean; lastAuto: string | null; lastAutoError: string | null; lastDownload: string | null; notes: number; keep: number; offerDays: number; offer: BackupOffer | null }

export const mb = (bytes: number): string => `${(bytes / 1024 / 1024).toLocaleString(locale(), { maximumFractionDigits: bytes < 10 * 1024 * 1024 ? 1 : 0 })} MB`;
export const offerText = (o: BackupOffer): string => {
  const v = { n: o.count, d: o.days, size: mb(o.bytes) };
  if (o.count === 1) return o.days === 1
    ? t('Eine automatische Sicherung ist älter als einen Tag (zusammen {size}). Löschen? Die neueste Sicherung bleibt immer.', v)
    : t('Eine automatische Sicherung ist älter als {d} Tage (zusammen {size}). Löschen? Die neueste Sicherung bleibt immer.', v);
  return o.days === 1
    ? t('{n} automatische Sicherungen sind älter als einen Tag (zusammen {size}). Löschen? Die neueste Sicherung bleibt immer.', v)
    : t('{n} automatische Sicherungen sind älter als {d} Tage (zusammen {size}). Löschen? Die neueste Sicherung bleibt immer.', v);
};

export const BACKUP_CHANGED = 'bsa-backup-changed';

/** Answers the offer to delete old backups; returns a message for the owner. */
export async function answerBackupOffer(action: 'delete' | 'later', offer: BackupOffer): Promise<string> {
  try {
    // The server deletes only what was shown here: same days, not more backups.
    const r = await api<{ deleted: number }>('POST', '/v2/backup/old', { action, count: offer.count, days: offer.days });
    window.dispatchEvent(new Event(BACKUP_CHANGED));
    return action === 'later' ? t('Gut, ich frage später wieder.') : r.deleted === 1 ? t('Eine alte Sicherung gelöscht.') : t('{n} alte Sicherungen gelöscht.', { n: r.deleted });
  } catch (x) {
    window.dispatchEvent(new Event(BACKUP_CHANGED));
    if (x instanceof ApiError && x.code === 'offer_failing') return t('Nichts gelöscht: Die automatische Sicherung schlägt gerade fehl, die alten Sicherungen sind vielleicht die einzigen guten.');
    if (x instanceof ApiError && x.code === 'offer_changed') return t('Nichts gelöscht: Das Angebot hat sich inzwischen geändert. Bitte den neuen Stand ansehen.');
    return t('Das ging nicht. Bitte noch einmal versuchen.');
  }
}

export const when = (iso: string): string => fmtDate(iso, { dateStyle: 'medium', timeStyle: 'short' });

/** The owner's imprint data and, for a private person, whether it is public. Switching works only in the browser. */
export function OperatorPanel() {
  const nb = nativeBridge();
  const [s, setS] = useState<{ operator: Operator | null; publish: boolean | null } | null>(null);
  const [msg, setMsg] = useState('');
  const [ask, askEl] = useConfirm();
  const load = useCallback(() => {
    void api<{ operator: Operator | null; publish: boolean | null }>('GET', '/v2/operator/own').then(setS).catch(() => undefined);
  }, []);
  useEffect(load, [load]);
  if (!s?.operator) return null;
  const o = s.operator;
  const toggle = async (publish: boolean): Promise<void> => {
    if (publish && !(await ask({ text: tl('Name, Anschrift und E-Mail werden dann auf der Impressum-Seite für jeden sichtbar. Einschalten?'), okText: t('Einschalten') }))) return;
    try {
      await api('POST', '/v2/operator/publish', { publish });
      setMsg(publish ? tl('Das Impressum ist jetzt öffentlich.') : tl('Das Impressum ist jetzt verborgen; öffentlich steht nur „Privater Server“.'));
      load();
    } catch {
      setMsg(t('Das ging nicht. Bitte noch einmal versuchen.'));
    }
  };
  return (
    <>
      <h3>{t('Betreiber')}</h3>
      <p>{o.name}, {o.street}, {o.zip} {o.city}, {o.email}</p>
      {o.kind === 'company'
        ? <p class="muted">{tl('Als Firma oder Verein ist das Impressum immer öffentlich.')}</p>
        : <>
            <p class="muted">{s.publish ? tl('Öffentlich: Name, Anschrift und E-Mail stehen im Impressum.') : tl('Nicht öffentlich: Im Impressum steht nur „Privater Server“.')} {tl('Ein Impressum brauchst du, sobald der Server nicht nur dir und deiner Familie dient (zum Beispiel Freunde, Verein, Kunden).')}</p>
            {nb ? <p class="muted">{t('Umschalten geht im Browser.')}</p> : <label class="check"><input type="checkbox" checked={s.publish === true} onChange={(e) => void toggle(e.currentTarget.checked)} /> {tl('Impressum öffentlich zeigen')}</label>}
          </>}
      {msg && <p role="status">{msg}</p>}
      {askEl}
    </>
  );
}

/** The backup: download (browser) and the state of the automatic one on the server. */
export function BackupPanel() {
  const nb = nativeBridge();
  const [s, setS] = useState<BackupState | null>(null);
  const [keep, setKeep] = useState('');
  const [days, setDays] = useState('');
  const [msg, setMsg] = useState('');
  const [ask, askEl] = useConfirm();
  const load = useCallback(() => {
    if (!nb) void api<BackupState>('GET', '/v2/backup/status').then((r) => { setS(r); setKeep(String(r.keep)); setDays(String(r.offerDays)); }).catch(() => undefined);
  }, [nb]);
  useEffect(load, [load]);
  const save = async (): Promise<void> => {
    const k = Number(keep);
    const d = Number(days);
    if (!Number.isInteger(k) || k < 1 || k > 60 || !Number.isInteger(d) || d < 0 || d > 365) {
      setMsg(t('Anzahl 1 bis 60, Tage 0 bis 365.'));
      return;
    }
    if (s && k < s.keep && !(await ask({ text: t('Nur noch {k} Sicherungen behalten? Beim nächsten Durchlauf werden die älteren gelöscht.', { k }), okText: t('Speichern'), danger: true }))) return;
    try {
      await api('POST', '/v2/backup/config', { keep: k, offerDays: d });
      window.dispatchEvent(new Event(BACKUP_CHANGED));
      setMsg(s && k < s.keep ? t('Gespeichert. Beim nächsten Durchlauf bleiben nur die neuesten {k} Sicherungen.', { k }) : t('Gespeichert.'));
      load();
    } catch {
      setMsg(t('Das ging nicht. Bitte noch einmal versuchen.'));
    }
  };
  const answer = async (action: 'delete' | 'later'): Promise<void> => {
    if (!s?.offer) return;
    setMsg(await answerBackupOffer(action, s.offer));
    load();
  };
  return (
    <>
      <h3>{t('Sicherung')}</h3>
      <p class="muted">{t('Die Sicherung enthält alle Notizen, Anhänge, Skills und Schlüssel deines Servers, verschlüsselt wie auf dem Server. Auf einem neuen Server wählst du bei der Einrichtung „Aus einer Sicherung wiederherstellen“ und meldest dich danach mit deinem bisherigen Zugangsschlüssel an. Bewahre die Sicherung auf deinem PC oder einem USB-Stick auf, nicht nur auf dem Server. Ohne Sicherung und ohne Schlüssel kann niemand deine Notizen wiederherstellen, auch nicht der Entwickler der Software.')}</p>
      {s && <p>{t('Zuletzt heruntergeladen: {d}', { d: s.lastDownload ? when(s.lastDownload) : t('noch nie') })}</p>}
      {s && (s.automatic
        ? <p>{s.lastAuto ? t('Automatische Sicherung auf dem Server: täglich, zuletzt am {d}.', { d: when(s.lastAuto) }) : t('Automatische Sicherung auf dem Server: täglich, die erste folgt in Kürze.')}{s.lastAutoError && <span class="err"> {t('Der letzte Versuch ist fehlgeschlagen. Prüfe den Platz im Sicherungsordner.')}</span>}</p>
        : <p class="muted">{t('Automatische Sicherung auf dem Server: nicht eingerichtet. Lade die Sicherung regelmäßig herunter.')}</p>)}
      {s?.automatic && !nb && (
        <>
          {s.offer && (
            <div class="row">
              <span>{offerText(s.offer)}</span>
              <button class="primary" onClick={() => void answer('delete')}>{t('Ja, löschen')}</button>
              <button onClick={() => void answer('later')}>{t('Später')}</button>
            </div>
          )}
          <p class="muted">{t('Jede Sicherung ist eine vollständige Kopie. Auf einem Cloud-Server mit wenig Platz lohnen sich weniger Sicherungen; die wichtigste Kopie ist ohnehin die, die du herunterlädst.')}</p>
          <div class="row">
            <label>{t('Sicherungen behalten (1 bis 60)')} <input name="keep" autocomplete="off" type="number" min={1} max={60} value={keep} onInput={(e) => setKeep(e.currentTarget.value)} /></label>
            <label>{t('Ältere zum Löschen anbieten nach Tagen (0 = nie fragen)')} <input name="offer-days" autocomplete="off" type="number" min={0} max={365} value={days} onInput={(e) => setDays(e.currentTarget.value)} /></label>
            <button onClick={() => void save()}>{t('Speichern')}</button>
          </div>
        </>
      )}
      {msg && <p role="status">{msg}</p>}
      {askEl}
      {nb ? <p class="muted">{branded(t('Die Sicherung lädst du im Browser herunter: Menü, Über backsAIde und Export.'))}</p> : <div class="row"><a class="btn primary" href="/v2/backup" download onClick={() => window.setTimeout(load, 8000)}>{t('Sicherung herunterladen')}</a></div>}
    </>
  );
}

export function kindText(kind: KeyRow['kind']): string {
  return kind === 'claude' ? t('Claude-Verbindung') : kind === 'browser' ? t('Browser') : kind === 'app' ? t('App') : t('noch nicht benutzt');
}

/** Imprint, privacy notice or terms. The server writes them (the operator is named there), the UI only shows them. */
export function LegalText({ doc }: { doc: LegalDoc }) {
  const [text, setText] = useState<{ title: string; paragraphs: string[] } | null>(null);
  const [err, setErr] = useState(false);
  useEffect(() => {
    setText(null);
    setErr(false);
    void api<{ title: string; paragraphs: string[] }>('GET', `/v2/legal/${doc}`).then(setText).catch(async () => {
      // In the app without a connection: the texts that come with the app (6.3), so the privacy notice is always there.
      if (nativeBridge()) {
        const file = { datenschutz: 'DATENSCHUTZ.md', impressum: 'IMPRESSUM.md', bedingungen: 'LICENSE.txt', lizenzen: 'LIZENZEN.md' }[doc];
        const r = await fetch(`/assets/${file}`).catch(() => null);
        if (r?.ok) {
          const body = await r.text();
          setText({ title: file, paragraphs: [...(doc === 'impressum' ? [tl('Ohne Verbindung: Impressum des Rechteinhabers der Software. Das Impressum des Betreibers deines Servers erscheint, sobald die App verbunden ist.')] : []), ...body.split(/\r?\n\s*\r?\n/).map((p) => p.trim()).filter(Boolean)] });
          return;
        }
      }
      setErr(true);
    });
  }, [doc]);
  if (err) return <p class="muted">{t('Der Text ist ohne Verbindung zum Server nicht erreichbar.')}</p>;
  if (!text) return <Loading />;
  return <>{text.paragraphs.map((p, i) => <p key={i} class="legal">{p}</p>)}</>;
}

export function LegalView({ doc, onDoc, onBack }: { doc: LegalDoc; onDoc(d: LegalDoc): void; onBack(): void }) {
  const names = { impressum: t('Impressum'), datenschutz: t('Datenschutz'), bedingungen: t('Lizenz'), lizenzen: t('Fremdlizenzen') };
  return (
    <section class="page">
      <h2>{names[doc]}</h2>
      <div class="seg">{(['impressum', 'datenschutz', 'bedingungen', 'lizenzen'] as const).map((d) => <button key={d} class={doc === d ? 'on' : ''} onClick={() => onDoc(d)}>{names[d]}</button>)}</div>
      <LegalText doc={doc} />
      <button onClick={onBack}>{t('← Zurück zu den Notizen')}</button>
    </section>
  );
}

export const SETUP_ERRORS: Record<string, string> = {
  name: 'Bitte den Namen angeben (bei einer Firma der volle Firmenname mit Rechtsform).',
  street: 'Bitte Straße und Hausnummer angeben.',
  zip: 'Bitte die Postleitzahl angeben.',
  city: 'Bitte den Ort angeben.',
  country: 'Bitte das Land angeben.',
  email: 'Bitte eine gültige E-Mail-Adresse angeben.',
  representative: 'Bei einer Firma muss der Vertretungsberechtigte genannt werden.',
};

/** First-run setup: the operator's imprint data and the one-time acceptance. Afterwards the data cannot be changed. */
export function OperatorSetup({ onDone }: { onDone(): void }) {
  const [f, setF] = useState({ kind: 'person' as 'person' | 'company', name: '', street: '', zip: '', city: '', country: 'Deutschland', email: '', phone: '', vatId: '', register: '', representative: '' });
  const [ok, setOk] = useState(false);
  const [publish, setPublish] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [ask, askEl] = useConfirm();
  const [dial, setDial] = useState('DE');
  const isPublic = f.kind === 'company' || publish;
  const set = (k: keyof typeof f) => (e: Event): void => setF({ ...f, [k]: (e.currentTarget as HTMLInputElement).value });
  // 7.4.4: name and autocomplete per field, so the browser fills in the right address data.
  const AUTO: Partial<Record<keyof typeof f, string>> = { name: f.kind === 'company' ? 'organization' : 'name', street: 'street-address', zip: 'postal-code', city: 'address-level2', country: 'country-name', email: 'email', vatId: 'off', register: 'off', representative: 'name' };
  const field = (k: keyof typeof f, label: string, extra: Record<string, string> = {}) => (
    <>
      <label for={`op-${k}`}>{label}</label>
      <input id={`op-${k}`} name={k} autocomplete={AUTO[k] ?? 'off'} type="text" value={f[k]} onInput={set(k)} {...extra} />
    </>
  );
  const submit = async (e: Event): Promise<void> => {
    e.preventDefault();
    setErr('');
    if (!ok) return setErr(tl('Bitte bestätige die Lizenz und die Datenschutzhinweise.'));
    if (!(await ask({ okText: t('Speichern'), text: isPublic
      ? tl('Name, Anschrift und E-Mail sind danach öffentlich sichtbar (Impressum). Die Angaben selbst können nicht mehr geändert werden. Wirklich speichern?')
      : tl('Deine Angaben bleiben verschlüsselt auf dem Server und werden nicht veröffentlicht; öffentlich steht nur „Privater Server“. Die Angaben selbst können nicht mehr geändert werden. Wirklich speichern?') }))) return;
    setBusy(true);
    try {
      const prefix = COUNTRIES.find((c) => c.code === dial)?.dial ?? '+49';
      await api('POST', '/v2/operator', { ...f, phone: joinPhone(prefix, f.phone), accepted: true, publish: f.kind === 'company' || publish });
      onDone();
    } catch (x) {
      const field = x instanceof ApiError && typeof x.body.field === 'string' ? x.body.field : '';
      const known = SETUP_ERRORS[field];
      setErr(x instanceof ApiError && x.status === 409 ? t('Die Einrichtung wurde schon abgeschlossen.') : known ? t(known) : t('Speichern nicht möglich. Bitte alle Pflichtfelder prüfen.'));
      if (x instanceof ApiError && x.status === 409) onDone();
    } finally {
      setBusy(false);
    }
  };
  return (
    <div class="center">
      <form class="card login setup" onSubmit={(e) => void submit(e)}>
        <LogoCard small onHome={() => window.scrollTo(0, 0)} />
        <h1>{t('Einrichtung')}</h1>
        <p class="muted">{tl('Einmalig vor dem ersten Gebrauch. Du bist der Betreiber dieses Servers und damit für die Daten darauf verantwortlich. Bei einer Firma oder einem Verein erscheinen deine Angaben als Impressum; bei einer Privatperson nur, wenn du es unten einschaltest.')}</p>
        <div class="seg">
          <button type="button" class={f.kind === 'person' ? 'on' : ''} aria-pressed={f.kind === 'person'} onClick={() => setF({ ...f, kind: 'person' })}>{t('Privatperson')}</button>
          <button type="button" class={f.kind === 'company' ? 'on' : ''} aria-pressed={f.kind === 'company'} onClick={() => setF({ ...f, kind: 'company' })}>{t('Firma / Verein')}</button>
        </div>
        {field('name', f.kind === 'company' ? t('Firmenname mit Rechtsform') : t('Vor- und Nachname'), { required: 'true', maxlength: '120' })}
        {field('street', t('Straße und Hausnummer'), { required: 'true', maxlength: '120' })}
        {field('zip', t('Postleitzahl'), { required: 'true', maxlength: '12' })}
        {field('city', t('Ort'), { required: 'true', maxlength: '80' })}
        {field('country', t('Land'), { required: 'true', maxlength: '60' })}
        {field('email', isPublic ? t('E-Mail für Rückfragen (öffentlich)') : t('E-Mail für Rückfragen'), { required: 'true', type: 'email', maxlength: '120' })}
        {f.kind === 'company' && field('representative', t('Vertretungsberechtigter'), { required: 'true', maxlength: '120' })}
        <label for="op-phone">{t('Telefon (freiwillig)')}</label>
        <div class="row phone">
          <select aria-label={t('Ländervorwahl')} value={dial} onChange={(e) => setDial(e.currentTarget.value)}>
            {COUNTRIES.map((c) => <option key={c.code} value={c.code}>{c.code} {c.dial}</option>)}
          </select>
          <input id="op-phone" name="phone" autocomplete="tel-national" type="tel" inputMode="tel" placeholder="6273 12345" value={f.phone} onInput={set('phone')} maxlength={30} />
        </div>
        {field('vatId', t('Umsatzsteuer- oder Wirtschafts-ID (falls vorhanden)'), { maxlength: '40' })}
        {vatHint(f.vatId) && <p class="tiny muted" role="status">{vatHint(f.vatId)}</p>}
        {f.kind === 'company' && field('register', t('Register und Nummer (falls eingetragen)'), { maxlength: '120' })}
        {f.kind === 'person' && (
          <label class="check"><input type="checkbox" checked={publish} onChange={(e) => setPublish(e.currentTarget.checked)} /> <span>{branded(tl('Name, Anschrift und E-Mail öffentlich als Impressum zeigen. Nötig, sobald der Server nicht nur dir und deiner Familie dient (zum Beispiel Freunde, Verein, Kunden); das lässt sich später unter Über backsAIde und Export umschalten.'))}</span></label>
        )}
        <p class="tiny muted">{isPublic
          ? tl('Name, Anschrift und E-Mail stehen auf der Impressum-Seite dieses Servers und sind für jeden sichtbar, der die Adresse aufruft.')
          : tl('Ohne Haken bleiben Name, Anschrift und E-Mail verschlüsselt auf dem Server; öffentlich steht nur „Privater Server“. Dient der Server nur dir und deiner Familie, ist kein Impressum vorgeschrieben (§ 5 DDG, § 18 Abs. 1 MStV).')} {tl('Die Angaben selbst lassen sich später nur durch eine Neuinstallation ändern (neue Server-ID).')}</p>
        <details><summary>{tl('Lizenz der Software (GNU AGPL-3.0) lesen')}</summary><LegalText doc="bedingungen" /></details>
        <label class="check"><input type="checkbox" checked={ok} onChange={(e) => setOk(e.currentTarget.checked)} /> {tl('Ich habe die Lizenz der Software (GNU AGPL-3.0) gelesen. Die Datenschutzhinweise (sie nennen mich als Verantwortlichen) habe ich zur Kenntnis genommen.')}</label>
        {err && <p class="err" role="alert">{err}</p>}
        <button class="primary" type="submit" disabled={busy}>{t('Einrichtung abschließen')}</button>
      </form>
      {askEl}
    </div>
  );
}
