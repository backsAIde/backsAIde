import { inApp, nativeCall } from '../native.js';
import { t } from '../i18n.js';

/**
 * 7.1: reading a note aloud. Only with voices on the device: in the browser `speechSynthesis` with a voice whose
 * `localService` is true (online voices would send the text to Google or Microsoft), in the Android app the system's
 * text-to-speech with a voice that needs no network. Nothing goes to the backsAIde server or anyone else.
 *
 * Speech input needs no code of its own: the device's dictation (Windows voice typing, Gboard, Wispr Flow) types or
 * pastes into the editor like a keyboard. Speech recognition of the browser is not used: Chrome sends the audio to Google.
 */

/** The note as plain sentences: no properties, marks, link syntax, addresses or code. */
export function speakableText(md: string): string {
  // Review 7.1 (finding 1): bounded input, line patterns with [ \t] instead of \s (which runs across lines), classes
  // that exclude the opening character, and plain searches for paired marks: no pattern backtracks more than linearly
  // on a crafted note (thousands of empty lines, "[[[[", "<<<<", "<!--" without its end).
  let s = md.slice(0, MAX_SOURCE).replace(/\r\n?/g, '\n');
  s = s.split('\n').map((l) => l.trimEnd()).join('\n').replace(/\n{3,}/g, '\n\n');
  s = s.replace(/^---\n[\s\S]*?\n---(\n|$)/, '');
  s = s.replace(/^(```|~~~)[^\n]*\n[\s\S]*?(?:\n\1[^\n]*(?:\n|(?![\s\S]))|(?![\s\S]))/gm, 'Codeblock.\n');
  s = between(between(s, '<!--', '-->', ''), '%%', '%%', '');
  s = s.replace(/<[^<>\n]+>/g, '');
  s = s.replace(/!\[\[[^[\]\n]*\]\]/g, '').replace(/!\[[^[\]\n]*\]\([^()\n]*\)/g, '');
  s = s.replace(/\[\[([^[\]|\n]*)\|([^[\]\n]*)\]\]/g, '$2');
  s = s.replace(/\[\[([^[\]#\n]*)(#[^[\]\n]*)?\]\]/g, (_m, a: string, h: string | undefined) => (a ? a.replace(/\.md$/i, '') : (h ?? '').replace(/^#\^?/, '')));
  s = s.replace(/\[([^[\]\n]+)\]\([^()\n]*\)/g, '$1');
  s = s.replace(/\bhttps?:\/\/[^\s)>\]]+/g, 'Link');
  s = s.replace(/\[\^[^[\]\n]*\]:?/g, '');
  s = s.replace(/^>[ \t]*\[![^\]\n]*\][+-]?[ \t]*/gm, '');
  s = s.replace(/^[ \t]{0,3}>[ \t]?/gm, '');
  s = s.replace(/^[ \t]{0,3}#{1,6}[ \t]+([^\n]*)$/gm, (_m, h: string) => `${trimEnd(h, ' \t#')}.`);
  s = s.replace(/^[ \t]*[-*+][ \t]+\[[ xX/-]\][ \t]+/gm, '');
  s = s.replace(/^[ \t]*(?:[-*+]|\d+[.)])[ \t]+/gm, '');
  s = s.replace(/^[ \t]*(?:\|[ \t]*)?:?-{3,}:?[ \t]*(?:\|[ \t]*:?-{3,}:?[ \t]*)*(?:\|[ \t]*)?$/gm, ''); // 9.1.1: unambiguous tail (ReDoS)
  s = s.replace(/^[ \t]*\|(.*)\|[ \t]*$/gm, (_m, row: string) => `${row.split('|').map((c) => c.trim()).filter(Boolean).join(', ')}.`);
  s = s.replace(/^[ \t]*([-*_])([ \t]*\1){2,}[ \t]*$/gm, '');
  s = s.replace(/`([^`\n]*)`/g, '$1');
  s = s.replace(/(\*\*|__|~~|==)(.+?)\1/g, '$2').replace(/\*([^\s*](?:[^*\n]*[^\s*])?)\*/g, '$1').replace(/(^|[^\p{L}\p{N}_])_([^\s_](?:[^_\n]*[^\s_])?)_(?![\p{L}\p{N}_])/gu, '$1$2');
  s = s.replace(/(^|\s)#([\p{L}\p{N}_/-]+)/gu, '$1$2');
  s = between(s, '$$', '$$', 'Formel.').replace(/\$[^$\n]+\$/g, 'Formel');
  s = s.replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').replace(/\.{2,}(?!\.)/g, '.').replace(/\n{3,}/g, '\n\n');
  return s.trim();
}

/** Longest note text that is read (some hours of speech). */
const MAX_SOURCE = 200_000;

/** Replaces every `open … close` pair (searching, not a pattern); an open mark without its close stays. */
function between(s: string, open: string, close: string, by: string): string {
  let out = '';
  let i = 0;
  for (;;) {
    const a = s.indexOf(open, i);
    if (a < 0) break;
    const b = s.indexOf(close, a + open.length);
    if (b < 0) break;
    out += s.slice(i, a) + by;
    i = b + close.length;
  }
  return out + s.slice(i);
}

function trimEnd(s: string, chars: string): string {
  let e = s.length;
  while (e > 0 && chars.includes(s[e - 1] as string)) e--;
  return s.slice(0, e);
}

/** Pieces of at most `max` characters, cut after a paragraph, a sentence or at least a word. */
export function speechChunks(text: string, max = 1200): string[] {
  const out: string[] = [];
  for (const para of text.split(/\n{2,}/)) {
    let rest = para.replace(/\n/g, ' ').trim();
    while (rest.length > max) {
      const part = rest.slice(0, max);
      let cut = part.search(/[.!?;:](?=\s)[^.!?;:]*$/) + 1;
      if (cut <= 0) cut = part.lastIndexOf(' ');
      if (cut <= 0) cut = max;
      out.push(rest.slice(0, cut).trim());
      rest = rest.slice(cut).trim();
    }
    if (rest) out.push(rest);
  }
  return out;
}

export interface VoiceLike {
  name: string;
  lang: string;
  localService: boolean;
  default: boolean;
}

/** A voice on the device for the language (German first), or null: online voices never. 9.1.8: the chosen one first. */
export function pickVoice<V extends VoiceLike>(voices: readonly V[], lang = 'de', chosen = '', online = false): V | null {
  // 9.1.9: online voices only when the person allowed them; then they come first (they sound far better).
  const local = voices.filter((v) => v.localService || online);
  const same = local.filter((v) => v.lang.toLowerCase().replace('_', '-').startsWith(lang.toLowerCase()));
  const mine = chosen ? same.find((v) => v.name === chosen) : undefined;
  if (mine) return mine;
  const rank = (v: V): number => (v.localService ? 4 : 0) + (/natural|neural/i.test(v.name) ? 0 : 2) + (v.default ? 0 : 1);
  return [...same].sort((a, b) => rank(a) - rank(b))[0] ?? null;
}

/**
 * 9.1.8 (owner, 12.12.: "the voice is terrible"): the reading voice the person chose on this device, by name ("" =
 * automatic). A device setting like the theme; a voice name is nothing personal, so it may stay in the browser.
 */
const VOICE_KEY = 'bsa.vorlesestimme';
/** A voice name we accept: the same check as Speaker.voiceNameOk in the app ("Thorsten (medium)"), no markup. */
const VOICE_NAME = /^[\w#.\- ()]{1,100}$/;
export function chosenVoice(): string {
  try {
    const v = localStorage.getItem(VOICE_KEY) ?? '';
    return VOICE_NAME.test(v) ? v : '';
  } catch {
    return '';
  }
}
export function chooseVoice(name: string): void {
  try {
    if (name && VOICE_NAME.test(name)) localStorage.setItem(VOICE_KEY, name);
    else localStorage.removeItem(VOICE_KEY);
  } catch {
    /* private mode: the choice lasts this visit only */
  }
}

/**
 * 9.1.9 (owner, 12.12.: "the installed voices are all the same and bad", then "ja" to online voices with a switch,
 * off by default): may the device's online voices read? Then the text goes to the voice's maker (e.g. Google).
 */
const ONLINE_KEY = 'bsa.onlinestimmen';
export function onlineVoices(): boolean {
  try {
    return localStorage.getItem(ONLINE_KEY) === '1';
  } catch {
    return false;
  }
}
export function allowOnlineVoices(on: boolean): void {
  try {
    if (on) localStorage.setItem(ONLINE_KEY, '1');
    else localStorage.removeItem(ONLINE_KEY);
  } catch {
    /* private mode: off */
  }
}

export interface VoiceChoice {
  id: string;
  label: string;
}

/** 9.1.8: the German voices on this device for the choice in the settings; 9.1.9: online ones only when allowed. */
export async function deviceVoices(): Promise<VoiceChoice[]> {
  const online = onlineVoices();
  if (inApp()) {
    const r = await nativeCall('voices', { lang: 'de', online }).catch(() => ({}) as Record<string, unknown>);
    const list = Array.isArray(r.voices) ? (r.voices as { name?: unknown; country?: unknown; quality?: unknown; online?: unknown }[]) : [];
    return list
      .filter((v): v is { name: string; country: unknown; quality: unknown; online: unknown } => typeof v.name === 'string' && VOICE_NAME.test(v.name))
      .map((v, i) => ({ id: v.name, label: voiceLabel(i, v.country, v.quality, v.name, v.online === true) }));
  }
  if (typeof speechSynthesis === 'undefined') return [];
  const all = await voicesOf(speechSynthesis);
  return all
    .filter((v) => (v.localService || online) && v.lang.toLowerCase().startsWith('de'))
    .map((v) => ({ id: v.name, label: v.localService ? v.name : `${v.name} · ${t('online')}` }));
}

/** "Stimme 2 · Deutschland · sehr gut (de-de-x-deb-local)": Android voice names say nothing about how they sound. */
function voiceLabel(i: number, country: unknown, quality: unknown, name: string, online = false): string {
  const land = country === 'DE' ? t('Deutschland') : country === 'AT' ? t('Österreich') : country === 'CH' ? t('Schweiz') : typeof country === 'string' && country ? country : '';
  const q = online ? t('online') : typeof quality === 'number' ? (quality >= 400 ? t('sehr gut') : quality >= 300 ? t('gut') : t('einfach')) : '';
  return `${t('Stimme {n}', { n: i + 1 })}${land ? ` · ${land}` : ''}${q ? ` · ${q}` : ''} (${name})`;
}

type Say = (text: string) => void;

/** Reads text aloud; one reading at a time, a new one replaces the old. */
export class Reader {
  private run = 0;
  speaking = false;
  constructor(private readonly say: Say) {}

  async read(markdown: string): Promise<void> {
    const text = speakableText(markdown);
    if (!text) return this.say(t('Hier steht nichts zum Vorlesen.'));
    this.stop();
    const run = ++this.run;
    if (inApp()) {
      const voice = chosenVoice();
      const r = await nativeCall('speak', { text: text.slice(0, 100_000), lang: 'de', online: onlineVoices(), ...(voice ? { voice } : {}) }).catch(() => ({ status: 503 }));
      if (r.status === 404) return this.say(t('Auf diesem Handy ist keine Vorlesestimme für Deutsch ohne Internet installiert (Einstellungen, Sprachausgabe).'));
      if (typeof r.status === 'number' && r.status >= 400) return this.say(t('Vorlesen geht auf diesem Handy gerade nicht.'));
      // Review 7.1 (finding 3): stopped while the phone's speech engine was starting.
      if (run !== this.run) return void nativeCall('stopSpeak').catch(() => undefined);
      this.speaking = true;
      return;
    }
    const synth = typeof speechSynthesis === 'undefined' ? null : speechSynthesis;
    if (!synth) return this.say(t('Dieser Browser kann nicht vorlesen.'));
    const voice = pickVoice(await voicesOf(synth), 'de', chosenVoice(), onlineVoices());
    if (!voice) return this.say(t('Auf diesem Gerät ist keine deutsche Vorlesestimme installiert. Online-Stimmen nutzt backsAIde nicht, damit der Text das Gerät nicht verlässt.'));
    if (run !== this.run) return;
    this.speaking = true;
    const parts = speechChunks(text);
    parts.forEach((p, i) => {
      const u = new SpeechSynthesisUtterance(p);
      u.voice = voice;
      u.lang = voice.lang;
      if (i === parts.length - 1) u.onend = () => { if (run === this.run) this.speaking = false; };
      synth.speak(u);
    });
  }

  stop(): void {
    this.run++;
    this.speaking = false;
    if (inApp()) void nativeCall('stopSpeak').catch(() => undefined);
    else if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel();
  }
}

/** The voices; Chrome fills the list only after a moment (`voiceschanged`). */
function voicesOf(synth: SpeechSynthesis): Promise<SpeechSynthesisVoice[]> {
  const now = synth.getVoices();
  if (now.length) return Promise.resolve(now);
  return new Promise((resolve) => {
    const done = (): void => {
      synth.removeEventListener('voiceschanged', done);
      clearTimeout(timer);
      resolve(synth.getVoices());
    };
    const timer = setTimeout(done, 1500);
    synth.addEventListener('voiceschanged', done);
  });
}
