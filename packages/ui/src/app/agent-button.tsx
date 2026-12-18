import { useEffect, useState } from 'preact/hooks';
import { api } from '../api.js';
import { t } from '../i18n.js';

/** 7.4: what the server says about the person's own computer (GET /v3/me/rechner). */
export interface RechnerState {
  rechner: { name: string; version: string; since: string; max: number } | null;
  claudeStarts: 'pc' | 'server' | 'none';
  running: number;
}

export function rechnerText(s: RechnerState | null): string {
  if (!s) return t('Agent: Agenten-Cockpit mit Claude öffnen');
  if (s === UNREACHABLE) return t('Agent öffnen. Keine Verbindung zum Server, der Zustand deines Rechners ist unbekannt.');
  if (s.rechner) {
    const n = s.running === 1 ? t('1 Sitzung') : t('{n} Sitzungen', { n: s.running });
    return t('Agent öffnen. Dein Rechner „{name}“ ist verbunden, Claude läuft dort ({n}, höchstens {max}).', { name: s.rechner.name, n, max: s.rechner.max });
  }
  if (s.claudeStarts === 'server') return t('Agent öffnen. Dein Rechner ist nicht verbunden, Claude läuft auf dem Server.');
  return t('Agent öffnen. Dein Rechner ist nicht verbunden: starte dort den backsAIde Rechner-Agenten.');
}

/** 9.1.0: the server did not answer (the device is offline or the server is away). */
export const UNREACHABLE: RechnerState = { rechner: null, claudeStarts: 'none', running: -1 };

/** Asks the server every 20 seconds while the page is visible. */
export function useRechner(active: boolean): RechnerState | null {
  const [state, setState] = useState<RechnerState | null>(null);
  useEffect(() => {
    if (!active) return;
    let gone = false;
    const load = (): void => {
      if (document.visibilityState === 'hidden') return;
      // 9.1.0: no answer (offline, server away) is a state of its own, so the dot does not stay green from before.
      void api('GET', '/v3/me/rechner').then((r) => { if (!gone) setState(r as unknown as RechnerState); }).catch(() => { if (!gone) setState(UNREACHABLE); });
    };
    load();
    const timer = setInterval(load, 20_000);
    document.addEventListener('visibilitychange', load);
    return () => {
      gone = true;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', load);
    };
  }, [active]);
  return state;
}

/** The agent button of the top bar with the status dot of the person's computer (colour and text, never colour alone). */
export function AgentButton({ onOpen, sim = false }: { onOpen(): void; sim?: boolean }) {
  // 9.1.13: a tester of a probe server gets the simulated agent: no computer to ask about, no dot.
  const state = useRechner(!sim);
  const text = sim ? t('Agent öffnen (Simulation ohne KI)') : rechnerText(state);
  // 9.1.0 (owner's wish 08.12.): green when the computer is connected, red when not or when the server does not answer.
  const dot = sim || !state ? '' : state.rechner ? 'on' : 'off';
  return (
    // 9.0.0 (app audit P2.7): the word "Agent" always shows, the dot beside it says whether the computer is there.
    <button class="agent-btn" title={text} aria-label={text} onClick={onOpen}>
      <span class={`dot ${dot}`} aria-hidden="true" />
      <span class="agent-word">{t('Agent')}</span>
    </button>
  );
}
