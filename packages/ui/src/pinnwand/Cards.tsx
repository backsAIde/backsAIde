import { Component } from 'preact';
import { useEffect, useMemo, useRef } from 'preact/hooks';
import { isPinnwandPath, noteName } from '@backsaide/core';
import type { Engine } from '../workspace/engine-loader.js';
import { renderContext } from '../workspace/NoteView.js';
import type { Workspace } from '../workspace/state.js';
import { LazyBaseView as BaseView } from '../bases/lazy.js';
import { t } from '../i18n.js';
import { colorValue } from './geometry.js';
import type { Card, Side } from './model.js';

/**
 * Cards of the Pinnwand (6.8). What a file card shows is resolved only among what the person may read: notes in the
 * work area (it holds readable notes only) and attachments in its list. A file that is missing and a file the person
 * may not see give the same neutral placeholder, and nothing is fetched for either.
 */

export interface CardHost {
  ws: Workspace;
  /** The board's own path (links in text cards resolve from it). */
  path: string;
  files: { hash: string; name: string }[];
  engine: Engine | null;
  openLink(path: string, newTab: boolean): void;
  say(s: string): void;
}

export type Resolved =
  | { kind: 'note'; path: string }
  | { kind: 'view'; path: string }
  | { kind: 'board'; path: string }
  | { kind: 'image' | 'audio' | 'video' | 'pdf' | 'file'; url: string; name: string }
  | null;

const IMAGE = /\.(png|jpe?g|gif|webp|svg|bmp|avif)$/i;
const AUDIO = /\.(mp3|wav|m4a|ogg|oga|flac|webm|3gp)$/i;
const VIDEO = /\.(mp4|webm|ogv|mov|mkv)$/i;

/** What the file of a card is, for this person (null: missing or not visible, the same answer). */
export function resolveFile(h: Pick<CardHost, 'ws' | 'files'>, file: string): Resolved {
  if (file === '') return null;
  if (h.ws.notes.has(file)) {
    if (/\.(ansicht|base)$/i.test(file)) return { kind: 'view', path: file };
    if (isPinnwandPath(file)) return { kind: 'board', path: file };
    return { kind: 'note', path: file };
  }
  const base = file.split('/').pop()?.toLowerCase() ?? '';
  const f = h.files.find((x) => x.name.toLowerCase() === base);
  if (!f) return null;
  const url = h.ws.source.fileUrl(f.hash);
  const kind = IMAGE.test(base) ? 'image' : /\.pdf$/i.test(base) ? 'pdf' : VIDEO.test(base) && !/\.webm$/i.test(base) ? 'video' : AUDIO.test(base) ? 'audio' : /\.webm$/i.test(base) ? 'video' : 'file';
  return { kind, url, name: f.name };
}

/** Rendered Markdown of a text or note card (the reading view's renderer: everything escaped, own tags only). */
function Markdown({ host, text }: { host: CardHost; text: string }) {
  const el = useRef<HTMLDivElement>(null);
  const html = useMemo(() => (host.engine ? host.engine.renderMarkdown(text, { ...renderContext(host.ws, host.path, host.files), bases: false }) : ''), [host.engine, text, host.ws.changeVersion, host.files]);
  useEffect(() => {
    if (host.engine && el.current) host.engine.hydrate(el.current);
  }, [html]);
  const click = (e: MouseEvent): void => {
    const link = (e.target as HTMLElement).closest<HTMLElement>('[data-link]');
    if (!link) return;
    e.preventDefault();
    const to = host.ws.view.resolve(link.dataset.link ?? '', host.path);
    if (to) host.openLink(to, e.ctrlKey || e.metaKey);
  };
  return <div class="pw-md markdown-rendered" ref={el} onClick={click} dangerouslySetInnerHTML={{ __html: html }} />;
}

export function Missing({ file }: { file: string }) {
  return <div class="pw-missing" data-missing="1">{t('Datei nicht gefunden: {f}', { f: file })}</div>;
}

/** The content of a file card. */
export function FileContent({ host, card }: { host: CardHost; card: Card }) {
  const r = resolveFile(host, card.datei);
  if (!r) return <Missing file={card.datei} />;
  const title = (name: string, path?: string) => (
    <div class="pw-file-title">
      {path ? <a href="#" data-open={path} onClick={(e) => { e.preventDefault(); host.openLink(path, e.ctrlKey || e.metaKey); }}>{name}</a> : name}
    </div>
  );
  if (r.kind === 'note') {
    const text = host.ws.notes.get(r.path)?.content ?? '';
    return <>{title(noteName(r.path), r.path)}<Markdown host={host} text={text} /></>;
  }
  if (r.kind === 'view') return <>{title(noteName(r.path), r.path)}<BaseView ws={host.ws} path={r.path} self={r.path} say={host.say} /></>;
  if (r.kind === 'board') return <>{title(noteName(r.path), r.path)}<p class="muted tiny">{t('Pinnwand')}</p></>;
  if (r.kind === 'image') return <img class="pw-media" src={r.url} alt={r.name} loading="lazy" draggable={false} />;
  if (r.kind === 'audio') return <>{title(r.name)}<audio controls preload="none" src={r.url} /></>;
  if (r.kind === 'video') return <video class="pw-media" controls preload="none" src={r.url} />;
  if (r.kind === 'pdf') return <>{title(r.name)}<div class="pdf-embed" data-pdf={r.url} data-page="1" data-name={r.name}><a class="att" href={r.url} target="_blank" rel="noopener noreferrer">{r.name}</a></div></>;
  return <>{title(r.name)}<a class="att" href={r.url} target="_blank" rel="noopener noreferrer">{t('Herunterladen')}</a></>;
}

/** Only http(s) addresses are links; anything else is shown as text. */
export function safeUrl(u: string): string | null {
  try {
    const p = new URL(u);
    return p.protocol === 'https:' || p.protocol === 'http:' ? p.href : null;
  } catch {
    return null;
  }
}

/**
 * A web page card: a link card, never a frame (the page's CSP has `frame-src 'none'`, kept on purpose: no foreign page
 * runs inside the app, nothing is fetched from it, not even a preview).
 */
export function LinkContent({ card }: { card: Card }) {
  const url = safeUrl(card.url);
  let host = '';
  try {
    host = url ? new URL(url).host : '';
  } catch {
    host = '';
  }
  return (
    <div class="pw-link">
      <div class="pw-link-host">{host || t('Webseite')}</div>
      {url ? <a href={url} target="_blank" rel="noopener noreferrer nofollow" referrerpolicy="no-referrer">{card.url}</a> : <span class="muted">{card.url}</span>}
    </div>
  );
}

export interface CardViewProps {
  card: Card;
  host: CardHost;
  selected: boolean;
  editing: boolean;
  canWrite: boolean;
  /** Changes when notes or attachments change (file cards show them). */
  dataVersion: number;
  onEditText?(id: string, text: string): void;
  onEditDone?(): void;
}

const SIDES: Side[] = ['oben', 'rechts', 'unten', 'links'];

/** One card; redrawn only when its own data changes (500 cards stay smooth). */
export class CardView extends Component<CardViewProps> {
  override shouldComponentUpdate(next: CardViewProps): boolean {
    const p = this.props;
    return next.card !== p.card || next.selected !== p.selected || next.editing !== p.editing || next.canWrite !== p.canWrite || (next.card.art === 'datei' || next.card.art === 'text' ? next.dataVersion !== p.dataVersion : false) || next.host.engine !== p.host.engine;
  }

  override render() {
    const { card, host, selected, editing, canWrite } = this.props;
    const col = colorValue(card.farbe);
    const style = { left: `${card.x}px`, top: `${card.y}px`, width: `${card.w}px`, height: `${card.h}px`, ...(col ? { '--pw-color': col } : {}) };
    const cls = `pw-card pw-${card.art}${selected ? ' selected' : ''}${col ? ' colored' : ''}`;
    if (card.art === 'gruppe') {
      const bg = card.hintergrund ? resolveFile(host, card.hintergrund) : null;
      const fit = card.hintergrundStil === 'kacheln' ? 'repeat' : card.hintergrundStil === 'seitenverhaeltnis' ? 'ratio' : 'cover';
      return (
        <div class={cls} data-id={card.id} style={style}>
          {bg && bg.kind === 'image' && <div class={`pw-bg pw-bg-${fit}`} style={{ backgroundImage: `url("${bg.url.replace(/["\\]/g, '')}")` }} />}
          <div class="pw-group-label" data-label="1">{card.titel || t('Gruppe')}</div>
          {canWrite && selected && <div class="pw-resize" data-resize="1" />}
        </div>
      );
    }
    let body;
    if (card.art === 'text') {
      body = editing
        ? <TextEditor text={card.text} onChange={(v) => this.props.onEditText?.(card.id, v)} onDone={() => this.props.onEditDone?.()} />
        : <Markdown host={host} text={card.text} />;
    } else if (card.art === 'datei') body = <FileContent host={host} card={card} />;
    else if (card.art === 'link') body = <LinkContent card={card} />;
    else body = <p class="muted">{t('Unbekannte Karte')}</p>;
    return (
      <div class={cls} data-id={card.id} style={style}>
        <div class="pw-body">{body}</div>
        {canWrite && SIDES.map((s) => <div key={s} class={`pw-handle pw-handle-${s}`} data-side={s} title={t('Verbinden')} />)}
        {canWrite && selected && <div class="pw-resize" data-resize="1" />}
      </div>
    );
  }
}

/** Editing a text card: a plain text area; every change goes to the live document after a short pause. */
function TextEditor({ text, onChange, onDone }: { text: string; onChange(v: string): void; onDone(): void }) {
  const area = useRef<HTMLTextAreaElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const last = useRef(text);
  useEffect(() => {
    area.current?.focus();
    return () => {
      window.clearTimeout(timer.current);
      if (area.current && area.current.value !== last.current) onChange(area.current.value);
    };
  }, []);
  const flush = (): void => {
    window.clearTimeout(timer.current);
    // Gone already (the blur of an editor being removed): nothing to read, never an empty text.
    if (!area.current) return;
    const v = area.current.value;
    if (v !== last.current) {
      last.current = v;
      onChange(v);
    }
  };
  return (
    <textarea
      ref={area}
      class="pw-textarea"
      aria-label={t('Text der Karte')}
      defaultValue={text}
      onInput={() => {
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(flush, 300);
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape') {
          flush();
          onDone();
        }
      }}
      onBlur={() => {
        flush();
        onDone();
      }}
      onPointerDown={(e) => e.stopPropagation()}
    />
  );
}
