import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import { ApiError, api, nativeBridge } from '../api.js';
import { useShareInfo, useShareOrigin } from '../public-origin.js';
import type { AdminTab } from './types.js';
import { Hint, useConfirm, when, type Say } from '../common.js';
import { Icon, WarnMark } from '../icons.js';
import { CopyButton } from './auth.js';
import { branded } from './brand.js';
import { browserOnlyText } from './browser-only.js';
import { fmt, fmtDate, locale, t, ts } from '../i18n.js';

/**
 * 7.5.0 (plan item 13): the backup centre ("Sicherung") and the self-monitoring ("Zustand") of the Verwaltung, and the
 * admin banner when a check is not green. The server decides and checks everything (zustand/center.ts); this page only
 * shows numbers, states and the folders, never note content.
 */

type State = 'off' | 'green' | 'yellow' | 'red';
export interface Check { name: string; state: State; value: number | null; why?: string }
export interface Report { overall: 'ok' | 'warning' | 'critical'; at: number; checks: Check[]; history: { day: string; checks: Record<string, State> }[] }
interface BackupRow { at: number; kind: 'auto' | 'manual'; result: 'made' | 'unchanged' | 'failed'; error: string | null; bytes: number | null; kept: number | null; second: 'off' | 'ok' | 'failed'; secondError: string | null; ms: number }
interface RestoreTest { at: number; result: 'ok' | 'failed'; error: string | null; files: number; bytes: number; sqlite: number; directory: 'ok' | 'old-key' | 'other-key' | 'skipped' | 'failed'; ms: number }
interface Overview {
  primary: { path: string | null; fromEnv: boolean; kept: number; bytes: number };
  second: { path: string | null; fromEnv: boolean; kept: number; reachable: boolean | null; last: { at: number; ok: boolean; error: string | null } | null };
  keep: number;
  /** 9.0.0: `result` "none" before the first backup (older servers send no result). */
  last: { at: string | null; checkedAt: string | null; error: string | null; bytes: number | null; result?: 'ok' | 'error' | 'none' };
  history: BackupRow[];
  restoreTest: RestoreTest | null;
  busy: 'backup' | 'test' | null;
  nextManualIn: number;
}

// German wording; translated where it is shown.
const CHECK_LABEL: Record<string, string> = {
  backup: 'Sicherung',
  second: 'Zweiter Ort',
  disk: 'Speicherplatz',
  memory: 'Arbeitsspeicher',
  tls: 'Zertifikat',
  rechner: 'Rechner-Agent',
  signins: 'Fehlanmeldungen',
  restarts: 'Neustarts',
  restore: 'Rücksicherungs-Test',
  // 7.6.0
  domain: 'Eigene Adresse',
  clock: 'Uhrzeit',
  pi: 'Raspberry Pi',
  writable: 'Datenträger beschreibbar',
  // 8.3.0
  systemteile: 'Systemteile des Agenten-Cockpits',
  // 8.5.0
  ct: 'Fremde Zertifikate',
  wake: 'Aufwecken aus dem Standby',
};
const STATE_LABEL: Record<State, string> = { off: 'aus', green: 'in Ordnung', yellow: 'Warnung', red: 'kritisch' };
/** 9.0.0: the one step that helps with a check, where the Verwaltung has it (a tab of this page). */
const CHECK_TAB: Record<string, AdminTab> = { backup: 'backup', second: 'backup', restore: 'backup' };

/** The admin page opens on this tab once (the banner's button). */
let wantTab: AdminTab | null = null;
export function requestAdminTab(tab: AdminTab): void {
  wantTab = tab;
}
export function takeAdminTab(): AdminTab | null {
  const x = wantTab;
  wantTab = null;
  return x;
}

const mb = (n: number): string => `${(n / 1024 ** 2).toLocaleString(locale(), { maximumFractionDigits: 1 })} MB`;

function checkValue(c: Check): string {
  // 8.3.0: the server never installs the cockpit's root parts itself; the admin runs one fixed command.
  if (c.name === 'systemteile' && c.why === 'update') return t('neue Version bereit: als Administrator auf dem Server „sudo backsaide-systemteile“ ausführen');
  if (c.name === 'systemteile' && c.why === 'installer') return t('neue Version bereit: den Installer von backsAIde einmal erneut ausführen (er richtet den Befehl „sudo backsaide-systemteile“ ein)');
  if (c.why === 'no_target') return t('kein Sicherungsordner eingerichtet');
  if (c.why === 'pending') return t('erste Sicherung folgt in Kürze');
  if (c.why === 'unreachable') return t('Ordner nicht erreichbar');
  if (c.why === 'not_mounted') return t('Stick oder Netzwerkordner nicht eingehängt (anderes Laufwerk als bei der ersten Kopie)');
  // 7.6.0: the new checks say what they mean.
  if (c.why === 'other_server') return t('Unter deiner Adresse antwortet ein anderer backsAIde-Server (Router oder DNS zeigen woanders hin).');
  if (c.why === 'foreign_cert') return t('In den öffentlichen Zertifikatslisten steht ein Zertifikat für deine Adresse, das dieser Server nie gezeigt hat. Jemand könnte deine Adresse umleiten wollen. Prüfe es unter crt.sh und sperre im Zweifel die Schlüssel deiner Geräte. Kommt es von dir (neues Zertifikat noch nicht im Einsatz), verschwindet die Meldung, sobald es läuft.');
  if (c.why === 'ct_no_own_cert') return t('Dieser Server kennt sein öffentliches Zertifikat nicht (es liegt bei einem Proxy, den er nicht erreicht). Dann fehlen zwei Schutzschichten: Der Server-Ausweis ist nicht an die Verbindung gebunden, und die Zertifikatslisten werden nicht geprüft. Abhilfe: BSA_TLS_CERT_PUBLIC auf die Zertifikatsdatei des Proxys setzen (z. B. /etc/letsencrypt/live/<Adresse>/fullchain.pem) oder BSA_TLS_PROBE auf seine Adresse (Rechner:Port).');
  if (c.why === 'ct_unknown') return t('Die öffentlichen Zertifikatslisten (crt.sh) waren nicht erreichbar. Der nächste Versuch läuft von selbst.');
  if (c.name === 'ct' && c.state === 'green') return t('keine fremden Zertifikate für deine Adresse');
  if (c.why === 'wol_off') return t('Dieser PC lässt sich nicht aufwecken: Bei keiner Netzwerkkarte ist „Wake on Magic Packet“ an. Schläft er, erreichen ihn deine Geräte erst wieder, wenn er von selbst aufwacht. Einschalten: Geräte-Manager › Netzwerkadapter › Eigenschaften › Energieverwaltung und Erweitert, dazu im BIOS „Wake on LAN“. Oder Standby für diesen PC ausschalten.');
  if (c.name === 'wake' && c.state === 'green') return t('dein Rechner-Agent und die App wecken ihn im Heimnetz');
  if (c.name === 'domain' && c.state === 'yellow') return t('Die eigene Adresse antwortet nicht ({w}). Von innen kann das am Router liegen; von außen prüft es Uptime Kuma.', { w: c.why ?? '' });
  if (c.name === 'domain' && c.state === 'green') return t('führt zu diesem Server');
  if (c.why === 'not_synced') return t('nicht mit einem Zeitserver abgeglichen: die Codes der Authenticator-App können dann scheitern');
  if (c.name === 'clock' && c.state === 'green') return t('mit Zeitserver abgeglichen');
  if (c.why === 'undervoltage') return t('Unterspannung jetzt: Netzteil zu schwach oder Kabel schlecht');
  if (c.why === 'undervoltage_past') return t('seit dem Start gab es Unterspannung: Netzteil prüfen');
  if (c.why === 'hot') return t('{n} °C: zu warm, Kühlung prüfen', { n: c.value ?? '' });
  if (c.why === 'read_only') return t('Der Datenordner ist nur noch lesbar: Speicherkarte oder Platte geht kaputt. Sofort sichern!');
  if (c.name === 'writable' && c.state === 'green') return t('ja');
  if (c.why === 'renew') return t('noch {n} Tage gültig, die automatische Erneuerung klappt offenbar nicht', { n: c.value ?? '' });
  if (c.value === null) return c.why ? t('Grund: {w}', { w: c.why }) : '';
  switch (c.name) {
    case 'backup': return t('vor {n} Std.', { n: c.value });
    case 'disk':
    case 'memory': return t('{n} % belegt', { n: c.value });
    case 'tls': return t('noch {n} Tage gültig', { n: c.value });
    case 'pi': return t('{n} °C', { n: c.value });
    case 'rechner': return c.value === 0 ? t('verbunden') : t('seit {n} Std. getrennt', { n: c.value });
    case 'signins': return t('{n} in 24 Std.', { n: c.value });
    case 'restarts': return t('{n} in 24 Std.', { n: c.value });
    default: return fmt(c.value);
  }
}

/**
 * 9.0.0 (design audit P2.10): a check's text in two parts, the first sentence to read at once and the rest behind
 * "Mehr erfahren". Short texts stay whole.
 */
export function splitText(s: string): [string, string] {
  if (s.length <= 110) return [s, ''];
  const i = s.indexOf('. ');
  if (i < 0 || i > 180) return [s, ''];
  return [s.slice(0, i + 1), s.slice(i + 2)];
}

function errText(e: unknown): string {
  if (!(e instanceof ApiError)) return t('Server nicht erreichbar.');
  const msgs: Record<string, string> = {
    no_target: 'Es ist noch kein Sicherungsordner eingerichtet.',
    busy: 'Gerade läuft schon eine Sicherung oder ein Test.',
    slow_down: 'Bitte kurz warten und dann noch einmal versuchen.',
    rate: 'Eine Sicherung „Jetzt“ geht höchstens alle zwei Minuten.',
    no_backup: 'Es gibt noch keine Sicherung zum Testen.',
    no_space: 'Für den Test ist nicht genug Platz frei (er braucht etwa die Größe der Sicherung).',
    from_env: 'Dieser Ordner ist in der Server-Umgebung festgelegt und lässt sich hier nicht ändern.',
    target_not_absolute: 'Bitte den vollständigen Pfad angeben (zum Beispiel /mnt/usb/sicherung, E:/Sicherung oder einen Netzwerkordner).',
    target_missing: 'Diesen Ordner gibt es nicht.',
    target_not_dir: 'Das ist kein Ordner.',
    target_not_writable: 'Der Server darf in diesen Ordner nicht schreiben.',
    target_inside_data: 'Der Ordner liegt im Datenordner des Servers. Bitte einen Ordner außerhalb wählen.',
    target_inside_backup: 'Der Ordner liegt im anderen Sicherungsordner (oder umgekehrt).',
    target_same: 'Das ist schon der andere Sicherungsordner.',
    target_invalid: 'Ungültiger Pfad.',
    forbidden: 'Dafür fehlt dir das Recht.',
    // 8.3.0: heartbeat
    consent_required: 'Bitte zuerst das Einverständnis ankreuzen. Ohne Häkchen wird nichts gespeichert und nichts gesendet.',
    invalid_url: 'Bitte die vollständige Adresse des Dienstes einfügen (beginnt mit https://).',
    http_public: 'Ohne Verschlüsselung (http://) geht das nur zu einem Dienst im eigenen Heimnetz. Bitte eine https://-Adresse nehmen.',
    invalid_kind: 'Bitte die Art des Dienstes wählen.',
    not_set: 'Es ist noch kein Dienst eingerichtet.',
  };
  if (e.code === 'browser_only') return browserOnlyText('Verwaltung');
  const m = msgs[e.code];
  return m ? t(m) : t('Das ging nicht ({s}).', { s: e.status });
}

/** The backup centre. */
export function SicherungPanel({ isOwner, say }: { isOwner: boolean; say: Say }) {
  const [d, setD] = useState<Overview | null>(null);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [keep, setKeep] = useState('');
  const [primary, setPrimary] = useState('');
  const [second, setSecond] = useState('');
  // 7.5.0: a field the person typed in is not filled again by the reload in the background (an emptied field came back
  // with the old folder and was saved like that).
  const typed = useRef({ keep: false, primary: false, second: false });
  const [ask, askEl] = useConfirm();
  const load = useCallback(() => {
    api<Overview>('GET', '/v3/admin/sicherung').then((r) => {
      setD(r);
      setErr('');
      if (!typed.current.keep) setKeep(String(r.keep));
      if (!typed.current.primary) setPrimary(r.primary.fromEnv ? '' : (r.primary.path ?? ''));
      if (!typed.current.second) setSecond(r.second.fromEnv ? '' : (r.second.path ?? ''));
    }).catch((e: unknown) => setErr(errText(e)));
  }, []);
  useEffect(() => {
    load();
    const timer = setInterval(() => { if (document.visibilityState !== 'hidden') load(); }, d?.busy ? 2000 : 30_000);
    return () => clearInterval(timer);
  }, [load, d?.busy]);
  const run = async (path: string, done: string): Promise<void> => {
    try {
      await api('POST', path);
      setMsg(done);
      load();
    } catch (e) {
      setMsg(errText(e));
    }
  };
  const saveTargets = async (which: 'primary' | 'second', value: string): Promise<void> => {
    try {
      await api('PUT', '/v3/admin/sicherung/ziele', { [which]: value.trim() === '' ? null : value.trim() });
      typed.current[which] = false;
      setMsg(t('Gespeichert.'));
      load();
    } catch (e) {
      setMsg(errText(e));
    }
  };
  const saveKeep = async (): Promise<void> => {
    const k = Number(keep);
    if (!Number.isInteger(k) || k < 1 || k > 60) return setMsg(t('Anzahl 1 bis 60.'));
    if (d && k < d.keep && !(await ask({ text: t('Nur noch {k} Sicherungen behalten? Beim nächsten Durchlauf werden die älteren gelöscht.', { k }), okText: t('Speichern'), danger: true }))) return;
    try {
      await api('POST', '/v2/backup/config', { keep: k });
      setMsg(t('Gespeichert.'));
      load();
    } catch {
      setMsg(t('Das ging nicht. Bitte noch einmal versuchen.'));
    }
  };
  if (err) return <><p class="err" role="alert">{err}</p><div class="actions"><button onClick={load}>{t('Neu laden')}</button></div></>;
  if (!d) return <p class="muted" role="status">{t('Lade …')}</p>;
  const lastRow = d.history[0];
  const rt = d.restoreTest;
  // 9.0.0 (design audit F6): "in Ordnung" only for a backup that was written; none yet: no result line at all.
  const result = d.last.result ?? (d.last.error ? 'error' : d.last.at ? 'ok' : 'none');
  return (
    <div class="sicherung">
      <Hint more={t('Der Server sichert sich jeden Tag selbst: Er hält dafür kurz alle Schreibvorgänge an, schreibt die Sicherung, liest sie zur Prüfung vollständig zurück und kopiert sie danach an den zweiten Ort, wenn einer eingerichtet ist. Die Sicherungen sind verschlüsselt wie die Daten auf dem Server.')}>{t('Tägliche Sicherung des ganzen Servers, geprüft nach dem Schreiben.')}</Hint>
      <h3>{t('Letzte Sicherung')}</h3>
      {!d.primary.path ? <p class="warn">{t('Es ist noch kein Sicherungsordner eingerichtet. Ohne ihn sichert sich der Server nicht selbst.')}</p> : (
        <ul class="plain list" data-backup-last>
          <li>{d.last.at ? t('Zuletzt geschrieben: {d}', { d: when(d.last.at) }) : t('Noch keine Sicherung geschrieben.')}{d.last.checkedAt && d.last.checkedAt !== d.last.at ? ` · ${t('zuletzt geprüft: {d}', { d: when(d.last.checkedAt) })}` : ''}</li>
          {result === 'error' && <li data-backup-result="error"><span class="err">{t('Der letzte Versuch ist fehlgeschlagen (Grund: {w}).', { w: d.last.error ?? '?' })}</span></li>}
          {result === 'ok' && <li data-backup-result="ok">{t('Ergebnis: in Ordnung')}</li>}
          {d.last.bytes !== null && <li>{t('Größe: {s}', { s: mb(d.last.bytes) })}</li>}
          <li>{t('{n} Sicherungen aufbewahrt ({s} zusammen), höchstens {k}.', { n: d.primary.kept, s: mb(d.primary.bytes), k: d.keep })}</li>
          <li>{t('Ordner: {p}', { p: d.primary.path })}</li>
        </ul>
      )}
      <div class="actions">
        <button class="primary" disabled={!d.primary.path || d.busy !== null || d.nextManualIn > 0} onClick={() => void run('/v3/admin/sicherung/jetzt', t('Die Sicherung läuft. Das Ergebnis erscheint hier.'))}>{d.busy === 'backup' ? t('Sichert …') : t('Jetzt sichern')}</button>
        <button disabled={!d.primary.path || d.busy !== null || d.primary.kept === 0} onClick={() => void run('/v3/admin/sicherung/test', t('Der Rücksicherungs-Test läuft. Das Ergebnis erscheint hier.'))}>{d.busy === 'test' ? t('Testet …') : t('Rücksicherung testen')}</button>
      </div>
      <p class="muted tiny">{t('Der Test entpackt die neueste Sicherung in einen leeren Ordner, prüft jede Datei, die Datenbanken und (bei geöffnetem Server) das Benutzerverzeichnis und löscht den Ordner danach. Deine Daten bleiben unberührt.')}</p>
      {rt && (
        <p role="status" class={rt.result === 'ok' ? '' : 'err'}>
          {rt.result === 'ok'
            ? t('Rücksicherungs-Test vom {d}: bestanden ({f} Dateien, {q} Datenbanken, Verzeichnis {v}).', { d: fmtDate(rt.at), f: rt.files, q: rt.sqlite, v: rt.directory === 'ok' ? t('geöffnet') : rt.directory === 'old-key' ? t('geöffnet mit dem Hauptschlüssel von vor der Erneuerung') : rt.directory === 'other-key' ? t('nicht geprüft, die Sicherung stammt von vor einer Erneuerung des Hauptschlüssels; zurückspielen kannst du sie mit einem Gerät oder Reserveschlüssel, das es damals schon gab') : t('nicht geprüft, Server gesperrt') })
            : t('Rücksicherungs-Test vom {d}: FEHLGESCHLAGEN (Grund: {w}). Die Sicherung ist so nicht brauchbar; mach eine neue und prüfe den Speicher.', { d: fmtDate(rt.at), w: rt.error ?? '?' })}
        </p>
      )}
      {msg && <p role="status">{msg}</p>}

      <h3>{t('Aufbewahrung')}</h3>
      {isOwner ? (
        <div class="field-line">
          <label>{t('Sicherungen behalten (1 bis 60)')} <input name="keep" autocomplete="off" type="number" min={1} max={60} value={keep} onInput={(e) => { typed.current.keep = true; setKeep(e.currentTarget.value); }} /></label>
          <button onClick={() => void saveKeep()}>{t('Speichern')}</button>
        </div>
      ) : <p>{t('Es werden die neuesten {k} Sicherungen behalten (einstellbar vom Besitzer des Servers).', { k: d.keep })}</p>}

      <h3>{t('Sicherungsordner')}</h3>
      {d.primary.fromEnv ? <p>{t('{p} (festgelegt in der Server-Umgebung, BSA_BACKUP_DIR)', { p: d.primary.path ?? '' })}</p> : isOwner ? (
        <div class="field-line">
          <label>{t('Ordner auf dem Server')} <input name="primary" autocomplete="off" spellcheck={false} value={primary} placeholder="/mnt/sicherung" onInput={(e) => { typed.current.primary = true; setPrimary(e.currentTarget.value); }} /></label>
          <button onClick={() => void saveTargets('primary', primary)}>{t('Speichern')}</button>
        </div>
      ) : <p>{d.primary.path ?? t('nicht eingerichtet')}</p>}

      <h3>{t('Zweiter Ort')}</h3>
      <p class="muted">{t('Ein USB-Stick oder ein Netzwerkordner. Nach jeder geprüften Sicherung legt der Server dort eine Kopie ab und vergleicht sie mit dem Original. Klappt das nicht, gibt es eine Warnung; die Sicherung im ersten Ordner bleibt gültig.')}</p>
      {d.second.fromEnv ? <p>{t('{p} (festgelegt in der Server-Umgebung, BSA_BACKUP_DIR2)', { p: d.second.path ?? '' })}</p> : isOwner ? (
        <div class="field-line">
          <label>{t('Zweiter Ordner (leer = aus)')} <input name="second" autocomplete="off" spellcheck={false} value={second} placeholder="/media/usb/backsaide" onInput={(e) => { typed.current.second = true; setSecond(e.currentTarget.value); }} /></label>
          <button onClick={() => void saveTargets('second', second)}>{t('Speichern')}</button>
        </div>
      ) : <p>{d.second.path ?? t('nicht eingerichtet')}</p>}
      {d.second.path && (
        <p class={d.second.reachable === false || d.second.last?.ok === false ? 'err' : ''}>
          {d.second.reachable === false ? t('Der zweite Ordner ist gerade nicht erreichbar (Stick abgezogen oder Netzwerk getrennt?).')
            : d.second.last ? (d.second.last.ok ? t('Letzte Kopie am {d}: geprüft, in Ordnung. {n} Sicherungen dort.', { d: fmtDate(d.second.last.at), n: d.second.kept }) : t('Letzte Kopie am {d}: fehlgeschlagen (Grund: {w}).', { d: fmtDate(d.second.last.at), w: d.second.last.error ?? '?' }))
              : t('Noch keine Kopie dort; sie folgt mit der nächsten Sicherung.')}
        </p>
      )}

      <h3>{t('Verlauf')}</h3>
      {d.history.length === 0 ? <p class="muted">{t('Noch keine Sicherung in den letzten 30 Tagen.')}</p> : (
        <table class="plain">
          <thead><tr><th>{t('Zeit')}</th><th>{t('Art')}</th><th>{t('Ergebnis')}</th><th>{t('Größe')}</th><th>{t('Zweiter Ort')}</th></tr></thead>
          <tbody>
            {d.history.map((r) => (
              <tr key={`${r.at}-${r.kind}`}>
                <td>{fmtDate(r.at)}</td>
                <td>{r.kind === 'manual' ? t('von Hand') : t('automatisch')}</td>
                <td class={r.result === 'failed' ? 'err' : ''}>{r.result === 'made' ? t('geschrieben und geprüft') : r.result === 'unchanged' ? t('unverändert') : t('fehlgeschlagen ({w})', { w: r.error ?? '?' })}</td>
                <td>{r.bytes !== null ? mb(r.bytes) : '–'}</td>
                <td class={r.second === 'failed' ? 'err' : ''}>{r.second === 'ok' ? t('kopiert') : r.second === 'failed' ? t('fehlgeschlagen ({w})', { w: r.secondError ?? '?' }) : '–'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {lastRow && <p class="muted tiny">{t('Dauer der letzten: {s} s', { s: Math.max(1, Math.round(lastRow.ms / 1000)) })}</p>}
      {askEl}
      <div class="actions"><button onClick={() => { load(); say(t('Neu geladen.')); }}>{t('Neu laden')}</button></div>
    </div>
  );
}

/**
 * The current checks, a 30-day strip per check and the status address for outside monitors. 9.0.0 (design audit P2.10):
 * what needs the admin first (a red triangle, a title, one sentence and one step), then what is fine, then the checks
 * that are off, folded; long explanations behind "Mehr erfahren".
 */
export function ZustandPanel({ say, onTab }: { say: Say; onTab?(tab: AdminTab): void }) {
  const [r, setR] = useState<Report | null>(null);
  const [err, setErr] = useState('');
  const load = useCallback(() => {
    api<Report>('GET', '/v3/admin/zustand').then((x) => { setR(x); setErr(''); }).catch((e: unknown) => setErr(errText(e)));
  }, []);
  useEffect(() => {
    load();
    const timer = setInterval(() => { if (document.visibilityState !== 'hidden') load(); }, 60_000);
    return () => clearInterval(timer);
  }, [load]);
  if (err) return <><p class="err" role="alert">{err}</p><div class="actions"><button onClick={load}>{t('Neu laden')}</button></div></>;
  if (!r) return <p class="muted" role="status">{t('Lade …')}</p>;
  // Oldest day first, 30 days.
  const days = [...r.history].reverse();
  const label = (c: Check): string => t(CHECK_LABEL[c.name] ?? c.name);
  // Red before yellow; the order of the server within each.
  const problems = [...r.checks.filter((c) => c.state === 'red'), ...r.checks.filter((c) => c.state === 'yellow')];
  const fine = r.checks.filter((c) => c.state === 'green');
  const off = r.checks.filter((c) => c.state === 'off');
  return (
    <div class="zustand">
      <div class="z-head">
        <p><strong>{r.overall === 'ok' ? t('Alles in Ordnung.') : r.overall === 'warning' ? t('Es gibt Warnungen.') : t('Etwas ist kritisch.')}</strong> <span class="muted tiny">{t('Stand {d}', { d: fmtDate(r.at) })}</span></p>
        <div class="actions">
          <button onClick={load}>{t('Neu prüfen')}</button>
          <RestartServer say={say} />
        </div>
      </div>
      <div class="z-checks" role="group" aria-label={t('Prüfungen')}>
        {problems.length > 0 && (
          <section class="z-card z-problems">
            <h3>{problems.length === 1 ? t('1 Ding braucht dich') : t('{n} Dinge brauchen dich', { n: problems.length })}</h3>
            <ul class="plain">
              {problems.map((c) => {
                const [short, more] = splitText(checkValue(c));
                const tab = CHECK_TAB[c.name];
                return (
                  <li key={c.name} class="z-problem" data-check={c.name} data-state={c.state}>
                    <WarnMark class="z-tri" label={t(STATE_LABEL[c.state])} />
                    <div class="z-text">
                      <strong>{label(c)}</strong>
                      {short && <p class="muted">{branded(short)}</p>}
                      {more && <details class="more"><summary>{t('Mehr erfahren')}</summary><p>{branded(more)}</p></details>}
                    </div>
                    {tab && onTab && <button class="soft" onClick={() => onTab(tab)}>{t('Sicherung öffnen')}</button>}
                  </li>
                );
              })}
            </ul>
          </section>
        )}
        <div class="z-grid">
          {fine.length > 0 && (
            <section class="z-card">
              <h3>{t('In Ordnung')} <span class="badge ok">{fine.length}</span></h3>
              <ul class="plain">
                {fine.map((c) => {
                  const [short, more] = splitText(checkValue(c));
                  return (
                    <li key={c.name} class="z-line" data-check={c.name} data-state={c.state}>
                      <span>{label(c)}</span>
                      <span class="z-val"><Icon name="check" size={14} class="z-ok" />{short ? branded(short) : t('in Ordnung')}</span>
                      {more && <details class="more"><summary>{t('Mehr erfahren')}</summary><p>{branded(more)}</p></details>}
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
          {off.length > 0 && (
            <section class="z-card">
              <h3>{t('Nicht eingerichtet')} <span class="badge">{off.length}</span></h3>
              <details class="z-off">
                <summary>{off.length === 1 ? t('1 Prüfung ausgeschaltet') : t('{n} Prüfungen ausgeschaltet', { n: off.length })}</summary>
                <ul class="plain">
                  {off.map((c) => {
                    const tab = CHECK_TAB[c.name];
                    return (
                      <li key={c.name} class="z-line" data-check={c.name} data-state={c.state}>
                        <span>{label(c)}</span>
                        {tab && onTab ? <button class="link" onClick={() => onTab(tab)}>{t('Einrichten')} ›</button> : <span class="muted">{t('aus')}</span>}
                      </li>
                    );
                  })}
                </ul>
              </details>
            </section>
          )}
        </div>
      </div>
      <h3>{t('Verlauf (30 Tage)')}</h3>
      {days.length === 0 ? <p class="muted">{t('Noch kein Verlauf.')}</p> : (
        <div class="z-history">
          <table class="plain" aria-label={t('Verlauf (30 Tage)')}>
            <tbody>
              {r.checks.map((c) => (
                <tr key={c.name}>
                  <td>{label(c)}</td>
                  <td class="z-strip">
                    {days.map((d) => {
                      const s = d.checks[c.name] ?? 'off';
                      return <span key={d.day} class={`z-day z-${s}`} title={`${d.day}: ${t(STATE_LABEL[s])}`} />;
                    })}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p class="muted tiny">{t('Ein Streifen je Tag, die schlechteste Stufe des Tages. Grau: aus oder keine Daten.')}</p>
      <PairingAddress />
      <StatusAddress say={say} />
      <Lebenszeichen say={say} />
      <Aufwecken say={say} />
    </div>
  );
}

interface RestartInfo { restartsItself: boolean; restarting: boolean }

/**
 * 9.0.0 (design audit F2): restart the server without a new master key. Only shown when the server says a service
 * manager starts it again; asks first and says that the server is locked afterwards. The server refuses the step from
 * the app (browser only), so the app says where it is done instead of offering a button that fails.
 */
export function RestartServer({ say }: { say: Say }) {
  const [info, setInfo] = useState<RestartInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [ask, askEl] = useConfirm();
  useEffect(() => void api<RestartInfo>('GET', '/v2/server/restart').then(setInfo).catch(() => setInfo(null)), []);
  if (!info?.restartsItself) return null;
  if (nativeBridge()) return <p class="muted tiny" data-restart-app>{browserOnlyText('Verwaltung › Zustand')}</p>;
  const run = async (): Promise<void> => {
    if (!(await ask({ text: t('Den Server jetzt neu starten? Alle Verbindungen brechen kurz ab. Danach ist der Server gesperrt, bis sich ein Admin anmeldet.'), okText: t('Jetzt neu starten'), danger: true }))) return;
    setBusy(true);
    try {
      await api('POST', '/v2/server/restart', { confirm: true });
      setInfo({ ...info, restarting: true });
      say(t('Der Server startet neu. Melde dich in einer Minute wieder an.'));
    } catch (e) {
      say(restartError(e));
      setBusy(false);
    }
  };
  return (
    <>
      <button class="danger" data-server-restart disabled={busy || info.restarting} onClick={() => void run()}>{info.restarting ? t('Startet neu …') : t('Server neu starten')}</button>
      {askEl}
    </>
  );
}

/** The refusals of POST /v2/server/restart in words. */
export function restartError(e: unknown): string {
  if (!(e instanceof ApiError)) return t('Server nicht erreichbar.');
  if (e.code === 'restarting') return t('Der Server startet gerade schon neu. Melde dich in einer Minute wieder an.');
  if (e.code === 'no_self_restart') return t('Dieser Server kann sich nicht selbst neu starten. Starte ihn bitte selbst neu: den Dienst neu starten (etwa „sudo systemctl restart backsaide“) oder unter Windows das Fenster des Servers schließen und ihn wieder starten.');
  if (e.code === 'browser_only') return browserOnlyText('Verwaltung › Zustand');
  return errText(e);
}

/**
 * 8.6.0 (security review LOW 3): which address pairing links, QR codes and the Claude connector carry. The server names
 * one only when BSA_PUBLIC_URL is set or its domain self-test confirmed a certificate name; else the browser's own.
 */
export function PairingAddress() {
  const a = useShareInfo();
  if (!a) return null;
  return (
    <>
      <h3>{t('Adresse zum Koppeln')}</h3>
      {a.publicUrl && !a.home ? (
        <p data-pairing-address>{t('Koppel-Links, QR-Codes und der Claude-Konnektor nutzen:')} <code>{a.publicUrl}</code></p>
      ) : (
        <p data-pairing-address class="muted">{a.home ? t('Heimnetz-Server: Koppel-Links nutzen die Adresse, unter der du gerade angemeldet bist.') : t('Keine bestätigte öffentliche Adresse. Koppel-Links nutzen die Adresse, unter der du gerade angemeldet bist. Abhilfe: BSA_PUBLIC_URL setzen oder die Domain-Prüfung grün bekommen.')}</p>
      )}
    </>
  );
}

function StatusAddress({ say }: { say: Say }) {
  const [info, setInfo] = useState<{ enabled: boolean; createdAt: number | null } | null>(null);
  const [shown, setShown] = useState<string | null>(null);
  const [ask, askEl] = useConfirm();
  // 8.6.0: monitoring programs sit outside, so the address carries the server's public address when there is one.
  const origin = useShareOrigin();
  const load = useCallback(() => void api<{ enabled: boolean; createdAt: number | null }>('GET', '/v3/admin/zustand/status-url').then(setInfo).catch(() => undefined), []);
  useEffect(load, [load]);
  const make = async (): Promise<void> => {
    if (info?.enabled && !(await ask({ text: t('Neue Statusadresse erzeugen? Die bisherige funktioniert dann sofort nicht mehr.'), okText: t('Neu erzeugen') }))) return;
    try {
      const r = await api<{ token: string }>('POST', '/v3/admin/zustand/status-url');
      setShown(`${origin}/v3/status/${r.token}`);
      load();
    } catch (e) {
      say(errText(e));
    }
  };
  const off = async (): Promise<void> => {
    try {
      await api('DELETE', '/v3/admin/zustand/status-url');
      setShown(null);
      load();
    } catch (e) {
      say(errText(e));
    }
  };
  return (
    <>
      <h3>{t('Statusadresse für Überwachungsprogramme')}</h3>
      <Hint more={t('Programme wie Uptime Kuma fragen diese Adresse regelmäßig ab. Die Antwort enthält nur den Gesamtzustand und die Namen und Stufen der Prüfungen, keine Pfade, Namen oder Inhalte. In Uptime Kuma: neuer Monitor „HTTP(s) - Schlüsselwort“, Adresse einfügen, Schlüsselwort „ok“, Intervall 5 Minuten.')}>{t('Aus, bis du eine erzeugst.')}</Hint>
      <p>{info?.enabled ? t('Eingeschaltet seit {d}.', { d: info.createdAt ? fmtDate(info.createdAt) : '?' }) : t('Ausgeschaltet.')}</p>
      {shown && (
        <div class="card" role="region" aria-label={t('Statusadresse')}>
          <p><strong>{ts('Statusadresse (wird nur jetzt angezeigt):')}</strong> <code class="secret" data-status-url>{shown}</code><CopyButton text={shown} what={t('Statusadresse')} /></p>
          <p class="muted">{ts('Wer diese Adresse kennt, sieht den Zustand deines Servers (keine Inhalte). Gib sie nur in dein Überwachungsprogramm ein.')}</p>
        </div>
      )}
      <div class="actions">
        <button onClick={() => void make()}>{info?.enabled ? t('Neu erzeugen') : t('Statusadresse erzeugen')}</button>
        {info?.enabled && <button onClick={() => void off()}>{t('Abschalten')}</button>}
      </div>
      {askEl}
    </>
  );
}

interface LzInfo { enabled: boolean; kind: 'healthchecks' | 'kuma' | null; url: string | null; consentAt: number | null; lastOk: number | null; lastError: { at: number; code: string } | null; lastAlarm: { at: number; kind: string } | null }

/**
 * 8.5.0: waking from standby. This server's wake addresses, the Weckposten that may wake it (named to its devices, used
 * by the app on the way), and the computers this server itself may wake when it is a Weckposten.
 */
interface WeckenInfo { macs: string[]; posten: string; own: { macs: string[]; standby: boolean | null; container?: boolean } }

function Aufwecken({ say }: { say: Say }) {
  const [d, setD] = useState<WeckenInfo | null>(null);
  const [posten, setPosten] = useState('');
  const [macs, setMacs] = useState('');
  const load = (): void => void api<WeckenInfo>('GET', '/v3/admin/wecken').then((r) => {
    setD(r);
    setPosten(r.posten);
    setMacs(r.macs.join('\n'));
  }, () => setD(null));
  useEffect(load, []);
  const save = async (): Promise<void> => {
    try {
      await api('PUT', '/v3/admin/wecken', { posten: posten.trim(), macs: macs.split(/[\s,;]+/).map((m) => m.trim()).filter(Boolean) });
      say(t('Gespeichert.'));
      load();
    } catch (e) {
      say(errText(e));
    }
  };
  if (!d) return null;
  return (
    <section>
      <h3>{t('Aufwecken aus dem Standby')}</h3>
      {d.own.standby === false
        ? <p class="muted">{t('Dieser Server ist ein Raspberry Pi und schläft nie. Er eignet sich als Weckposten für andere Rechner.')}</p>
        : <Hint more={branded(t('Unterwegs geht das nur über den Router (FRITZ!Box: „Computer automatisch starten“) oder über einen Weckposten: ein zweites backsAIde-Gerät, das immer läuft.'))}>{t('Schläft dieser Server, wecken ihn dein Rechner-Agent und die App im Heimnetz von selbst.')}</Hint>}
      {/* 9.0.0 (design audit F3): in a container its own network card is a virtual one and wakes nothing. */}
      {d.own.container
        ? <p class="info" data-wake-container>{branded(t('backsAIde läuft in einem Container. Zum Aufwecken brauchst du die MAC-Adresse des Rechners, auf dem Docker läuft.'))}</p>
        : d.own.macs.length > 0 && <p class="muted" data-wake-macs>{t('Netzwerkkarten dieses Servers (MAC):')} <code>{d.own.macs.join(', ')}</code></p>}
      {d.own.standby !== false && (
        <label class="mail-field"><span>{t('Weckposten für diesen Server (https-Adresse, leer: keiner)')}</span><input value={posten} placeholder="https://backsaide.example.de" onInput={(e) => setPosten((e.target as HTMLInputElement).value)} /></label>
      )}
      <label class="mail-field"><span>{t('Dieser Server darf diese Rechner wecken (MAC-Adressen, je Zeile eine)')}</span><textarea rows={3} value={macs} onInput={(e) => setMacs((e.target as HTMLTextAreaElement).value)} /></label>
      <p class="muted tiny">{t('Nur eingetragene Rechner werden geweckt, jeder höchstens alle 20 Sekunden. Wer fragt, erfährt nicht, ob eine Adresse eingetragen ist.')}</p>
      <div class="actions"><button onClick={() => void save()}>{t('Speichern')}</button></div>
    </section>
  );
}

/**
 * 8.3.0: heartbeat and alerts to an outside monitoring service. The owner only (the server answers 403 to everybody
 * else, then nothing is shown). The address goes straight to the server and is only kept there; the page shows it masked.
 */
function Lebenszeichen({ say }: { say: Say }) {
  const [info, setInfo] = useState<LzInfo | null>(null);
  const [kind, setKind] = useState<'healthchecks' | 'kuma'>('healthchecks');
  const [url, setUrl] = useState('');
  const [consent, setConsent] = useState(false);
  const [msg, setMsg] = useState('');
  const load = useCallback(() => void api<LzInfo>('GET', '/v3/admin/zustand/lebenszeichen').then((x) => { setInfo(x); if (x.kind) setKind(x.kind); }).catch(() => setInfo(null)), []);
  useEffect(load, [load]);
  if (!info) return null;
  const save = async (): Promise<void> => {
    try {
      setInfo(await api<LzInfo>('PUT', '/v3/admin/zustand/lebenszeichen', { kind, url, consent }));
      setUrl('');
      setMsg(t('Gespeichert. Das erste Lebenszeichen geht mit „Test senden“ oder spätestens in 5 Minuten raus.'));
    } catch (e) {
      setMsg(errText(e));
    }
  };
  const test = async (): Promise<void> => {
    try {
      const r = await api<LzInfo & { ok: boolean; error: string | null }>('POST', '/v3/admin/zustand/lebenszeichen/test');
      setInfo(r);
      setMsg(r.ok ? t('Test gesendet, der Dienst hat ihn angenommen.') : t('Test fehlgeschlagen (Grund: {w}).', { w: r.error ?? '?' }));
    } catch (e) {
      setMsg(e instanceof ApiError && e.code === 'rate' ? t('Bitte kurz warten und dann noch einmal versuchen.') : errText(e));
    }
  };
  const off = async (): Promise<void> => {
    try {
      setInfo(await api<LzInfo>('DELETE', '/v3/admin/zustand/lebenszeichen'));
      setConsent(false);
      setMsg(t('Ausgeschaltet. Es wird nichts mehr gesendet.'));
    } catch (e) {
      say(errText(e));
    }
  };
  return (
    <>
      <h3>{t('Lebenszeichen und Alarm')}</h3>
      <Hint more={t('Der Server meldet sich alle 5 Minuten bei deinem Überwachungsdienst, auch wenn er gesperrt ist. Bleibt die Meldung aus, schlägt der Dienst Alarm (Server aus, Stromausfall, Netz weg). Zusätzlich schickt der Server kurze Alarmmeldungen bei vielen Fehlanmeldungen, kritischem Zustand, einem fehlgeschlagenen Update und nach einem unerwarteten Neustart, höchstens eine je Art und Stunde. Die Meldungen enthalten keine Namen, keine IP-Adressen und keine Inhalte.')}>{t('Aus, bis du einen Dienst einrichtest.')}</Hint>
      <p data-lebenszeichen={info.enabled ? 'on' : 'off'}>
        {info.enabled ? t('Eingeschaltet: {k}, Adresse {u}.', { k: info.kind === 'kuma' ? 'Uptime Kuma' : 'Healthchecks', u: info.url ?? '' }) : t('Ausgeschaltet.')}
      </p>
      {info.enabled && (
        <p class={info.lastError ? 'err' : 'muted'}>
          {info.lastOk ? t('Zuletzt erfolgreich gesendet: {d}.', { d: fmtDate(info.lastOk) }) : t('Noch nichts erfolgreich gesendet.')}
          {info.lastError ? ` ${t('Letzter Fehler am {d}: {w}.', { d: fmtDate(info.lastError.at), w: info.lastError.code })}` : ''}
        </p>
      )}
      <div class="field-line">
        <label>{t('Dienst')} <select name="lz-kind" value={kind} onChange={(e) => setKind(e.currentTarget.value === 'kuma' ? 'kuma' : 'healthchecks')}>
          <option value="healthchecks">{t('Healthchecks (healthchecks.io oder eigener Healthchecks-Server)')}</option>
          <option value="kuma">{t('Uptime Kuma (Push)')}</option>
        </select></label>
      </div>
      <div class="field-line">
        <label>{t('Ping-Adresse')} <input name="lz-url" type="url" autocomplete="off" spellcheck={false} value={url} placeholder={kind === 'kuma' ? 'https://kuma.example/api/push/…' : 'https://hc-ping.com/…'} onInput={(e) => setUrl(e.currentTarget.value)} /></label>
      </div>
      <p><label class="check"><input type="checkbox" name="lz-consent" checked={consent} onChange={(e) => setConsent(e.currentTarget.checked)} /> {t('Ich bin einverstanden, dass dieser Server regelmäßig ein Lebenszeichen und bei Störungen kurze Alarmmeldungen an diese Adresse schickt. Der Dienst sieht dabei die Adresse des Servers; es gelten seine Datenschutzbedingungen. Ich kann das jederzeit mit „Abschalten“ widerrufen, dann wird nichts mehr gesendet.')}</label></p>
      <div class="actions">
        <button disabled={!consent || !url.trim()} onClick={() => void save()}>{t('Speichern')}</button>
        {info.enabled && <button onClick={() => void test()}>{t('Test senden')}</button>}
        {info.enabled && <button onClick={() => void off()}>{t('Abschalten')}</button>}
      </div>
      {msg && <p role="status">{msg}</p>}
    </>
  );
}

/**
 * 7.5.1: the checks the admin banner names: red ones, and yellow ones that need something done. A first backup that is
 * only due ("pending") waits for the scheduler and is shown on the Zustand tab, not in a banner on every page.
 */
export function zustandBannerChecks(r: Report): Check[] {
  return r.checks.filter((c) => c.state === 'red' || (c.state === 'yellow' && c.why !== 'pending'));
}

/** The admin banner: what needs attention, in a few words. */
export function zustandBannerText(r: Report): string {
  const checks = zustandBannerChecks(r);
  // 8.3.0: only new cockpit parts: say the command right here.
  const parts = checks.find((c) => c.name === 'systemteile');
  if (parts && checks.length === 1) return parts.why === 'update' ? ts('Neue Systemteile des Agenten-Cockpits sind bereit. Zum Einspielen als Administrator auf dem Server ausführen: sudo backsaide-systemteile') : ts('Neue Systemteile des Agenten-Cockpits sind bereit. Zum Einspielen den Installer von backsAIde einmal erneut ausführen.');
  const bad = checks.map((c) => t(CHECK_LABEL[c.name] ?? c.name));
  return r.overall === 'critical'
    ? ts('Dein Server meldet ein ernstes Problem: {list}. Bitte unter Verwaltung, Zustand nachsehen.', { list: bad.join(', ') })
    : ts('Dein Server meldet eine Warnung: {list}. Bitte unter Verwaltung, Zustand nachsehen.', { list: bad.join(', ') });
}
