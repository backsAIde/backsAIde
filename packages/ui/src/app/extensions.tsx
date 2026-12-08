import type { Manifest, SettingDef } from '@backsaide/core';
import { useEffect, useState } from 'preact/hooks';
import { ApiError, api, nativeBridge } from '../api.js';
import { Confirm, Dialog, Hint, useConfirm, type Say } from '../common.js';
import type { VaultInfo } from '../workspace/source.js';
import { permissionText } from './ext-labels.js';
import { t, tl } from '../i18n.js';
import { Icon } from '../icons.js';
import { branded } from './brand.js';
import { browserOnlyText } from './browser-only.js';

/**
 * Extensions of a vault (6.9): the restricted mode, our own catalogue with the permission dialog (the vault owner
 * confirms exactly the declared rights), the settings of running extensions, the person's secrets (names only; the
 * value goes in once and never comes back) and, for admins, the release of high-privilege rights and the terminal rules.
 */

interface Row {
  manifest: Manifest;
  bundled: boolean;
  highPrivilege: string[];
  approvedForMe: boolean;
  enabled: boolean;
  current: boolean;
  /** "Claude darf Geheimnisse dieser Erweiterung nutzen" of this person (review 6.9c, off by default). */
  claudeSecrets: boolean;
}

interface VaultList {
  restricted: boolean;
  owner: boolean;
  terminal: { available: boolean; reason?: string; mode?: string };
  extensions: Row[];
}

const reload = (): void => void window.dispatchEvent(new CustomEvent('bsa-ext-reload'));
/** 9.0.0 (app audit P1.4): the switches only work in a browser; the app says where instead of showing the raw code. */
const BROWSER_PLACE = 'Einstellungen › Erweiterungen';
const errText = (e: unknown): string => {
  if (!(e instanceof ApiError)) return t('Keine Verbindung zum Server.');
  if (e.code === 'admin_approval_required') return t('Erst muss der Server-Admin die besonderen Rechte dieser Erweiterung für dich freigeben.');
  if (e.code === 'browser_only') return browserOnlyText(BROWSER_PLACE);
  return t('Abgelehnt ({c}).', { c: e.code });
};

export function ExtensionsSettings({ vault, say, admin }: { vault: VaultInfo; say: Say; admin: boolean }) {
  const [list, setList] = useState<VaultList | null>(null);
  const [ask, setAsk] = useState<Row | null>(null);
  const [restrictAsk, setRestrictAsk] = useState(false);
  const load = (): void => void api<VaultList>('GET', `/v3/vaults/${vault.id}/extensions`).then(setList).catch((e) => say(errText(e)));
  useEffect(load, [vault.id]);
  // 7.1 (Pi test 21.11.2026): after the admin's release further down the page, "Einschalten" stayed grey until a reload.
  useEffect(() => {
    window.addEventListener('bsa-ext-reload', load);
    return () => window.removeEventListener('bsa-ext-reload', load);
  }, [vault.id]);
  if (!list) return <p class="muted">{t('Lade …')}</p>;
  // 9.0.0 (app audit P1.4): the server refuses every switch on this page from the app; they are shown, but locked.
  const app = nativeBridge() !== undefined;
  const setRestricted = async (on: boolean): Promise<void> => {
    try {
      await api('PUT', `/v3/vaults/${vault.id}/extensions/restricted`, { on });
      load();
      reload();
    } catch (e) {
      say(errText(e));
    }
  };
  const toggle = async (r: Row, on: boolean): Promise<void> => {
    try {
      await api('PUT', `/v3/vaults/${vault.id}/extensions/${r.manifest.id}`, on ? { enabled: true, permissions: r.manifest.permissions } : { enabled: false });
      load();
      reload();
      say(on ? t('„{n}“ ist eingeschaltet.', { n: r.manifest.name }) : t('„{n}“ ist ausgeschaltet.', { n: r.manifest.name }));
    } catch (e) {
      say(errText(e));
    }
  };
  return (
    <div class="ext-settings">
      <h3>{t('Erweiterungen')}</h3>
      <Hint>{branded(t('Erweiterungen laufen abgeschottet: Im Browser in einem eigenen Rahmen ohne Zugriff auf die Seite, auf dem Server in einer Sandbox. Sie dürfen nur, was du hier bestätigst, und nie mehr als du selbst. Zur Zeit gibt es nur die mitgelieferten Erweiterungen von backsAIde.'))}</Hint>
      {app && <p class="info" data-ext-browser-only>{browserOnlyText(BROWSER_PLACE)}</p>}
      <CockpitSteps list={list} admin={admin} />
      <div class="field">
        <label class="check">
          <input type="checkbox" checked={list.restricted} disabled={!list.owner || app} onChange={(e) => (e.currentTarget.checked ? void setRestricted(true) : setRestrictAsk(true))} /> {t('Eingeschränkter Modus (keine Erweiterung läuft in diesem Tresor)')}
        </label>
        {!list.owner && <p class="muted">{t('Nur Besitzer dieses Tresors können Erweiterungen ein- und ausschalten.')}</p>}
      </div>
      <ul class="ext-list">
        {list.extensions.map((r) => (
          <li key={r.manifest.id} class="ext-item" data-ext={r.manifest.id}>
            <div class="ext-head">
              <strong>{r.manifest.name}</strong> <span class="muted">{r.manifest.version} · {branded(r.manifest.author)}</span>
              {r.highPrivilege.length > 0 && <span class="badge alarm">{t('besondere Rechte')}</span>}
              {r.enabled && !r.current && <span class="badge warn">{t('neue Rechte, bitte neu bestätigen')}</span>}
            </div>
            <p>{branded(r.manifest.description)}</p>
            {list.owner && !list.restricted && (
              <div class="actions">
                {r.enabled && r.current
                  ? <button type="button" disabled={app} onClick={() => void toggle(r, false)}>{t('Ausschalten')}</button>
                  : <button type="button" class="primary" disabled={!r.approvedForMe || app} title={app ? browserOnlyText(BROWSER_PLACE) : r.approvedForMe ? '' : t('Der Server-Admin muss die besonderen Rechte erst freigeben.')} onClick={() => setAsk(r)}>{t('Einschalten …')}</button>}
              </div>
            )}
            {r.enabled && r.current && r.manifest.contributes.settings.length > 0 && <ExtSettingsForm vaultId={vault.id} manifest={r.manifest} say={say} />}
            {r.enabled && r.current && r.manifest.permissions.some((x) => x.startsWith('secret:')) && (
              <label class="ext-claude-secrets">
                <input type="checkbox" checked={r.claudeSecrets} disabled={app} onChange={(e) => void api('PUT', `/v3/me/extensions/${r.manifest.id}/claude-secrets`, { allow: e.currentTarget.checked }).then(load).catch((err) => say(errText(err)))} /> {t('Claude darf Geheimnisse dieser Erweiterung nutzen')}
              </label>
            )}
          </li>
        ))}
      </ul>
      <SecretsSection say={say} app={app} />
      {admin && <AdminExtensions say={say} terminal={list.terminal} rows={list.extensions} app={app} />}
      {ask && <PermissionDialog row={ask} onClose={() => setAsk(null)} onOk={() => { const r = ask; setAsk(null); void toggle(r, true); }} />}
      {restrictAsk && <Confirm text={t('Eingeschränkten Modus ausschalten? Danach laufen die Erweiterungen, die du einzeln einschaltest.')} okText={t('Ausschalten')} onClose={() => setRestrictAsk(false)} onOk={() => { setRestrictAsk(false); void setRestricted(false); }} />}
    </div>
  );
}

/**
 * 7.5.1 (installer test on a test VM): the three steps to the Agenten-Cockpit with their state, shown while it does not run
 * in this vault. Before, a paired computer stayed invisible and nothing said which switch was missing.
 */
function CockpitSteps({ list, admin }: { list: VaultList; admin: boolean }) {
  const row = list.extensions.find((r) => r.manifest.id === 'agenten-cockpit');
  if (!row) return null;
  const on = row.enabled && row.current;
  if (on && !list.restricted) return null;
  const step = (done: boolean, text: string, who: string) => (
    <li class={done ? 'done' : ''}>
      <span class={done ? 'step-mark done' : 'step-mark'} aria-hidden="true">{done ? <Icon name="check" size={14} /> : null}</span> {text} <span class="muted">({who}{done ? `, ${t('erledigt')}` : ''})</span>
    </li>
  );
  return (
    <div class="card cockpit-steps" data-cockpit-steps>
      <h4>{t('So kommst du zum Agenten-Cockpit')}</h4>
      <ol>
        {step(!list.restricted, t('Direkt hierunter den Haken bei „Eingeschränkter Modus“ entfernen.'), t('Besitzer des Tresors'))}
        {step(row.approvedForMe, admin ? t('Weiter unten bei „Server-Admin: besondere Rechte“ beim Agenten-Cockpit den Haken bei dir setzen.') : t('Der Server-Admin gibt dir die besonderen Rechte des Agenten-Cockpits frei.'), t('Server-Admin'))}
        {step(on, t('Beim Agenten-Cockpit auf „Einschalten …“ klicken und die Rechte bestätigen.'), t('du'))}
      </ol>
      <p class="muted">{t('Danach erscheint oben der Knopf „Agent“. Ist dein Rechner gekoppelt, läuft Claude dort.')}</p>
    </div>
  );
}

/** The permission dialog: every right in plain words, high-privilege ones marked; confirming means exactly these. */
export function PermissionDialog({ row, onOk, onClose }: { row: Row; onOk(): void; onClose(): void }) {
  const perms = row.manifest.permissions.map(permissionText);
  return (
    <Dialog label={t('Rechte von {n}', { n: row.manifest.name })} onClose={onClose}>
      <h3>{t('„{n}“ einschalten?', { n: row.manifest.name })}</h3>
      <p>{t('Die Erweiterung bekommt in diesem Tresor genau diese Rechte, für jede Person höchstens so viel, wie die Person selbst darf:')}</p>
      <ul class="perm-list">
        {perms.map((p, i) => <li key={i} class={p.high ? 'high' : ''}>{p.high && <strong>{t('Besonderes Recht:')} </strong>}{p.text}</li>)}
      </ul>
      {perms.some((p) => p.high) && <p class="warn">{t('Besondere Rechte wirken nur für Personen, für die der Server-Admin sie freigegeben hat. Jede Terminal-Sitzung und jeder Programmlauf wird protokolliert.')}</p>}
      <p class="muted">{tl('Bedingungen für Erweiterungen (Entwurf): siehe Hilfe, „Erweiterungen“.')}</p>
      <div class="actions">
        <button type="button" class="primary" data-autofocus onClick={onOk}>{t('Rechte bestätigen und einschalten')}</button>
        <button type="button" onClick={onClose}>{t('Abbrechen')}</button>
      </div>
    </Dialog>
  );
}

function ExtSettingsForm({ vaultId, manifest, say }: { vaultId: string; manifest: Manifest; say: Say }) {
  const [values, setValues] = useState<Record<string, unknown> | null>(null);
  useEffect(() => void api<{ values: Record<string, unknown> }>('GET', `/v3/vaults/${vaultId}/ext/${manifest.id}/settings`).then((r) => setValues(r.values)).catch(() => setValues({})), [vaultId, manifest.id]);
  if (!values) return null;
  const save = async (key: string, v: unknown): Promise<void> => {
    try {
      const r = await api<{ values: Record<string, unknown> }>('PUT', `/v3/vaults/${vaultId}/ext/${manifest.id}/settings`, { values: { [key]: v } });
      setValues(r.values);
      reload();
    } catch (e) {
      say(errText(e));
    }
  };
  const field = (d: SettingDef) => {
    const id = `ext-${manifest.id}-${d.key}`;
    const v = values[d.key];
    if (d.type === 'boolean') return <label for={id}><input id={id} type="checkbox" checked={v === true} onChange={(e) => void save(d.key, e.currentTarget.checked)} /> {d.label}</label>;
    if (d.type === 'choice') return <><label for={id}>{d.label}</label><select id={id} value={String(v)} onChange={(e) => void save(d.key, e.currentTarget.value)}>{d.options.map((o) => <option key={o} value={o}>{o}</option>)}</select></>;
    if (d.type === 'number') return <><label for={id}>{d.label}</label><input id={id} type="number" min={d.min} max={d.max} value={String(v)} onChange={(e) => void save(d.key, Number(e.currentTarget.value))} /></>;
    return <><label for={id}>{d.label}</label><input id={id} type="text" maxLength={d.maxLength} value={String(v ?? '')} onChange={(e) => void save(d.key, e.currentTarget.value)} /></>;
  };
  return (
    <details class="ext-form">
      <summary>{t('Einstellungen')}</summary>
      {manifest.contributes.settings.map((d) => <div class="field" key={d.key}>{field(d)}</div>)}
    </details>
  );
}

function SecretsSection({ say, app }: { say: Say; app: boolean }) {
  const [names, setNames] = useState<string[]>([]);
  const [name, setName] = useState('');
  const [value, setValue] = useState('');
  // 7.4.4: deleting a secret cannot be undone (the value never comes back), so it asks first.
  const [ask, askEl] = useConfirm();
  const drop = async (n: string): Promise<void> => {
    if (!(await ask({ text: t('Geheimnis „{n}“ löschen? Erweiterungen, die es nutzen, bekommen den Wert dann nicht mehr; er lässt sich nicht wieder anzeigen.', { n }), okText: t('Löschen'), danger: true }))) return;
    await api('DELETE', `/v3/me/secrets/${encodeURIComponent(n)}`).then(load).catch((e) => say(errText(e)));
  };
  const nameOk = /^[a-z0-9_-]{1,40}$/.test(name.trim());
  const load = (): void => void api<{ names: string[] }>('GET', '/v3/me/secrets').then((r) => setNames(r.names)).catch(() => setNames([]));
  useEffect(load, []);
  const add = async (): Promise<void> => {
    try {
      await api('PUT', `/v3/me/secrets/${encodeURIComponent(name.trim())}`, { value });
      setName('');
      setValue('');
      load();
    } catch (e) {
      say(errText(e));
    }
  };
  return (
    <section class="ext-secrets">
      <h4>{t('Meine Geheimnisse für Erweiterungen')}</h4>
      <Hint>{t('Ein Geheimnis (z. B. ein API-Schlüssel) liegt verschlüsselt auf dem Server. Eine Erweiterung nennt nur seinen Namen; der Server setzt den Wert in ihre Anfragen an die erlaubten Adressen ein. Der Wert wird nie wieder angezeigt.')}</Hint>
      <ul>{names.map((n) => <li key={n}><code>{n}</code> <button type="button" disabled={app} aria-label={t('Geheimnis {n} löschen', { n })} onClick={() => void drop(n)}>{t('Löschen')}</button></li>)}</ul>
      <div class="inline-form">
        <input aria-label={t('Name des Geheimnisses')} aria-describedby="secret-hint" autocapitalize="none" spellcheck={false} autocomplete="off" placeholder="name" value={name} pattern="[a-z0-9_-]{1,40}" onInput={(e) => setName(e.currentTarget.value)} />
        <input aria-label={t('Wert des Geheimnisses')} type="password" autocomplete="off" placeholder={t('Wert')} value={value} onInput={(e) => setValue(e.currentTarget.value)} />
        <button type="button" disabled={!nameOk || value === '' || app} onClick={() => void add()}>{t('Speichern')}</button>
      </div>
      {/* 7.4.4: says why "Speichern" is still grey */}
      {(name !== '' || value !== '') && (!nameOk || value === '') && <p id="secret-hint" class="tiny muted" role="status">{!nameOk ? t('Der Name darf nur Kleinbuchstaben, Ziffern, - und _ enthalten (höchstens 40 Zeichen).') : t('Bitte noch den Wert eingeben.')}</p>}
      {askEl}
    </section>
  );
}

interface AdminState {
  /** Per extension and person: the high-privilege rights the admin released (review 6.9c, R69C-2). */
  admin: { approvals: Record<string, Record<string, string[]>>; unisolated: boolean; programs: Record<string, string>; maxPerUser: number; maxSessions: number; sessionsAuto?: boolean; claudeOn?: 'pc' | 'pc-only' | 'server' };
  refused: { id: string; reason: string }[];
  /** 7.1: the session limits as they count now, the free memory and the running sessions. */
  limits?: { maxPerUser: number; maxSessions: number; auto: boolean; autoMax: number; freeMb: number; minFreeMb: number; running: number };
}

function AdminExtensions({ say, terminal, rows, app }: { say: Say; terminal: VaultList['terminal']; rows: Row[]; app: boolean }) {
  const [st, setSt] = useState<AdminState | null>(null);
  const [users, setUsers] = useState<{ id: string; name: string }[]>([]);
  const [audit, setAudit] = useState<{ at: string; user: string; ext: string; what: string; detail: string; count?: number }[] | null>(null);
  const [auditKind, setAuditKind] = useState<'all' | 'security' | 'refusals'>('all');
  const [logInfo, setLogInfo] = useState<{ bytes: number; alert: boolean } | null>(null);
  const showAudit = (kind: 'all' | 'security' | 'refusals'): void => {
    setAuditKind(kind);
    void api<{ entries: NonNullable<typeof audit>; securityLog: { bytes: number; alert: boolean } }>('GET', `/v3/admin/extensions/audit?kind=${kind}`).then((r) => {
      setAudit(r.entries);
      setLogInfo(r.securityLog);
    }).catch((e) => say(errText(e)));
  };
  const [unisolatedAsk, setUnisolatedAsk] = useState(false);
  const [prog, setProg] = useState({ name: '', path: '' });
  const load = (): void => void api<AdminState>('GET', '/v3/admin/extensions').then(setSt).catch(() => setSt(null));
  useEffect(() => {
    load();
    void api<{ users: { id: string; name: string }[] }>('GET', '/v3/users').then((r) => setUsers(r.users)).catch(() => setUsers([]));
  }, []);
  if (!st) return null;
  const put = async (path: string, body: unknown): Promise<void> => {
    try {
      await api('PUT', path, body);
      load();
      reload();
    } catch (e) {
      say(errText(e));
    }
  };
  const high = rows.filter((r) => r.highPrivilege.length > 0);
  return (
    <section class="ext-admin">
      <h4>{t('Server-Admin: besondere Rechte')}</h4>
      <p>{t('Terminal und Programme:')} {terminal.available ? (terminal.mode === 'linux' ? t('verfügbar (je Person ein eigenes Systemkonto)') : t('verfügbar (OHNE Trennung der Personen)')) : terminal.reason === 'no_isolation' ? t('gesperrt (dieses System trennt die Personen nicht)') : t('gesperrt (Hilfsprogramm backsaide-term fehlt)')}</p>
      {high.map((r) => (
        <fieldset key={r.manifest.id}>
          <legend>{r.manifest.name}: {r.highPrivilege.join(', ')}</legend>
          {users.map((u) => {
            const released = st.admin.approvals[r.manifest.id] ?? {};
            const list = Object.keys(released);
            const on = list.includes(u.id);
            // A release covers the rights it named; a newer version with more needs a new release.
            const stale = on && !r.highPrivilege.every((x) => (released[u.id] ?? []).includes(x));
            const send = (users: string[]): void => void put(`/v3/admin/extensions/${r.manifest.id}/approval`, { users, perms: r.highPrivilege });
            return (
              <label key={u.id}>
                <input type="checkbox" checked={on && !stale} disabled={app} onChange={() => send(on && !stale ? list.filter((x) => x !== u.id) : [...new Set([...list, u.id])])} /> {u.name}
                {stale && <span class="warn"> {t('neue Rechte, erneut freigeben')}</span>}
              </label>
            );
          })}
        </fieldset>
      ))}
      <div class="field">
        <label class="check"><input type="checkbox" checked={st.admin.unisolated} disabled={app} onChange={(e) => (e.currentTarget.checked ? setUnisolatedAsk(true) : void put('/v3/admin/extensions/settings', { unisolated: false }))} /> {t('Terminal und Programme ohne Trennung der Personen erlauben')}</label>
        <p class="muted">{t('Nur für einen Server mit einer einzigen Person. Alles läuft dann mit den Rechten des Server-Programms, auch mit Zugriff auf dessen Daten.')}</p>
      </div>
      {st.limits && (
        <div class="field">
          <h5>{t('Gleichzeitige Sitzungen (Agenten-Cockpit, Terminals)')}</h5>
          <p>
            {t('Jetzt laufen {n} von höchstens {m}, je Person höchstens {p}. Freier Arbeitsspeicher: {f} MB', { n: st.limits.running, m: st.limits.maxSessions, p: st.limits.maxPerUser, f: st.limits.freeMb })}
            {st.limits.minFreeMb > 0 ? t(' (unter {m} MB startet keine neue Sitzung)', { m: st.limits.minFreeMb }) : ''}.
          </p>
          <label class="check"><input type="checkbox" checked={st.limits.auto} disabled={app} onChange={(e) => void put('/v3/admin/extensions/settings', { sessionsAuto: e.currentTarget.checked })} /> {t('Grenze automatisch nach dem Arbeitsspeicher (dieser Server trägt {n})', { n: st.limits.autoMax })}</label>
          <div class="field-line">
            <label>{t('Je Person')} <input type="number" min="0" max="100" value={st.admin.maxPerUser} aria-label={t('Sitzungen je Person')} disabled={app} onChange={(e) => void put('/v3/admin/extensions/settings', { maxPerUser: Number(e.currentTarget.value) })} /></label>
            <label>{t('Insgesamt höchstens')} <input type="number" min="0" max="100" value={st.admin.maxSessions} aria-label={t('Sitzungen insgesamt')} disabled={app} onChange={(e) => void put('/v3/admin/extensions/settings', { maxSessions: Number(e.currentTarget.value) })} /></label>
          </div>
          <p class="muted">{t('Jede Sitzung mit Claude Code braucht einige hundert MB. Eine geschlossene Ansicht lässt ihre Sitzungen 30 Minuten weiterlaufen, damit man zurückkehren kann.')}</p>
        </div>
      )}
      <div class="field">
        <h5>{t('Wo Claude Code läuft (Agenten-Cockpit)')}</h5>
        <select aria-label={t('Wo Claude Code läuft')} disabled={app} value={st.admin.claudeOn ?? 'pc'} onChange={(e) => void put('/v3/admin/extensions/settings', { claudeOn: e.currentTarget.value })}>
          <option value="pc">{t('Auf dem eigenen Rechner der Person, wenn er verbunden ist, sonst auf diesem Server')}</option>
          <option value="pc-only">{t('Nur auf dem eigenen Rechner der Person (dieser Server startet kein Claude)')}</option>
          <option value="server">{t('Immer auf diesem Server')}</option>
        </select>
        <p class="muted">{t('Auf dem eigenen Rechner (Rechner-Agent) rechnet der PC der Person; der Server reicht nur die Ein- und Ausgabe weiter. So können viele gleichzeitig arbeiten, ohne den Server zu belasten.')}</p>
      </div>
      <h5>{t('Freigegebene Programme')}</h5>
      <ul>{Object.entries(st.admin.programs).map(([k, v]) => <li key={k}><code>{k}</code> = <code>{v}</code> <button type="button" disabled={app} onClick={() => { const next = { ...st.admin.programs }; delete next[k]; void put('/v3/admin/extensions/settings', { programs: next }); }}>{t('Entfernen')}</button></li>)}</ul>
      <div class="inline-form">
        <input aria-label={t('Programmname')} placeholder="claude" value={prog.name} onInput={(e) => setProg({ ...prog, name: e.currentTarget.value })} />
        <input aria-label={t('Pfad des Programms')} placeholder="/usr/local/bin/claude" value={prog.path} onInput={(e) => setProg({ ...prog, path: e.currentTarget.value })} />
        <button type="button" disabled={!prog.name || !prog.path || app} onClick={() => void put('/v3/admin/extensions/settings', { programs: { ...st.admin.programs, [prog.name]: prog.path } }).then(() => setProg({ name: '', path: '' }))}>{t('Hinzufügen')}</button>
      </div>
      <p class="muted">{t('Unter Linux gilt zusätzlich die Liste in /etc/backsaide/allowed-programs.')}</p>
      <div class="inline-form">
        <button type="button" onClick={() => showAudit(auditKind)}>{t('Protokoll zeigen')}</button>
        <select aria-label={t('Art der Einträge')} value={auditKind} onChange={(e) => showAudit(e.currentTarget.value as 'all' | 'security' | 'refusals')}>
          <option value="all">{t('Alles')}</option>
          <option value="security">{t('Sicherheit (wird nie gekürzt)')}</option>
          <option value="refusals">{t('Ablehnungen (je Minute gezählt)')}</option>
        </select>
      </div>
      {logInfo?.alert && <p class="warn">{t('Das Sicherheitsprotokoll ist groß ({n} MB). Der Server kürzt es nie; sichere und leere die Datei ext/security.log selbst, wenn du es willst.', { n: Math.round(logInfo.bytes / 1048576) })}</p>}
      {audit && <ul class="ext-audit">{audit.slice(-200).reverse().map((a, i) => <li key={i}><code>{a.at.slice(0, 19)}</code> {a.ext} · {a.what} · {a.detail}{a.count !== undefined && a.count > 1 ? ` (${a.count}×)` : ''}</li>)}</ul>}
      {st.refused.length > 0 && <p class="warn">{t('Abgelehnte Manifeste:')} {st.refused.map((x) => `${x.id} (${x.reason})`).join('; ')}</p>}
      {unisolatedAsk && <Confirm danger text={t('Wirklich ohne Trennung erlauben? Jede freigegebene Person kann dann im Terminal alles, was das Server-Programm kann, auch dessen Daten lesen.')} okText={t('Erlauben')} onClose={() => setUnisolatedAsk(false)} onOk={() => { setUnisolatedAsk(false); void put('/v3/admin/extensions/settings', { unisolated: true }); }} />}
    </section>
  );
}
