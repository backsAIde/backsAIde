import { useEffect, useState } from 'preact/hooks';
import { MODULES, PRESETS, presetSwitches, type ModuleId, type PresetId } from '@backsaide/core';
import { ApiError, api } from '../api.js';
import { Hint, type Say } from '../common.js';
import { t } from '../i18n.js';
import { branded } from './brand.js';
import { mod, released } from './modules.js';

/**
 * 8.0.0: core + modules in the interface. The person's own switches (settings), the admin's release (administration)
 * and the start suggestion after a fresh setup. Every change reloads the page, so the whole interface follows it.
 */

type Switches = Partial<Record<ModuleId, boolean>>;

/** The server's own wording where it gives one (refusals with an explanation), else a plain note. */
function failText(e: unknown): string {
  return e instanceof ApiError && typeof e.body.message === 'string' ? e.body.message : t('Konnte nicht gespeichert werden.');
}

/** Saves a module change and reloads the page, so the whole interface follows it. */
async function putAndReload(path: string, body: unknown, say: Say): Promise<void> {
  try {
    await api('PUT', path, body);
    location.reload();
  } catch (e) {
    say(failText(e));
  }
}

const PRESET_TEXT: Record<PresetId | 'eigen', { name: string; info: string }> = {
  notizen: { name: 'Nur Notizen', info: 'Für den Einstieg, auch auf einem kleinen Pi: Notizen mit Graph, Vorlagen, Ansichten, Pinnwand und Aufgaben. Ohne Claude.' },
  agent: { name: 'Mit KI-Agent', info: 'Alles aus „Nur Notizen“, dazu der Claude-Zugang, die Skill-Bibliothek und das Agenten-Cockpit. Auf dem Pi laufen zwei Claude-Sitzungen gleichzeitig; mit dem Rechner-Agenten auf dem PC mehr.' },
  team: { name: 'Team', info: 'Für Verein, Familie oder kleine Firma: alles aus „Nur Notizen“, dazu Team-Chat und Claude-Zugang. Claude bleibt in geteilten Tresoren ab Werk aus.' },
  eigen: { name: 'Selbst zusammenstellen', info: 'Jedes Modul einzeln wählen. Vorausgewählt wie „Nur Notizen“.' },
};

/** One module row: name, explanation, what it needs and where data goes. */
function Row({ id, checked, disabled, note, onChange }: { id: ModuleId; checked: boolean; disabled?: boolean; note?: string; onChange?(on: boolean): void }) {
  const m = MODULES.find((x) => x.id === id);
  if (!m) return null;
  return (
    <div class="module-row">
      <label>
        <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange?.((e.currentTarget as HTMLInputElement).checked)} />{' '}
        <b>{t(m.name)}</b>
      </label>
      <p class="muted">{t(m.info)}{m.needs ? ` ${t('Braucht:')} ${t(m.needs)}.` : ''}{m.outside ? ` ${t(m.outside)}` : ''}{note ? ` ${note}` : ''}</p>
    </div>
  );
}

/** Settings → Module: the person switches released modules on or off for themself. */
export function PersonalModules({ say }: { say: Say }) {
  const change = (id: ModuleId, on: boolean): Promise<void> => putAndReload('/v3/me/modules', { modules: { [id]: on } }, say);
  return (
    <>
      <h3>{t('Module')}</h3>
      <Hint>{t('Schalte Module für dich aus, die du nicht brauchst; sie verschwinden aus Menüs und Leisten. Deine Daten bleiben erhalten und sind beim Einschalten wieder da. Die Seite lädt danach neu.')}</Hint>
      {MODULES.map((m) => {
        if (!released(m.id)) return <Row key={m.id} id={m.id} checked={false} disabled note={t('(vom Admin nicht freigegeben)')} />;
        if (m.serverOnly) return <Row key={m.id} id={m.id} checked disabled note={t('(gilt für den ganzen Server, entscheidet der Admin)')} />;
        return <Row key={m.id} id={m.id} checked={mod(m.id)} onChange={(on) => void change(m.id, on)} />;
      })}
      <McpServers say={say} />
    </>
  );
}

interface McpRow {
  name: string;
  url: string;
  key: boolean;
}

/**
 * Settings → Module: further MCP servers for Claude in the Agenten-Cockpit (web addresses only). The key goes to the
 * server and is never shown again; new Claude tabs get the servers beside backsAIde.
 */
export function McpServers({ say }: { say: Say }) {
  const [list, setList] = useState<McpRow[] | null>(null);
  const [allowed, setAllowed] = useState(true);
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [key, setKey] = useState('');
  const load = (): void => {
    void api<{ servers: McpRow[]; allowed?: boolean }>('GET', '/v3/me/mcp-servers').then((r) => {
      setList(r.servers);
      setAllowed(r.allowed !== false);
    }).catch(() => setList([]));
  };
  useEffect(load, []);
  const add = async (): Promise<void> => {
    try {
      await api('PUT', '/v3/me/mcp-servers', { name: name.trim(), url: url.trim(), ...(key ? { token: key } : {}) });
      setName('');
      setUrl('');
      setKey('');
      say(t('Gespeichert. Neue Claude-Reiter im Cockpit bekommen den Server.'));
      load();
    } catch (e) {
      say(failText(e));
    }
  };
  const remove = async (n: string): Promise<void> => {
    await api('DELETE', `/v3/me/mcp-servers/${encodeURIComponent(n)}`).catch(() => undefined);
    load();
  };
  return (
    <>
      <h3>{t('Weitere MCP-Server für das Cockpit')}</h3>
      <Hint more={t('Viele Dienste bieten einen eigenen MCP-Server (zum Beispiel für E-Mail, Kalender oder Projektverwaltung). Trage hier seine Webadresse ein und, falls nötig, seinen Schlüssel. Der Schlüssel liegt verschlüsselt auf dem Server und wird nicht wieder angezeigt; beim Start eines Claude-Reiters steht er in deiner eigenen Claude-Konfiguration. Was Claude über diese Server liest, geht an Anthropic und an den jeweiligen Dienst. Programme als MCP-Server folgen später, nur mit Freigabe des Admins.')}>{branded(t('Claude-Reiter im Agenten-Cockpit bekommen diese Server zusätzlich zu backsAIde. Nur Webadressen (https).'))}</Hint>
      {list === null ? <p class="muted">{t('Lädt …')}</p> : list.length === 0 ? <p class="muted">{t('Noch keine weiteren MCP-Server.')}</p> : (
        <ul class="mcp-list">
          {list.map((s) => (
            <li key={s.name}><b>{s.name}</b> <span class="muted">{s.url}{s.key ? ` · ${t('mit Schlüssel')}` : ''}</span> <button class="small" onClick={() => void remove(s.name)}>{t('Entfernen')}</button></li>
          ))}
        </ul>
      )}
      {!allowed && <p class="muted">{t('Der Admin erlaubt auf diesem Server keine weiteren MCP-Server; eingetragene werden nicht benutzt.')}</p>}
      {allowed && mod('cockpit') && <div class="mcp-form">
        <label>{t('Name')} <input value={name} placeholder="z. B. kalender" maxLength={32} autocomplete="off" spellcheck={false} onInput={(e) => setName((e.currentTarget as HTMLInputElement).value)} /></label>
        <label>{t('Adresse')} <input value={url} placeholder="https://…" maxLength={2000} autocomplete="off" spellcheck={false} onInput={(e) => setUrl((e.currentTarget as HTMLInputElement).value)} /></label>
        <label>{t('Schlüssel (falls nötig)')} <input type="password" value={key} maxLength={4096} autocomplete="new-password" onInput={(e) => setKey((e.currentTarget as HTMLInputElement).value)} /></label>
        <button onClick={() => void add()} disabled={!name.trim() || !url.trim()}>{t('Hinzufügen')}</button>
      </div>}
    </>
  );
}

/** Administration → Module: which modules this server offers at all. */
export function AdminModules({ say }: { say: Say }) {
  const [server, setServer] = useState<Switches | null>(null);
  const [mcpExtra, setMcpExtra] = useState(true);
  useEffect(() => {
    void api<{ server: Switches; mcpExtra?: boolean }>('GET', '/v3/admin/modules').then((r) => {
      setServer(r.server);
      setMcpExtra(r.mcpExtra !== false);
    }).catch(() => setServer(null));
  }, []);
  if (!server) return <p class="muted">{t('Lädt …')}</p>;
  const save = (body: unknown): Promise<void> => putAndReload('/v3/admin/modules', body, say);
  return (
    <>
      <h3>{t('Module des Servers')}</h3>
      <Hint>{t('Hier gibst du Module für alle frei oder nimmst sie zurück. Jede Person kann freigegebene Module für sich ausschalten. Ausschalten löscht nie Daten; Löschfristen (Chat, Bewerbungen) laufen weiter.')}</Hint>
      {MODULES.map((m) => <Row key={m.id} id={m.id} checked={server[m.id] !== false} onChange={(on) => void save({ modules: { [m.id]: on } })} />)}
      <div class="module-row">
        <label><input type="checkbox" checked={mcpExtra} onChange={(e) => void save({ mcpExtra: (e.currentTarget as HTMLInputElement).checked })} /> <b>{t('Weitere MCP-Server erlauben')}</b></label>
        <p class="muted">{t('Personen dürfen im Cockpit eigene MCP-Server (Webadressen) für Claude eintragen. Ein fremder Server kann Claude Anweisungen unterschieben; auf Servern mit mehreren Personen und geteilten Tresoren daher nur erlauben, wenn du allen vertraust.')}</p>
      </div>
      <h3>{t('Startvorschlag übernehmen')}</h3>
      <div class="actions">
        {(Object.keys(PRESETS) as PresetId[]).map((p) => <button key={p} onClick={() => void save({ preset: p })}>{t(PRESET_TEXT[p].name)}</button>)}
      </div>
    </>
  );
}

/**
 * 9.1.20 (owner): Menü, E-Mail while the module is off. In the browser one button switches it on (for an admin also the
 * release for the server) and opens the mailboxes; the app only explains the way on the PC (admin switches stay
 * browser-only).
 */
export function MailSetup({ admin, inApp, say }: { admin: boolean; inApp: boolean; say: Say }) {
  const [busy, setBusy] = useState(false);
  const [server, setServer] = useState('');
  useEffect(() => {
    if (!inApp) return;
    void api<{ publicUrl?: string }>('GET', '/v2/health').then((h) => setServer(h.publicUrl ?? '')).catch(() => undefined);
    // Switched on at the PC meanwhile: this page loaded the old state; reload straight into the mailboxes.
    void api<{ modules?: Switches }>('GET', '/v3/me').then((m) => { if (m.modules?.mail === true) location.search = 'mail'; }).catch(() => undefined);
  }, [inApp]);
  const blocked = !released('mail') && !admin;
  const on = async (): Promise<void> => {
    setBusy(true);
    try {
      if (!released('mail')) await api('PUT', '/v3/admin/modules', { modules: { mail: true } });
      await api('PUT', '/v3/me/modules', { modules: { mail: true } });
      location.search = 'mail';
    } catch (e) {
      say(failText(e));
      setBusy(false);
    }
  };
  return (
    <section class="page" data-mail-setup>
      <h2>{t('E-Mail')}</h2>
      <p>{t('Lies und beantworte die Mails deines vorhandenen Postfachs (AOL, GMX, web.de und andere) in backsAIde und lege sie als Notiz ab. Das Passwort bleibt verschlüsselt auf deinem Server.')}</p>
      {blocked ? (
        <p data-mail-blocked>{t('Der Admin dieses Servers hat E-Mail nicht freigegeben. Frag ihn, ob er es unter Verwaltung, Module einschaltet.')}</p>
      ) : inApp ? (
        <div data-mail-guide>
          <p><strong>{t('E-Mail richtest du einmal am PC ein. Danach ist sie auch hier in der App da.')}</strong></p>
          <ol>
            <li>{server ? t('Am PC im Browser {s} öffnen und anmelden.', { s: server }) : t('Am PC im Browser deinen Server öffnen (dieselbe Adresse wie in der App) und anmelden.')}</li>
            <li>{t('Menü, E-Mail, dann „E-Mail einschalten“.')}</li>
            <li>{t('E-Mail-Adresse und Passwort (bei AOL, GMX und web.de ein App-Passwort) eintragen und „Prüfen und speichern“ wählen.')}</li>
            <li>{t('Danach hier in der App Menü, E-Mail wählen: Die Mails sind dann da.')}</li>
          </ol>
        </div>
      ) : (
        <div class="actions">
          <button class="primary" type="button" disabled={busy} onClick={() => void on()} data-mail-on>{busy ? t('Schalte ein …') : t('E-Mail einschalten')}</button>
        </div>
      )}
    </section>
  );
}

/** After a fresh setup: the owner picks a start suggestion (or puts the modules together). */
export function ModulesSetup({ say }: { say: Say }) {
  const [own, setOwn] = useState<Record<ModuleId, boolean> | null>(null);
  const take = (body: unknown): Promise<void> => putAndReload('/v3/admin/modules', body, say);
  if (own) {
    return (
      <section class="page">
        <h2>{t('Module selbst zusammenstellen')}</h2>
        <Hint>{t('Später jederzeit änderbar unter Verwaltung, Module.')}</Hint>
        {MODULES.map((m) => <Row key={m.id} id={m.id} checked={own[m.id]} onChange={(on) => setOwn({ ...own, [m.id]: on })} />)}
        <div class="actions">
          <button class="primary" onClick={() => void take({ modules: own, chosen: true })}>{t('Übernehmen')}</button>
          <button onClick={() => setOwn(null)}>{t('Zurück')}</button>
        </div>
      </section>
    );
  }
  return (
    <section class="page">
      <h2>{branded(t('Wie möchtest du backsAIde nutzen?'))}</h2>
      <Hint>{t('Wähle einen Startvorschlag. Später kannst du jedes Modul einzeln ein- und ausschalten (Verwaltung, Module); dabei geht nie etwas verloren.')}</Hint>
      <div class="preset-list">
        {(Object.keys(PRESETS) as PresetId[]).map((p) => (
          <button key={p} class="preset" onClick={() => void take({ preset: p })}>
            <b>{t(PRESET_TEXT[p].name)}</b>
            <span>{t(PRESET_TEXT[p].info)}</span>
          </button>
        ))}
        <button class="preset" onClick={() => setOwn(presetSwitches('notizen'))}>
          <b>{t(PRESET_TEXT.eigen.name)}</b>
          <span>{t(PRESET_TEXT.eigen.info)}</span>
        </button>
      </div>
    </section>
  );
}
