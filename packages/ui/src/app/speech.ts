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
  s = s.replace(/^[ \t]*(?:\|[ \t]*)?:?-{3,}:?[ \t]*(?:\|[ \t]*:?-{3,}:?[ \t]*)*\|?[ \t]*$/gm, '');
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

/** A voice on the device for the language (German first), or null: online voices never. */
export function pickVoice<V extends VoiceLike>(voices: readonly V[], lang = 'de'): V | null {
  const local = voices.filter((v) => v.localService);
  const same = local.filter((v) => v.lang.toLowerCase().replace('_', '-').startsWith(lang.toLowerCase()));
  const rank = (v: V): number => (/natural|neural/i.test(v.name) ? 0 : 2) + (v.default ? 0 : 1);
  return [...same].sort((a, b) => rank(a) - rank(b))[0] ?? null;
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
      const r = await nativeCall('speak', { text: text.slice(0, 100_000), lang: 'de' }).catch(() => ({ status: 503 }));
      if (r.status === 404) return this.say(t('Auf diesem Handy ist keine Vorlesestimme für Deutsch ohne Internet installiert (Einstellungen, Sprachausgabe).'));
      if (typeof r.status === 'number' && r.status >= 400) return this.say(t('Vorlesen geht auf diesem Handy gerade nicht.'));
      // Review 7.1 (finding 3): stopped while the phone's speech engine was starting.
      if (run !== this.run) return void nativeCall('stopSpeak').catch(() => undefined);
      this.speaking = true;
      return;
    }
    const synth = typeof speechSynthesis === 'undefined' ? null : speechSynthesis;
    if (!synth) return this.say(t('Dieser Browser kann nicht vorlesen.'));
    const voice = pickVoice(await voicesOf(synth));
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
