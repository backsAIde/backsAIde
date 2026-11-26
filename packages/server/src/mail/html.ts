import sanitizeHtml from 'sanitize-html';

/**
 * 8.1.0: the HTML of a mail is foreign content. It is cleaned here (no scripts, forms, frames, event attributes, no
 * links other than http, https and mailto) and then shown by the page in a sandboxed frame whose own Content Security
 * Policy blocks everything but inline styles and embedded pictures (the page's own policy allows no other frame and no
 * pictures from elsewhere, so the frame is an srcdoc document). Pictures from the internet only after a click (they
 * tell the sender that and when the mail was opened): then the mail opens as its own sandboxed page in a new tab.
 */

const TAGS = [...sanitizeHtml.defaults.allowedTags, 'img', 'h1', 'h2', 'font', 'center', 'span', 'div', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th', 'caption', 'col', 'colgroup', 'u', 's', 'small', 'big', 'sup', 'sub'];
const LOOKS = ['style', 'align', 'valign', 'width', 'height', 'bgcolor', 'color', 'dir', 'border', 'cellpadding', 'cellspacing', 'face', 'size'];

export function cleanMailHtml(html: string, inline: ReadonlyMap<string, string>): { html: string; remoteImages: boolean } {
  let remoteImages = false;
  const out = sanitizeHtml(html, {
    allowedTags: TAGS,
    allowedAttributes: { '*': LOOKS, a: ['href', 'title', 'target', 'rel', ...LOOKS], img: ['src', 'alt', 'title', ...LOOKS], td: ['colspan', 'rowspan', ...LOOKS], th: ['colspan', 'rowspan', ...LOOKS] },
    allowedSchemes: ['http', 'https', 'mailto'],
    allowedSchemesByTag: { img: ['http', 'https', 'data', 'cid'] },
    allowProtocolRelative: false,
    disallowedTagsMode: 'discard',
    transformTags: {
      a: (tag, attribs) => ({ tagName: 'a', attribs: { ...attribs, target: '_blank', rel: 'noopener noreferrer' } }),
      img: (tag, attribs) => {
        const src = attribs.src ?? '';
        if (src.startsWith('cid:')) {
          const data = inline.get(src.slice(4));
          return { tagName: 'img', attribs: { ...attribs, src: data ?? '' } };
        }
        if (/^https?:/i.test(src)) remoteImages = true;
        else if (!src.startsWith('data:image/')) return { tagName: 'img', attribs: { ...attribs, src: '' } };
        return { tagName: 'img', attribs };
      },
    },
  });
  return { html: out, remoteImages };
}

/**
 * The mail as a document: in the page's sandboxed srcdoc frame, or (with pictures from the internet, after the
 * person's click) as its own page in a new tab with the headers below (sandbox: no scripts, no origin).
 */
export function mailDocument(html: string, frame = false): string {
  const csp = frame ? '<meta http-equiv="Content-Security-Policy" content="default-src &#39;none&#39;; style-src &#39;unsafe-inline&#39;; img-src data:">' : '';
  return `<!doctype html><html><head><meta charset="utf-8">${csp}<meta name="referrer" content="no-referrer"><base target="_blank"><style>body{font:15px/1.45 system-ui,sans-serif;margin:10px;color:#1d1d1f;background:#fff;overflow-wrap:anywhere}img{max-width:100%;height:auto}table{max-width:100%}</style></head><body>${html}</body></html>`;
}

export function mailDocumentHeaders(images: boolean): Record<string, string> {
  const img = images ? 'data: https: http:' : 'data:';
  return {
    'content-type': 'text/html; charset=utf-8',
    'content-security-policy': `sandbox allow-popups allow-popups-to-escape-sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src ${img}; font-src data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`,
    'referrer-policy': 'no-referrer',
    'x-content-type-options': 'nosniff',
    'cache-control': 'no-store',
  };
}
