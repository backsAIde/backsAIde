import type { PropertyValue } from '../frontmatter.js';
import { embedKindOf, parseNote, wikiLabel, type Block, type Inline } from './markdown.js';
import { MAX_EMBED_DEPTH, withEmbedBudget, type ExportContext, type ExportImage } from './plaintext.js';
import { XML_HEAD, imageSize, xmlAttr, xmlText } from './xml.js';
import { zipFiles, type ZipEntry } from './zip.js';

/**
 * A note as a Word document (DOCX, Office Open XML WordprocessingML, ECMA-376 5th edition, Part 1), 6.8. Own minimal
 * writer: one document part with own styles (headings, quote, code, list paragraph, hyperlink), numbering for bullet and
 * numbered lists, tables with borders, pictures the person may read as inline drawings, web links as hyperlinks
 * (http, https, mailto only). Everything else of a note becomes text; nothing is run or linked to the server.
 */

const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
/** Largest picture width in the text column (16 cm) in EMU. */
const MAX_EMU_W = 5_760_000;
const EMU_PER_PX = 9525;
const SAFE_URL = /^(https?:\/\/|mailto:)/i;

/** Appends without spreading into a call (a long note has more blocks than a call takes arguments, R68X-9). */
function add(out: string[], items: string[]): void {
  for (const x of items) out.push(x);
}

interface Run {
  b?: boolean;
  i?: boolean;
  s?: boolean;
  mark?: boolean;
  code?: boolean;
}

class Writer {
  readonly rels: { id: string; type: string; target: string; external: boolean }[] = [];
  readonly media: { name: string; bytes: Uint8Array }[] = [];
  private readonly mediaOf = new Map<ExportImage, string>();
  /** Numbered lists each get an own numbering instance (so every list starts at its own number). */
  readonly nums: { id: number; abstract: 0 | 1; start: number }[] = [{ id: 1, abstract: 0, start: 1 }];
  private drawing = 0;

  constructor(readonly ctx: ExportContext) {}

  rel(type: string, target: string, external: boolean): string {
    const id = `rId${this.rels.length + 10}`;
    this.rels.push({ id, type, target, external });
    return id;
  }

  run(text: string, f: Run): string {
    if (text === '') return '';
    // Element order of CT_RPr (ECMA-376 Part 1, 17.3.2.28): rFonts, b, i, strike, highlight, shd.
    const props = [f.code ? '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/>' : '', f.b ? '<w:b/>' : '', f.i ? '<w:i/>' : '', f.s ? '<w:strike/>' : '', f.mark ? '<w:highlight w:val="yellow"/>' : '', f.code ? '<w:shd w:val="clear" w:color="auto" w:fill="F0F0F0"/>' : ''].join('');
    const parts = text.split('\n').map((l) => `<w:t xml:space="preserve">${xmlText(l)}</w:t>`).join('<w:br/>');
    return `<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ''}${parts}</w:r>`;
  }

  picture(img: ExportImage): string {
    let name = this.mediaOf.get(img);
    if (!name) {
      name = `image${this.media.length + 1}.${img.mime === 'image/png' ? 'png' : img.mime === 'image/gif' ? 'gif' : 'jpeg'}`;
      this.media.push({ name, bytes: img.bytes });
      this.mediaOf.set(img, name);
    }
    const id = this.rel(`${REL}/image`, `media/${name}`, false);
    const size = imageSize(img.bytes) ?? { w: 400, h: 300 };
    let cx = Math.max(1, size.w) * EMU_PER_PX;
    let cy = Math.max(1, size.h) * EMU_PER_PX;
    if (cx > MAX_EMU_W) {
      cy = Math.round((cy * MAX_EMU_W) / cx);
      cx = MAX_EMU_W;
    }
    const n = ++this.drawing;
    return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${n}" name="Bild ${n}" descr="${xmlAttr(img.name)}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${n}" name="${xmlAttr(img.name)}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${id}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
  }

  /** Runs of inline content; embedded notes are collected in `after` (a paragraph cannot hold paragraphs). */
  inline(c: Inline[], f: Run, depth: number, after: string[]): string {
    return c.map((x) => {
      switch (x.t) {
        case 'text':
          return this.run(x.s, f);
        case 'br':
          return '<w:r><w:br/></w:r>';
        case 'code':
        case 'math':
          return this.run(x.s, { ...f, code: true });
        case 'strong':
          return this.inline(x.c, { ...f, b: true }, depth, after);
        case 'em':
          return this.inline(x.c, { ...f, i: true }, depth, after);
        case 'del':
          return this.inline(x.c, { ...f, s: true }, depth, after);
        case 'mark':
          return this.inline(x.c, { ...f, mark: true }, depth, after);
        case 'wiki':
          return this.run(wikiLabel(x), f);
        case 'link': {
          const inner = this.inline(x.c, f, depth, after);
          if (!SAFE_URL.test(x.href)) return inner;
          const id = this.rel(`${REL}/hyperlink`, x.href, true);
          return `<w:hyperlink r:id="${id}">${inner.replace(/<w:r>(<w:rPr>)?/g, (_m, pr: string | undefined) => `<w:r><w:rPr><w:rStyle w:val="Hyperlink"/>${pr ? '' : '</w:rPr>'}`)}</w:hyperlink>`;
        }
        case 'image': {
          const img = this.ctx.image?.(x.src) ?? null;
          return img ? this.picture(img) : this.run(x.alt || x.src.split('/').pop() || '', f);
        }
        case 'embed': {
          const kind = embedKindOf(x.target);
          if (kind === 'image') {
            const img = this.ctx.image?.(x.target) ?? null;
            if (img) return this.picture(img);
          }
          if (kind === 'note' && depth < MAX_EMBED_DEPTH) {
            const n = this.ctx.noteText?.(x.target) ?? null;
            if (n) {
              after.push(this.para(this.run(n.name, { b: true }), 'EmbedTitle'));
              add(after, this.blocks(parseNote(n.text).blocks, depth + 1, 0));
              return '';
            }
          }
          return this.run(x.display && !/^\d{1,4}(x\d{1,4})?$/.test(x.display) ? x.display : x.target, f);
        }
      }
      return '';
    }).join('');
  }

  para(runs: string, style?: string, extra = ''): string {
    const pPr = style || extra ? `<w:pPr>${style ? `<w:pStyle w:val="${style}"/>` : ''}${extra}</w:pPr>` : '';
    return `<w:p>${pPr}${runs}</w:p>`;
  }

  /** A paragraph and the embedded notes it named. */
  paraOf(c: Inline[], depth: number, style?: string, extra = '', f: Run = {}): string[] {
    const after: string[] = [];
    const runs = this.inline(c, f, depth, after);
    return [this.para(runs, style, extra), ...after];
  }

  blocks(blocks: Block[], depth: number, level: number, quote = false): string[] {
    const out: string[] = [];
    for (const b of blocks) {
      switch (b.t) {
        case 'heading':
          add(out, this.paraOf(b.c, depth, `Heading${b.level}`));
          break;
        case 'para':
          add(out, this.paraOf(b.c, depth, quote ? 'Quote' : undefined));
          break;
        case 'hr':
          out.push(this.para('', undefined, '<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="999999"/></w:pBdr>'));
          break;
        case 'code':
        case 'math':
          out.push(this.para(this.run(b.text, {}), 'Code'));
          break;
        case 'quote':
          if (b.callout) out.push(this.para(this.inline(b.title.length ? b.title : [{ t: 'text', s: b.callout.charAt(0).toUpperCase() + b.callout.slice(1) }], { b: true }, depth, []), 'Quote'));
          add(out, this.blocks(b.blocks, depth, level, true));
          break;
        case 'table':
          out.push(this.table(b.head, b.rows, depth));
          break;
        case 'list': {
          let num = 1;
          if (b.ordered) {
            num = this.nums.length + 1;
            this.nums.push({ id: num, abstract: 1, start: b.start });
          }
          for (const it of b.items) {
            const box: Inline[] = it.task === null ? [] : [{ t: 'text', s: it.task === ' ' ? '☐ ' : '☒ ' }];
            add(out, this.paraOf([...box, ...it.c], depth, 'ListParagraph', `<w:numPr><w:ilvl w:val="${Math.min(level, 8)}"/><w:numId w:val="${num}"/></w:numPr>`));
            add(out, this.blocks(it.children, depth, level + 1, quote));
          }
          break;
        }
      }
    }
    return out;
  }

  table(head: Inline[][], rows: Inline[][][], depth: number): string {
    const cols = rows.reduce((m, r) => Math.max(m, r.length), Math.max(1, head.length));
    const width = Math.floor(9000 / cols);
    const cell = (c: Inline[] | undefined, bold: boolean): string => `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/></w:tcPr>${this.para(this.inline(c ?? [], bold ? { b: true } : {}, depth + MAX_EMBED_DEPTH, []))}</w:tc>`;
    const row = (r: Inline[][], bold: boolean): string => `<w:tr>${Array.from({ length: cols }, (_, i) => cell(r[i], bold)).join('')}</w:tr>`;
    const border = (side: string): string => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="999999"/>`;
    return `<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/><w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(border).join('')}</w:tblBorders><w:tblLook w:val="04A0" w:firstRow="1" w:lastRow="0" w:firstColumn="0" w:lastColumn="0" w:noHBand="0" w:noVBand="1"/></w:tblPr><w:tblGrid>${Array.from({ length: cols }, () => `<w:gridCol w:w="${width}"/>`).join('')}</w:tblGrid>${row(head, true)}${rows.map((r) => row(r, false)).join('')}</w:tbl><w:p/>`;
  }
}

function propText(v: PropertyValue): string {
  if (Array.isArray(v)) return v.map(propText).join(', ');
  return v === null ? '' : String(v);
}

const STYLES = `${XML_HEAD}<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Calibri" w:cs="Calibri"/><w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="de-DE"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>`
  + '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>'
  + '<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:after="240"/></w:pPr><w:rPr><w:b/><w:sz w:val="48"/><w:szCs w:val="48"/></w:rPr></w:style>'
  + [40, 32, 28, 26, 24, 22].map((sz, i) => `<w:style w:type="paragraph" w:styleId="Heading${i + 1}"><w:name w:val="heading ${i + 1}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="120"/><w:outlineLvl w:val="${i}"/></w:pPr><w:rPr><w:b/><w:sz w:val="${sz}"/><w:szCs w:val="${sz}"/></w:rPr></w:style>`).join('')
  + '<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:pBdr><w:left w:val="single" w:sz="18" w:space="8" w:color="BBBBBB"/></w:pBdr><w:ind w:left="400"/></w:pPr><w:rPr><w:i/><w:color w:val="555555"/></w:rPr></w:style>'
  + '<w:style w:type="paragraph" w:styleId="Code"><w:name w:val="Code"/><w:basedOn w:val="Normal"/><w:pPr><w:shd w:val="clear" w:color="auto" w:fill="F3F3F3"/><w:spacing w:after="120" w:line="240" w:lineRule="auto"/></w:pPr><w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/><w:sz w:val="20"/><w:szCs w:val="20"/></w:rPr></w:style>'
  + '<w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:after="60"/><w:contextualSpacing/></w:pPr></w:style>'
  + '<w:style w:type="paragraph" w:styleId="EmbedTitle"><w:name w:val="Embed Title"/><w:basedOn w:val="Normal"/><w:pPr><w:pBdr><w:top w:val="single" w:sz="4" w:space="4" w:color="BBBBBB"/></w:pBdr><w:spacing w:before="200"/></w:pPr><w:rPr><w:color w:val="555555"/></w:rPr></w:style>'
  + '<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:rPr><w:color w:val="0563C1"/><w:u w:val="single"/></w:rPr></w:style>'
  + '</w:styles>';

function numbering(nums: { id: number; abstract: 0 | 1; start: number }[]): string {
  const bullets = ['•', '◦', '▪'];
  const lvl = (i: number, ordered: boolean): string => `<w:lvl w:ilvl="${i}"><w:start w:val="1"/><w:numFmt w:val="${ordered ? (i % 3 === 1 ? 'lowerLetter' : i % 3 === 2 ? 'lowerRoman' : 'decimal') : 'bullet'}"/><w:lvlText w:val="${ordered ? `%${i + 1}.` : bullets[i % 3]}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${720 + i * 360}" w:hanging="360"/></w:pPr></w:lvl>`;
  const abs = (id: number, ordered: boolean): string => `<w:abstractNum w:abstractNumId="${id}"><w:multiLevelType w:val="hybridMultilevel"/>${Array.from({ length: 9 }, (_, i) => lvl(i, ordered)).join('')}</w:abstractNum>`;
  const num = (n: { id: number; abstract: 0 | 1; start: number }): string => `<w:num w:numId="${n.id}"><w:abstractNumId w:val="${n.abstract}"/>${n.abstract === 1 ? `<w:lvlOverride w:ilvl="0"><w:startOverride w:val="${Math.max(0, Math.min(n.start, 1_000_000))}"/></w:lvlOverride>` : ''}</w:num>`;
  return `${XML_HEAD}<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">${abs(0, false)}${abs(1, true)}${nums.map(num).join('')}</w:numbering>`;
}

export interface DocxOptions {
  /** Title paragraph and document title (the note's name). */
  title: string;
  /** Show the note's properties as a table under the title. */
  properties?: boolean;
  when?: Date;
  deflate?: (data: Uint8Array) => Uint8Array;
}

/** The parts of the DOCX package (for tests and for zipping elsewhere). */
export function docxParts(md: string, ctx: ExportContext, o: DocxOptions): ZipEntry[] {
  const note = parseNote(md);
  const w = new Writer(withEmbedBudget(ctx));
  const body: string[] = [w.para(w.run(o.title, {}), 'Title')];
  const props = Object.entries(note.properties);
  if (o.properties !== false && props.length > 0) {
    body.push(w.table([[{ t: 'text', s: 'Eigenschaft' }], [{ t: 'text', s: 'Wert' }]], props.map(([k, v]) => [[{ t: 'text', s: k }], [{ t: 'text', s: propText(v) }]]), 0));
  }
  add(body, w.blocks(note.blocks, 0, 0));
  const doc = `${XML_HEAD}<w:document ${NS}><w:body>${body.join('')}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1417" w:right="1417" w:bottom="1134" w:left="1417" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  const rels = [
    `<Relationship Id="rId1" Type="${REL}/styles" Target="styles.xml"/>`,
    `<Relationship Id="rId2" Type="${REL}/numbering" Target="numbering.xml"/>`,
    ...w.rels.map((r) => `<Relationship Id="${r.id}" Type="${r.type}" Target="${xmlAttr(r.target)}"${r.external ? ' TargetMode="External"' : ''}/>`),
  ];
  const when = (o.when ?? new Date()).toISOString().replace(/\.\d{3}Z$/, 'Z');
  return [
    { name: '[Content_Types].xml', data: `${XML_HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpeg" ContentType="image/jpeg"/><Default Extension="gif" ContentType="image/gif"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>` },
    { name: '_rels/.rels', data: `${XML_HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="${REL}/extended-properties" Target="docProps/app.xml"/></Relationships>` },
    { name: 'docProps/core.xml', data: `${XML_HEAD}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${xmlText(o.title)}</dc:title><dcterms:created xsi:type="dcterms:W3CDTF">${when}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${when}</dcterms:modified></cp:coreProperties>` },
    { name: 'docProps/app.xml', data: `${XML_HEAD}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>backsAIde</Application></Properties>` },
    { name: 'word/document.xml', data: doc },
    { name: 'word/styles.xml', data: STYLES },
    { name: 'word/numbering.xml', data: numbering(w.nums) },
    { name: 'word/_rels/document.xml.rels', data: `${XML_HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels.join('')}</Relationships>` },
    ...w.media.map((m) => ({ name: `word/media/${m.name}`, data: m.bytes })),
  ];
}

/** A note as a DOCX file. */
export function noteToDocx(md: string, ctx: ExportContext, o: DocxOptions): Uint8Array {
  return zipFiles(docxParts(md, ctx, o), { ...(o.deflate ? { deflate: o.deflate } : {}), ...(o.when ? { when: o.when } : {}) });
}

/** Image links of a note (for fetching the pictures before the export runs): `![](src)` sources and `![[name]]` targets. */
export function imageRefs(md: string): string[] {
  const out = new Set<string>();
  const walk = (c: Inline[]): void => {
    for (const x of c) {
      if (x.t === 'image') out.add(x.src);
      else if (x.t === 'embed' && embedKindOf(x.target) === 'image') out.add(x.target);
      else if ('c' in x) walk(x.c);
    }
  };
  const blocks = (bs: Block[]): void => {
    for (const b of bs) {
      if (b.t === 'heading' || b.t === 'para') walk(b.c);
      else if (b.t === 'quote') {
        walk(b.title);
        blocks(b.blocks);
      } else if (b.t === 'list') for (const it of b.items) {
        walk(it.c);
        blocks(it.children);
      } else if (b.t === 'table') for (const r of [b.head, ...b.rows]) for (const c of r) walk(c);
    }
  };
  blocks(parseNote(md).blocks);
  return [...out];
}
