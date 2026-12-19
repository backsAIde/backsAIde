import { HELP_BUILTIN, HELP_SLOTS, type HelpSlot } from '@backsaide/core';
import { useEffect, useState } from 'preact/hooks';
import { api } from '../api.js';
import { t } from '../i18n.js';
import { Icon } from '../icons.js';
import { Dialog } from '../common.js';
import { mod } from './modules.js';

/**
 * 9.2.0 (owner, 19.12.2026): a help video place on every tab. The button shows only where a video exists (built in or
 * uploaded by an admin in Verwaltung, Hilfe-Videos) and while the module "Hilfe-Videos" is on; an empty place shows
 * nothing to people. The page keeps only the list of places in memory (no personal data).
 */

export interface HelpInfo {
  id: HelpSlot;
  title: string;
  video: boolean;
  uploaded: boolean;
  still: boolean;
  builtin: boolean;
}

let known: Map<string, HelpInfo> | null = null;
let loading: Promise<unknown> | null = null;
const listeners = new Set<() => void>();

/** Loads the list of places again (after an upload) and gives it; on a failure the built-in videos count (null). */
export function reloadHelp(): Promise<HelpInfo[] | null> {
  const next = api<{ slots: HelpInfo[] }>('GET', '/v3/hilfe')
    .then((r) => {
      known = new Map(r.slots.map((s) => [s.id, s]));
      return r.slots;
    })
    .catch(() => null)
    .finally(() => listeners.forEach((f) => f()));
  loading = next;
  return next;
}

function useHelpList(): Map<string, HelpInfo> | null {
  const [, tick] = useState(0);
  useEffect(() => {
    const f = (): void => tick((n) => n + 1);
    listeners.add(f);
    if (!loading) void reloadHelp();
    return () => void listeners.delete(f);
  }, []);
  return known;
}

/** Is there a video for this place? Unknown list (not signed in): the built-in ones. */
export function useHasVideo(slot: HelpSlot): { video: boolean; still: boolean } {
  const list = useHelpList();
  if (!mod('hilfe')) return { video: false, still: false };
  const s = list?.get(slot);
  if (s) return { video: s.video, still: s.still };
  return { video: HELP_BUILTIN.has(slot), still: HELP_BUILTIN.has(slot) };
}

export const helpTitle = (slot: HelpSlot): string => t('Video: {n}', { n: t(HELP_SLOTS.find((s) => s.id === slot)?.title ?? slot) });

/** A short, silent help video with its still; loads only when the person presses play. */
export function HelpClip({ id }: { id: HelpSlot }) {
  const { still } = useHasVideo(id);
  return <video class="help-clip" src={`./hilfe/${id}.mp4`} {...(still ? { poster: `./hilfe/${id}.jpg` } : {})} controls muted playsInline preload="none" aria-label={helpTitle(id)} data-help-video={id} />;
}

/** A small "Video" button on a tab; the clip opens below it. Nothing at all while the place has no video. */
export function VideoButton({ id }: { id: HelpSlot }) {
  const [open, setOpen] = useState(false);
  const has = useHasVideo(id);
  if (!has.video) return null;
  return (
    <div class="video-button" data-video-button={id}>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="play" /> {open ? t('Video schließen') : helpTitle(id)}
      </button>
      {open && <HelpClip id={id} />}
    </div>
  );
}

/** 9.2.0: the video of a workspace tab, as a small button in the tab bar that opens the clip in a window. */
export function HelpIconButton({ id }: { id: HelpSlot | null }) {
  const [open, setOpen] = useState(false);
  const has = useHasVideo(id ?? 'notizen');
  if (!id || !has.video) return null;
  return (
    <>
      <button class="icon" aria-label={helpTitle(id)} title={helpTitle(id)} onClick={() => setOpen(true)} data-help-icon={id}><Icon name="play" /></button>
      {open && (
        <Dialog label={helpTitle(id)} kind="hilfe-video" onClose={() => setOpen(false)}>
          <h2>{helpTitle(id)}</h2>
          <HelpClip id={id} />
          <div class="row"><button class="primary" data-autofocus onClick={() => setOpen(false)}>{t('Schließen')}</button></div>
        </Dialog>
      )}
    </>
  );
}
