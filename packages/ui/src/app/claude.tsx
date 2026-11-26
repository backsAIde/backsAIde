import { useCallback, useEffect, useState } from 'preact/hooks';
import { ApiError, api, nativeBridge } from '../api.js';
import { useConfirm, usePrompt, when, type Say } from '../common.js';
import type { VaultInfo } from '../workspace/source.js';
import { fmtDate, t, tl, ts } from '../i18n.js';

type ClaudeAccess = 'none' | 'read' | 'append' | 'write';
interface Rule { keyId: string; vaultId: string; folder: string; access: ClaudeAccess }
interface DeviceRow { keyId: string; kind: string; name: string; createdAt?: string; lastUsed?: string | null }

// German wording; translated where it is shown.
const ACCESS: { id: ClaudeAccess; label: string }[] = [
  { id: 'none', label: 'Kein Zugriff' },
  { id: 'read', label: 'Lesen' },
  { id: 'append', label: 'Lesen und anhängen' },
  { id: 'write', label: 'Lesen und schreiben' },
];
const label = (a: ClaudeAccess): string => { const l = ACCESS.find((x) => x.id === a)?.label; return l ? t(l) : a; };

/**
 * What each of the person's Claude connections may do, per vault and folder. In a shared vault Claude is off until the
 * person opens it (legal check 6.0): what Claude reads goes to Anthropic, so the members should agree first.
 */
export function ClaudeRules({ say }: { say: Say }) {
  const [devices, setDevices] = useState<DeviceRow[] | null>(null);
  const [vaults, setVaults] = useState<VaultInfo[]>([]);
  const [rules, setRules] = useState<Record<string, Rule[]>>({});
  // 7.5.1: wider rules of a replaced connection, waiting for the person (security review 7.5.1).
  const [offers, setOffers] = useState<Record<string, Rule[]>>({});
  const load = useCallback(async () => {
    try {
      // 7.5.1: newest use first, so the connection in use is on top (several looked alike before).
      const used = (x: DeviceRow): number => Date.parse(x.lastUsed ?? x.createdAt ?? '') || 0;
      const d = (await api<{ devices: DeviceRow[] }>('GET', '/v3/devices')).devices.filter((x) => x.kind === 'claude').sort((a, b) => used(b) - used(a));
      setDevices(d);
      setVaults((await api<{ vaults: VaultInfo[] }>('GET', '/v3/vaults')).vaults);
      const all: Record<string, Rule[]> = {};
      const off: Record<string, Rule[]> = {};
      for (const x of d) {
        const r = await api<{ rules: Rule[]; offers?: Rule[] }>('GET', `/v3/devices/${x.keyId}/claude`);
        all[x.keyId] = r.rules;
        off[x.keyId] = r.offers ?? [];
      }
      setRules(all);
      setOffers(off);
    } catch {
      setDevices([]);
    }
  }, []);
  useEffect(() => void load(), [load]);
  const set = async (keyId: string, vault: string, folder: string, access: ClaudeAccess | null): Promise<void> => {
    try {
      const r = await api<{ rules: Rule[] }>('PUT', `/v3/devices/${keyId}/claude`, { vault, folder, access });
      setRules((p) => ({ ...p, [keyId]: r.rules }));
    } catch (x) {
      // Review 8.2 (C4): in a shared vault only its owners open it to Claude.
      if (x instanceof ApiError && x.code === 'owner_only') say(t('Nur Besitzer dieses Tresors können Claude dort Zugriff geben. Bitte eine Besitzerin oder einen Besitzer des Tresors, das mit allen Mitgliedern abzustimmen.'));
      else say(nativeBridge() ? t('Die Rechte für Claude stellst du im Browser ein.') : t('Das ging nicht.'));
    }
  };
  const answer = async (keyId: string, accept: boolean): Promise<void> => {
    try {
      const r = await api<{ rules: Rule[]; offers: Rule[] }>('POST', `/v3/devices/${keyId}/claude/offers`, { accept });
      setRules((p) => ({ ...p, [keyId]: r.rules }));
      setOffers((p) => ({ ...p, [keyId]: r.offers }));
    } catch {
      say(t('Das ging nicht.'));
    }
  };
  const [ask, askEl] = useConfirm();
  const [prompt, promptEl] = usePrompt();
  const renameDevice = async (d: DeviceRow): Promise<void> => {
    const name = await prompt({ label: t('Neuer Name für diese Claude-Verbindung'), initial: d.name, okText: t('Umbenennen') });
    if (name === null || !name.trim() || name.trim() === d.name) return;
    await api('PATCH', `/v3/devices/${d.keyId}`, { name: name.trim().slice(0, 60) }).then(load).catch(() => say(t('Das ging nicht.')));
  };
  const removeDevice = async (d: DeviceRow): Promise<void> => {
    if (!(await ask({ text: t('Die Verbindung „{n}“ entfernen? Dieses Claude kommt danach nicht mehr an deine Notizen, bis du es neu verbindest.', { n: d.name }), okText: t('Entfernen'), danger: true }))) return;
    await api('DELETE', `/v3/devices/${d.keyId}`).then(load).catch(() => say(t('Das ging nicht.')));
  };
  if (!devices) return <p class="muted" role="status">{t('Lade …')}</p>;
  if (devices.length === 0) return <p class="muted">{t('Noch keine Claude-Verbindung. Verbinde Claude über die Adresse oben.')}</p>;
  return (
    <>
      {askEl}
      {promptEl}
      <h3>{t('Was Claude darf')}</h3>
      <p class="muted">{tl('Standard: im eigenen Tresor lesen und anhängen, in geteilten Tresoren nichts. Was Claude liest, geht an Anthropic. Öffne einen geteilten Tresor für Claude erst, wenn alle Mitglieder einverstanden sind.')}</p>
      {devices.map((d, i) => (
        <div class="card" key={d.keyId} data-claude-device={d.keyId}>
          <h4>{d.name}{i === 0 && devices.length > 1 && d.lastUsed ? <span class="badge">{t('zuletzt benutzt')}</span> : null}</h4>
          <p class="muted tiny">
            {d.createdAt ? t('Verbunden am {d}', { d: when(d.createdAt) }) : ''}
            {d.lastUsed ? ` · ${t('zuletzt benutzt am {d}', { d: when(d.lastUsed) })}` : ` · ${t('noch nie benutzt')}`}
          </p>
          {(offers[d.keyId] ?? []).length > 0 && (
            <div class="banner" role="status" data-claude-offer>
              <span>
                {t('Deine vorige Claude-Verbindung durfte mehr. Übernehmen?')}{' '}
                {(offers[d.keyId] ?? []).map((r) => `${vaults.find((v) => v.id === r.vaultId)?.name ?? '?'}${r.folder ? ` / ${r.folder}` : ''}: ${label(r.access)}`).join(', ')}
              </span>
              <button class="primary" onClick={() => void answer(d.keyId, true)}>{t('Übernehmen')}</button>
              <button onClick={() => void answer(d.keyId, false)}>{t('Verwerfen')}</button>
            </div>
          )}
          <div class="row tiny">
            <button onClick={() => void renameDevice(d)}>{t('Umbenennen …')}</button>
            <button onClick={() => void removeDevice(d)}>{t('Verbindung entfernen …')}</button>
          </div>
          {vaults.map((v) => {
            const list = (rules[d.keyId] ?? []).filter((r) => r.vaultId === v.id);
            const root = list.find((r) => r.folder === '');
            const def: ClaudeAccess = v.kind === 'shared' || v.role !== 'owner' ? 'none' : 'append';
            return (
              <div key={v.id} class="claude-vault">
                <label class="row">
                  <span>{v.name}{v.kind === 'shared' ? ` (${t('geteilt')})` : ''}</span>
                  <select aria-label={t('Claude in {v}', { v: v.name })} value={root?.access ?? ''} onChange={(e) => void set(d.keyId, v.id, '', e.currentTarget.value === '' ? null : (e.currentTarget.value as ClaudeAccess))}>
                    <option value="">{t('Standard ({a})', { a: label(def) })}</option>
                    {ACCESS.map((a) => <option key={a.id} value={a.id}>{t(a.label)}</option>)}
                  </select>
                </label>
                {v.role !== 'owner' && <p class="muted tiny">{t('Nur Besitzer dieses Tresors können Claude hier Zugriff geben. Du kannst Claude hier nur Ordner sperren; früher von dir vergebene Rechte gelten nicht mehr.')}</p>}
                {list.filter((r) => r.folder !== '').map((r) => (
                  <div class="row tiny" key={r.folder}>
                    <span>{t('Ordner „{p}“', { p: r.folder })}: {label(r.access)}</span>
                    <button onClick={() => void set(d.keyId, v.id, r.folder, null)}>{t('Entfernen')}</button>
                  </div>
                ))}
                <FolderRule onAdd={(folder, access) => void set(d.keyId, v.id, folder, access)} vault={v.name} />
              </div>
            );
          })}
        </div>
      ))}
    </>
  );
}

function FolderRule({ onAdd, vault }: { onAdd(folder: string, access: ClaudeAccess): void; vault: string }) {
  const [folder, setFolder] = useState('');
  const [access, setAccess] = useState<ClaudeAccess>('read');
  return (
    <form class="row tiny" onSubmit={(e) => { e.preventDefault(); if (folder.trim()) { onAdd(folder.trim().replace(/^\/+|\/+$/g, ''), access); setFolder(''); } }}>
      <input aria-label={t('Ordner in {v}', { v: vault })} name="ordner" autocomplete="off" placeholder={t('Ordner, zum Beispiel Projekte')} value={folder} onInput={(e) => setFolder(e.currentTarget.value)} />
      <select aria-label={t('Recht im Ordner')} value={access} onChange={(e) => setAccess(e.currentTarget.value as ClaudeAccess)}>{ACCESS.map((a) => <option key={a.id} value={a.id}>{t(a.label)}</option>)}</select>
      <button type="submit">{t('Regel für Ordner')}</button>
    </form>
  );
}

interface ConnectCheck {
  browser: string;
  address: string;
  sameNetwork: boolean;
  startedAt: number;
  /** Age of the request by the server's clock. */
  ageSeconds?: number;
  /** The client as it registered on this server (name, time), null when unknown here. */
  client?: { name: string; registeredAt: number } | null;
}

/**
 * 7.5: confirms the sign-in of Claude's connector on this signed-in device (browser or app), instead of typing the long
 * access key there. The person types the code the sign-in page shows (number matching), sees where that page was opened
 * and which client asked, and allows (with a fresh code of the authenticator app, 7.5.1) or refuses. Nothing is kept in
 * the page beyond this dialog.
 */
export function ClaudeConnectConfirm({ say }: { say: Say }) {
  const [code, setCode] = useState('');
  const [info, setInfo] = useState<ConnectCheck | null>(null);
  const [totp, setTotp] = useState('');
  const [busy, setBusy] = useState(false);
  const fail = (x: unknown): void => {
    const c = x instanceof ApiError ? x.code : '';
    const known: Record<string, string> = {
      unknown_code: t('Der Code stimmt nicht oder ist abgelaufen. Lass dir auf der Anmeldeseite einen neuen anzeigen.'),
      too_many_attempts: t('Zu viele Versuche. Bitte in einer Minute noch einmal.'),
      totp_required: t('Bitte den Code aus der Authenticator-App eingeben.'),
      totp_invalid: t('Der Code aus der Authenticator-App stimmt nicht oder wurde schon benutzt. Warte auf den nächsten.'),
      mfa_required: t('Claude auf diesem Weg zu verbinden braucht die Zwei-Faktor-Anmeldung. Richte sie zuerst ein oder melde dich auf der Anmeldeseite mit deinem Schlüssel an.'),
    };
    say(known[c] ?? t('Das ging nicht.'));
  };
  const check = async (): Promise<void> => {
    if (busy || !code.trim()) return;
    setBusy(true);
    try {
      setInfo(await api<ConnectCheck>('POST', '/v3/claude-connect/check', { code }));
    } catch (x) {
      fail(x);
    } finally {
      setBusy(false);
    }
  };
  const decide = async (allow: boolean): Promise<void> => {
    if (busy) return;
    setBusy(true);
    try {
      await api('POST', '/v3/claude-connect/confirm', allow ? { code, allow, totp } : { code, allow });
      say(allow ? t('Bestätigt. Die Anmeldeseite geht gleich von selbst weiter.') : t('Abgelehnt. Claude wurde nicht verbunden.'));
      setInfo(null);
      setCode('');
      setTotp('');
    } catch (x) {
      fail(x);
      setTotp('');
      // A wrong authenticator code keeps the dialog: the sign-in code still waits.
      const c = x instanceof ApiError ? x.code : '';
      if (c !== 'totp_invalid' && c !== 'totp_required') setInfo(null);
    } finally {
      setBusy(false);
    }
  };
  const ago = info ? (info.ageSeconds ?? Math.max(0, Math.round((Date.now() - info.startedAt) / 1000))) : 0;
  return (
    <div class="card claude-connect">
      <h3>{t('Anmeldung bestätigen')}</h3>
      <p class="muted">{t('Zeigt dir die Anmeldeseite von Claude einen Code? Gib ihn hier ein, dann brauchst du dort keinen Schlüssel.')}</p>
      {!info ? (
        <form class="row" onSubmit={(e) => { e.preventDefault(); void check(); }}>
          <input aria-label={t('Code von der Anmeldeseite')} name="claude-code" autocomplete="off" autocapitalize="characters" spellcheck={false} maxLength={12} placeholder="ABCD-EFGH" value={code} onInput={(e) => setCode(e.currentTarget.value)} />
          <button class="primary" type="submit" disabled={busy || !code.trim()}>{t('Prüfen')}</button>
        </form>
      ) : (
        <div role="alertdialog" aria-label={ts('Claude verbinden?')}>
          <p><strong>{ts('Claude verbinden?')}</strong></p>
          <p>{t('Code: {c}', { c: code.toUpperCase().replace(/[\s-]+/g, '') })}</p>
          <p class="warn"><strong>{ts('Bestätige nur, wenn du selbst gerade an deinem eigenen Computer oder Handy Claude verbindest und genau dieser Code auf der Anmeldeseite steht. Niemand, auch kein Admin, fragt dich jemals nach diesem Code. Hat dir jemand den Code geschickt, vorgelesen oder dich darum gebeten: Ablehnen.')}</strong></p>
          <p class="muted">{info.client ? t('Anfrage von: {n} (angemeldet am {d})', { n: info.client.name, d: fmtDate(info.client.registeredAt) }) : t('Anfrage von: unbekanntes Programm (nicht auf diesem Server angemeldet)')}</p>
          <p class="muted">{t('Anmeldeseite geöffnet in: {b}', { b: info.browser || t('unbekannter Browser') })} · {t('Internetadresse: {a}', { a: info.address })} · {t('vor {s} Sekunden', { s: ago })}</p>
          {!info.sameNetwork && <p class="warn">{ts('Die Anmeldeseite wurde von einer anderen Internetadresse aus geöffnet als dieses Gerät. Bist du nicht selbst gerade an diesem anderen Gerät: Ablehnen.')}</p>}
          <form class="row" onSubmit={(e) => { e.preventDefault(); void decide(true); }}>
            <input aria-label={t('Code aus der Authenticator-App')} name="claude-totp" autocomplete="one-time-code" inputMode="numeric" pattern="[0-9 ]*" maxLength={7} placeholder="123456" value={totp} onInput={(e) => setTotp(e.currentTarget.value)} />
            <button class="primary" type="submit" disabled={busy || totp.replace(/\s+/g, '').length !== 6}>{t('Claude verbinden')}</button>
            <button class="danger" type="button" disabled={busy} onClick={() => void decide(false)}>{t('Ablehnen')}</button>
          </form>
        </div>
      )}
    </div>
  );
}
