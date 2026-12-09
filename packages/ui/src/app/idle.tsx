import { useEffect, useRef, useState } from 'preact/hooks';
import { api } from '../api.js';
import { Dialog } from '../common.js';
import { TermLink } from '../ext/terminal.js';
import { ACTIVITY_EVENT, endSession } from '../session-end.js';
import { t } from '../i18n.js';
import { branded } from './brand.js';

/**
 * The browser's idle sign-out (7.2). After 10 minutes without typing, clicking or scrolling the page signs out; while a
 * Claude Code terminal of this page is connected (Agenten-Cockpit) it waits 30 minutes, because Claude works and the
 * person reads without touching anything. One minute before, a warning counts down and offers "Angemeldet bleiben".
 *
 * The server keeps its own limit (12 minutes, so it never ends the session before the page warns, a little over 30 with a connected Claude Code terminal, which it checks
 * itself); input pings it at most once a minute, "Angemeldet bleiben" at once. The idle sign-out tells the server it is
 * one (`?grund=leerlauf`): the person's terminals then keep running for 30 minutes and come back after a new sign-in.
 *
 * Windows of the same browser share one sign-in (the cockpit in its own window, `?fenster=`): they tell each other about
 * input, a connected Claude Code terminal and the sign-out over a BroadcastChannel (times and flags only, nothing of the
 * person), so the main window does not sign out while the person works in the cockpit window.
 */

export const IDLE_MS = 10 * 60_000;
export const IDLE_TERMINAL_MS = 30 * 60_000;
export const WARN_MS = 60_000;

/** Tests shorten the times before the page loads (`window.__bsaIdle`); only shorter times are taken. */
function times(): { idle: number; terminal: number; warn: number } {
  const o = (window as unknown as { __bsaIdle?: { idle?: unknown; terminal?: unknown; warn?: unknown } }).__bsaIdle;
  const pick = (v: unknown, dflt: number): number => (typeof v === 'number' && Number.isFinite(v) && v >= 1000 && v < dflt ? v : dflt);
  return { idle: pick(o?.idle, IDLE_MS), terminal: pick(o?.terminal, IDLE_TERMINAL_MS), warn: pick(o?.warn, WARN_MS) };
}

/** 9.1.0: the times of a probe server for a tester (from /v3/me): warning after `warnMs`, reset after `resetMs`. */
export interface ProbeTimes {
  warnMs: number;
  resetMs: number;
}

/**
 * Runs the idle sign-out while `active`; answers the seconds left while the warning shows (else null) and `stay`.
 * 9.1.0: for a tester of a probe server (`probe`) the limit is the reset time and the warning starts after `warnMs`;
 * in the Android app (`app`) there is no sign-out, the page reloads after the server's reset.
 */
export function useIdleSignOut(active: boolean, granted = false, probe?: ProbeTimes, app = false): { left: number | null; stay(): void } {
  const [left, setLeft] = useState<number | null>(null);
  const stayRef = useRef<() => void>(() => undefined);
  useEffect(() => {
    if (!active) return;
    let last = Date.now();
    let pinged = Date.now();
    let done = false;
    const ping = (now: boolean): void => {
      if (!now && Date.now() - pinged <= 60_000) return;
      pinged = Date.now();
      void api('POST', probe ? '/v3/probe/alive' : '/v2/session/active').catch(() => undefined);
    };
    let warned = false;
    let told = 0;
    let remoteLong = 0;
    const ch = typeof BroadcastChannel === 'function' ? new BroadcastChannel('bsa-idle') : null;
    const tell = (m: { at?: number; long?: boolean; out?: { minutes: number; terminals: boolean } }): void => {
      try {
        ch?.postMessage(m);
      } catch {
        /* window closing */
      }
    };
    const arm = (): void => {
      last = Date.now();
      // Input while the warning shows tells the server at once (it may be close to its own limit).
      ping(warned);
      warned = false;
      setLeft(null);
      if (last - told > 1000) {
        told = last;
        tell({ at: last });
      }
    };
    stayRef.current = () => {
      last = Date.now();
      ping(true);
      warned = false;
      setLeft(null);
      tell({ at: last });
    };
    if (ch) {
      ch.onmessage = (e: MessageEvent) => {
        const m = (e.data ?? {}) as { at?: unknown; long?: unknown; out?: { minutes?: unknown; terminals?: unknown } };
        const now = Date.now();
        if (typeof m.at === 'number' && m.at > last && m.at <= now + 1000) {
          last = m.at;
          warned = false;
          setLeft(null);
        }
        if (m.long === true) remoteLong = now;
        if (m.out && !done) {
          // Another window signed out: this one ends too (nothing of the person stays on screen).
          done = true;
          endSession({ minutes: typeof m.out.minutes === 'number' ? m.out.minutes : null, terminals: m.out.terminals === true || TermLink.anyOpen() });
        }
      };
    }
    const tick = (): void => {
      if (done) return;
      const t = times();
      const local = TermLink.claudeConnected();
      if (local) tell({ long: true });
      // 7.4.2: an admin granted the person the longer time (the server allows it too, it decides alone).
      const limit = probe ? (t.idle < IDLE_MS ? t.idle : probe.resetMs) : granted || local || Date.now() - remoteLong < 5000 ? t.terminal : t.idle;
      const warnFor = probe ? (t.warn < WARN_MS ? t.warn : probe.resetMs - probe.warnMs) : t.warn;
      const rest = last + limit - Date.now();
      if (rest <= 0 && probe && app) {
        // The app keeps its key; the server resets the content within about 90 seconds (13 minutes plus its 30-second round), then the page shows it anew.
        done = true;
        setLeft(null);
        window.setTimeout(() => location.reload(), 120_000);
        return;
      }
      if (rest <= 0) {
        done = true;
        const out = { minutes: Math.max(1, Math.round(limit / 60_000)), terminals: TermLink.anyOpen(), ...(probe ? { probe: true } : {}) };
        tell({ out });
        void api('DELETE', '/v2/session?grund=leerlauf')
          .catch(() => undefined)
          .finally(() => endSession(out));
        return;
      }
      warned = rest <= warnFor;
      setLeft(warned ? Math.ceil(rest / 1000) : null);
    };
    // 7.1: ACTIVITY_EVENT is input in an extension frame (Agenten-Cockpit), reported by the frame runtime.
    const events = ['keydown', 'pointerdown', 'input', 'wheel', 'touchstart', 'scroll', ACTIVITY_EVENT];
    events.forEach((e) => window.addEventListener(e, arm, { passive: true, capture: true }));
    const timer = window.setInterval(tick, 1000);
    tick();
    return () => {
      window.clearInterval(timer);
      events.forEach((e) => window.removeEventListener(e, arm, { capture: true }));
      ch?.close();
      stayRef.current = () => undefined;
      setLeft(null);
    };
  }, [active, granted, probe?.warnMs, probe?.resetMs, app]);
  return { left, stay: () => stayRef.current() };
}

/** The warning one minute before the idle sign-out. Closing it in any way counts as staying. */
export function IdleWarning({ left, onStay, probe }: { left: number | null; onStay(): void; probe?: ProbeTimes }) {
  if (left === null) return null;
  if (probe) {
    const mm = Math.floor(left / 60);
    const ss = String(left % 60).padStart(2, '0');
    return (
      <Dialog label={t('Zurücksetzen wegen Untätigkeit')} kind="abmelde-warnung" onClose={onStay}>
        <h2>{t('Du warst {n} Minuten untätig', { n: Math.round(probe.warnMs / 60_000) })}</h2>
        <p role="timer" style={{ fontVariantNumeric: 'tabular-nums' }}>
          {t('In')} <strong>{`${mm}:${ss}`}</strong> {t('wird dein Zugang mit allem, was du angelegt hast, auf den Beispielinhalt zurückgesetzt.')}
        </p>
        <p class="muted">{t('Dein Zugang selbst bleibt bestehen. Das gilt nur auf diesem Probe-Server.')}</p>
        <div class="row">
          <button class="primary" data-autofocus onClick={onStay}>{t('Ich bin noch da')}</button>
        </div>
      </Dialog>
    );
  }
  return (
    <Dialog label={t('Abmeldung wegen Untätigkeit')} kind="abmelde-warnung" onClose={onStay}>
      <h2>{t('Gleich wirst du abgemeldet')}</h2>
      {/* 7.4.2 (UI review): a timer is not read out every second; the dialog itself announces the warning once. */}
      <p role="timer" style={{ fontVariantNumeric: 'tabular-nums' }}>
        {t('Seit einer Weile gab es keine Eingabe. In')} <strong>{left === 1 ? t('{n} Sekunde', { n: left }) : t('{n} Sekunden', { n: left })}</strong> {branded(t('meldet dich backsAIde zu deinem Schutz ab.'))}
      </p>
      <p class="muted">{t('Laufende Terminals im Agenten-Cockpit bleiben danach noch 30 Minuten erhalten und kommen nach dem Anmelden zurück.')}</p>
      <div class="row">
        <button class="primary" data-autofocus onClick={onStay}>{t('Angemeldet bleiben')}</button>
      </div>
    </Dialog>
  );
}

/** The notice on the sign-in page after an idle sign-out (the real time when the page knows it). */
export function idleNotice(flag: { minutes: number | null; terminals: boolean; probe?: boolean }): string {
  if (flag.probe) return t('Du warst {n} Minuten ohne Eingabe. Deine Inhalte auf diesem Probe-Server werden auf das Beispiel zurückgesetzt. Melde dich wieder an, wenn du weiter ausprobieren möchtest.', { n: flag.minutes ?? 12 });
  const first = flag.minutes
    ? (flag.minutes === 1 ? t('Du wurdest nach {n} Minute ohne Eingabe abgemeldet.', { n: flag.minutes }) : t('Du wurdest nach {n} Minuten ohne Eingabe abgemeldet.', { n: flag.minutes }))
    : t('Du wurdest nach längerer Zeit ohne Eingabe abgemeldet.');
  const terms = flag.terminals ? ` ${t('Deine laufenden Terminals (zum Beispiel Claude Code) laufen noch 30 Minuten weiter; nach dem Anmelden holt das Agenten-Cockpit sie zurück.')}` : '';
  return `${first} ${t('Bitte melde dich neu an.')}${terms}`;
}
