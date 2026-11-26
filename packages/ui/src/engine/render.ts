import type { SyntaxNode } from '@lezer/common';
import { embedKind, markdownParser, splitWiki } from './syntax.js';
import { t } from '../i18n.js';

/**
 * Reading view: Markdown to HTML from the lezer syntax tree. Safety rests on three rules, each covered by the XSS tests:
 * every piece of text is escaped, only tags written here are produced (raw HTML in a note is shown as text, except a
 * few attribute-free formatting tags), and the only URLs are http(s)/mailto links, attachments of this server by
 * hash and vault files found by name. No `style`, no event attribute, no `javascript:` or `data:` ever reaches the page.
 */

export interface RenderContext {
  /** Vault path a link target points to, or null (missing or hidden: the same answer). */
  resolve(target: string): string | null;
  /** URL of an attachment of this server by its hash (`bsa:HASH`). */
  fileUrl(hash: string): string;
  /** An attachment by file name (`![[Foto.png]]`), or null. */
  fileByName(name: string): string | null;
  /** Text of a note for an embed, or null. */
  noteText(path: string): string | null;
  /**
   * Results of a `query` code block (6.4), computed by the page with the reader's notes (or by the server for a
   * regex), or undefined when the view has no search (embeds in embeds).
   */
  query?(q: string): QueryView;
  /**
   * 6.7: Bases, Dataview and Tasks blocks and embedded `.base` files become placeholders that the work area turns into
   * live views (computed on the server with the reader's rights). `self` is the note being shown (`this` of a base).
   */
  bases?: boolean;
  self?: string;
}

/** What a `query` block shows: hits with highlighted lines, an error text, or "loading" while the server answers. */
export type QueryView =
  | { hits: { path: string; snippets: { line: number; text: string; ranges: [number, number][] }[] }[]; total: number }
  | { error: string }
  | { pending: true }
  | { ask: true };

/** Text with highlighted ranges as escaped HTML (`<mark>` only). */
export function markHtml(text: string, ranges: readonly (readonly [number, number])[]): string {
  let out = '';
  let at = 0;
  for (const [a, b] of [...ranges].sort((x, y) => x[0] - y[0])) {
    if (a < at || b <= a || a > text.length) continue;
    out += `${escapeHtml(text.slice(at, a))}<mark>${escapeHtml(text.slice(a, Math.min(b, text.length)))}</mark>`;
    at = Math.min(b, text.length);
  }
  return out + escapeHtml(text.slice(at));
}

/** The rendered `query` block: a list of the matching notes (links by vault path) with their matching lines. */
export function queryHtml(source: string, view: QueryView): string {
  const head = `<div class="query-embed" data-query="${escapeHtml(source)}"><div class="query-head">${escapeHtml(t('Suche:'))} <code>${escapeHtml(source)}</code></div>`;
  if ('pending' in view) return `${head}<p class="muted">${escapeHtml(t('Suche läuft …'))}</p></div>`;
  // A regular expression runs on the server with the reader's rights: only after a click (review 6.4c, F2).
  if ('ask' in view) return `${head}<p class="muted">${escapeHtml(t('Diese Suche mit regulärem Ausdruck läuft auf dem Server mit deinen Rechten.'))} <button type="button" class="query-run" data-run-query="${escapeHtml(source)}">${escapeHtml(t('Ausführen'))}</button></p></div>`;
  if ('error' in view) return `${head}<p class="warn">${escapeHtml(view.error)}</p></div>`;
  const items = view.hits.map((h) => {
    const name = h.path.slice(h.path.lastIndexOf('/') + 1).replace(/\.md$/i, '');
    const lines = h.snippets.map((s) => `<li class="query-line">${markHtml(s.text, s.ranges)}</li>`).join('');
    return `<li><a class="internal" href="#" data-link="${escapeHtml(`/${h.path}`)}">${escapeHtml(name)}</a>${lines ? `<ul>${lines}</ul>` : ''}</li>`;
  });
  const more = view.total > view.hits.length ? `<p class="muted">${escapeHtml(t('… und {n} weitere', { n: view.total - view.hits.length }))}</p>` : '';
  return `${head}<p class="muted">${escapeHtml(view.total === 1 ? t('1 Treffer') : t('{n} Treffer', { n: view.total }))}</p><ul class="query-hits">${items.join('')}</ul>${more}</div>`;
}

export const escapeHtml = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const SAFE_URL = /^(https?:\/\/|mailto:)/i;
const BSA = /^bsa:([0-9a-f]{64})$/;
const ALLOWED_TAGS = /^<(\/?)(b|i|u|s|em|strong|sub|sup|kbd|mark|small|br)\s*\/?>$/i;
const ENTITY = /^&(#\d{1,7}|#x[0-9a-f]{1,6}|[a-z][a-z0-9]{1,31});$/i;
const MAX_EMBED_DEPTH = 2;

/** Front matter is shown by the properties view, never as text. */
export function bodyStart(src: string): number {
  const m = /^---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(\r?\n|$)/.exec(src);
  return m ? m[0].length : 0;
}

export function renderMarkdown(src: string, ctx: RenderContext, depth = 0): string {
  const start = bodyStart(src);
  const text = src.slice(start);
  const lineOffset = src.slice(0, start).split('\n').length - 1;
  const r = new Renderer(text, ctx, depth, lineOffset);
  return r.block(markdownParser.parse(text).topNode);
}

class Renderer {
  constructor(
    private readonly src: string,
    private readonly ctx: RenderContext,
    private readonly depth: number,
    private readonly lineOffset: number,
  ) {}

  private text(from: number, to: number): string {
    return this.src.slice(from, to);
  }

  private line(pos: number): number {
    let n = this.lineOffset;
    for (let i = 0; i < pos; i++) if (this.src.charCodeAt(i) === 10) n++;
    return n;
  }

  private children(node: SyntaxNode): SyntaxNode[] {
    const out: SyntaxNode[] = [];
    for (let c = node.firstChild; c; c = c.nextSibling) out.push(c);
    return out;
  }

  /** Block containers: only children count, the text between them is markup. */
  block(node: SyntaxNode): string {
    return this.children(node).map((c) => this.node(c)).join('');
  }

  /** Inline containers: text between child nodes is content. `skip` are mark nodes that are not shown. */
  inline(node: SyntaxNode, from = node.from, to = node.to): string {
    let out = '';
    let at = from;
    for (const c of this.children(node)) {
      if (c.to <= from || c.from >= to) continue;
      if (c.from > at) out += this.plain(this.text(at, c.from));
      out += this.node(c);
      at = c.to;
    }
    if (at < to) out += this.plain(this.text(at, to));
    return out;
  }

  private plain(s: string): string {
    return escapeHtml(s).replace(/\n/g, '<br>');
  }

  private node(n: SyntaxNode): string {
    const name = n.name;
    switch (name) {
      case 'Paragraph':
        return `<p>${this.inline(n).trim()}</p>`;
      case 'ATXHeading1': case 'ATXHeading2': case 'ATXHeading3': case 'ATXHeading4': case 'ATXHeading5': case 'ATXHeading6':
      case 'SetextHeading1': case 'SetextHeading2': {
        const level = Number(name.slice(-1));
        return `<h${level} data-line="${this.line(n.from)}">${this.inline(n).trim()}</h${level}>`;
      }
      case 'HeaderMark': case 'EmphasisMark': case 'CodeMark': case 'StrikethroughMark': case 'HighlightMark': case 'QuoteMark':
      case 'ListMark': case 'LinkMark': case 'CodeInfo': case 'ObsidianComment': case 'TableDelimiter': case 'WikiMark': case 'LinkTitle':
      case 'LinkLabel':
        return '';
      case 'HTMLBlock':
        return `<p>${this.plain(this.text(n.from, n.to))}</p>`;
      case 'Emphasis':
        return `<em>${this.inline(n)}</em>`;
      case 'StrongEmphasis':
        return `<strong>${this.inline(n)}</strong>`;
      case 'Strikethrough':
        return `<del>${this.inline(n)}</del>`;
      case 'Highlight':
        return `<mark>${this.inline(n)}</mark>`;
      case 'InlineCode': {
        const marks = this.children(n).filter((c) => c.name === 'CodeMark');
        const a = marks[0]?.to ?? n.from;
        const b = marks[1]?.from ?? n.to;
        return `<code>${escapeHtml(this.text(a, b))}</code>`;
      }
      case 'FencedCode': case 'CodeBlock': {
        const info = n.getChild('CodeInfo');
        const body = n.getChild('CodeText');
        const lang = info ? this.text(info.from, info.to).trim().replace(/[^A-Za-z0-9_+-]/g, '').slice(0, 30) : '';
        // Embedded search results (6.4); only at the top level, so an embed cannot multiply searches.
        if (lang === 'query' && this.ctx.query && this.depth === 0) {
          const source = body ? this.text(body.from, body.to).trim() : '';
          return queryHtml(source, this.ctx.query(source));
        }
        // Bases, Dataview and Tasks (6.7): only at the top level, like `query` blocks.
        // 6.8: `ansicht` blocks (the own format, JSON) run like `base` blocks (Obsidian's YAML, read for compatibility).
        if ((lang === 'base' || lang === 'ansicht' || lang === 'dataview' || lang === 'tasks') && this.ctx.bases && this.depth === 0) {
          const source = body ? this.text(body.from, body.to) : '';
          return basePlaceholder({ kind: lang === 'ansicht' ? 'base' : lang, src: source, self: this.ctx.self ?? '' });
        }
        // Mermaid (6.5): drawn later by engine/rich.ts (strict mode, own SVG clean-up); the source stays as fallback.
        if (lang === 'mermaid') {
          const source = body ? this.text(body.from, body.to) : '';
          return `<div class="mermaid-block" data-mermaid="${escapeHtml(source)}"><pre data-lang="mermaid"><code>${escapeHtml(source)}</code></pre></div>`;
        }
        return `<pre${lang ? ` data-lang="${lang}"` : ''}><code>${body ? escapeHtml(this.text(body.from, body.to)) : ''}</code></pre>`;
      }
      case 'MathInline': case 'MathBlock': {
        // Math (6.5): KaTeX draws it later (engine/rich.ts); until then and without it, the TeX source as text.
        const block = n.name === 'MathBlock';
        const tex = this.text(n.from + (block ? 2 : 1), n.to - (block ? 2 : 1));
        const tag = block ? 'div' : 'span';
        return `<${tag} class="math ${block ? 'math-block' : 'math-inline'}" data-tex="${escapeHtml(tex)}">${escapeHtml(block ? `$$${tex}$$` : `$${tex}$`)}</${tag}>`;
      }
      case 'Blockquote':
        return this.quote(n);
      case 'BulletList':
        return `<ul>${this.block(n)}</ul>`;
      case 'OrderedList': {
        const first = n.getChild('ListItem')?.getChild('ListMark');
        const startNo = first ? parseInt(this.text(first.from, first.to), 10) : 1;
        return `<ol${Number.isFinite(startNo) && startNo !== 1 ? ` start="${startNo}"` : ''}>${this.block(n)}</ol>`;
      }
      case 'ListItem': {
        const task = n.getChild('Task');
        if (task) {
          const marker = task.getChild('TaskMarker');
          const done = marker ? /\[[xX]\]/.test(this.text(marker.from, marker.to)) : false;
          const rest = this.children(n).filter((c) => c.name !== 'ListMark' && c.name !== 'Task').map((c) => this.node(c)).join('');
          return `<li class="task${done ? ' done' : ''}" data-line="${this.line(n.from)}"><input type="checkbox" disabled${done ? ' checked' : ''}> ${this.inline(task, marker ? marker.to : task.from).trim()}${rest}</li>`;
        }
        return `<li>${this.children(n).filter((c) => c.name !== 'ListMark').map((c) => (c.name === 'Paragraph' ? this.inline(c).trim() : this.node(c))).join('')}</li>`;
      }
      case 'HorizontalRule':
        return '<hr>';
      case 'HardBreak':
        return '<br>';
      case 'Escape':
        return escapeHtml(this.text(n.from + 1, n.to));
      case 'Entity': {
        const e = this.text(n.from, n.to);
        return ENTITY.test(e) ? e : escapeHtml(e);
      }
      case 'HTMLTag': case 'Comment': case 'ProcessingInstruction': {
        const t = this.text(n.from, n.to);
        const m = ALLOWED_TAGS.exec(t);
        return m ? `<${m[1] ?? ''}${(m[2] ?? '').toLowerCase()}>` : escapeHtml(t);
      }
      case 'Link':
        return this.link(n);
      case 'Image':
        return this.image(n);
      case 'Autolink': case 'URL': {
        const raw = this.text(n.from, n.to).replace(/^<|>$/g, '');
        return SAFE_URL.test(raw) ? `<a href="${escapeHtml(raw)}" target="_blank" rel="noopener noreferrer">${escapeHtml(raw)}</a>` : escapeHtml(raw);
      }
      case 'WikiLink':
        return this.wiki(n);
      case 'Embed':
        return this.embed(n);
      case 'Tag': {
        const tag = this.text(n.from + 1, n.to);
        return `<a class="tag" href="#" data-tag="${escapeHtml(tag)}">#${escapeHtml(tag)}</a>`;
      }
      case 'Table':
        return this.table(n);
      default:
        // Unknown inline nodes keep their text, unknown blocks their children; nothing is ever passed through raw.
        return n.firstChild ? this.inline(n) : this.plain(this.text(n.from, n.to));
    }
  }

  private quote(n: SyntaxNode): string {
    const first = n.getChild('Paragraph');
    const head = first ? this.text(first.from, first.to) : '';
    const m = /^\[!([A-Za-z][\w-]{0,30})\]([+-]?)[ \t]*([^\n]*)/.exec(head);
    if (!m || !first) return `<blockquote>${this.block(n)}</blockquote>`;
    const type = (m[1] ?? 'note').toLowerCase();
    const title = (m[3] ?? '').trim();
    const titleEnd = first.from + (m[0]?.length ?? 0);
    const restOfFirst = this.inline(first, Math.min(first.to, titleEnd + 1)).trim();
    const others = this.children(n).filter((c) => c.from > first.from).map((c) => this.node(c)).join('');
    const label = title ? escapeHtml(title) : escapeHtml(type.charAt(0).toUpperCase() + type.slice(1));
    return `<div class="callout" data-callout="${escapeHtml(type)}"><div class="callout-title">${label}</div><div class="callout-body">${restOfFirst ? `<p>${restOfFirst}</p>` : ''}${others}</div></div>`;
  }

  private link(n: SyntaxNode): string {
    const url = n.getChild('URL');
    const marks = this.children(n).filter((c) => c.name === 'LinkMark');
    const labelFrom = marks[0]?.to ?? n.from;
    const labelTo = marks[1]?.from ?? n.to;
    const label = this.inline(n, labelFrom, labelTo);
    const raw = url ? this.text(url.from, url.to).replace(/^<|>$/g, '') : '';
    const bsa = BSA.exec(raw);
    if (bsa) return `<a class="att" href="${escapeHtml(this.ctx.fileUrl(bsa[1] ?? ''))}" download>${label}</a>`;
    if (SAFE_URL.test(raw)) return `<a href="${escapeHtml(raw)}" target="_blank" rel="noopener noreferrer">${label}</a>`;
    // A relative Markdown link to a note works like a wiki link.
    if (raw && !/^[a-z][a-z0-9+.-]*:/i.test(raw)) {
      let target = raw;
      try {
        target = decodeURIComponent(raw);
      } catch {
        /* keep as written */
      }
      const to = this.ctx.resolve(splitWiki(target).target);
      return `<a class="internal${to ? '' : ' unresolved'}" href="#" data-link="${escapeHtml(target)}">${label}</a>`;
    }
    return label;
  }

  private image(n: SyntaxNode): string {
    const url = n.getChild('URL');
    const marks = this.children(n).filter((c) => c.name === 'LinkMark');
    const alt = this.text(marks[0]?.to ?? n.from, marks[1]?.from ?? n.from);
    const raw = url ? this.text(url.from, url.to).replace(/^<|>$/g, '') : '';
    const bsa = BSA.exec(raw);
    if (bsa) return `<img class="att" src="${escapeHtml(this.ctx.fileUrl(bsa[1] ?? ''))}" alt="${escapeHtml(alt)}" loading="lazy">`;
    // Pictures from other servers are not loaded (privacy, and the page only loads from its own server).
    return SAFE_URL.test(raw) ? `<a href="${escapeHtml(raw)}" target="_blank" rel="noopener noreferrer">${escapeHtml(alt || raw)}</a>` : escapeHtml(alt);
  }

  private wikiParts(n: SyntaxNode): { target: string; subpath: string; display: string | null; raw: string } {
    const t = n.getChild('WikiTarget');
    const raw = t ? this.text(t.from, t.to) : '';
    return { ...splitWiki(raw), raw };
  }

  private wiki(n: SyntaxNode): string {
    const w = this.wikiParts(n);
    const to = w.target === '' ? 'self' : this.ctx.resolve(w.target);
    const shown = w.display ?? (w.target === '' ? w.subpath.replace(/^#\^?/, '') : `${w.target}${w.subpath ? ` > ${w.subpath.replace(/^#\^?/, '').replace(/#/g, ' > ')}` : ''}`);
    return `<a class="internal${to ? '' : ' unresolved'}" href="#" data-link="${escapeHtml(w.raw.split('|')[0] ?? '')}">${escapeHtml(shown)}</a>`;
  }

  private embed(n: SyntaxNode): string {
    const w = this.wikiParts(n);
    // An embedded Pinnwand (6.8): `![[Name.pinnwand]]`, shown read-only by the work area.
    if (/\.pinnwand$/i.test(w.target)) {
      const path = this.ctx.resolve(w.target);
      if (!path) return `<a class="internal unresolved" href="#" data-link="${escapeHtml(w.target)}">${escapeHtml(w.target)}</a>`;
      if (!this.ctx.bases || this.depth > 0) return `<a class="internal" href="#" data-link="${escapeHtml(w.target)}">${escapeHtml(w.target)}</a>`;
      return basePlaceholder({ kind: 'pinnwand', path });
    }
    // An embedded view (6.7; 6.8 the own `.ansicht`): `![[Name.ansicht]]`, `![[Name.ansicht#View]]`, also `.base`.
    if (/\.(ansicht|base)$/i.test(w.target)) {
      const path = this.ctx.resolve(w.target);
      if (!path) return `<a class="internal unresolved" href="#" data-link="${escapeHtml(w.target)}">${escapeHtml(w.target)}</a>`;
      if (!this.ctx.bases || this.depth > 0) return `<a class="internal" href="#" data-link="${escapeHtml(w.target)}">${escapeHtml(w.target)}</a>`;
      return basePlaceholder({ kind: 'base', path, view: w.subpath.replace(/^#/, ''), self: this.ctx.self ?? '' });
    }
    const kind = embedKind(w.target);
    const size = w.display && /^\d{1,4}(x\d{1,4})?$/.test(w.display) ? w.display.split('x') : null;
    if (kind === 'note') {
      const path = this.ctx.resolve(w.target);
      const text = path ? this.ctx.noteText(path) : null;
      if (!path || text === null) return `<a class="internal unresolved" href="#" data-link="${escapeHtml(w.target)}">${escapeHtml(w.target)}</a>`;
      if (this.depth >= MAX_EMBED_DEPTH) return `<a class="internal" href="#" data-link="${escapeHtml(w.target)}">${escapeHtml(w.target)}</a>`;
      return `<div class="embed" data-link="${escapeHtml(w.target)}"><div class="embed-title">${escapeHtml(w.target)}</div>${renderMarkdown(text, this.ctx, this.depth + 1)}</div>`;
    }
    const url = this.ctx.fileByName(w.target);
    if (!url) return `<span class="unresolved">${escapeHtml(w.target)}</span>`;
    const u = escapeHtml(url);
    const dims = size ? ` width="${size[0]}"${size[1] ? ` height="${size[1]}"` : ''}` : '';
    if (kind === 'image') return `<img class="att" src="${u}" alt="${escapeHtml(w.display && !size ? w.display : w.target)}"${dims} loading="lazy">`;
    if (kind === 'audio') return `<audio controls preload="none" src="${u}"></audio>`;
    if (kind === 'video') return `<video controls preload="none" src="${u}"${dims}></video>`;
    // PDF (6.5): pdf.js draws the page later (engine/rich.ts), no iframe (the page allows no frames).
    if (kind === 'pdf') {
      const page = /[#&]page=(\d{1,5})/.exec(w.subpath)?.[1] ?? '1';
      return `<div class="pdf-embed" data-pdf="${u}" data-page="${escapeHtml(page)}" data-name="${escapeHtml(w.target)}"><a class="att" href="#" data-pdf-open="${u}" data-name="${escapeHtml(w.target)}">${escapeHtml(w.target)}</a></div>`;
    }
    return `<a class="att" href="${u}" target="_blank" rel="noopener noreferrer">${escapeHtml(w.target)}</a>`;
  }

  private table(n: SyntaxNode): string {
    const rows = this.children(n).filter((c) => c.name === 'TableHeader' || c.name === 'TableRow');
    const cells = (r: SyntaxNode, tag: 'th' | 'td'): string => this.children(r).filter((c) => c.name === 'TableCell').map((c) => `<${tag}>${this.inline(c).trim()}</${tag}>`).join('');
    const head = rows.find((r) => r.name === 'TableHeader');
    const body = rows.filter((r) => r.name === 'TableRow');
    return `<div class="table-wrap"><table>${head ? `<thead><tr>${cells(head, 'th')}</tr></thead>` : ''}<tbody>${body.map((r) => `<tr>${cells(r, 'td')}</tr>`).join('')}</tbody></table></div>`;
  }
}

/** A placeholder for a live view of 6.7; every value is escaped, nothing but data attributes. */
function basePlaceholder(data: Record<string, string>): string {
  const attrs = Object.entries(data).map(([k, v]) => `data-${k}="${escapeHtml(v)}"`).join(' ');
  return `<div class="base-embed" ${attrs}><p class="muted">${data.kind === 'tasks' ? 'Aufgaben' : data.kind === 'dataview' ? 'Dataview' : data.kind === 'pinnwand' ? 'Pinnwand' : 'Base'} …</p></div>`;
}
