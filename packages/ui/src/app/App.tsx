import type { HelpSlot } from '@backsaide/core';
import type { ComponentChildren, VNode } from 'preact';
import { MailSetup, ModulesSetup } from './modules-panel.js';
import { endSession, takeIdleFlag } from '../session-end.js';
import { FEEDBACK_URL, LICENSE_ID, noteName, sourceUrlFor, type ModuleId } from '@backsaide/core';
import { mod, setModules } from './modules.js';
import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { ApiError, OTHER_SERVER_EVENT, PROBE_LOCKED_EVENT, SERVER_BACK_EVENT, SERVER_OFF_EVENT, api, nativeBridge, onSessionIdle, onSessionLost } from '../api.js';
import { Confirm, Loading, when, type Say } from '../common.js';
import { fmtDate, setLang, t, tl, ts } from '../i18n.js';
import { readSettings, writeSettings, type UserSettings } from '../settings-model.js';
import { SkillsView } from '../skills.js';
import { applyAppearance, watchPhoneTheme } from '../theme.js';
import { Icon, WarnMark } from '../icons.js';
import { dismissHint, fingerprint, loadSeenHints, orderBanners, SeenMarks, seenHint, visibleBanners, zustandNotWorse, type BannerKind, type HintId, type HintSeen } from './hinweise.js';
import { APP_VERSION, isNewer } from '../version.js';
import type { Command } from '../workspace/commands.js';
import { native, nativeStore, onNativeEvent } from '../native.js';
import { parseDirectLink } from '../workspace/flows.js';
import type { FlowIntent, SharedImage } from '../workspace/Flows66.js';
import { loadEngine } from '../workspace/engine-loader.js';
import { putNew, readOps, rescueParked, rescueQueue } from '../workspace/offline.js';
import { installBrowserBack } from './browser-back.js';
import { BrowserSource, NativeSource, V3Source, onUnsent, unsentCount, type TrashItem, type VaultInfo, type VaultSource } from '../workspace/source.js';
import { Workspace, useWorkspace } from '../workspace/state.js';
import { WorkspaceView, swipeToClose } from '../workspace/Workspace.js';
import { KeysView, MfaRequired, ReserveMode } from './account.js';
import { AdminView } from './admin.js';
import { Login, OTHER_SERVER_TEXT } from './auth.js';
import { BrandMark, branded } from './brand.js';
// 8.4.0: agent-mark.standard.tsx in the standard edition (no agent mark), see scripts/edition.mjs.
import { BrandGroup } from './agent-mark.js';
import { AgentButton, useRechner } from './agent-button.js';
import { AboutView, BACKUP_CHANGED, LegalText, LegalView, OperatorSetup, answerBackupOffer, offerText } from './about.js';
import { requestAdminTab, zustandBannerChecks, zustandBannerText, type Report } from './zustand.js';
import { Settings, requestSettingsTab, type SettingsTab } from './settings-page.js';
import { loadOperator, type AdminTab, type BackupState, type KeysTab, type LegalDoc, type MfaState, type Operator, type ReserveState } from './types.js';
import { Overview, SyncDot, SyncStatus } from './views.js';
import { SoloView, parseSolo } from '../ext/solo.js';
import { TermLink } from '../ext/terminal.js';
import { IdleWarning, idleNotice, useIdleSignOut } from './idle.js';
import { ProbeLockedDialog } from './probe.js';
import { FirstSteps } from './first-steps.js';
import { VideoButton } from './help-videos.js';
import { onAutoSignOut } from './auto-signout.js';
import { NewsDialog, loadUnseenNews, type NewsItem } from './neuigkeiten.js';
import { RatingDialog, loadRatingDue } from './bewertung.js';
import { watchKeyboard } from './keyboard.js';
import { reachableSettings, revealSetting, settingCommand, type SettingEntry } from './find.js';

/**
 * The page: sign-in, the first-run steps (operator, second factor, new terms), then the work area of
 * one vault and the other pages. State lives in memory only; settings are stored on the server.
 */

type Phase = 'boot' | 'login' | 'app' | 'reserve' | 'failed';
type Page = 'notes' | 'settings' | 'keys' | 'about' | 'legal' | 'trash' | 'skills' | 'overview' | 'admin' | 'mail';

/** 9.2.0: the help video place of each page (workspace views have their own, see Workspace.tsx). */
const PAGE_VIDEO: Partial<Record<Page, HelpSlot>> = { settings: 'einstellungen', trash: 'papierkorb', skills: 'skills', mail: 'mail' };

const BANNER_MS = 7000;

interface Me {
  user: { id: string; name: string; role: 'admin' | 'member'; owner?: boolean };
  vaults: VaultInfo[];
  /** 7.2: false when the browser has no idle sign-out for this person (decided by the server). */
  autoAbmeldung?: boolean;
  /** 7.4.2: true when an admin granted the person 30 minutes instead of 10 (decided by the server). */
  abmeldungLang?: boolean;
  /** 8.0.0: the modules on for the person; `modulesPending` for an admin while a fresh server waits for a start suggestion. */
  modules?: Partial<Record<ModuleId, boolean>>;
  modulesFree?: Partial<Record<ModuleId, boolean>>;
  modulesPending?: boolean;
  /** 9.1.0: on a probe server; `tester` for everyone but the owner (times of the idle warning and the reset). */
  probe?: { probe: true; tester: boolean; warnMs: number; resetMs: number; until?: string };
}

/**
 * The person's own personal vault: the one they own. Somebody else's personal vault the person is a member of is never
 * a rescue target (review 6.4b, R64B-1).
 */
/** 7.4.5: the texts of a language file as the server sent them: only text values are taken. */
function plainTexts(x: unknown): Record<string, string> | undefined {
  if (typeof x !== 'object' || x === null || Array.isArray(x)) return undefined;
  const out: Record<string, string> = Object.create(null) as Record<string, string>;
  for (const [k, v] of Object.entries(x)) if (typeof v === 'string') out[k] = v;
  return out;
}

const personalOf = (m: Me | null): VaultInfo | null => m?.vaults.find((v) => v.kind === 'personal' && v.role === 'owner') ?? null;

/** What the app keeps as `boot`: the last answer, and vaults that went away with offline notes not yet saved (6.4). */
interface Boot {
  settings: unknown;
  me: Me;
  orphans?: VaultInfo[];
}

/**
 * Settings and the person with their vaults. The app keeps the last answer in its encrypted store (`boot`), so it starts
 * without a connection too; the browser always asks the server (since 6.4 without a REST v2 fallback: its note writes
 * are closed; when /v3/me fails the page says so and offers to try again).
 */
async function bootData(app: boolean, say: Say): Promise<{ settings: unknown; me: Me; offline: boolean; known: VaultInfo[] }> {
  try {
    const settings = await api('GET', '/v2/settings');
    const me = await api<Me>('GET', '/v3/me');
    if (app) {
      // Copies of vaults the person no longer sees leave the phone (6.3); notes created there offline are saved to the
      // personal vault first and never deleted unsaved (6.4). A vault whose notes could not be saved stays listed.
      const raw = await nativeStore.get('boot').catch(() => null);
      let old: Partial<Boot> = {};
      try {
        old = raw ? (JSON.parse(raw) as Partial<Boot>) : {};
      } catch {
        old = {};
      }
      const gone = new Map<string, VaultInfo>();
      for (const v of [...(old.me?.vaults ?? []), ...(old.orphans ?? [])]) if (!me.vaults.some((x) => x.id === v.id)) gone.set(v.id, v);
      const orphans: VaultInfo[] = [];
      for (const v of gone.values()) {
        const safe = await rescueQueue(v, personalOf(me), say).catch(() => false);
        if (!safe) orphans.push(v);
        void native.prune(v.id, null).catch(() => undefined);
      }
      void nativeStore.put('boot', JSON.stringify({ settings, me, ...(orphans.length ? { orphans } : {}) } satisfies Boot));
      return { settings, me, offline: false, known: [...me.vaults, ...gone.values()] };
    }
    return { settings, me, offline: false, known: me.vaults };
  } catch (e) {
    if (!app || !(e instanceof ApiError) || e.status !== 599) throw e;
    const raw = await nativeStore.get('boot');
    if (!raw) throw e;
    const o = JSON.parse(raw) as Boot;
    return { settings: o.settings, me: o.me, offline: true, known: o.me.vaults };
  }
}

/**
 * What was shared to the app or captured from the launcher (6.6), as the native side hands it over. Untrusted: only
 * the expected fields, text bounded; the pictures stay on the native side (index, name, type, size only).
 */
export function readShare(raw: string): Extract<FlowIntent, { kind: 'capture' }> | null {
  if (!raw) return null;
  try {
    const o = JSON.parse(raw) as Record<string, unknown>;
    const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.slice(0, max) : '');
    const subject = text(o.subject, 300).replace(/[\r\n]+/g, ' ').trim();
    const body = text(o.text, 100_000);
    const images: SharedImage[] = Array.isArray(o.images)
      ? o.images.slice(0, 10).flatMap((x: unknown, i: number) => {
        const m = x as Record<string, unknown> | null;
        if (!m || typeof m !== 'object' || typeof m.name !== 'string' || typeof m.mime !== 'string' || !/^image\/(png|jpeg|gif|webp)$/.test(m.mime)) return [];
        return [{ index: typeof m.index === 'number' ? m.index : i, name: m.name.replace(/[\u0000-\u001f/\\]/g, '').slice(0, 120) || 'Bild', mime: m.mime, size: typeof m.size === 'number' ? m.size : 0 }];
      })
      : [];
    const joined = subject && !body.includes(subject) ? `${subject}\n\n${body}` : body;
    // The versions shown (review 6.6c, R66C-6): handed back on clearing, so a share that came later is not cleared.
    const seen = typeof o.v === 'string' && /^[0-9a-f]{16}(,[0-9a-f]{16}){0,19}$/.test(o.v) ? o.v : null;
    return { kind: 'capture', text: joined, images, from: o.kind === 'capture' ? 'capture' : 'share', ...(seen ? { seen } : {}) };
  } catch {
    return null;
  }
}

export function App() {
  const [phase, setPhase] = useState<Phase>('boot');
  // 6.6: a direct link (/open, /new, /daily, /unique) the page was opened with; it is taken off the address at once,
  // so a reload never runs it again, and it waits for the sign-in. Writing links run only after a confirmation.
  const [intent, setIntent] = useState<FlowIntent | null>(() => {
    // 9.1.20: "?mail" after switching e-mail on (Menü, E-Mail) opens the mailboxes once.
    if (typeof location !== 'undefined' && location.search === '?mail') {
      history.replaceState(null, '', location.pathname);
      return { kind: 'mail' };
    }
    const l = typeof location === 'undefined' ? null : parseDirectLink(location.pathname, location.search);
    if (l) history.replaceState(null, '', '/');
    return l ? { kind: 'link', link: l } : null;
  });
  // 7.1: this page is an extension view alone in its own window (?fenster=<ext>/<view>).
  const [solo] = useState(() => (typeof location === 'undefined' ? null : parseSolo(location.pathname, location.search)));
  const [settings, setSettingsState] = useState<UserSettings>(readSettings({}));
  const [me, setMe] = useState<Me | null>(null);
  const [vault, setVault] = useState<VaultInfo | null>(null);
  const [page, setPage] = useState<Page>('notes');
  const [keysTab, setKeysTab] = useState<KeysTab>('devices');
  const [legalDoc, setLegalDoc] = useState<LegalDoc>('impressum');
  const [banner, setBanner] = useState<string | null>(null);
  // 8.5.0: the app refused the server (Server-Ausweis); stays until the page is reloaded.
  const [otherServer, setOtherServer] = useState(false);
  // 8.5.0: woken and still away: probably off.
  const [serverOff, setServerOff] = useState(false);
  useEffect(() => {
    const on = (): void => setOtherServer(true);
    const off = (): void => setServerOff(true);
    const back = (): void => setServerOff(false);
    window.addEventListener(OTHER_SERVER_EVENT, on);
    window.addEventListener(SERVER_OFF_EVENT, off);
    window.addEventListener(SERVER_BACK_EVENT, back);
    return () => {
      window.removeEventListener(OTHER_SERVER_EVENT, on);
      window.removeEventListener(SERVER_OFF_EVENT, off);
      window.removeEventListener(SERVER_BACK_EVENT, back);
    };
  }, []);
  const [idleOut, setIdleOut] = useState(takeIdleFlag);
  const [operator, setOperator] = useState<{ configured: boolean; operator: Operator | null } | null>(null);
  const [reconfirm, setReconfirm] = useState(false);
  const [reserve, setReserve] = useState<ReserveState | null>(null);
  const [mfa, setMfa] = useState<MfaState | null>(null);
  const [mfaChecked, setMfaChecked] = useState(false);
  const [backupInfo, setBackupInfo] = useState<BackupState | null>(null);
  // 7.5.0: the self-monitoring of the server, for admins (banner when a check is not green).
  const [zustand, setZustand] = useState<Report | null>(null);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  // 9.0.0 (F1): hints put off with "Später", kept with the person on the server (with a fingerprint of their content).
  const [seen, setSeen] = useState<HintSeen[]>([]);
  // 9.0.0 (P1.2): the further banners behind "{n} weitere Hinweise" (memory only, closed again on every start).
  const [allHints, setAllHints] = useState(false);
  const [update, setUpdate] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  // 7.4: the agent button of the top bar (only when the Agenten-Cockpit is there) and its open requests.
  const [agentOn, setAgentOn] = useState(false);
  const [agentAsk, setAgentAsk] = useState(0);
  const [notesAsk, setNotesAsk] = useState(0);
  // 8.8.0 (phone test): the logo brings everything back to the start (menu and drawers closed, a note in front).
  const [homeAsk, setHomeAsk] = useState(0);
  const [graphAsk, setGraphAsk] = useState(0);
  const [logoutAsk, setLogoutAsk] = useState<string | null>(null);
  // 8.3.0: release notes the person has not confirmed yet (asked once per opening of the page).
  const [news, setNews] = useState<NewsItem[] | null>(null);
  const [rating, setRating] = useState(false);
  const newsAsked = useRef(false);
  const native = nativeBridge() !== undefined;

  const say: Say = useCallback((text: string) => {
    setBanner(text);
    window.setTimeout(() => setBanner((b) => (b === text ? null : b)), BANNER_MS);
  }, []);
  /** "Später": hidden at once here, kept on the server with the fingerprint of the content shown. */
  const hide = (k: HintId, fp: string): void => {
    setHidden((h) => new Set([...h, k]));
    void dismissHint(k, fp).then((list) => { if (list) setSeen(list); });
  };
  const putOff = (k: HintId, fp: string): boolean => hidden.has(k) || seenHint(seen, k, fp, k === 'zustand' ? zustandNotWorse : undefined);
  // 7.5.1 (installer test on a test VM): a paired computer but no agent button, because the Agenten-Cockpit is not on in
  // this vault (restricted mode, no admin release or not switched on), and nothing said so. Asked only while the
  // button is missing, and shown after a few seconds, so it does not flash while the work area still loads.
  // Not before the second factor is set up where it is required: until then the server refuses everything else (403).
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    if (phase !== 'app') return;
    const timer = window.setTimeout(() => setSettled(true), 4000);
    return () => window.clearTimeout(timer);
  }, [phase]);
  const mfaOk = mfaChecked && !(mfa?.required === true && !mfa.enabled);
  const rechner = useRechner(phase === 'app' && settled && mfaOk && !agentOn && !hidden.has('cockpit'));

  const loadMfa = useCallback(() => void api<MfaState>('GET', '/v2/mfa').then(setMfa).catch(() => undefined).finally(() => setMfaChecked(true)), []);
  const loadReserve = useCallback(() => void api<ReserveState>('GET', '/v2/reserve').then(setReserve).catch(() => undefined), []);

  // 7.4.5: a language from a language file: its checked texts come from the server and stay in memory only; until they
  // are there (or when the file is gone) the page speaks German.
  const [, setLangTick] = useState(0);
  const wantedLang = useRef('de');
  const applyLang = useCallback((l: string) => {
    wantedLang.current = l;
    setLang(l);
    if (l === 'de' || l === 'en') return;
    void api<{ texts?: unknown }>('GET', `/v3/languages/${encodeURIComponent(l)}`).then((p) => {
      if (wantedLang.current === l) setLang(l, plainTexts(p.texts));
    }).catch(() => undefined).finally(() => setLangTick((n) => n + 1));
  }, []);

  const saveSettings = useCallback((s: UserSettings) => {
    setSettingsState(s);
    applyAppearance(s.appearance);
    applyLang(s.language);
    void api('PUT', '/v2/settings', writeSettings(s)).catch(() => say(t('Einstellung konnte nicht gespeichert werden.')));
  }, [say, applyLang]);

  const boot = useCallback(async () => {
    try {
      const data = await bootData(native, say);
      const s = readSettings(data.settings);
      setSettingsState(s);
      applyAppearance(s.appearance);
      applyLang(s.language);
      const m = data.me;
      setModules(m.modules, m.modulesFree);
      setMe(m);
      const choices = m.vaults;
      const pick = choices.find((v) => v.id === s.lastVault) || choices.find((v) => v.kind === 'personal') || choices[0] || null;
      setVault(pick);
      setPhase('app');
      loadMfa();
      void loadOperator().then(setOperator);
      // Changes the server refused for notes that are not open (or no longer visible): saved as copies (6.4).
      if (native && !data.offline) {
        void (nativeBridge()?.parked() ?? Promise.resolve([] as string[])).then(async (list) => {
          if (list.length === 0) return;
          const engine = await loadEngine();
          await rescueParked(data.known, personalOf(m), engine.storedDoc, say);
        }).catch(() => undefined);
      }
      // Only the owner (first admin) has the operator data, the reserve key and the backup.
      const owner = m.user.owner === true;
      if (!native && owner) void api<{ reconfirm?: boolean }>('GET', '/v2/operator/own').then((r) => setReconfirm(r.reconfirm === true)).catch(() => undefined);
      if (owner) loadReserve();
      void api<{ version?: string }>('GET', '/v2/health').then((h) => { if (h.version && isNewer(h.version, APP_VERSION)) setUpdate(h.version); }).catch(() => undefined);
    } catch (e) {
      if (e instanceof ApiError && e.status === 403 && e.code === 'reserve_key') setPhase('reserve');
      else if (e instanceof ApiError && (e.status === 401 || e.status === 403)) setPhase('login');
      // Not reachable (and in the app no copy yet, or not signed in): the sign-in. Answered, but not as expected: say so.
      else setPhase(e instanceof ApiError && e.status === 599 ? 'login' : 'failed');
    }
  }, [loadMfa, loadReserve, native, say, applyLang]);

  useEffect(() => void boot(), [boot]);
  // 9.0.0 (app audit P1.3): in the app "Automatisch" follows the phone's day/night mode.
  useEffect(() => watchPhoneTheme(), []);
  useEffect(() => {
    if (phase === 'app' && mfaOk) void loadSeenHints().then(setSeen);
  }, [phase, mfaOk]);
  // 9.0.0 (app audit P1.1): with the keyboard open over a note only the note and the formatting bar stay (`kb-open`).
  useEffect(() => watchKeyboard(), []);

  // App update from 5.x/6.2 (6.3): notes the old app had not sent yet are taken over once, as the old app would have
  // sent them (a conflict copy when the server's note changed meanwhile); then the old local copy is deleted. Since 6.4
  // over REST v3 into the personal vault (REST v2 note writes are closed).
  useEffect(() => {
    const personal = personalOf(me);
    if (phase !== 'app' || !native || !personal) return;
    void (async () => {
      const raw = await nativeStore.get('legacy');
      if (!raw) return;
      const list = JSON.parse(raw) as { path: string; content: string; srev: number; deleted?: boolean }[];
      let sent = 0;
      for (const n of list) {
        if (n.deleted) continue;
        if (n.srev >= 0) {
          try {
            await api('PUT', `/v3/vaults/${personal.id}/notes`, { path: n.path, content: n.content, baseRev: n.srev, merge: 'copy' });
            sent++;
            continue;
          } catch (e) {
            if (!(e instanceof ApiError)) return;
            // 409: kept on the server as a conflict copy (or, without a copy, saved as a new one below).
            if (e.status === 409 && (e.body.copy as { path?: unknown } | null | undefined)?.path) {
              sent++;
              continue;
            }
            if (e.status !== 409) return; // offline or refused: try again next start
          }
        }
        const r = await putNew(personal.id, n.path, n.content);
        if (!r.ok && !r.copy) return;
        sent++;
      }
      await nativeStore.del('legacy');
      if (sent > 0) say(sent === 1 ? t('{n} Notiz aus der alten App-Version nachgeschickt.', { n: sent }) : t('{n} Notizen aus der alten App-Version nachgeschickt.', { n: sent }));
    })().catch(() => undefined);
  }, [phase, native, say, me]);

  useEffect(() => {
    if (phase !== 'app' || native || me?.user.owner !== true) return;
    const load = (): void => void api<BackupState>('GET', '/v2/backup/status').then(setBackupInfo).catch(() => undefined);
    load();
    window.addEventListener(BACKUP_CHANGED, load);
    return () => window.removeEventListener(BACKUP_CHANGED, load);
  }, [phase, me]);

  useEffect(() => {
    if (phase !== 'app' || native || me?.user.role !== 'admin') return;
    const load = (): void => void api<Report>('GET', '/v3/admin/zustand').then(setZustand).catch(() => undefined);
    load();
    const timer = window.setInterval(() => { if (document.visibilityState !== 'hidden') load(); }, 10 * 60_000);
    return () => window.clearInterval(timer);
  }, [phase, me, native]);

  // 8.3.0: Was ist neu, once after the start (not in a solo window, not before a required second factor is set up).
  useEffect(() => {
    if (phase !== 'app' || !mfaOk || solo || newsAsked.current) return;
    newsAsked.current = true;
    // 8.8.0: the rating prompt only on a start without news, so two dialogs never come at once.
    void loadUnseenNews().then(async (n) => {
      if (n.length) setNews(n);
      else if (await loadRatingDue()) setRating(true);
    });
  }, [phase, mfaOk, solo]);

  // Browser only: the idle sign-out (7.2: idle.tsx, 10 minutes (8.4.1), 30 with a connected Claude Code terminal, warning first).
  useEffect(() => {
    // 9.1.1: only while the work area is open. Before (start, sign-in page) there is nothing to clear, and a reload from
    // there met the same answer again: the page reloaded itself in a loop.
    onSessionIdle(phase === 'app' ? () => endSession({ minutes: null, terminals: TermLink.anyOpen() }) : null);
    onSessionLost(phase === 'app' && !native ? () => endSession(false) : null);
    return () => onSessionIdle(null);
  }, [phase]);
  // 7.2: the person may have switched the idle sign-out off (confirmed on the server); a change applies at once here
  // and in the other windows of this browser.
  const [autoSignOut, setAutoSignOut] = useState(true);
  useEffect(() => setAutoSignOut(me?.autoAbmeldung !== false), [me]);
  useEffect(() => onAutoSignOut(setAutoSignOut), []);
  // 9.1.0: a tester of a probe server always has the idle limit (in the app too, without a sign-out there).
  const tester = me?.probe?.tester === true ? me.probe : undefined;
  const idle = useIdleSignOut(phase === 'app' && (tester ? true : !native && autoSignOut), !tester && me?.abmeldungLang === true, tester, native);
  const idleWarning = <IdleWarning left={idle.left} onStay={idle.stay} {...(tester ? { probe: tester } : {})} />;
  const [probeLocked, setProbeLocked] = useState(false);
  useEffect(() => {
    const on = (): void => setProbeLocked(true);
    window.addEventListener(PROBE_LOCKED_EVENT, on);
    return () => window.removeEventListener(PROBE_LOCKED_EVENT, on);
  }, []);

  // 8.8.0 (security review): every way of closing the menu gives focus back to its button (not to the page body).
  const closeMenu = (): void => {
    setMenuOpen(false);
    document.querySelector<HTMLButtonElement>('.top-left > button[aria-haspopup="menu"]')?.focus();
  };
  // 7.4.2 (UI review): focus goes into the open menu (arrow keys move), Esc closes it and gives focus back to its button.
  useEffect(() => {
    if (!menuOpen) return;
    const items = (): HTMLButtonElement[] => [...document.querySelectorAll<HTMLButtonElement>('nav.menu [role="menuitem"]')];
    items()[0]?.focus();
    const key = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        closeMenu();
        return;
      }
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      const list = items();
      if (list.length === 0) return;
      const i = list.indexOf(document.activeElement as HTMLButtonElement);
      list[(i + (e.key === 'ArrowDown' ? 1 : list.length - 1)) % list.length]?.focus();
      e.preventDefault();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [menuOpen]);

  const source: VaultSource | null = useMemo(() => {
    if (!vault) return null;
    const s = native ? new NativeSource(vault) : new BrowserSource(vault);
    s.personal = personalOf(me);
    return s;
  }, [vault, native, me]);
  // Messages of the offline queue (app; 9.1.0 browser: new notes) about conflicts and copies go to the banner.
  useEffect(() => {
    if (!(source instanceof V3Source)) return;
    source.onNotice(say);
    return () => source.onNotice(null);
  }, [source, say]);
  const ws = useMemo(() => (source ? new Workspace(source) : null), [source]);
  // 9.1.0: new notes made offline in the browser wait in the page's memory only; the page says so while they wait.
  const [unsent, setUnsent] = useState(unsentCount);
  useEffect(() => onUnsent(() => setUnsent(unsentCount())), []);
  // The notes load only once nothing blocks the page any more (second factor to set up, new terms to confirm).
  const blocked = !mfaChecked || (mfa !== null && mfa.required && !mfa.enabled) || reconfirm || (operator !== null && !operator.configured);
  useEffect(() => {
    if (!ws || phase !== 'app' || blocked) return;
    ws.start();
    return () => ws.close();
  }, [ws, phase, blocked]);

  // 6.6: a direct link names its vault by name or id; the work area of that vault takes the link.
  const [linkVault, setLinkVault] = useState<string | null>(null);
  useEffect(() => {
    if (phase !== 'app' || !me || !intent || intent.kind !== 'link' || linkVault !== null) return;
    const ref = intent.link.vault;
    const v = ref ? me.vaults.find((x) => x.id === ref) ?? me.vaults.find((x) => x.name.toLowerCase() === ref.toLowerCase()) : vault;
    if (!v) {
      say(t('Den Tresor „{n}“ gibt es nicht (oder du siehst ihn nicht). Der Link wurde nicht ausgeführt.', { n: ref ?? '' }));
      setIntent(null);
      return;
    }
    setLinkVault(v.id);
    if (v.id !== vault?.id) setVault(v);
    setPage('notes');
  }, [phase, me, intent]);

  // 6.6: what was shared to the app or captured from the launcher waits on the native side until it is saved.
  useEffect(() => {
    const nb = nativeBridge();
    if (phase !== 'app' || !nb) return;
    const take = (): void => void nb.pendingShare().then((raw) => {
      const i = readShare(raw);
      if (i) {
        setPage('notes');
        setIntent(i);
      }
    }).catch(() => undefined);
    take();
    return onNativeEvent((e) => {
      if (e === 'share') take();
    });
  }, [phase]);

  const logout = async (sure = false): Promise<void> => {
    const nb = nativeBridge();
    if (nb && !sure) {
      // Changes on the phone the server does not have yet go with the sign-out: ask first (6.4).
      const st = await nb.status();
      let queued = 0;
      // Also the queues of vaults that went away and could not be rescued yet (boot.orphans, review 6.4b O-1).
      const orphans = await nativeStore.get('boot').then((raw) => (raw ? ((JSON.parse(raw) as Partial<Boot>).orphans ?? []) : [])).catch(() => [] as VaultInfo[]);
      for (const v of [...(me?.vaults ?? []), ...orphans]) queued += (await readOps(v.id).catch(() => [])).length;
      const notes = (st.pending ?? 0) + queued;
      if (notes > 0) {
        setLogoutAsk(notes === 1
          ? t('Auf diesem Gerät liegen noch eine Änderung, die der Server noch nicht hat. Beim Abmelden werden sie gelöscht. Trotzdem abmelden?')
          : t('Auf diesem Gerät liegen noch {n} Änderungen, die der Server noch nicht hat. Beim Abmelden werden sie gelöscht. Trotzdem abmelden?', { n: notes }));
        return;
      }
    }
    if (nb) await nb.logout();
    else await api('DELETE', '/v2/session').catch(() => undefined);
    location.reload();
  };

  // 6.5: the graph is a tab of the work area (global graph view), no page of its own any more.
  const openGraph = (): void => {
    setPage('notes');
    setMenuOpen(false);
    ws?.openView('graph');
  };

  const showNotes = (): void => {
    // From another page the notes page comes back as it was (8.8: the cockpit stays in front); on the notes page itself a note comes to the front.
    if (page === 'notes') setNotesAsk((n) => n + 1);
    else {
      // 9.1.0: the cockpit may stay in front, the graph view does not.
      setPage('notes');
      setGraphAsk((n) => n + 1);
    }
    setMenuOpen(false);
  };

  const go = (p: Page, tab?: KeysTab): void => {
    if (tab) setKeysTab(tab);
    setPage(p);
    setMenuOpen(false);
  };

  const isAdmin = me?.user.role === 'admin';
  const ownsShared = me?.vaults.some((v) => v.kind === 'shared' && v.role === 'owner') ?? false;
  const appCommands: Command[] = useMemo(() => [
    { id: 'settings', name: t('Einstellungen öffnen'), run: () => go('settings') },
    { id: 'open-trash', name: t('Papierkorb öffnen'), run: () => go('trash') },
    { id: 'open-graph', name: t('Vernetzung zeigen'), run: openGraph, module: 'graph' },
    { id: 'open-keys', name: t('Schlüssel und Geräte'), run: () => go('keys') },
    { id: 'open-about', name: t('Über backsAIde und Export'), run: () => go('about') },
    { id: 'open-admin', name: t('Verwaltung (Benutzer, Tresore, Rechte)'), run: () => go('admin'), when: () => !native && (isAdmin || ownsShared) },
    { id: 'logout', name: t('Abmelden'), run: () => void logout() },
  ], [isAdmin, ownsShared, native, settings.language]);

  // 8.6.0: single settings for the search ("Funktionen" above the notes). A pick opens the page and tab (a fresh page,
  // so it takes the requested tab even when it is open already) and moves to the setting.
  const [jump, setJump] = useState(0);
  const openFound = (e: SettingEntry): void => {
    if (e.page === 'settings' && e.tab) requestSettingsTab(e.tab as SettingsTab);
    if (e.page === 'admin' && e.tab) requestAdminTab(e.tab as AdminTab);
    setJump((n) => n + 1);
    go(e.page, e.page === 'keys' ? (e.tab as KeysTab | undefined) : undefined);
    if (e.at) revealSetting(e.at);
  };
  const isOwner = me?.user.owner === true;
  const findCommands: Command[] = useMemo(() => reachableSettings({ admin: isAdmin, owner: isOwner, ownsShared, native, vault: vault !== null }, mod).map((e) => settingCommand(e, openFound)),
    [isAdmin, isOwner, ownsShared, native, vault !== null, settings.language]);

  // The Android back key on a page other than the notes leads back to them (the work area handles its own steps).
  useEffect(() => {
    if (page === 'notes') return;
    const back = (): boolean => {
      setPage('notes');
      return true;
    };
    window.__bsaBack = back;
    // Only clear the own handler: the work area sets its handler in the same commit, before this cleanup runs.
    return () => {
      if (window.__bsaBack === back) window.__bsaBack = undefined;
    };
  }, [page]);
  // 9.1.0: the browser's back button takes the same steps as the Android back key (browser-back.ts).
  useEffect(() => (native ? undefined : installBrowserBack()), [native]);
  // 9.1.0: with the menu open the back key closes the menu first (the handlers above did not know about it).
  useEffect(() => {
    if (!menuOpen) return;
    const inner = window.__bsaBack;
    const back = (): boolean => {
      closeMenu();
      return true;
    };
    window.__bsaBack = back;
    return () => {
      if (window.__bsaBack === back) window.__bsaBack = inner;
    };
  }, [menuOpen]);

  if (phase === 'boot') return <div class="center"><Loading /></div>;
  if (phase === 'failed') return <div class="center"><section class="card login"><p role="alert">{t('Der Server antwortet gerade nicht wie erwartet. Deine Notizen sind nicht verloren.')}</p><button class="primary" onClick={() => { setPhase('boot'); void boot(); }}>{t('Erneut versuchen')}</button></section></div>;
  if (phase === 'login') return <Login onDone={async () => { setIdleOut(false); await boot(); }} notice={idleOut ? idleNotice(idleOut) : undefined} />;
  if (phase === 'reserve') return <ReserveMode onLogout={() => void api('DELETE', '/v2/session').finally(() => location.reload())} />;
  if (operator && !operator.configured) return <OperatorSetup onDone={() => void loadOperator().then(setOperator).then(loadMfa)} />;
  if (!mfaChecked) return <div class="center"><Loading /></div>;
  if (mfa && mfa.required && !mfa.enabled) return <MfaRequired resetAt={mfa.resetAt} onDone={() => { loadMfa(); void boot(); }} say={say} />;
  if (reconfirm) return <ReconfirmTerms onDone={() => setReconfirm(false)} say={say} />;
  // 8.0.0: a freshly set up server first asks its admin for a start suggestion (modules).
  if (me?.modulesPending && me.user.role === 'admin') return <ModulesSetup say={say} />;

  const vaults = me?.vaults ?? [];
  const switchVault = (id: string): void => {
    const v = vaults.find((x) => x.id === id);
    if (!v) return;
    setVault(v);
    setPage('notes');
    saveSettings({ ...settings, lastVault: v.id });
  };
  // 9.0.0 (F1): each banner that can be put off has a fingerprint of what it says; "Später" keeps it on the server.
  const zustandChecks = zustand ? zustandBannerChecks(zustand) : [];
  const fp = {
    // 9.1.0: counting checks carry their count, so more restarts or failed sign-ins show the banner again.
    zustand: fingerprint([zustand?.overall, ...zustandChecks.map((c) => `${c.name}=${c.state}${(c.name === 'restarts' || c.name === 'signins') && c.value !== null ? `:${c.value}` : ''}`)]),
    cockpit: fingerprint([rechner?.rechner?.name, vault?.id]),
    mfa: 'off',
    // 9.1.0: each further 30 days without a downloaded backup is a worse situation: the banner shows again.
    backup: fingerprint([backupInfo?.lastDownload ?? 'none', backupInfo?.lastDownload ? Math.floor((Date.now() - Date.parse(backupInfo.lastDownload)) / (30 * 86_400_000)) : null]),
    offer: fingerprint([backupInfo?.offer?.count, backupInfo?.offer?.days]),
    reserve: 'missing',
    renew: 'old',
    // 9.1.0: the update banner comes back only for a newer version; the probe banner once per access.
    update: fingerprint([update]),
    probe: fingerprint([tester?.until ?? 'open']),
  } satisfies Record<HintId, string>;
  const reserveDue = reserve && !reserve.confirmed && !putOff('reserve', fp.reserve);
  const renewDue = reserve?.renew === true && !putOff('renew', fp.renew);
  const backupDue = !native && !putOff('backup', fp.backup) && backupInfo !== null && backupInfo.notes > 0 && (!backupInfo.lastDownload || Date.now() - Date.parse(backupInfo.lastDownload) > 30 * 86_400_000);
  const mfaDue = mfa && !mfa.enabled && !mfa.resetAt && !putOff('mfa', fp.mfa);
  if (solo) {
    const sv = vaults.find((x) => x.id === solo.vault) ?? vault;
    return <>{sv ? <SoloView vaultId={sv.id} extId={solo.extId} view={solo.view} say={say} /> : <div class="center"><Loading /></div>}{idleWarning}</>;
  }

  // 9.0.0 (design audit P1.9): one top bar on every page: "Menü" always at the top left, the logo next to it, banners
  // below the top bar. The tab bar of the work area holds no menu any more.
  const brand = <BrandGroup><BrandMark onHome={() => { setMenuOpen(false); setPage('notes'); setHomeAsk((n) => n + 1); }} /></BrandGroup>;
  const agentButton = agentOn ? <AgentButton sim={me?.probe !== undefined} onOpen={() => { setPage('notes'); setAgentAsk((n) => n + 1); }} /> : null;
  const later = (k: HintId): void => hide(k, fp[k]);
  const laterButton = (k: HintId) => <button class="link" onClick={() => later(k)}>{t('Später')}</button>;

  // 9.0.0 (P1.2): at most one banner in sight (warning before security before recommendation); the others behind a link.
  // The short feedback line (`say`) is not a hint and always shows.
  const hints: { key: string; kind: BannerKind; el: VNode }[] = [];
  const add = (key: string, kind: BannerKind, text: ComponentChildren, actions?: ComponentChildren): void => {
    hints.push({
      key,
      kind,
      el: (
        <div key={key} class={`banner ${kind}`} role={kind === 'warn' ? 'alert' : 'status'} data-hint={key} data-zustand-banner={key === 'zustand' ? '' : undefined} data-cockpit-hint={key === 'cockpit' ? '' : undefined}>
          {kind !== 'tip' && <WarnMark class="banner-mark" label={kind === 'warn' ? t('Warnung') : t('Wichtig')} />}
          <span class="banner-text">{text}</span>
          {actions && <span class="banner-actions">{actions}</span>}
        </div>
      ),
    });
  };
  if (otherServer) add('other-server', 'warn', t(OTHER_SERVER_TEXT));
  if (unsent > 0 && !native) add('unsent', 'warn', t('Noch nicht gespeichert – Seite nicht schließen, bis die Verbindung zurück ist.'));
  // 9.0.0 (app audit P3.1): one short sentence in the app.
  if (serverOff && !otherServer) add('server-off', 'warn', native ? t('Offline. Änderungen bleiben auf dem Handy.') : t('Dein Server antwortet nicht, auch nicht nach dem Aufwecken. Er ist vermutlich ganz aus oder ohne Netz. Deine Änderungen bleiben auf dem Handy und gehen raus, sobald er wieder da ist.'));
  if (reserve?.usedAt) add('reserve-used', 'warn', ts('Dein Reserveschlüssel wurde am {d} benutzt. Warst du das nicht, sperre unter „Schlüssel“ alle fremden Schlüssel und erzeuge einen neuen Reserveschlüssel.', { d: fmtDate(reserve.usedAt) }), <button onClick={() => void api('POST', '/v2/reserve/dismiss').then(() => setReserve({ ...reserve, usedAt: null }))}>{t('Gelesen')}</button>);
  if (reserve?.emergencyReadyAt && reserve.emergencyReadyAt > Date.now()) add('emergency', 'warn', ts('Für diesen Server wurde ein Notfallzugang beantragt. Er gilt ab {d}. Warst du das nicht, brich ihn jetzt ab.', { d: fmtDate(reserve.emergencyReadyAt) }), <button class="primary" onClick={() => void api('POST', '/v2/emergency/cancel').then(() => setReserve({ ...reserve, emergencyReadyAt: null })).catch(() => say(t('Abbrechen nicht möglich.')))}>{t('Abbrechen')}</button>);
  if (mfa?.resetAt) add('mfa-reset', 'warn', ts('Die Zwei-Faktor-Anmeldung wurde am {d} zurückgesetzt. Warst du das nicht, sperre unter „Schlüssel“ fremde Schlüssel und schalte Zwei-Faktor wieder ein.', { d: fmtDate(mfa.resetAt) }), <button onClick={() => void api('POST', '/v2/mfa/dismiss').then(() => setMfa({ ...mfa, resetAt: null })).catch(() => say(t('Das ging nicht.')))}>{t('Gelesen')}</button>);
  if (zustand && zustandChecks.length > 0 && !putOff('zustand', fp.zustand)) add('zustand', zustand.overall === 'critical' ? 'warn' : 'security', zustandBannerText(zustand), <><button class="primary" onClick={() => { later('zustand'); requestAdminTab('health'); go('admin'); }}>{t('Zustand ansehen')}</button>{laterButton('zustand')}</>);
  if (mfaDue) add('mfa', 'security', ts('Schalte die Zwei-Faktor-Anmeldung ein: Ein gestohlener Schlüssel genügt dann nicht mehr.'), <><button class="primary" onClick={() => go('keys', 'mfa')}>{t('Jetzt einrichten')}</button>{laterButton('mfa')}</>);
  // 9.1.0: testers of a probe server see what the server is for; keys, reserve and backups are not their business there.
  if (tester && !putOff('probe', fp.probe)) add('probe', 'tip', <>{tester.until ? t('Probe-Server: Dein Zugang gilt bis {d}.', { d: fmtDate(Date.parse(tester.until), { day: 'numeric', month: 'long' }) }) : t('Probe-Server.')} {t('Nach {n} Minuten ohne Bedienung wird dein Tresor auf den Beispielinhalt zurückgesetzt. Bitte keine echten Daten ablegen.', { n: Math.round(tester.resetMs / 60_000) })}</>);
  if (reserveDue && !tester) add('reserve', 'security', ts('Du hast noch keinen Reserveschlüssel. Mit ihm kommst du an deinen Server, wenn du alle anderen Schlüssel verloren hast.'), <><button class="primary" onClick={() => go('keys', 'reserve')}>{t('Jetzt erzeugen')}</button>{laterButton('reserve')}</>);
  if (renewDue && !tester) add('renew', 'security', ts('Dein Reserveschlüssel stammt aus einer älteren Version. Bitte erzeuge einen neuen und schreibe ihn auf.'), <><button class="primary" onClick={() => go('keys', 'reserve')}>{t('Jetzt erneuern')}</button>{laterButton('renew')}</>);
  if (backupDue && !tester) add('backup', 'security', <>{backupInfo?.lastDownload ? t('Deine letzte heruntergeladene Sicherung ist vom {d}.', { d: when(backupInfo.lastDownload) }) : t('Du hast noch keine Sicherung heruntergeladen.')} {t('Geht der Server kaputt, bringt sie deine Notizen zurück.')}</>, <><a class="btn primary" href="/v2/backup" download onClick={() => later('backup')}>{t('Sicherung herunterladen')}</a>{laterButton('backup')}</>);
  if (settled && !agentOn && rechner?.rechner && vault && !putOff('cockpit', fp.cockpit)) add('cockpit', 'tip', t('Dein Rechner „{name}“ ist gekoppelt, aber das Agenten-Cockpit ist in diesem Tresor noch nicht eingeschaltet. Erst dann erscheint oben der Agent.', { name: rechner.rechner.name }), <><button class="primary" onClick={() => { later('cockpit'); requestSettingsTab('extensions'); go('settings'); }}>{t('Zeigen, was fehlt')}</button>{laterButton('cockpit')}</>);
  if (backupInfo?.offer && !putOff('offer', fp.offer)) add('offer', 'tip', offerText(backupInfo.offer), <><button class="primary" onClick={() => { later('offer'); const o = backupInfo.offer; if (o) void answerBackupOffer('delete', o).then(say); }}>{t('Ja, löschen')}</button><button class="link" onClick={() => { later('offer'); const o = backupInfo.offer; if (o) void answerBackupOffer('later', o).then(say); }}>{t('Später')}</button></>);
  if (update && !putOff('update', fp.update)) add('update', 'tip', <>{t('Neue Version {v} verfügbar (du hast {a}).', { v: update, a: APP_VERSION })} {native ? t('Öffne die Adresse deines Servers im Browser, hänge /download an und lade die neue App.') : <a href="/download">{t('Zum Download')}</a>}</>);
  const { shown, more } = visibleBanners(orderBanners(hints), allHints);

  return (
    <div class="shell">
      <a class="skip" href="#main">{t('Zum Inhalt springen')}</a>
      <header class="top">
        <div class="top-left">
          <button class={`menu-btn ${menuOpen ? 'cur' : ''}`} aria-haspopup="menu" aria-expanded={menuOpen} onClick={() => setMenuOpen(!menuOpen)} aria-label={t('Menü')}><Icon name="menu" /><span class="tb-label">{t('Menü')}</span></button>
          {menuOpen && (
            <>
              <div class="menu-scrim" onClick={closeMenu} {...swipeToClose('left', closeMenu)} />
              <nav class="menu" role="menu" aria-label={t('Menü')} {...swipeToClose('left', closeMenu)}>
                {me && <div class="menu-who" role="none">{t('angemeldet als {n}', { n: me.user.name })}</div>}
                <button role="menuitem" onClick={showNotes}>{t('Notizen')}</button>
                <button role="menuitem" onClick={() => go('overview')}>{t('Übersicht')}</button>
                {mod('graph') && <button role="menuitem" onClick={openGraph}>{t('Vernetzung')}</button>}
                {/* 9.1.0: text recognition from a photo (Claude Code on the person's computer), also in the app. */}
                {mod('cockpit') && vault?.access !== 'read' && <button role="menuitem" data-menu-ocr="" onClick={() => { showNotes(); setIntent({ kind: 'ocr' }); }}>{t('Text aus Foto')}</button>}
                {/* 9.1.20 (owner): e-mail in the menu: on, it opens the mailboxes; off, how to switch it on (not for testers). */}
                {!tester && <button role="menuitem" data-menu-mail="" onClick={() => { if (mod('mail')) { showNotes(); setIntent({ kind: 'mail' }); } else go('mail'); }}>{t('E-Mail')}</button>}
                <button role="menuitem" onClick={() => go('trash')}>{t('Papierkorb')}</button>
                {mod('skills') && <button role="menuitem" onClick={() => go('skills')}>{t('Skills')}</button>}
                <hr />
                <button role="menuitem" onClick={() => go('keys')}>{t('Schlüssel')}</button>
                {!native && (isAdmin || ownsShared) && <button role="menuitem" onClick={() => go('admin')}>{t('Verwaltung')}</button>}
                <button role="menuitem" onClick={() => go('settings')}>{t('Einstellungen')}</button>
                <hr />
                <button role="menuitem" onClick={() => go('about')}><span>{branded(t('Über backsAIde und Export'))}</span></button>
                {/* 9.0.0 (app audit P1.2): the app has no footer; the imprint is two taps away (Menü, Impressum). */}
                {native && <button role="menuitem" onClick={() => { setLegalDoc('impressum'); go('legal'); }}>{t('Impressum und Datenschutz')}</button>}
              </nav>
            </>
          )}
          {brand}
          {vaults.length > 1 && (
            <select class="vault-switch" aria-label={t('Tresor wählen')} value={vault?.id ?? ''} onChange={(e) => switchVault(e.currentTarget.value)}>
              {vaults.map((v) => <option key={v.id} value={v.id}>{v.name}{v.kind === 'shared' ? ` (${t('geteilt')})` : ''}{v.access === 'read' ? ` · ${t('nur lesen')}` : ''}</option>)}
            </select>
          )}
          {vaults.length === 1 && <span class="vault-name" title={vault?.name}>{vault?.name}</span>}
        </div>
        <div class="top-right">
          {native && <SyncDot />}
          {/* 9.0.0 (proposal 2): the folded notices wait behind the bell, with their number in orange; warnings are never
              folded (visibleBanners). */}
          {more > 0 && (
            <button class={`bell-btn ${allHints ? 'cur' : ''}`} aria-expanded={allHints} title={allHints ? t('Weniger Hinweise') : t('Weitere Hinweise zeigen')}
              aria-label={allHints ? t('Weniger Hinweise') : more === 1 ? t('1 weiterer Hinweis') : t('{n} weitere Hinweise', { n: more })} onClick={() => setAllHints(!allHints)}>
              <Icon name="bell" />{!allHints && <span class="bell-count" aria-hidden="true">{more}</span>}
            </button>
          )}
          <button class={`notes-btn ${page === 'notes' ? 'cur' : ''}`} aria-current={page === 'notes' ? 'page' : undefined} onClick={showNotes} aria-label={t('Notizen')}><Icon name="notebook" /><span class="tb-label">{t('Notizen')}</span></button>
          {me && mfaChecked && <FirstSteps userId={me.user.id} mfaOn={mfa?.enabled === true} native={native} agentOn={agentOn} sim={me.probe !== undefined} onGo={(tab) => go('keys', tab)} />}
          {agentButton}
        </div>
      </header>
      {/* 9.1.0: banners in sight for a few seconds count as seen (until their content changes). */}
      <SeenMarks list={shown.flatMap((h) => (h.key in fp ? [{ id: h.key as HintId, fp: fp[h.key as HintId] }] : []))} />
      {(banner || shown.length > 0) && (
        <div class="banners">
          {/* 7.4.4: only the × closes the message, so its text can be selected and copied. */}
          {banner && <div class="banner say" role="status"><span class="banner-text">{banner}</span><button class="icon" aria-label={t('Meldung schließen')} onClick={() => setBanner(null)}><Icon name="x" /></button></div>}
          {shown.map((h) => h.el)}
        </div>
      )}
      <div class={`body ${page === 'notes' ? 'work' : 'wide'}`}>
        {page === 'notes' && ws && (
          <WorkspaceView key={ws.source.vault.id} ws={ws} settings={settings} onSettings={saveSettings} readOnly={false} say={say} appCommands={appCommands} findCommands={findCommands}
            agentAsk={agentAsk} notesAsk={notesAsk} homeAsk={homeAsk} graphAsk={graphAsk} onAgentAvailable={setAgentOn} probeAgent={me?.probe !== undefined}
            vaults={vaults}
            intent={intent && (intent.kind === 'capture' || intent.kind === 'ocr' || intent.kind === 'mail' || linkVault === ws.source.vault.id) ? intent : null}
            onIntentDone={() => { setIntent(null); setLinkVault(null); }}
            onSwitchVault={(id, i) => { switchVault(id); setIntent(i); }} />
        )}
        {page !== 'notes' && (
          <main class="main" id="main">

            {page === 'overview' && ws && <OverviewPage ws={ws} />}
            {page === 'trash' && ws && <TrashPage ws={ws} say={say} onRestored={(p) => { ws.open(p); setPage('notes'); }} />}
            {page === 'skills' && mod('skills') && <SkillsView say={say} />}
            {page === 'mail' && <MailSetup admin={isAdmin} inApp={native} say={say} />}
            {/* 9.2.0: the help video place of the page (shown only when it has a video). */}
            {PAGE_VIDEO[page] && <VideoButton id={PAGE_VIDEO[page]} />}
            {page === 'keys' && <KeysView tab={keysTab} onTab={setKeysTab} mfa={mfa} onMfa={loadMfa} onReserve={loadReserve} say={say} />}
            {page === 'settings' && <Settings key={jump} settings={settings} onChange={saveSettings} vault={vault} onLogout={() => void logout()} say={say} admin={isAdmin} />}
            {page === 'about' && <AboutView onHome={() => setPage('notes')} onLegal={(d) => { setLegalDoc(d); setPage('legal'); }} />}
            {page === 'legal' && <LegalView doc={legalDoc} onDoc={setLegalDoc} onBack={() => setPage('notes')} />}
            {page === 'admin' && me && <AdminView key={jump} isAdmin={isAdmin} isOwner={isOwner} me={me.user.id} say={say} probe={me.probe?.probe === true} />}
          </main>
        )}
      </div>
      {/* 9.0.0 (app audit P1.2, legal check: § 5 DDG asks for an imprint that is easy to find and directly reachable, not
          for a line on every screen): the app shows no footer; the imprint is in the menu, the state is the dot above. */}
      {!native && (
        <footer class="foot">
          {operator?.operator && <>{t('Betreiber: {n}', { n: operator.operator.name })} · </>}
          {(['impressum', 'datenschutz', 'bedingungen'] as const).map((d) => (
            <span key={d}><a href={`#${d}`} onClick={(e) => { e.preventDefault(); setLegalDoc(d); setPage('legal'); }}>{t({ impressum: 'Impressum', datenschutz: 'Datenschutz', bedingungen: 'Lizenz' }[d])}</a>{' · '}</span>
          ))}
          Software © 2026 Timo Kaepplinger · {LICENSE_ID} · <a href={sourceUrlFor(APP_VERSION)} target="_blank" rel="noopener noreferrer" title={t('Öffnet in einem neuen Fenster')}>{t('Quellcode')}<span class="sr-only"> ({t('neues Fenster')})</span></a>
          {' · '}<a href={FEEDBACK_URL} target="_blank" rel="noopener noreferrer" title={t('Bewerten und Rückmeldung auf GitHub (öffnet in einem neuen Fenster)')}>{t('Bewerten')}<span class="sr-only"> ({t('neues Fenster')})</span></a>
          {/* 9.0.0 (design check): on a phone the name is in the menu; the footer then needs one line less. */}
          {me && <span class="foot-me"> · {t('angemeldet als {n}', { n: me.user.name })}</span>}
          <SyncStatus />
        </footer>
      )}
      {logoutAsk && <Confirm danger okText={t('Trotzdem abmelden')} text={logoutAsk} onClose={() => setLogoutAsk(null)} onOk={() => void logout(true)} />}
      {news && <NewsDialog items={news} onClose={() => setNews(null)} />}
      {rating && <RatingDialog onClose={() => setRating(false)} />}
      {idleWarning}
      {probeLocked && <ProbeLockedDialog onClose={() => setProbeLocked(false)} />}
    </div>
  );
}


function OverviewPage({ ws }: { ws: Workspace }) {
  useWorkspace(ws);
  return <Overview notes={[...ws.notes.values()]} />;
}

function TrashPage({ ws, say, onRestored }: { ws: Workspace; say: Say; onRestored(p: string): void }) {
  const [items, setItems] = useState<TrashItem[] | null>(null);
  const [purge, setPurge] = useState<TrashItem | null>(null);
  const load = useCallback(() => void ws.source.trash().then(setItems).catch(() => setItems([])), [ws]);
  useEffect(load, [load]);
  return (
    <section class="page">
      <h2>{t('Papierkorb')}</h2>
      {items === null && <Loading />}
      {items?.length === 0 && <p class="muted">{t('Der Papierkorb ist leer.')}</p>}
      <ul class="plain list">
        {items?.map((item) => (
          <li class="row" key={item.path}>
            {/* 7.4.2 (UI review): long paths wrap; every button says which note it means. */}
            <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{noteName(item.path)}<small class="muted"> · {item.path} · {t('gelöscht {d}', { d: when(item.deletedAt) })}</small></span>
            <button aria-label={t('„{n}“ wiederherstellen', { n: noteName(item.path) })} onClick={() => void ws.source.restore(item.path, item.lastRev).then(async () => { await ws.refresh(); onRestored(item.path); }).catch(() => { say(t('Wiederherstellen nicht möglich.')); load(); })}>{t('Wiederherstellen')}</button>
            {ws.source.canPurge && <button class="danger" aria-label={t('„{n}“ endgültig löschen', { n: noteName(item.path) })} onClick={() => setPurge(item)}>{ts('Endgültig löschen')}</button>}
          </li>
        ))}
      </ul>
      {purge && <Confirm danger okText={ts('Endgültig löschen')} text={ts('„{n}“ mit allen Versionen endgültig löschen? Das lässt sich nicht rückgängig machen. Sicherungsdateien enthalten die Notiz, bis sie gelöscht werden.', { n: noteName(purge.path) })} onClose={() => setPurge(null)} onOk={() => void ws.source.purge(purge.path).then(load).catch(() => say(t('Löschen nicht möglich.')))} />}
    </section>
  );
}

/**
 * The owner confirms the operator's duties once (6.1: further users). The licence of the software (AGPL) is shown for
 * information only: using the software needs no acceptance (AGPL § 9).
 */
function ReconfirmTerms({ onDone, say }: { onDone(): void; say: Say }) {
  const [ok, setOk] = useState(false);
  const top = useRef<HTMLHeadingElement>(null);
  useEffect(() => top.current?.focus(), []);
  return (
    <div class="center">
      <section class="card login setup">
        <h1 tabIndex={-1} ref={top}>{tl('Deine Pflichten als Betreiber')}</h1>
        <p>{tl('Gibst du weiteren Personen Zugang zu deinem Server, bist du als Betreiber für ihre Daten verantwortlich (Verantwortlicher nach der DSGVO, soweit die Nutzung nicht rein privat ist). Der Rechteinhaber der Software betreibt deinen Server nicht und haftet den Benutzern gegenüber nur, soweit das Gesetz es vorschreibt.')}</p>
        <p class="muted">{tl('Die Software ist freie Software unter der GNU AGPL-3.0-or-later. Für ihre Nutzung musst du nichts annehmen; der Lizenztext steht hier nur zur Information.')}</p>
        <details><summary>{tl('Lizenz der Software lesen (zur Information)')}</summary><LegalText doc="bedingungen" /></details>
        <label class="check"><input type="checkbox" checked={ok} onChange={(e) => setOk(e.currentTarget.checked)} /> {tl('Ich habe meine Pflichten als Betreiber zur Kenntnis genommen.')}</label>
        <div class="row"><button class="primary" disabled={!ok} onClick={() => void api('POST', '/v2/operator/reconfirm', { accepted: true }).then(onDone).catch(() => say(t('Das ging nicht. Bitte noch einmal versuchen.')))}>{t('Bestätigen')}</button></div>
      </section>
    </div>
  );
}
