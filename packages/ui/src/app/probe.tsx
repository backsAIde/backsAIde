import { SOURCE_URL, sourceUrlFor } from '@backsaide/core';
import { APP_VERSION } from '../version.js';
import { useCallback, useEffect, useState } from 'preact/hooks';
import { ApiError, api } from '../api.js';
import { Dialog, useConfirm, type Say } from '../common.js';
import { fmtDate, t, tl, ts } from '../i18n.js';
import { qrSvg } from '../qr.js';
import { useShareOrigin } from '../public-origin.js';
import { CopyButton } from './auth.js';
import { LogoCard } from './brand.js';

/**
 * 9.1.0 probe server in the browser: the invitation page (`/einladung#<token>`; the token stays in the address
 * fragment, which the browser never sends to a server), the owner's invitations in the Verwaltung, and the notice for
 * features that exist only on one's own server. Nothing is kept in the browser; every check is the server's.
 */

/** Where people learn how to set up their own server. */
export const INSTALL_URL = `${SOURCE_URL}#readme`;

/** 9.1.13 (owner, 18.12.2026): the thanks at the very start of a probe server, for leaving Agentic OS to it. */
export const PROBE_THANKS = 'Danke an Sebastian Kauffmann, der uns die Oberfläche „Agentic OS“ für diesen Probe-Server überlassen hat.';

/** 9.1.13: what a tester cannot use, again right after the access is set up (the same list as in the rules). */
export const PROBE_LIMITS_SHORT = 'Zur Erinnerung: E-Mail, Claude, Agenten-Cockpit, Erweiterungen, Bewerbungen, Umzug, Teilen, Sicherungen, Updates und Verwaltung kannst du hier nur ansehen. Der Agent ist eine Simulation ohne KI. Nach 12 Minuten ohne Bedienung wird dein Tresor zurückgesetzt.';

/** The rules a tester confirms (shown in full; the server records their version). */
export const PROBE_RULES = [
  'Dieser Server ist nur zum Ausprobieren da. Lege keine echten, vertraulichen oder fremden persönlichen Daten ab.',
  'Nach 10 Minuten ohne Bedienung erscheint ein Hinweis; 2 Minuten später wird dein Tresor auf den Beispielinhalt zurückgesetzt.',
  'Dein Zugang endet nach der angegebenen Zahl von Tagen. Dann werden dein Konto und alle Inhalte gelöscht.',
  'Keine rechtswidrigen Inhalte. Der Betreiber kann einen Zugang jederzeit beenden, bei einem Verstoß mit kurzer Begründung.',
  'E-Mail, Claude, das Agenten-Cockpit und Erweiterungen kannst du hier ansehen, aber nicht benutzen.',
  'Ebenfalls gesperrt: Bewerbungen, Umzug und Import, Tresore teilen, Sicherungen, Updates und die Verwaltung des Servers. Uploads sind auf 5 MB je Datei und 50 MB je Tresor begrenzt.',
  'Der Agent auf diesem Server ist eine Simulation ohne KI: Er speichert deine Eingaben als Notizen und zeigt, was Claude auf deinem eigenen Server täte.',
  'Es gibt keinen Anspruch darauf, dass der Server erreichbar ist. Haftung nur für Vorsatz und grobe Fahrlässigkeit; unberührt bleibt die Haftung für Leben, Körper und Gesundheit und nach dem Produkthaftungsgesetz.',
] as const;

function inviteError(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.code === 'invite_invalid') return t('Dieser Einladungslink ist nicht gültig. Prüfe, ob du ihn vollständig kopiert hast.');
    if (e.code === 'invite_used') return t('Dieser Einladungslink wurde schon benutzt. Jede Einladung gilt nur einmal.');
    if (e.code === 'invite_expired') return t('Dieser Einladungslink ist abgelaufen. Bitte frag nach einem neuen.');
    if (e.code === 'rate' || e.status === 429) return t('Zu viele Versuche. Bitte warte eine Stunde.');
    if (e.code === 'probe_off') return t('Dieser Server nimmt keine Einladungen an.');
    if (e.code === 'server_locked') return t('Der Server ist gerade gesperrt. Bitte versuch es später noch einmal.');
    if (typeof e.body.message === 'string') return e.body.message;
  }
  return t('Das hat nicht geklappt. Bitte versuch es noch einmal.');
}

interface Redeemed {
  pairing: { code: string; expiresAt: number };
  app: { code: string; expiresAt: number };
  /** Probe server only: the end of the trial access. */
  until?: string;
}

/**
 * The public invitation page. 9.2.0: an ordinary server has invitation links too (app/invites.ts, `/v3/invite/…`); the
 * page asks there first and falls back to the probe server's own invitations when the server answers invites_off.
 */
export function InvitePage() {
  const [token] = useState(() => location.hash.slice(1).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64));
  const [info, setInfo] = useState<{ accessDays?: number; linkUntil: string } | null>(null);
  const [probe, setProbe] = useState(false);
  const [err, setErr] = useState('');
  const [name, setName] = useState('');
  const [adult, setAdult] = useState(false);
  const [rules, setRules] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<Redeemed | null>(null);
  const origin = useShareOrigin();
  useEffect(() => {
    if (!token) {
      setErr(t('Dieser Einladungslink ist nicht gültig. Prüfe, ob du ihn vollständig kopiert hast.'));
      return;
    }
    api<{ linkUntil: string }>('POST', '/v3/invite/check', { token })
      .then(setInfo)
      .catch((e) => {
        if (!(e instanceof ApiError && e.code === 'invites_off')) return setErr(inviteError(e));
        setProbe(true);
        return api<{ accessDays: number; linkUntil: string }>('POST', '/v3/probe/invite/check', { token }).then(setInfo).catch((x) => setErr(inviteError(x)));
      });
  }, [token]);
  const send = async (e: Event): Promise<void> => {
    e.preventDefault();
    setBusy(true);
    setErr('');
    try {
      const r = probe ? await api<Redeemed>('POST', '/v3/probe/invite/redeem', { token, name, adult, rules }) : await api<Redeemed>('POST', '/v3/invite/redeem', { token, name });
      // The token is used up: it leaves the address bar.
      history.replaceState(null, '', location.pathname);
      setDone(r);
    } catch (x) {
      setErr(inviteError(x));
    } finally {
      setBusy(false);
    }
  };
  if (done) {
    const appLink = `${origin}/koppeln#${done.app.code}`;
    return (
      <div class="center">
        <section class="card login apply-page" aria-labelledby="invite-done">
          <LogoCard small onHome={() => location.assign('/')} />
          <h1 id="invite-done">{t('Willkommen!')}</h1>
          {done.until ? <p>{t('Dein Probe-Zugang ist eingerichtet. Er gilt bis {d}.', { d: fmtDate(Date.parse(done.until), { day: 'numeric', month: 'long', year: 'numeric' }) })}</p> : <p data-invite-ready>{t('Dein Konto ist eingerichtet. Verbinde jetzt dein Handy und deinen Browser.')}</p>}
          {done.until && <p class="probe-limits" role="note" data-probe-limits>{t(PROBE_LIMITS_SHORT)}</p>}
          <div class="card" role="region" aria-label={t('Koppelcode für die App')} data-probe-app>
            <h2>{t('Für die Android-App')}</h2>
            <p>{t('Lade die App herunter, öffne sie und scanne diesen QR-Code oder tippe den Code ein.')} <a href="/download">{t('App herunterladen')}</a></p>
            <div class="qr" role="img" aria-label={t('QR-Code zum Verbinden')} dangerouslySetInnerHTML={{ __html: qrSvg(appLink) }} />
            {/* 9.1.16: on the phone itself one tap hands address and code to the installed app (it only fills them in). */}
            <p><a class="btn primary" href={`backsaide://pair?server=${encodeURIComponent(origin)}&code=${encodeURIComponent(done.app.code.replace(/[^A-Za-z0-9]/g, ''))}`} data-open-app>{t('In der App öffnen')}</a> <a class="btn" href="/download" target="_blank" rel="noopener" data-load-app>{t('App laden')}</a></p>
            {/* 9.1.19 (owner): without the app the link above does nothing; this page stays open meanwhile (new tab). */}
            <p class="muted tiny" data-load-app-hint>{t('Noch keine App? Erst „App laden“ tippen und installieren, dann hierher zurück und „In der App öffnen“ tippen. Lass diese Seite so lange offen.')}</p>
            <p><strong>{t('Koppelcode:')}</strong> <code class="secret" data-pairing-code>{done.app.code}</code> <CopyButton text={done.app.code} what={t('Koppelcode')} /></p>
            <p class="muted tiny">{ts('Gültig bis {time} Uhr, einmalig. Gib ihn niemandem weiter.', { time: fmtDate(done.app.expiresAt, { hour: '2-digit', minute: '2-digit' }) })}</p>
          </div>
          <h2>{t('Im Browser weitermachen')}</h2>
          <p>{t('Beim ersten Anmelden richtest du die Zwei-Faktor-Anmeldung ein (eine Authenticator-App auf dem Handy). Das schützt deinen Zugang.')}</p>
          <a class="btn primary" href={`/koppeln#${done.pairing.code}`}>{t('Jetzt im Browser anmelden')}</a>
          <div class="card" role="region" aria-label={t('Koppelcode für den Browser')} data-probe-browser>
            <h2>{t('An einem anderen Gerät, zum Beispiel am PC')}</h2>
            <p>{t('Öffne im Browser {url}, tippe auf „Weitere Möglichkeiten“ und gib unter „Mit Koppelcode anmelden“ diesen Code ein:', { url: origin })}</p>
            <p><strong>{t('Koppelcode:')}</strong> <code class="secret" data-browser-code>{done.pairing.code}</code> <CopyButton text={done.pairing.code} what={t('Koppelcode')} /></p>
            <p class="muted tiny">{ts('Gültig bis {time} Uhr, einmalig. Gib ihn niemandem weiter.', { time: fmtDate(done.pairing.expiresAt, { hour: '2-digit', minute: '2-digit' }) })}</p>
            {/* 9.1.18: the codes here are shown once; a new one for the PC comes from the app at any time. */}
            <p class="muted tiny" data-pc-later>{t('Später am PC anmelden geht jederzeit über die App: Menü, Schlüssel, Gerät verbinden, „Am PC anmelden“ (mit einem Code aus deiner Authenticator-App).')}</p>
          </div>
          <p class="tiny"><a href="/legal/impressum">{tl('Impressum')}</a> · <a href="/legal/datenschutz">{tl('Datenschutz')}</a></p>
        </section>
      </div>
    );
  }
  return (
    <div class="center">
      <section class="card login apply-page" aria-labelledby="invite-title">
        <LogoCard small onHome={() => location.assign('/')} />
        <h1 id="invite-title">{probe ? t('Einladung zum Ausprobieren') : t('Einladung zu backsAIde')}</h1>
        {probe && <p class="probe-thanks muted" data-probe-thanks>{t(PROBE_THANKS)}</p>}
        {!info && !err && <p class="muted" role="status">{t('Lade …')}</p>}
        {info && (
          <form onSubmit={(e) => void send(e)}>
            {probe ? <p>{t('Du wurdest eingeladen, backsAIde auf diesem Probe-Server auszuprobieren. Dein Zugang gilt {n} Tage.', { n: info.accessDays ?? 14 })}</p> : <p>{t('Du wurdest auf diesen backsAIde-Server eingeladen. Gib deinen Namen ein, dann bekommst du ein Konto mit eigenem, verschlüsseltem Tresor.')}</p>}
            <label for="inv-name">{t('Name')} *</label>
            <input id="inv-name" type="text" autocomplete="nickname" maxlength={60} required value={name} onInput={(e) => setName(e.currentTarget.value)} aria-describedby="inv-name-why" />
            <p id="inv-name-why" class="tiny muted">{t('Dein Anzeigename auf diesem Server. Ein Vorname oder Spitzname reicht.')}</p>
            {probe && (
              <>
                <h2>{t('Regeln für den Probe-Server')}</h2>
                <ul class="probe-rules">{PROBE_RULES.map((r) => <li key={r}>{t(r)}</li>)}</ul>
                <label class="check apply-consent">
                  <input type="checkbox" checked={rules} onChange={(e) => setRules(e.currentTarget.checked)} required />
                  <span>{t('Ich habe die Regeln gelesen und bin einverstanden.')} * <a href="/legal/datenschutz" target="_blank" rel="noopener">{tl('Datenschutz')}</a></span>
                </label>
                <label class="check apply-consent">
                  <input type="checkbox" checked={adult} onChange={(e) => setAdult(e.currentTarget.checked)} required />
                  <span>{t('Ich bin mindestens 18 Jahre alt.')} *</span>
                </label>
              </>
            )}
            {!probe && <p class="tiny muted" data-invite-privacy>{t('Für das Konto brauchst du nur einen Namen, keine E-Mail-Adresse. Mehr dazu:')} <a href="/legal/datenschutz" target="_blank" rel="noopener">{tl('Datenschutz')}</a></p>}
            {err && <p class="err" role="alert">{err}</p>}
            <button class="primary" type="submit" disabled={busy || (probe && (!rules || !adult)) || !name.trim()}>{busy ? t('Richte ein …') : t('Zugang einrichten')}</button>
          </form>
        )}
        {!info && err && <p class="err" role="alert">{err}</p>}
        <p class="tiny"><a href="/">{t('Zur Anmeldung')}</a> · <a href="/legal/impressum">{tl('Impressum')}</a> · <a href="/legal/datenschutz">{tl('Datenschutz')}</a> · <a href={sourceUrlFor(APP_VERSION)} target="_blank" rel="noopener noreferrer">{t('Quellcode')}</a></p>
      </section>
    </div>
  );
}

interface InviteRow {
  id: string;
  label?: string;
  createdAt: string;
  linkUntil: string;
  accessDays: number;
  usedAt?: string;
  name?: string;
  state: 'offen' | 'eingelöst' | 'abgelaufen';
}

const STATE_TEXT = { offen: 'offen', eingelöst: 'eingelöst', abgelaufen: 'abgelaufen' } as const;

/** The owner's invitations (Verwaltung, only on a probe server). */
export function AdminInvites({ say }: { say: Say }) {
  const [rows, setRows] = useState<InviteRow[] | null>(null);
  const [label, setLabel] = useState('');
  const [days, setDays] = useState('14');
  const [made, setMade] = useState<{ link: string; label?: string; linkUntil: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [ask, askEl] = useConfirm();
  const origin = useShareOrigin();
  const load = useCallback(() => void api<{ invites: InviteRow[] }>('GET', '/v3/admin/probe/invites').then((r) => setRows(r.invites)).catch((e) => say(inviteError(e))), [say]);
  useEffect(load, [load]);
  const create = async (e: Event): Promise<void> => {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await api<{ token: string; linkUntil: string }>('POST', '/v3/admin/probe/invites', { label: label.trim() || undefined, accessDays: Number(days) });
      setMade({ link: `${origin}/einladung#${r.token}`, linkUntil: r.linkUntil, ...(label.trim() ? { label: label.trim() } : {}) });
      setLabel('');
      load();
    } catch (x) {
      say(inviteError(x));
    } finally {
      setBusy(false);
    }
  };
  const revoke = async (r: InviteRow): Promise<void> => {
    if (!(await ask({ text: t('Die Einladung „{n}“ zurückziehen? Der Link funktioniert dann nicht mehr.', { n: r.label ?? fmtDate(Date.parse(r.createdAt)) }), okText: t('Zurückziehen'), danger: true }))) return;
    await api('DELETE', `/v3/admin/probe/invites/${r.id}`).catch((x) => say(inviteError(x)));
    load();
  };
  return (
    <div>
      {askEl}
      <h3>{t('Einladungen zum Probe-Server')}</h3>
      <p class="muted">{t('Auf diesem Probe-Server kommt nur herein, wer einen Einladungslink von dir hat. Jeder Link gilt einmal und 48 Stunden. Inhalte von Testpersonen werden nach 12 Minuten ohne Bedienung zurückgesetzt, ihr Zugang endet nach der gewählten Zahl von Tagen.')}</p>
      <form class="row" onSubmit={(e) => void create(e)}>
        <label for="inv-label">{t('Für wen (nur für dich, freiwillig)')}</label>
        <input id="inv-label" type="text" maxlength={80} value={label} onInput={(e) => setLabel(e.currentTarget.value)} />
        <label for="inv-days">{t('Zugang in Tagen')}</label>
        <input id="inv-days" type="number" min={1} max={30} value={days} onInput={(e) => setDays(e.currentTarget.value)} />
        <button class="primary" type="submit" disabled={busy}>{t('Einladung erstellen')}</button>
      </form>
      {made && (
        <div class="card" role="region" aria-label={t('Neuer Einladungslink')} data-probe-invite>
          <p><strong>{made.label ? t('Einladungslink für {n}:', { n: made.label }) : t('Einladungslink:')}</strong> <code class="secret" data-invite-link>{made.link}</code> <CopyButton text={made.link} what={t('Einladungslink')} /></p>
          <p class="warn">{ts('Der Link wird nur jetzt angezeigt. Schick ihn nur der eingeladenen Person, er gilt bis {d}.', { d: fmtDate(Date.parse(made.linkUntil), { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }) })}</p>
          <div class="actions"><button onClick={() => setMade(null)}>{t('Ausblenden')}</button></div>
        </div>
      )}
      {rows === null ? <p class="muted">{t('Lade …')}</p> : rows.length === 0 ? <p class="muted">{t('Noch keine Einladungen.')}</p> : (
        <ul class="plain list">
          {rows.map((r) => (
            <li key={r.id} class="row">
              <span><strong>{r.label ?? t('ohne Namen')}</strong> · {t(STATE_TEXT[r.state])}{r.name ? ` · ${t('Konto „{n}“', { n: r.name })}` : ''} · {t('{n} Tage', { n: r.accessDays })} · {t('erstellt {d}', { d: fmtDate(Date.parse(r.createdAt)) })}</span>
              {r.state === 'offen' && <button onClick={() => void revoke(r)}>{t('Zurückziehen')}</button>}
            </li>
          ))}
        </ul>
      )}
      <p class="muted tiny">{t('Testkonten entfernst du vorzeitig unter „Benutzer“.')}</p>
    </div>
  );
}

/** The notice for a feature that exists only on one's own server (403 probe_locked). */
export function ProbeLockedDialog({ onClose }: { onClose(): void }) {
  return (
    <Dialog label={t('Nur auf deinem eigenen Server')} kind="probe-gesperrt" onClose={onClose}>
      <h2>{t('Nur auf deinem eigenen Server')}</h2>
      <p>{t('Diese Funktion gibt es nur auf deinem eigenen backsAIde-Server. Hier auf dem Probe-Server kannst du sie dir ansehen, aber nicht benutzen.')}</p>
      <p>{t('backsAIde ist kostenlos. So richtest du deinen eigenen Server ein:')} <a href={INSTALL_URL} target="_blank" rel="noopener noreferrer">{t('Anleitung öffnen')}</a></p>
      <div class="row"><button class="primary" data-autofocus onClick={onClose}>{t('Verstanden')}</button></div>
    </Dialog>
  );
}
