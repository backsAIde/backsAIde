import { useCallback, useEffect, useState } from 'preact/hooks';
import { api } from '../api.js';
import { t } from '../i18n.js';
import { Icon } from '../icons.js';
import type { KeyRow } from './about.js';
import type { KeysTab } from './types.js';

/**
 * 9.1.19 (owner, 19.12.2026): "Erste Schritte". The first sign-in has several steps across two devices; until the three
 * that count are done (second factor, the app on the phone, a browser on the PC) a help button stays in the top bar. It
 * opens the steps with a tick for each done one, a button to the right place and a short video. What is done is read
 * from the server each time (the person's own keys and the second factor); the page stores nothing.
 */

export type HelpVideo = 'erste-anmeldung' | 'geraet-verbinden' | 'agent-einschalten' | 'morgen-briefing';

interface Step {
  id: 'mfa' | 'app' | 'pc' | 'agent' | 'briefing';
  title: string;
  how: string;
  done?: boolean;
  go?: KeysTab;
  video: HelpVideo;
}

export const VIDEO_TITLE: Record<HelpVideo, string> = {
  'erste-anmeldung': 'Video: Erste Anmeldung',
  'geraet-verbinden': 'Video: Gerät verbinden',
  'agent-einschalten': 'Video: Agent einschalten',
  'morgen-briefing': 'Video: Morgen-Briefing',
};

/** A short, silent help video with its still; loads only when the person presses play. */
export function HelpClip({ id }: { id: HelpVideo }) {
  return (
    <video class="help-clip" src={`./hilfe/${id}.mp4`} poster={`./hilfe/${id}.jpg`} controls muted playsInline preload="none" aria-label={t(VIDEO_TITLE[id])} data-help-video={id} />
  );
}

/** A small "Video" button on a page; the clip opens below it and closes again. */
export function VideoButton({ id }: { id: HelpVideo }) {
  const [open, setOpen] = useState(false);
  return (
    <div class="video-button" data-video-button={id}>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="play" /> {open ? t('Video schließen') : t(VIDEO_TITLE[id])}
      </button>
      {open && <HelpClip id={id} />}
    </div>
  );
}

/** A row of `GET /v2/tokens`; `user` is set on an admin's list (all keys of the server). */
type KeyRowLite = Pick<KeyRow, 'kind'> & { user?: string };

/** The three steps that count, from the person's own keys and the second factor. */
export function firstStepsDone(keys: KeyRowLite[], userId: string, mfaOn: boolean): { mfa: boolean; app: boolean; pc: boolean } {
  const own = keys.filter((k) => k.user === undefined || k.user === userId);
  return { mfa: mfaOn, app: own.some((k) => k.kind === 'app'), pc: own.some((k) => k.kind === 'browser') };
}

/** sim: the probe server's simulated agent (try it); otherwise the real cockpit (its morning briefing). */
export function FirstSteps({ userId, mfaOn, native, agentOn, sim, onGo }: { userId: string; mfaOn: boolean; native: boolean; agentOn: boolean; sim: boolean; onGo(tab: KeysTab): void }) {
  const [keys, setKeys] = useState<KeyRowLite[] | null>(null);
  const [open, setOpen] = useState(false);
  const [clip, setClip] = useState<Step['id'] | null>(null);
  const load = useCallback(() => {
    api<{ tokens: KeyRowLite[] }>('GET', '/v2/tokens').then((r) => setKeys(r.tokens)).catch(() => setKeys(null));
  }, []);
  useEffect(load, [load, mfaOn]);
  if (!keys) return null;
  const done = firstStepsDone(keys, userId, mfaOn);
  if (done.mfa && done.app && done.pc) return null;
  const steps: Step[] = [
    { id: 'mfa', title: t('Zwei-Faktor einrichten'), how: t('Eine Authenticator-App auf dem Handy schützt deinen Zugang. Menü, Schlüssel, Zwei-Faktor.'), done: done.mfa, go: 'mfa', video: 'erste-anmeldung' },
    { id: 'app', title: t('Die App auf dem Handy'), how: native ? t('Erledigt, sobald du hier angemeldet bist.') : t('Menü, Schlüssel, Gerät verbinden, „Android-Handy“: QR-Code mit der Handy-Kamera scannen.'), done: done.app, go: 'pair', video: 'geraet-verbinden' },
    { id: 'pc', title: t('Am PC im Browser'), how: native ? t('In der App: Menü, Schlüssel, Gerät verbinden, „Am PC anmelden“. Am PC die angezeigte Adresse öffnen und den Code eintippen.') : t('Erledigt, sobald du im Browser angemeldet bist.'), done: done.pc, go: 'pair', video: 'geraet-verbinden' },
    ...(agentOn && sim ? [{ id: 'agent' as const, title: t('Den Agenten ausprobieren'), how: t('Oben auf „Agent“ tippen, die Optik wählen und eine Frage stellen.'), video: 'agent-einschalten' as const }] : []),
    ...(agentOn && !sim ? [{ id: 'briefing' as const, title: t('Dein Morgen-Briefing'), how: t('Im Agenten-Cockpit, Kommandozentrale: „Briefing erstellen“.'), video: 'morgen-briefing' as const }] : []),
  ];
  const left = Object.values(done).filter((x) => !x).length;
  return (
    <>
      <button class={`first-steps-btn ${open ? 'cur' : ''}`} aria-expanded={open} aria-controls="first-steps" onClick={() => { setOpen(!open); if (!open) load(); }}
        title={t('Erste Schritte')} aria-label={left === 1 ? t('Erste Schritte, noch 1 Schritt offen') : t('Erste Schritte, noch {n} Schritte offen', { n: left })} data-first-steps-btn>
        <Icon name="help" /><span class="tb-label">{t('Erste Schritte')}</span><span class="bell-count" aria-hidden="true">{left}</span>
      </button>
      {open && (
        <section id="first-steps" class="first-steps card" role="region" aria-label={t('Erste Schritte')} data-first-steps>
          <header>
            <h2>{t('Erste Schritte')}</h2>
            <button class="icon" aria-label={t('Schließen')} onClick={() => setOpen(false)}><Icon name="x" /></button>
          </header>
          <p class="muted tiny">{t('Der Knopf verschwindet, sobald die ersten drei Schritte erledigt sind.')}</p>
          <ol class="plain">
            {steps.map((s) => (
              <li key={s.id} class={s.done ? 'done' : ''} data-step={s.id} data-done={s.done ? 'ja' : 'nein'}>
                {s.done === undefined ? <Icon name="play" /> : <Icon name={s.done ? 'check-circle' : 'circle'} label={s.done ? t('erledigt') : t('offen')} />}
                <div>
                  <b>{s.title}</b>
                  <p class="tiny">{s.how}</p>
                  <div class="actions">
                    {!s.done && s.go && <button class="primary" onClick={() => { setOpen(false); onGo(s.go as KeysTab); }}>{t('Dorthin')}</button>}
                    <button onClick={() => setClip(clip === s.id ? null : s.id)} aria-pressed={clip === s.id}><Icon name="play" /> {t('Video')}</button>
                  </div>
                  {clip === s.id && <HelpClip id={s.video} />}
                </div>
              </li>
            ))}
          </ol>
        </section>
      )}
    </>
  );
}
