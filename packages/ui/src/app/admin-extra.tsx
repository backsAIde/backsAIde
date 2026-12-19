import { useCallback, useEffect, useState } from 'preact/hooks';
import { ApiError, api, uploadHelp } from '../api.js';
import { useConfirm, type Say } from '../common.js';
import { fmtDate, t, ts } from '../i18n.js';
import { useShareOrigin } from '../public-origin.js';
import { CopyButton } from './auth.js';
import { browserOnlyText } from './browser-only.js';
import { reloadHelp, type HelpInfo } from './help-videos.js';

/**
 * 9.2.0 (owner, 19.12.2026), Verwaltung: invitation links of an ordinary server, the attachment limit per vault, and the
 * help videos an admin uploads. Every check is the server's; the page keeps nothing (an invitation link is shown once).
 */

function errText(e: unknown): string {
  if (!(e instanceof ApiError)) return t('Server nicht erreichbar.');
  if (typeof e.body.message === 'string') return e.body.message;
  if (e.code === 'full') return t('Es sind schon 50 Einladungen offen. Zieh alte zurück oder warte, bis sie ablaufen.');
  if (e.code === 'browser_only') return browserOnlyText('Verwaltung');
  return t('Das ging nicht ({s}).', { s: e.status });
}

interface LinkRow { id: string; label?: string; createdAt: string; linkUntil: string; examples: boolean; usedAt?: string; name?: string; state: 'offen' | 'eingelöst' | 'abgelaufen' }

/** Invitation links (admins of an ordinary server). */
export function AdminInviteLinks({ say }: { say: Say }) {
  const [rows, setRows] = useState<LinkRow[] | null>(null);
  const [label, setLabel] = useState('');
  const [days, setDays] = useState('2');
  const [examples, setExamples] = useState(true);
  const [made, setMade] = useState<{ link: string; label?: string; linkUntil: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [ask, askEl] = useConfirm();
  const origin = useShareOrigin();
  const load = useCallback(() => void api<{ invites: LinkRow[] }>('GET', '/v3/admin/invites').then((r) => setRows(r.invites)).catch((e) => say(errText(e))), [say]);
  useEffect(load, [load]);
  const create = async (e: Event): Promise<void> => {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await api<{ token: string; linkUntil: string }>('POST', '/v3/admin/invites', { label: label.trim() || undefined, linkDays: Number(days), examples });
      setMade({ link: `${origin}/einladung#${r.token}`, linkUntil: r.linkUntil, ...(label.trim() ? { label: label.trim() } : {}) });
      setLabel('');
      load();
    } catch (x) {
      say(errText(x));
    } finally {
      setBusy(false);
    }
  };
  const revoke = async (r: LinkRow): Promise<void> => {
    if (!(await ask({ text: t('Die Einladung „{n}“ zurückziehen? Der Link funktioniert dann nicht mehr.', { n: r.label ?? fmtDate(Date.parse(r.createdAt)) }), okText: t('Zurückziehen'), danger: true }))) return;
    await api('DELETE', `/v3/admin/invites/${r.id}`).catch((x) => say(errText(x)));
    load();
  };
  return (
    <div data-admin-invites>
      {askEl}
      <h3>{t('Per Link einladen')}</h3>
      <p class="muted">{t('Ein Einladungslink gilt einmal. Wer ihn öffnet, gibt einen Namen ein und bekommt ein Konto mit eigenem Tresor, dazu je einen Koppelcode für diesen Browser und für die App. Danach richtet die Person die Zwei-Faktor-Anmeldung ein.')}</p>
      <form class="row" onSubmit={(e) => void create(e)}>
        <label for="il-label">{t('Für wen (nur für dich, freiwillig)')}</label>
        <input id="il-label" type="text" maxlength={80} value={label} onInput={(e) => setLabel(e.currentTarget.value)} />
        <label for="il-days">{t('Link gültig (Tage)')}</label>
        <input id="il-days" type="number" min={1} max={7} value={days} onInput={(e) => setDays(e.currentTarget.value)} />
        <label class="check"><input type="checkbox" checked={examples} onChange={(e) => setExamples(e.currentTarget.checked)} data-il-examples /> {t('Beispielnotizen anlegen')}</label>
        <button class="primary" type="submit" disabled={busy}>{t('Einladungslink erstellen')}</button>
      </form>
      {made && (
        <div class="card" role="region" aria-label={t('Neuer Einladungslink')} data-invite-made>
          <p><strong>{made.label ? t('Einladungslink für {n}:', { n: made.label }) : t('Einladungslink:')}</strong> <code class="secret" data-invite-link>{made.link}</code> <CopyButton text={made.link} what={t('Einladungslink')} /></p>
          <p class="warn">{ts('Der Link wird nur jetzt angezeigt. Schick ihn nur der eingeladenen Person, er gilt bis {d}.', { d: fmtDate(Date.parse(made.linkUntil), { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }) })}</p>
          <div class="actions"><button onClick={() => setMade(null)}>{t('Ausblenden')}</button></div>
        </div>
      )}
      {rows === null ? <p class="muted">{t('Lade …')}</p> : rows.length === 0 ? <p class="muted">{t('Noch keine Einladungen.')}</p> : (
        <ul class="plain list">
          {rows.map((r) => (
            <li key={r.id} class="row" data-invite-row={r.state}>
              <span><strong>{r.label ?? t('ohne Namen')}</strong> · {t(r.state)}{r.name ? ` · ${t('Konto „{n}“', { n: r.name })}` : ''} · {t('erstellt {d}', { d: fmtDate(Date.parse(r.createdAt)) })}</span>
              {r.state === 'offen' && <button onClick={() => void revoke(r)}>{t('Zurückziehen')}</button>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

interface VaultUse { id: string; name: string; kind: 'personal' | 'shared'; owner?: string; usedMb: number }

/** The attachment limit per vault (none unless an admin sets one; owner 19.12.2026). */
export function AdminSpeicher({ say }: { say: Say }) {
  const [data, setData] = useState<{ vaultMaxMb: number | null; vaults: VaultUse[] } | null>(null);
  const [on, setOn] = useState(false);
  const [mb, setMb] = useState('1000');
  const load = useCallback(() => void api<{ vaultMaxMb: number | null; vaults: VaultUse[] }>('GET', '/v3/admin/speicher').then((r) => { setData(r); setOn(r.vaultMaxMb !== null); if (r.vaultMaxMb !== null) setMb(String(r.vaultMaxMb)); }).catch((e) => say(errText(e))), [say]);
  useEffect(load, [load]);
  const save = async (e: Event): Promise<void> => {
    e.preventDefault();
    try {
      const r = await api<{ vaultMaxMb: number | null }>('PUT', '/v3/admin/speicher', { vaultMaxMb: on ? Number(mb) : null });
      say(on ? t('Grenze gespeichert: höchstens {n} MB Anhänge je Tresor.', { n: mb }) : t('Keine Grenze je Tresor.'));
      // Only the limit changed; the usage stays as loaded.
      setData((d) => (d ? { ...d, vaultMaxMb: r.vaultMaxMb } : d));
    } catch (x) {
      say(errText(x));
    }
  };
  if (!data) return <p class="muted">{t('Lade …')}</p>;
  return (
    <div data-admin-speicher>
      <h3>{t('Speicher für Anhänge')}</h3>
      <p class="muted">{t('Ohne Grenze kann jeder Tresor Anhänge bis zum Platz des ganzen Servers aufnehmen. Mit einer Grenze kann eine Person nicht allen anderen den Platz wegnehmen. Vorhandene Anhänge bleiben immer, auch über der Grenze.')}</p>
      <form class="inline-form" onSubmit={(e) => void save(e)}>
        <label class="check"><input type="checkbox" checked={on} onChange={(e) => setOn(e.currentTarget.checked)} data-speicher-on /> {t('Grenze je Tresor')}</label>
        <label class="sr-only" for="sp-mb">{t('Höchstens MB je Tresor')}</label>
        <input id="sp-mb" type="number" min={1} disabled={!on} value={mb} onInput={(e) => setMb(e.currentTarget.value)} /> MB
        <button type="submit">{t('Speichern')}</button>
      </form>
      <ul class="plain list">
        {data.vaults.map((v) => (
          <li key={v.id} class="row"><span><strong>{v.name}</strong> <small class="muted">· {v.kind === 'personal' ? t('persönlich: {n}', { n: v.owner ?? '' }) : t('geteilt')} · {t('{n} MB belegt', { n: v.usedMb })}{data.vaultMaxMb !== null && v.usedMb > data.vaultMaxMb ? ` · ${t('über der Grenze')}` : ''}</small></span></li>
        ))}
      </ul>
    </div>
  );
}

/** The help videos: every place, its video and still; upload, replace, delete. */
export function AdminHilfe({ say }: { say: Say }) {
  const [slots, setSlots] = useState<HelpInfo[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  // The shared list of the page (help-videos.tsx): one request refreshes this list and every video button.
  const load = useCallback(() => void reloadHelp().then((r) => (r ? setSlots(r) : say(t('Server nicht erreichbar.')))), [say]);
  useEffect(load, [load]);
  const upload = async (slot: string, kind: 'video' | 'bild', file: File | undefined): Promise<void> => {
    if (!file) return;
    setBusy(`${slot}:${kind}`);
    try {
      await uploadHelp(slot, kind, file);
      say(kind === 'video' ? t('Video gespeichert.') : t('Standbild gespeichert.'));
      load();
    } catch (x) {
      say(errText(x));
    } finally {
      setBusy(null);
    }
  };
  const remove = async (slot: string, kind: 'video' | 'bild'): Promise<void> => {
    await api('DELETE', `/v3/admin/hilfe/${slot}/${kind}`).catch((x) => say(errText(x)));
    load();
  };
  return (
    <div data-admin-hilfe>
      <h3>{t('Hilfe-Videos')}</h3>
      <p class="muted">{t('Jeder Reiter hat einen Platz für ein kurzes Erklärvideo (MP4 mit H.264, höchstens 50 MB) und auf Wunsch ein Standbild (JPG). Ohne Video sehen die anderen dort keinen Knopf. Ein hochgeladenes Video ersetzt das mitgelieferte.')}</p>
      <p class="warn">{t('Hilfe-Videos kommen nicht in die Sicherung. Heb die Originale selbst auf. Sie sind ohne Anmeldung abrufbar: keine persönlichen Inhalte. Lade nur Videos hoch, an denen du die Rechte hast (auch an Musik und Bildern darin).')}</p>
      {!slots ? <p class="muted">{t('Lade …')}</p> : (
        <ul class="plain list">
          {slots.map((s) => (
            <li key={s.id} class="row" data-hilfe-slot={s.id}>
              <span><strong>{t(s.title)}</strong> <small class="muted">· {s.uploaded ? t('eigenes Video') : s.builtin ? t('mitgeliefertes Video') : t('kein Video')}</small></span>
              <span class="actions">
                <button type="button" disabled={busy !== null} onClick={() => document.getElementById(`hv-${s.id}`)?.click()}>{busy === `${s.id}:video` ? t('Lade hoch …') : s.video ? t('Video ersetzen') : t('Video hinzufügen')}</button>
                <input id={`hv-${s.id}`} type="file" accept="video/mp4" hidden onChange={(e) => void upload(s.id, 'video', e.currentTarget.files?.[0])} />
                <button type="button" disabled={busy !== null} onClick={() => document.getElementById(`hb-${s.id}`)?.click()}>{busy === `${s.id}:bild` ? t('Lade hoch …') : t('Standbild')}</button>
                <input id={`hb-${s.id}`} type="file" accept="image/jpeg" hidden onChange={(e) => void upload(s.id, 'bild', e.currentTarget.files?.[0])} />
                {s.uploaded && <button class="danger" onClick={() => void remove(s.id, 'video')}>{s.builtin ? t('Eigenes Video löschen') : t('Video löschen')}</button>}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
