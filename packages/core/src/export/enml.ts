import { parseNote, wikiLabel, type Block, type Inline } from './markdown.js';
import { xmlAttr, xmlText } from './xml.js';

/**
 * A note as ENML (Evernote's note markup, dev.evernote.com/doc/articles/enml.php and xml.evernote.com/pub/enml2.dtd),
 * 6.8, for the ENEX export. Only elements of enml2.dtd are written (p, h1–h6, ul, ol, li, blockquote, pre, code, table,
 * thead, tbody, tr, th, td, hr, b, i, s, a, br, span, en-todo, en-media) and only the attributes the DTD allows; no
 * id, no class, no event attribute; links only http(s) and mailto. Links to other notes stay text (`[[Name]]` shows its
 * label): Evernote links notes by their server id, which an export cannot know.
 */

export interface EnmlContext {
  /** An attachment the note embeds (`bsa:HASH`, a file name): its MD5 hash and type in the export, or null. */
  resource(src: string): { md5: string; mime: string } | null;
}

const SAFE_URL = /^(https?:\/\/|mailto:)/i;

function inline(c: Inline[], ctx: EnmlContext): string {
  return c.map((x) => {
    switch (x.t) {
      case 'text':
        return xmlText(x.s);
      case 'br':
        return '<br/>';
      case 'code':
        return `<code>${xmlText(x.s)}</code>`;
      case 'math':
        return `<code>${xmlText(x.s)}</code>`;
      case 'strong':
        return `<b>${inline(x.c, ctx)}</b>`;
      case 'em':
        return `<i>${inline(x.c, ctx)}</i>`;
      case 'del':
        return `<s>${inline(x.c, ctx)}</s>`;
      case 'mark':
        return `<span style="background-color: #ffef9e;">${inline(x.c, ctx)}</span>`;
      case 'link':
        return SAFE_URL.test(x.href) ? `<a href="${xmlAttr(x.href)}">${inline(x.c, ctx)}</a>` : inline(x.c, ctx);
      case 'wiki':
        return xmlText(wikiLabel(x));
      case 'image':
      case 'embed': {
        const src = x.t === 'image' ? x.src : x.target;
        const r = ctx.resource(src);
        if (r) return `<en-media type="${xmlAttr(r.mime)}" hash="${r.md5}"/>`;
        return xmlText(x.t === 'image' ? x.alt || src : x.display && !/^\d{1,4}(x\d{1,4})?$/.test(x.display) ? x.display : x.target);
      }
    }
    return '';
  }).join('');
}

function blocks(bs: Block[], ctx: EnmlContext): string {
  return bs.map((b) => {
    switch (b.t) {
      case 'heading':
        return `<h${b.level}>${inline(b.c, ctx)}</h${b.level}>`;
      case 'para':
        return `<p>${inline(b.c, ctx)}</p>`;
      case 'hr':
        return '<hr/>';
      case 'code':
      case 'math':
        return `<pre>${xmlText(b.text)}</pre>`;
      case 'quote':
        return `<blockquote>${b.callout ? `<p><b>${b.title.length ? inline(b.title, ctx) : xmlText(b.callout)}</b></p>` : ''}${blocks(b.blocks, ctx)}</blockquote>`;
      case 'table':
      {
        const head = `<tr>${b.head.map((c) => `<th>${inline(c, ctx)}</th>`).join('')}</tr>`;
        // XHTML needs at least one row in a tbody (R68X-7): a table of only a header row has it in its tbody.
        if (b.rows.length === 0) return `<table><tbody>${head}</tbody></table>`;
        return `<table><thead>${head}</thead><tbody>${b.rows.map((r) => `<tr>${r.map((c) => `<td>${inline(c, ctx)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
      }
      case 'list': {
        const tag = b.ordered ? 'ol' : 'ul';
        const items = b.items.map((it) => `<li>${it.task !== null ? `<en-todo checked="${it.task === ' ' ? 'false' : 'true'}"/>` : ''}${inline(it.c, ctx)}${blocks(it.children, ctx)}</li>`).join('');
        return `<${tag}>${items}</${tag}>`;
      }
    }
    return '';
  }).join('');
}

export const ENML_HEAD = '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE en-note SYSTEM "http://xml.evernote.com/pub/enml2.dtd">\n';

/** The ENML document of a note (with XML declaration and doctype). Properties are not shown (tags go into ENEX). */
export function noteToEnml(md: string, ctx: EnmlContext): string {
  const body = blocks(parseNote(md).blocks, ctx);
  return `${ENML_HEAD}<en-note>${body || '<div><br/></div>'}</en-note>`;
}

/** Image and file references of a note (for collecting the resources of the ENEX). */
export function mediaRefs(md: string): string[] {
  const out: string[] = [];
  const walk = (c: Inline[]): void => {
    for (const x of c) {
      if (x.t === 'image') out.push(x.src);
      else if (x.t === 'embed') out.push(x.target);
      else if ('c' in x) walk(x.c);
    }
  };
  const visit = (bs: Block[]): void => {
    for (const b of bs) {
      if (b.t === 'heading' || b.t === 'para') walk(b.c);
      else if (b.t === 'quote') {
        walk(b.title);
        visit(b.blocks);
      } else if (b.t === 'list') for (const it of b.items) {
        walk(it.c);
        visit(it.children);
      } else if (b.t === 'table') for (const r of [b.head, ...b.rows]) for (const c of r) walk(c);
    }
  };
  visit(parseNote(md).blocks);
  return out;
}

