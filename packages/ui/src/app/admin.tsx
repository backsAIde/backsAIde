import type { HelpSlot } from '@backsaide/core';
import { AdminModules } from './modules-panel.js';
import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import { ApiError, api } from '../api.js';
import { Confirm, Hint, Tabs, useConfirm, usePrompt, when, type Say } from '../common.js';
import { qrSvg } from '../qr.js';
import { AdminInvites } from './probe.js';
import { AdminHilfe, AdminInviteLinks, AdminSpeicher } from './admin-extra.js';
import { VideoButton } from './help-videos.js';
import { useShareOrigin } from '../public-origin.js';
import type { VaultInfo } from '../workspace/source.js';
import { IdleOptOutPolicy } from './auto-signout.js';
import { CopyButton } from './auth.js';
import { browserOnlyText } from './browser-only.js';
import { AdminApplications, useApplicationCount } from './apply.js';
import { SicherungPanel, ZustandPanel, takeAdminTab } from './zustand.js';
import { fmtDate, locale, t, ts } from '../i18n.js';
import { versionLabel } from '../version.js';
import type { AdminTab } from './types.js';

/**
 * Users, devices, vaults and rights for admins and vault owners. Everything is decided by the server again
 * (`vaults/acl.ts`); this page only offers what the person may do. New users join with a pairing code and must set up
 * their second factor before anything else.
 */

interface UserRow { id: string; name: string; role: 'admin' | 'member'; createdAt: string; devices: number; owner: boolean; langeAbmeldung?: 'aus' | 'beantragt' | 'frei'; heimnetz?: boolean; einwilligung?: { at: string; version: string } | null }
interface DeviceRow { keyId: string; userId: string; kind: string; name: string; createdAt: string; lastUsed: string | null; current: boolean; legacy?: boolean; revokeAt?: string }
interface Member { userId: string; name: string; role: 'owner' | 'editor' | 'reader' }
interface Rule { vaultId: string; userId: string; folder?: string; noteId?: string; role: 'editor' | 'reader' | 'none' }


// German wording; translated where it is shown (t() at import time would freeze the language).
const ROLE = { owner: 'Besitzer', editor: 'Bearbeiter', reader: 'Leser', none: 'Kein Zugriff' } as const;

function errText(e: unknown): string {
  if (!(e instanceof ApiError)) return t('Server nicht erreichbar.');
  // The server words the refusals that carry their own explanation (7.0: member limit, its range).
  if ((e.code === 'member_limit' || e.code === 'bad_request' || e.code === 'heimnetz_unavailable') && typeof e.body.message === 'string') return e.body.message;
  if (e.code === 'browser_only') return browserOnlyText('Verwaltung');
  const msgs: Record<string, string> = {
    forbidden: 'Dafür fehlt dir das Recht.',
    last_owner: 'Ein Tresor braucht mindestens einen Besitzer.',
    owner_stays: 'Der Besitzer des Servers bleibt immer.',
    cannot_remove_self: 'Dich selbst kannst du nicht löschen.',
    user_has_devices: 'Diese Person hat schon ein Gerät; weitere Geräte verbindet sie selbst.',
    too_many_open_codes: 'Es sind schon zu viele Koppelcodes offen. Bitte kurz warten.',
    owner_device: 'Geräte des Besitzers sperrt nur der Besitzer.',
    cannot_revoke_current: 'Das Gerät, mit dem du gerade arbeitest, sperrst du unter Schlüssel.',
    personal_vault: 'Persönliche Tresore lassen sich nicht löschen.',
  };
  const m = msgs[e.code];
  return m ? t(m) : t('Das ging nicht ({s}).', { s: e.status });
}

const ADMIN_VIDEO: Partial<Record<AdminTab, HelpSlot>> = { users: 'verwaltung-personen', invites: 'verwaltung-personen', vaults: 'verwaltung-tresore', backup: 'verwaltung-sicherung', modules: 'verwaltung-module', speicher: 'verwaltung-speicher' };

export function AdminView({ isAdmin, isOwner, me, say, probe = false }: { isAdmin: boolean; isOwner: boolean; me: string; say: Say; probe?: boolean }) {
  // 7.5.0: the banner of the self-monitoring opens the page on "Zustand".
  // 8.6.0: or the search; a tab the person does not have falls back to the first one (the request is always taken).
  const [tab, setTab] = useState<AdminTab>(() => {
    const w = takeAdminTab();
    if (!isAdmin) return 'vaults';
    return w && (w !== 'archive' || isOwner) ? w : 'overview';
  });
  const [applications, reloadApplications] = useApplicationCount(isAdmin);
  const tabs: { id: AdminTab; label: string }[] = [
    ...(isAdmin ? [{ id: 'overview' as const, label: t('Übersicht') }, { id: 'users' as const, label: t('Benutzer') }, { id: 'devices' as const, label: t('Geräte') }] : []),
    // 9.1.0: invitations of a probe server (owner only).
    ...(probe && isOwner ? [{ id: 'invites' as const, label: t('Einladungen') }] : []),
    // 9.2.0: invitation links on an ordinary server (admins).
    ...(!probe && isAdmin ? [{ id: 'invites' as const, label: t('Einladungen') }] : []),
    // 7.5: applications to join, with the number of open ones.
    ...(isAdmin ? [{ id: 'applications' as const, label: applications ? `${t('Bewerbungen')} (${applications})` : t('Bewerbungen') }] : []),
    // 7.5.0: backup centre and self-monitoring.
    ...(isAdmin ? [{ id: 'backup' as const, label: t('Sicherung') }, { id: 'health' as const, label: t('Zustand') }] : []),
    // 8.0.0: core + modules.
    ...(isAdmin ? [{ id: 'modules' as const, label: t('Module') }] : []),
    // 9.2.0: attachment limit per vault and the help videos.
    ...(isAdmin ? [{ id: 'speicher' as const, label: t('Speicher') }, { id: 'hilfe' as const, label: t('Hilfe-Videos') }] : []),
    { id: 'vaults', label: t('Tresore') },
    ...(isOwner ? [{ id: 'archive' as const, label: t('Altdaten') }] : []),
  ];
  return (
    <section class="page side-tabs">
      <h2>{t('Verwaltung')}</h2>
      <Tabs<AdminTab> label={t('Verwaltung')} tabs={tabs} value={tab} onChange={setTab} />
      <div class="sub" role="tabpanel">
        {tab === 'overview' && <ServerOverview onTab={setTab} />}
        {tab === 'users' && <Users me={me} isOwner={isOwner} say={say} />}
        {tab === 'devices' && <><Devices say={say} /><MasterKeyPanel say={say} /></>}
        {tab === 'vaults' && <Vaults isAdmin={isAdmin} me={me} say={say} />}
        {tab === 'archive' && <Archive say={say} />}
        {tab === 'backup' && <SicherungPanel isOwner={isOwner} say={say} />}
        {tab === 'health' && <ZustandPanel say={say} onTab={setTab} />}
        {tab === 'applications' && <AdminApplications say={say} onChange={reloadApplications} />}
        {tab === 'modules' && <AdminModules say={say} />}
        {tab === 'invites' && probe && isOwner && <AdminInvites say={say} />}
        {tab === 'invites' && !probe && isAdmin && <AdminInviteLinks say={say} />}
        {tab === 'speicher' && isAdmin && <AdminSpeicher say={say} />}
        {tab === 'hilfe' && isAdmin && <AdminHilfe say={say} />}
        {/* 9.2.0: the help video place of the tab (shown only when it has a video). */}
        {ADMIN_VIDEO[tab] && <VideoButton id={ADMIN_VIDEO[tab]} />}
      </div>
    </section>
  );
}

/**
 * 8.2.1: a new master key for the server. The button only stages it; the server re-encrypts its data at the next start
 * (the first sign-in of an admin after it) and only then uses the new key.
 */
interface MasterKeyState { pending: boolean; rotatedAt: string | null; legacyKeys: number; waitingKeys: number; waitingReserve: number; restartsItself: boolean }

function MasterKeyPanel({ say }: { say: Say }) {
  const [s, setS] = useState<MasterKeyState | null>(null);
  const [busy, setBusy] = useState(false);
  const [ask, askEl] = useConfirm();
  const load = useCallback(() => {
    api('GET', '/v2/master-key').then((r) => setS(r as unknown as MasterKeyState)).catch(() => setS(null));
  }, []);
  useEffect(load, [load]);
  const rotate = async (): Promise<void> => {
    const text = t('Einen neuen Hauptschlüssel erzeugen? Beim nächsten Neustart des Servers werden alle damit verschlüsselten Daten neu verschlüsselt. So lange bleibt der Server gesperrt, niemand kann sich anmelden; bei vielen Anhängen kann das einige Minuten dauern. Danach öffnet ein alter Hauptschlüssel (etwa aus einer früheren Kopie) neue Kopien der Daten nicht mehr. Ältere Sicherungen bleiben mit dem alten Schlüssel lesbar; mach nach dem Neustart gleich eine neue Sicherung.');
    if (!(await ask({ text, okText: t('Neuen Hauptschlüssel erzeugen'), danger: true }))) return;
    setBusy(true);
    try {
      await api('POST', '/v2/master-key/rotate');
      say(t('Neuer Hauptschlüssel vorbereitet. Starte den Server neu, damit er gilt.'));
    } catch (e) {
      say(e instanceof ApiError && e.code === 'legacy_keys' ? t('Es gibt noch Schlüssel aus Version 6.0 oder älter. Benutze oder sperre sie zuerst (Liste oben).') : errText(e));
    } finally {
      setBusy(false);
      load();
    }
  };
  const restart = async (): Promise<void> => {
    if (!(await ask({ text: t('Den Server jetzt neu starten? Alle Verbindungen brechen kurz ab. Danach ist er gesperrt, bis sich ein Admin anmeldet; bei dieser Anmeldung wird neu verschlüsselt, das kann einige Minuten dauern.'), okText: t('Jetzt neu starten'), danger: true }))) return;
    setBusy(true);
    try {
      await api('POST', '/v2/master-key/restart');
      say(t('Der Server startet neu. Melde dich in einer Minute wieder an.'));
    } catch (e) {
      say(errText(e));
      setBusy(false);
    }
  };
  if (!s) return null;
  return (
    <div class="card" data-master-key>
      <h3>{t('Hauptschlüssel')}</h3>
      {s.waitingReserve > 0 && (
        <p class="warn" role="alert" data-master-key-reserve-waiting>
          <strong>{t('Reserveschlüssel wartet auf Umstellung.')}</strong>{' '}
          {t('Ein Reserveschlüssel wurde seit dem Sperren eines Geräts nicht benutzt. Bis dahin hebt der Server einen alten Stand deiner Schlüssel für ihn auf. Erzeuge einen neuen Reserveschlüssel und bestätige ihn (der alte gilt danach nicht mehr), oder melde dich einmal mit dem alten an.')}
        </p>
      )}
      <p class="muted">{s.rotatedAt ? t('Zuletzt erneuert am {d}.', { d: when(s.rotatedAt) }) : t('Seit der Einrichtung unverändert.')}</p>
      {s.pending
        ? <>
          <p role="status"><strong>{t('Ein neuer Hauptschlüssel ist vorbereitet und gilt nach dem nächsten Neustart des Servers.')}</strong></p>
          {s.restartsItself
            ? <div class="actions"><button class="danger" disabled={busy} data-master-key-restart onClick={() => void restart()}>{t('Jetzt neu starten')}</button></div>
            : <p class="muted" data-master-key-restart-hint>{t('Dieser Server kann sich nicht selbst neu starten. Starte ihn bitte selbst neu: den Dienst neu starten (etwa „sudo systemctl restart backsaide“) oder unter Windows das Fenster des Servers schließen und ihn wieder starten.')}</p>}
        </>
        : <div class="actions"><button class="danger" disabled={busy} onClick={() => void rotate()}>{busy ? t('Bereite vor …') : t('Hauptschlüssel erneuern')}</button></div>}
      <p class="muted" data-master-key-locked-hint>{t('Beim nächsten Neustart verschlüsselt der Server alle Daten neu und bleibt so lange gesperrt (niemand kann sich anmelden). Bei vielen Anhängen dauert das einige Minuten; wähle dafür eine ruhige Zeit.')}</p>
      {s.waitingKeys > 0 && <p class="warn" data-master-key-waiting>{t('{n} Schlüssel von Admins warten noch auf ihre Umstellung. Bis jeder einmal benutzt wurde, öffnet ihr alter Stand weiter den Hauptschlüssel. Melde jedes Admin-Gerät einmal an und erzeuge einen neuen Reserveschlüssel.', { n: s.waitingKeys })}</p>}
      <p class="muted tiny">{t('Sinnvoll, wenn ein Admin gegangen ist oder ein Admin-Gerät abhanden kam: Wer den alten Hauptschlüssel und eine alte Kopie der Daten hat, kann spätere Kopien dann nicht mehr lesen.')}</p>
      {askEl}
    </div>
  );
}

/** 7.4: what the server operator sees first: is the server well, who is on it, which computers run Claude. */
interface OverviewData {
  version: string;
  /** 8.4.0: "ja" for backsAIde J/A (older servers send nothing). */
  edition?: string;
  /** 9.1.7: true for an internal build ("9.1.7 I"). */
  intern?: boolean;
  startedAt: string;
  platform: string;
  node: string;
  memory: { free: number; total: number };
  disk: { free: number; total: number } | null;
  people: number;
  maxMembers: number;
  devices: number;
  claudeOn: 'pc' | 'pc-only' | 'server';
  sessions: { server: number; pc: number };
  rechner: { person: string; name: string; version: string; edition?: string; since: string; running: number; max: number }[];
}

const gb = (n: number): string => `${(n / 1024 ** 3).toLocaleString(locale(), { maximumFractionDigits: 1 })} GB`;
// German wording; translated where it is shown.
const CLAUDE_ON = { pc: 'auf dem Rechner der Person, sonst auf dem Server', 'pc-only': 'nur auf dem Rechner der Person', server: 'nur auf dem Server' } as const;

function since(iso: string): string {
  const min = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));
  if (min < 60) return t('{n} Min.', { n: min });
  const h = Math.floor(min / 60);
  return h < 48 ? t('{n} Std.', { n: h }) : t('{n} Tagen', { n: Math.floor(h / 24) });
}

function ServerOverview({ onTab }: { onTab(t: AdminTab): void }) {
  const [d, setD] = useState<OverviewData | null>(null);
  const [err, setErr] = useState('');
  const load = useCallback(() => {
    api('GET', '/v3/admin/overview').then((r) => { setD(r as unknown as OverviewData); setErr(''); }).catch((e: unknown) => setErr(errText(e)));
  }, []);
  // 7.4.2 (UI review): no polling while the page is hidden; an error keeps a way to try again.
  useEffect(() => {
    load();
    const timer = setInterval(() => { if (document.visibilityState !== 'hidden') load(); }, 30_000);
    return () => clearInterval(timer);
  }, [load]);
  if (err) return <><p class="err" role="alert">{err}</p><div class="actions"><button onClick={load}>{t('Neu laden')}</button></div></>;
  if (!d) return <p class="muted" role="status">{t('Lade …')}</p>;
  const diskLow = d.disk !== null && d.disk.free / d.disk.total < 0.1;
  return (
    <div class="overview">
      <div class="stat-grid">
        <div class="stat"><span class="stat-label">{t('Version')}</span><span class="stat-value">{versionLabel(d.version, d.edition, d.intern)}</span><span class="muted tiny">{t('läuft seit {s}', { s: since(d.startedAt) })} · {d.platform}</span></div>
        <div class={`stat ${diskLow ? 'warn' : ''}`}><span class="stat-label">{t('Speicherplatz frei')}</span><span class="stat-value">{d.disk ? gb(d.disk.free) : '–'}</span><span class="muted tiny">{d.disk ? `${t('von {n}', { n: gb(d.disk.total) })}${diskLow ? t(', wird knapp') : ''}` : t('nicht lesbar')}</span></div>
        <div class="stat"><span class="stat-label">{t('Arbeitsspeicher frei')}</span><span class="stat-value">{gb(d.memory.free)}</span><span class="muted tiny">{t('von {n}', { n: gb(d.memory.total) })}</span></div>
        <button class="stat" onClick={() => onTab('users')}><span class="stat-label">{t('Personen')}</span><span class="stat-value">{d.people}</span><span class="muted tiny">{t('höchstens {n}', { n: d.maxMembers })}</span></button>
        <button class="stat" onClick={() => onTab('devices')}><span class="stat-label">{t('Geräte')}</span><span class="stat-value">{d.devices}</span><span class="muted tiny">{t('Schlüssel aller Personen')}</span></button>
        <div class="stat"><span class="stat-label">{t('Agent-Sitzungen')}</span><span class="stat-value">{d.sessions.pc + d.sessions.server}</span><span class="muted tiny">{t('{pc} auf Rechnern, {srv} auf dem Server', { pc: d.sessions.pc, srv: d.sessions.server })}</span></div>
      </div>
      <h3>{t('Verbundene Rechner')}</h3>
      <p class="muted">{t('Claude läuft {w} (Einstellungen › Erweiterungen). Hier steht nur, wer verbunden ist, nie was dort passiert.', { w: t(CLAUDE_ON[d.claudeOn]) })}</p>
      {d.rechner.length === 0 ? <p class="muted">{t('Gerade ist kein Rechner verbunden.')}</p> : (
        <ul class="plain list">
          {d.rechner.map((r) => (
            <li key={`${r.person}:${r.name}:${r.since}`} class="rechner-row"><span class="dot on" aria-hidden="true" /> <strong>{r.name}</strong> {t('von {p} · seit {s} · {n} von {m} Sitzungen · Agent {v}', { p: r.person, s: since(r.since), n: r.running, m: r.max, v: versionLabel(r.version, r.edition) })}</li>
          ))}
        </ul>
      )}
      <p class="muted tiny">{t('Einen Rechner sperrst du unter „Geräte“ (Eintrag „Rechner …“). Er kann sich dann nicht mehr verbinden.')}</p>
      <div class="actions"><button onClick={load}>{t('Neu laden')}</button></div>
    </div>
  );
}

function PairingCard({ name, code, expiresAt, onClose }: { name: string; code: string; expiresAt: number; onClose(): void }) {
  // 8.6.0: the person opens this on another device, so it carries the server's public address when there is one.
  const link = `${useShareOrigin()}/koppeln#${code}`;
  return (
    <div class="card" role="region" aria-label={t('Koppelcode für {n}', { n: name })}>
      <p><strong>{t('Koppelcode für {n}:', { n: name })}</strong> <code class="secret" data-pairing-code>{code}</code><CopyButton text={code} what={t('Koppelcode')} /></p>
      {/* 7.4.4: the link of the QR code as text too, for a person without a camera at hand */}
      <p><strong>{t('Link zum Koppeln:')}</strong> <code class="secret">{link}</code><CopyButton text={link} what={t('Koppel-Link')} /></p>
      <div class="qr" role="img" aria-label={t('QR-Code zum Verbinden')} dangerouslySetInnerHTML={{ __html: qrSvg(link) }} />
      <p class="muted">{ts('Gültig bis {time} Uhr, einmalig. {name} öffnet die Adresse dieses Servers, wählt „Weitere Möglichkeiten“, „Mit Koppelcode anmelden“ (oder scannt den QR-Code) und richtet danach als Erstes die Zwei-Faktor-Anmeldung ein. Gib den Code nur dieser Person.', { time: fmtDate(expiresAt, { hour: '2-digit', minute: '2-digit' }), name })}</p>
      <div class="actions"><button onClick={onClose}>{t('Ausblenden')}</button></div>
    </div>
  );
}

function Users({ me, isOwner, say }: { me: string; isOwner: boolean; say: Say }) {
  const [users, setUsers] = useState<UserRow[] | null>(null);
  const [name, setName] = useState('');
  const [role, setRole] = useState<'member' | 'admin'>('member');
  // 9.2.0: example notes in the new personal vault (on by default).
  const [examples, setExamples] = useState(true);
  const [code, setCode] = useState<{ name: string; code: string; expiresAt: number } | null>(null);
  const [del, setDel] = useState<UserRow | null>(null);
  const [limit, setLimit] = useState<number | null>(null);
  const [limitText, setLimitText] = useState('');
  const loadedLimit = useRef('');
  const [idleOptOut, setIdleOptOut] = useState<boolean | null>(null);
  // 7.4.4: one new person at a time (a double click made the person twice).
  const [creating, setCreating] = useState(false);
  const load = useCallback(() => void api<{ users: UserRow[]; maxMembers?: number; idleOptOut?: boolean }>('GET', '/v3/users').then((r) => { setUsers(r.users); if (typeof r.maxMembers === 'number') { const before = loadedLimit.current; loadedLimit.current = String(r.maxMembers); setLimit(r.maxMembers); setLimitText((cur) => (cur === before ? String(r.maxMembers) : cur)); /* 9.0.0: a late reload keeps a number typed in the meantime */ } if (typeof r.idleOptOut === 'boolean') setIdleOptOut(r.idleOptOut); }).catch((e) => say(errText(e))), [say]);
  useEffect(load, [load]);
  // 7.4.2 (UI review): a role change gives or takes the whole administration of the server, so it asks first.
  const [askRole, askRoleEl] = useConfirm();
  // 8.3.0: opening asks first and says what it means; closing works at once.
  const switchHeimnetz = async (u: UserRow, on: boolean, box: HTMLInputElement): Promise<void> => {
    if (on && !(await askRole({ danger: true, okText: t('Heimnetz freigeben'), text: t('Die Claude-Terminals von „{n}“ im Agenten-Cockpit dürfen dann alle Geräte in deinem Heimnetz erreichen: Router, Drucker, andere Rechner und ihre Freigaben. Nur dieser Server selbst bleibt gesperrt. Wer eine Sitzung von {n} übernimmt, etwa mit einem gestohlenen Gerät, kommt damit auch an dein Heimnetz. Was Claude dabei von Geräten im Heimnetz liest, auch Dateien und Daten anderer Personen, geht über das Claude-Konto von {n} an Anthropic (USA). Gib nur frei, wenn es nötig ist und die anderen Personen im Netz damit rechnen können.', { n: u.name }) }))) {
      box.checked = false;
      return;
    }
    try {
      const r = await api<{ heimnetz: boolean; offen: boolean | null }>('PUT', `/v3/admin/users/${u.id}/heimnetz`, { an: on });
      say(r.heimnetz ? (r.offen === null ? t('{n}: Heimnetz freigegeben. Hinweis: Auf diesem Server laufen die Terminals nicht abgeschottet, die Einstellung wirkt erst mit einem Linux-Cockpit.', { n: u.name }) : t('{n}: Heimnetz freigegeben.', { n: u.name })) : t('{n}: Heimnetz wieder gesperrt.', { n: u.name }));
    } catch (x) {
      say(errText(x));
    }
    load();
  };
  const changeRole = async (u: UserRow, role: string, sel: HTMLSelectElement): Promise<void> => {
    const text = role === 'admin'
      ? t('{n} zum Admin machen? Admins verwalten Personen, Geräte, geteilte Tresore und die Einstellungen des Servers.', { n: u.name })
      : t('{n} die Admin-Rechte nehmen? {n} kann den Server danach nicht mehr verwalten.', { n: u.name });
    if (!(await askRole({ text, okText: role === 'admin' ? t('Zum Admin machen') : t('Admin-Rechte nehmen'), danger: true }))) {
      sel.value = u.role;
      return;
    }
    await api('PATCH', `/v3/users/${u.id}`, { role }).then(load).catch((x) => { sel.value = u.role; say(errText(x)); });
  };
  const saveLimit = async (e: Event): Promise<void> => {
    e.preventDefault();
    const n = Number(limitText);
    if (!Number.isInteger(n) || n < 1 || n > 200) return say(t('Bitte eine ganze Zahl von 1 bis 200 angeben.'));
    try {
      await api('PUT', '/v3/admin/members', { maxMembers: n });
      setLimitText(String(n));
      say(users && n < users.length ? t('Gespeichert. Es sind schon {k} Personen da; sie bleiben, neue kommen erst unter {n} wieder dazu.', { k: users.length, n }) : t('Höchstzahl gespeichert.'));
      load();
    } catch (x) {
      say(errText(x));
    }
  };
  const create = async (e: Event): Promise<void> => {
    e.preventDefault();
    if (!name.trim() || creating) return;
    setCreating(true);
    try {
      const r = await api<{ id: string; name: string; pairing: { code: string; expiresAt: number } }>('POST', '/v3/users', { name: name.trim(), role, examples });
      setCode({ name: r.name, code: r.pairing.code, expiresAt: r.pairing.expiresAt });
      setName('');
      load();
    } catch (x) {
      say(errText(x));
    } finally {
      setCreating(false);
    }
  };
  return (
    <>
      <h3>{t('Benutzer')}</h3>
      <Hint more={t('Jeder Benutzer bekommt einen eigenen persönlichen Tresor, den nur er sieht, auch Admins nicht. Admins legen Benutzer und geteilte Tresore an; in fremde Tresore kommen sie nur, wenn ein Besitzer sie einträgt. Weitere Benutzer kosten nichts. Voreingestellt sind höchstens 10 Personen je Server (mit dir); die Zahl änderst du unten selbst.')}>{t('Neue Personen kommen über einen Koppelcode dazu und richten danach die Zwei-Faktor-Anmeldung ein. Passwörter gibt es nicht.')}</Hint>
      <form class="inline-form" onSubmit={(e) => void create(e)}>
        <label class="sr-only" for="nu-name">{t('Name der neuen Person')}</label>
        <input id="nu-name" name="person" autocomplete="off" placeholder={t('Name der neuen Person …')} value={name} onInput={(e) => setName(e.currentTarget.value)} maxLength={80} />
        <label class="sr-only" for="nu-role">{t('Rolle')}</label>
        <select id="nu-role" value={role} onChange={(e) => setRole(e.currentTarget.value as 'member' | 'admin')}><option value="member">{t('Mitglied')}</option><option value="admin">{t('Admin')}</option></select>
        <label class="check"><input type="checkbox" checked={examples} onChange={(e) => setExamples(e.currentTarget.checked)} data-nu-examples /> {t('Beispielnotizen anlegen')}</label>
        <button class="primary" type="submit" disabled={!name.trim() || creating}>{creating ? t('Lege an …') : t('Anlegen und Koppelcode erzeugen')}</button>
      </form>
      {code && <PairingCard {...code} onClose={() => setCode(null)} />}
      {!users && <p class="muted" role="status">{t('Lade …')}</p>}
      {users && limit !== null && (
        <form class="inline-form" onSubmit={(e) => void saveLimit(e)}>
          <label for="nu-limit">{t('Höchstzahl der Personen auf diesem Server (mit dir, {n} belegt)', { n: users.length })}</label>
          <input id="nu-limit" type="number" min={1} max={200} value={limitText} onInput={(e) => setLimitText(e.currentTarget.value)} />
          <button type="submit" disabled={limitText === String(limit)}>{t('Speichern')}</button>
        </form>
      )}
      <ul class="plain list">
        {users?.map((u) => (
          <li key={u.id} class="user-row">
            <span><strong>{u.name}</strong> <small class="muted">· {u.owner ? t('Besitzer des Servers') : u.role === 'admin' ? t('Admin') : t('Mitglied')} · {u.devices === 1 ? t('{n} Gerät', { n: u.devices }) : t('{n} Geräte', { n: u.devices })} · {t('seit {d}', { d: when(u.createdAt) })}{u.einwilligung ? ` · ${t('Einwilligung erteilt am {d}, Textversion {v}', { d: fmtDate(u.einwilligung.at, { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }), v: u.einwilligung.version })}` : ''}</small></span>
            {/* 8.2.2: the 16-character user id that install-agenten-cockpit.sh needs. */}
            <small class="muted" data-user-id>{t('Kennung')}: <code>{u.id}</code></small>
            <CopyButton text={u.id} what={t('Kennung von {n}', { n: u.name })} />
            {!u.owner && u.id !== me && (
              <select aria-label={t('Rolle von {n}', { n: u.name })} value={u.role} onChange={(e) => void changeRole(u, e.currentTarget.value, e.currentTarget)}>
                <option value="member">{t('Mitglied')}</option><option value="admin">{t('Admin')}</option>
              </select>
            )}
            {u.devices === 0 && !u.owner && <button onClick={() => void api<{ code: string; expiresAt: number }>('POST', `/v3/users/${u.id}/pairing`).then((r) => setCode({ name: u.name, ...r })).catch((x) => say(errText(x)))}>{t('Koppelcode')}</button>}
            {/* 7.4.2: the person's request for 30 minutes instead of 10 before the idle sign-out; the admin decides. */}
            {u.langeAbmeldung === 'beantragt' && <>
              <small data-long-idle-request><strong>{t('Antrag: 30 Minuten bis zur Abmeldung')}</strong></small>
              <button class="primary" data-long-idle-grant onClick={() => void api('PUT', `/v3/admin/users/${u.id}/lange-abmeldung`, { frei: true }).then(() => { say(t('{n}: 30 Minuten freigeschaltet.', { n: u.name })); load(); }).catch((x) => say(errText(x)))}>{t('Freischalten')}</button>
              <button data-long-idle-refuse onClick={() => void api('PUT', `/v3/admin/users/${u.id}/lange-abmeldung`, { frei: false }).then(() => { say(t('{n}: Antrag abgelehnt.', { n: u.name })); load(); }).catch((x) => say(errText(x)))}>{t('Ablehnen')}</button>
            </>}
            {u.langeAbmeldung === 'frei' && <>
              <small class="muted" data-long-idle-granted>{t('30 Minuten bis zur Abmeldung')}</small>
              <button data-long-idle-revoke onClick={() => void api('PUT', `/v3/admin/users/${u.id}/lange-abmeldung`, { frei: false }).then(() => { say(t('{n}: wieder 10 Minuten.', { n: u.name })); load(); }).catch((x) => say(errText(x)))}>{t('Zurücknehmen')}</button>
            </>}
            {/* 8.3.0: only the owner opens the home network for a person's cockpit sessions (off by default). */}
            {isOwner && (
              <label class="check" data-heimnetz>
                <input type="checkbox" checked={u.heimnetz === true} onChange={(e) => void switchHeimnetz(u, e.currentTarget.checked, e.currentTarget)} /> {t('Cockpit darf ins Heimnetz')}
              </label>
            )}
            <a class="btn" href={`/v3/users/${u.id}/export`} download>{t('Auskunft')}</a>
            {!u.owner && u.id !== me && <button class="danger" onClick={() => setDel(u)}>{t('Löschen')}</button>}
          </li>
        ))}
      </ul>
      {idleOptOut !== null && <IdleOptOutPolicy allowed={idleOptOut} onChanged={load} say={say} />}
      {askRoleEl}
      {del && <Confirm danger okText={ts('Endgültig löschen')} text={t('„{n}“ endgültig löschen? Das entfernt die Geräte, den persönlichen Tresor mit allen Notizen und Versionen, die Rechte, die Zwei-Faktor-Daten und die Einstellungen. Beiträge in geteilten Tresoren bleiben dort. Geteilte Tresore bekommen einen neuen Schlüssel. Hinweis: War das Agenten-Cockpit eingerichtet, bleibt das Linux-Systemkonto der Person auf dem Server (bsu-{id}, mit ihren Bildern und Claude-Protokollen) bestehen; das entfernst du als Admin auf dem Server mit „sudo userdel -r bsu-{id}“.', { n: del.name, id: del.id.slice(0, 12) })} onClose={() => setDel(null)} onOk={() => void api('DELETE', `/v3/users/${del.id}`).then(() => { say(t('Benutzer gelöscht.')); load(); }).catch((x) => say(errText(x)))} />}
    </>
  );
}

function Devices({ say }: { say: Say }) {
  const [rows, setRows] = useState<DeviceRow[] | null>(null);
  const [users, setUsers] = useState<UserRow[]>([]);
  const load = useCallback(() => {
    void api<{ devices: DeviceRow[] }>('GET', '/v3/devices?all=1').then((r) => setRows(r.devices)).catch((e) => say(errText(e)));
    void api<{ users: UserRow[] }>('GET', '/v3/users').then((r) => setUsers(r.users)).catch(() => undefined);
  }, [say]);
  useEffect(load, [load]);
  const nameOf = (id: string): string => users.find((u) => u.id === id)?.name ?? '?';
  const kind = (k: string): string => (k === 'claude' ? t('Claude-Verbindung') : k === 'reserve' ? t('Reserveschlüssel') : t('App oder Browser'));
  // 7.4.2 (UI review): revoking a device cannot be undone, so it asks first.
  const [ask, askEl] = useConfirm();
  const revoke = async (d: DeviceRow): Promise<void> => {
    if (!(await ask({ text: t('„{d}“ von {u} sperren? Das Gerät kann danach sofort nichts mehr; zurücknehmen geht nicht, nur neu koppeln.', { d: d.name, u: nameOf(d.userId) }), okText: t('Sperren'), danger: true }))) return;
    await api('DELETE', `/v3/devices/${d.keyId}`).then(load).catch((x) => say(errText(x)));
  };
  return (
    <>
      {askEl}
      <h3>{t('Geräte aller Benutzer')}</h3>
      <p class="muted">{t('Ein gesperrtes Gerät kann sofort nichts mehr.')}</p>
      <ul class="plain list">
        {rows?.map((d) => (
          <li key={d.keyId} class="row">
            <span>{d.name} <small class="muted">· {nameOf(d.userId)} · {kind(d.kind)} · {d.lastUsed ? t('zuletzt {d}', { d: when(d.lastUsed) }) : t('noch nicht benutzt')}</small>{d.current && <small class="muted"> · {t('dieses Gerät')}</small>}{d.legacy && <small class="err"> · {t('alt: Schlüssel von vor 6.1, öffnet noch den ganzen Server. Einmal benutzen, neu koppeln oder sperren')}{d.revokeAt ? t('; wird sonst am {d} automatisch gesperrt', { d: fmtDate(d.revokeAt, { dateStyle: 'medium' }) }) : ''}</small>}</span>
            {!d.current && d.kind !== 'reserve' && <button class="danger" aria-label={t('{d} von {u} sperren', { d: d.name, u: nameOf(d.userId) })} onClick={() => void revoke(d)}>{t('Sperren')}</button>}
          </li>
        ))}
      </ul>
    </>
  );
}

function Vaults({ isAdmin, me, say }: { isAdmin: boolean; me: string; say: Say }) {
  const [vaults, setVaults] = useState<VaultInfo[] | null>(null);
  const [name, setName] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  // 7.4.4: one new vault at a time.
  const [creating, setCreating] = useState(false);
  const load = useCallback(() => void api<{ vaults: VaultInfo[] }>('GET', '/v3/vaults').then((r) => setVaults(r.vaults)).catch((e) => say(errText(e))), [say]);
  useEffect(load, [load]);
  return (
    <>
      <h3>{t('Tresore')}</h3>
      {isAdmin && (
        <form class="inline-form" onSubmit={(e) => { e.preventDefault(); if (!name.trim() || creating) return; setCreating(true); void api('POST', '/v3/vaults', { name: name.trim() }).then(() => { setName(''); load(); say(t('Geteilter Tresor angelegt.')); }).catch((x) => say(errText(x))).finally(() => setCreating(false)); }}>
          <label class="sr-only" for="nv-name">{t('Name des geteilten Tresors')}</label>
          <input id="nv-name" name="tresor" autocomplete="off" placeholder={t('Name des geteilten Tresors …')} value={name} onInput={(e) => setName(e.currentTarget.value)} maxLength={80} />
          <button class="primary" type="submit" disabled={!name.trim() || creating}>{creating ? t('Lege an …') : t('Geteilten Tresor anlegen')}</button>
        </form>
      )}
      <ul class="plain list">
        {vaults?.map((v) => (
          <li key={v.id}>
            <div class="row">
              <span><strong>{v.name}</strong> <small class="muted">· {v.kind === 'personal' ? t('persönlich') : t('geteilt')} · {t('deine Rolle: {r}', { r: v.role ? t(ROLE[v.role]) : t('über eine Ausnahme') })}</small></span>
              {v.role === 'owner' && v.kind === 'shared' && <button aria-expanded={open === v.id} onClick={() => setOpen(open === v.id ? null : v.id)}>{open === v.id ? t('Schließen') : t('Mitglieder und Rechte')}</button>}
            </div>
            {open === v.id && <VaultRights vault={v} isAdmin={isAdmin} me={me} say={say} onGone={() => { setOpen(null); load(); }} />}
          </li>
        ))}
      </ul>
    </>
  );
}

function VaultRights({ vault, isAdmin, me, say, onGone }: { vault: VaultInfo; isAdmin: boolean; me: string; say: Say; onGone(): void }) {
  const [members, setMembers] = useState<Member[]>([]);
  const [rules, setRules] = useState<Rule[]>([]);
  const [users, setUsers] = useState<UserRow[]>([]);
  const [notes, setNotes] = useState<{ id: string; path: string }[]>([]);
  const [add, setAdd] = useState({ user: '', role: 'reader' as Member['role'] });
  const [rule, setRule] = useState({ user: '', target: '', kind: 'folder' as 'folder' | 'note', role: 'none' as Rule['role'] });
  const [del, setDel] = useState(false);
  const [askName, askNameEl] = usePrompt();
  const load = useCallback(() => {
    void api<{ members: Member[] }>('GET', `/v3/vaults/${vault.id}/members`).then((r) => setMembers(r.members)).catch(() => undefined);
    void api<{ rules: Rule[] }>('GET', `/v3/vaults/${vault.id}/rules`).then((r) => setRules(r.rules)).catch(() => undefined);
    void api<{ notes: { id: string; path: string }[] }>('GET', `/v3/vaults/${vault.id}/notes`).then((r) => setNotes(r.notes)).catch(() => undefined);
    if (isAdmin) void api<{ users: UserRow[] }>('GET', '/v3/users').then((r) => setUsers(r.users)).catch(() => undefined);
  }, [vault.id, isAdmin]);
  useEffect(load, [load]);
  const people = isAdmin ? users.map((u) => ({ id: u.id, name: u.name })) : members.map((m) => ({ id: m.userId, name: m.name }));
  const nameOf = (id: string): string => people.find((p) => p.id === id)?.name ?? members.find((m) => m.userId === id)?.name ?? '?';
  const setMember = (userId: string, role: Member['role'] | null): void => void api<{ members: Member[] }>('PUT', `/v3/vaults/${vault.id}/members/${userId}`, { role }).then((r) => setMembers(r.members)).catch((x) => say(errText(x)));
  // 7.4.2 (UI review): removing a member ends their access at once and changes the vault key, so it asks first.
  const [askRemove, askRemoveEl] = useConfirm();
  // 7.4.2 (UI review): making someone owner, or changing one's own role, asks first (an owner can remove others).
  const changeMemberRole = async (m: Member, role: Member['role'], sel: HTMLSelectElement): Promise<void> => {
    // Counter-check 7.4.2: taking the owner role away from someone asks too.
    const risky = role === 'owner' || m.role === 'owner' || m.userId === me;
    const text = role === 'owner'
      ? t('{n} zum Besitzer von „{v}“ machen? Besitzer verwalten Mitglieder und Rechte und können andere entfernen.', { n: m.name, v: vault.name })
      : m.userId === me
        ? t('Deine eigene Rolle in „{v}“ ändern? Du kannst danach weniger und eventuell den Tresor nicht mehr verwalten.', { v: vault.name })
        : t('{n} ist Besitzer von „{v}“. Wirklich zurückstufen? {n} kann den Tresor danach nicht mehr verwalten.', { n: m.name, v: vault.name });
    if (risky && !(await askRemove({ text, okText: t('Ändern'), danger: true }))) {
      sel.value = m.role;
      return;
    }
    setMember(m.userId, role);
  };
  const remove = async (m: Member): Promise<void> => {
    if (await askRemove({ text: t('{n} aus „{v}“ entfernen? Der Zugang endet sofort, der Tresor bekommt einen neuen Schlüssel.', { n: m.name, v: vault.name }), okText: t('Entfernen'), danger: true })) setMember(m.userId, null);
  };
  return (
    <div class="card rights">
      {askRemoveEl}
      <h4>{t('Mitglieder')}</h4>
      <p class="tiny muted">{t('Besitzer verwalten den Tresor, Bearbeiter lesen und schreiben, Leser lesen nur. Wer entfernt wird, verliert sofort den Zugang; der Tresor bekommt einen neuen Schlüssel.')}</p>
      <ul class="plain">
        {members.map((m) => (
          <li class="row" key={m.userId}>
            <span>{m.name}{m.userId === me ? ` ${t('(du)')}` : ''}</span>
            <select aria-label={t('Rolle von {n} im Tresor', { n: m.name })} value={m.role} onChange={(e) => void changeMemberRole(m, e.currentTarget.value as Member['role'], e.currentTarget)}>
              {(['owner', 'editor', 'reader'] as const).map((r) => <option key={r} value={r}>{t(ROLE[r])}</option>)}
            </select>
            <button class="danger" aria-label={t('{n} entfernen', { n: m.name })} onClick={() => void remove(m)}>{t('Entfernen')}</button>
          </li>
        ))}
      </ul>
      {isAdmin && (
        <form class="inline-form" onSubmit={(e) => { e.preventDefault(); if (add.user) setMember(add.user, add.role); }}>
          <select aria-label={t('Person hinzufügen')} value={add.user} onChange={(e) => setAdd({ ...add, user: e.currentTarget.value })}>
            <option value="">{t('Person wählen …')}</option>
            {users.filter((u) => !members.some((m) => m.userId === u.id)).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
          <select aria-label={t('Rolle')} value={add.role} onChange={(e) => setAdd({ ...add, role: e.currentTarget.value as Member['role'] })}>{(['reader', 'editor', 'owner'] as const).map((r) => <option key={r} value={r}>{t(ROLE[r])}</option>)}</select>
          <button type="submit" disabled={!add.user}>{t('Hinzufügen')}</button>
        </form>
      )}
      <h4>{t('Ausnahmen für Ordner und Notizen')}</h4>
      <p class="tiny muted">{t('Die genaueste Regel gilt: Notiz vor Ordner vor Tresor. „Kein Zugriff“ blendet aus; die Person sieht nicht, dass es dort etwas gibt.')}</p>
      <ul class="plain">
        {rules.map((r) => (
          <li class="row" key={`${r.userId}:${r.noteId ? `n:${r.noteId}` : `f:${r.folder ?? ''}`}`}>
            <span>{nameOf(r.userId)}: {r.noteId ? t('Notiz „{p}“', { p: notes.find((n) => n.id === r.noteId)?.path ?? r.noteId }) : t('Ordner „{p}“', { p: r.folder || t('(ganzer Tresor)') })} → {t(ROLE[r.role])}</span>
            <button onClick={() => void api<{ rules: Rule[] }>('PUT', `/v3/vaults/${vault.id}/rules`, { userId: r.userId, ...(r.noteId ? { noteId: r.noteId } : { folder: r.folder ?? '' }), role: null }).then((x) => setRules(x.rules)).catch((x) => say(errText(x)))}>{t('Entfernen')}</button>
          </li>
        ))}
      </ul>
      <form class="inline-form" onSubmit={(e) => {
        e.preventDefault();
        if (!rule.user) return;
        const target = rule.kind === 'note' ? { noteId: notes.find((n) => n.path === rule.target)?.id ?? '' } : { folder: rule.target.trim().replace(/^\/+|\/+$/g, '') };
        if ('noteId' in target && !target.noteId) return say(t('Diese Notiz gibt es nicht.'));
        void api<{ rules: Rule[] }>('PUT', `/v3/vaults/${vault.id}/rules`, { userId: rule.user, ...target, role: rule.role }).then((x) => { setRules(x.rules); setRule({ ...rule, target: '' }); }).catch((x) => say(errText(x)));
      }}>
        <select aria-label={t('Person')} value={rule.user} onChange={(e) => setRule({ ...rule, user: e.currentTarget.value })}>
          <option value="">{t('Person …')}</option>
          {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <select aria-label={t('Art der Ausnahme')} value={rule.kind} onChange={(e) => setRule({ ...rule, kind: e.currentTarget.value as 'folder' | 'note', target: '' })}><option value="folder">{t('Ordner')}</option><option value="note">{t('Notiz')}</option></select>
        {rule.kind === 'folder'
          ? <input aria-label={t('Ordner')} name="ordner" autocomplete="off" spellcheck={false} placeholder={t('Ordner, zum Beispiel Personal …')} value={rule.target} onInput={(e) => setRule({ ...rule, target: e.currentTarget.value })} />
          : <select aria-label={t('Notiz')} value={rule.target} onChange={(e) => setRule({ ...rule, target: e.currentTarget.value })}><option value="">{t('Notiz …')}</option>{notes.map((n) => <option key={n.id} value={n.path}>{n.path}</option>)}</select>}
        <select aria-label={t('Recht')} value={rule.role} onChange={(e) => setRule({ ...rule, role: e.currentTarget.value as Rule['role'] })}>{(['none', 'reader', 'editor'] as const).map((r) => <option key={r} value={r}>{t(ROLE[r])}</option>)}</select>
        <button type="submit" disabled={!rule.user}>{t('Ausnahme setzen')}</button>
      </form>
      <h4>{t('Tresor')}</h4>
      <div class="actions">
        <button onClick={async () => { const n = await askName({ label: t('Neuer Name des Tresors'), initial: vault.name, okText: t('Umbenennen') }); if (n?.trim()) void api('PATCH', `/v3/vaults/${vault.id}`, { name: n.trim() }).then(onGone).catch((x) => say(errText(x))); }}>{t('Umbenennen')}</button>
        <button class="danger" onClick={() => setDel(true)}>{t('Tresor löschen')}</button>
      </div>
      {del && <Confirm danger okText={ts('Endgültig löschen')} text={ts('„{n}“ mit allen Notizen, Versionen und nur dort benutzten Anhängen endgültig löschen? Das lässt sich nicht rückgängig machen.', { n: vault.name })} onClose={() => setDel(false)} onOk={() => void api('DELETE', `/v3/vaults/${vault.id}`).then(() => { say(t('Tresor gelöscht.')); onGone(); }).catch((x) => say(errText(x)))} />}
      {askNameEl}
    </div>
  );
}

function Archive({ say }: { say: Say }) {
  const [info, setInfo] = useState<{ exists: boolean; since: string | null; days: number | null; due: boolean; bytes: number } | null>(null);
  const [ask, setAsk] = useState(false);
  const load = useCallback(() => void api<NonNullable<typeof info>>('GET', '/v3/admin/archive').then(setInfo).catch(() => undefined), []);
  useEffect(load, [load]);
  if (!info) return <p class="muted" role="status">{t('Lade …')}</p>;
  if (!info.exists) return <p class="muted">{t('Auf diesem Server liegen keine Altdaten aus Version 5.x.')}</p>;
  return (
    <>
      <h3>{t('Altdaten aus Version 5.x')}</h3>
      <p>{t('Beim Umstieg auf 6.0 hat der Server den alten Stand in')} <code>data/v5-archiv</code> {t('aufbewahrt ({mb} MB{s}). Er enthält auch Notizen und Anhänge, die seitdem endgültig gelöscht wurden. Mit ihm ist ein Rückweg zu 5.x möglich.', { mb: (info.bytes / 1048576).toLocaleString(locale(), { maximumFractionDigits: 1 }), s: info.since ? t(', seit {d}', { d: when(info.since) }) : '' })}</p>
      <p class={info.due ? 'err' : 'muted'}>{info.due ? t('Die empfohlene Frist von 30 Tagen ist vorbei. Lösche das Archiv, wenn 6.x zuverlässig läuft (Datenschutz: gelöschte Daten sollen nicht auf Dauer liegen bleiben).') : t('Empfohlen: nach 30 Tagen löschen, sobald 6.x zuverlässig läuft.')} {t('Sicherungsdateien von vor 6.0 an anderen Orten (PC, USB-Stick) bitte ebenso löschen.')}</p>
      <div class="actions"><button class="danger" onClick={() => setAsk(true)}>{t('Archiv endgültig löschen')}</button></div>
      {ask && <Confirm danger okText={ts('Endgültig löschen')} text={ts('Das Archiv endgültig löschen? Danach ist kein Rückweg zu Version 5.x mehr möglich.')} onClose={() => setAsk(false)} onOk={() => void api('DELETE', '/v3/admin/archive').then(() => { say(t('Archiv gelöscht.')); load(); }).catch((x) => say(errText(x)))} />}
    </>
  );
}
