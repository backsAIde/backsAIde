import { createHash } from 'node:crypto';
import { hostname } from 'node:os';
import { lstat, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { convertExport, formatReport, ImportError, readZip, type ImportResult, type SourceFile } from '@backsaide/importer';

/**
 * `import-vault <folder or .zip> [--dry-run] [--dates] [--report <file>]`
 * Converts notes of another program (Obsidian, Logseq, Joplin incl. JEX, TextBundle, Evernote ENEX, Notion, Google Keep, Roam, Simplenote, Standard Notes, HTML, plain Markdown) and writes them through the
 * normal server interface, so encryption and the second factor apply as always. The source is only read, never changed.
 * Env: BACKSAIDE_URL, BACKSAIDE_TOKEN; BACKSAIDE_CODE (6-digit code, needed once per computer when two-factor is on).
 */

const MAX_FILES = 200_000;
const MAX_TOTAL = 4 * 1024 * 1024 * 1024;

async function readFolder(root: string): Promise<SourceFile[]> {
  const out: SourceFile[] = [];
  let total = 0;
  const walk = async (dir: string, rel: string): Promise<void> => {
    for (const entry of await readdir(dir)) {
      const full = join(dir, entry);
      const st = await lstat(full);
      const path = rel === '' ? entry : `${rel}/${entry}`;
      if (st.isSymbolicLink()) throw new ImportError(`Verknüpfung gefunden (${path}); Quellordner mit Verknüpfungen werden nicht gelesen.`);
      if (st.isDirectory()) await walk(full, path);
      else if (st.isFile()) {
        if (out.length >= MAX_FILES) throw new ImportError('Zu viele Dateien im Quellordner.');
        total += st.size;
        if (total > MAX_TOTAL) throw new ImportError('Quellordner ist zu groß (über 4 GB).');
        out.push({ path, data: await readFile(full), mtime: st.mtimeMs });
      }
    }
  };
  await walk(root, '');
  return out;
}

async function readSource(source: string): Promise<SourceFile[]> {
  const st = await lstat(source);
  if (st.isDirectory()) return readFolder(source);
  if (/\.(zip|textpack|bear2bk)$/i.test(source)) {
    const files = readZip(new Uint8Array(await readFile(source)));
    if (files.some((f) => /(^|\/)Application Data\/database\.sqlite$/i.test(f.path))) throw new ImportError('Diese Bear-Sicherung enthält eine SQLite-Datenbank, die noch nicht gelesen werden kann. Bitte in Bear die Notizen als Markdown oder TextBundle exportieren.');
    return files;
  }
  if (/\.(md|markdown|txt|html|htm|enex|jex|json)$/i.test(source)) return [{ path: source.split(/[\\/]/).pop() ?? source, data: new Uint8Array(await readFile(source)), mtime: st.mtimeMs }];
  throw new ImportError('Quelle muss ein Ordner oder eine Datei sein: .zip, .enex, .jex, .json, .html, .md, .txt, .textpack, .bear2bk.');
}

export class Api {
  constructor(
    private readonly base: string,
    private readonly headers: Record<string, string>,
  ) {}
  call(method: string, path: string, body?: Uint8Array | string, extra: Record<string, string> = {}): Promise<Response> {
    return fetch(this.base + path, { method, headers: { ...this.headers, ...extra }, ...(body === undefined ? {} : { body: typeof body === 'string' ? body : new Uint8Array(body) }) });
  }
}

export interface WriteSummary {
  written: number;
  same: number;
  renamed: string[];
  failed: string[];
  attachmentsSent: number;
  attachmentsKnown: number;
}

export const emptySummary = (): WriteSummary => ({ written: 0, same: 0, renamed: [], failed: [], attachmentsSent: 0, attachmentsKnown: 0 });

/**
 * Writes the converted result to the server. Attachments first: if one fails, no note is written (links would point nowhere).
 * Existing notes (also those in the trash) are never overwritten: a different one makes the import use "Name (Import).md".
 * `sum` is filled as it goes, so a stop in the middle still tells what is already on the server.
 */
/** Where converted notes and attachments go: the running server over HTTP (command line) or the server itself (web page). */
export interface Sink {
  fileHashes(): Promise<Set<string>>;
  /** `folder`: the deepest folder holding every note that uses the attachment (its home, review 6.2 IND-8). */
  putFile(hash: string, data: Uint8Array, name: string, folder: string): Promise<void>;
  trashPaths(): Promise<Set<string>>;
  /** 'exists' = a note with this path is there already; anything else that fails throws. */
  putNote(path: string, content: string): Promise<'ok' | 'exists'>;
  readNote(path: string): Promise<string | null>;
}

const totpHint = (body: string): string => (body.includes('totp_required') ? ', Code aus der Authenticator-App nötig: BACKSAIDE_CODE setzen' : '');

/** The caller's personal vault, which the command-line import writes into (REST v3; v2 only reads since 6.4). */
export async function personalVault(api: Api): Promise<string> {
  const r = await api.call('GET', '/v3/vaults');
  if (!r.ok) throw new ImportError(`Server verweigert die Tresorliste (HTTP ${r.status}${totpHint(await r.text())}).`);
  const own = ((await r.json()) as { vaults: { id: string; kind: string }[] }).vaults.find((v) => v.kind === 'personal');
  if (!own) throw new ImportError('Kein eigener Tresor auf dem Server gefunden.');
  return own.id;
}

export function httpSink(api: Api): Sink {
  let vault: Promise<string> | null = null;
  const v3 = async (rest: string): Promise<string> => `/v3/vaults/${await (vault ??= personalVault(api))}${rest}`;
  return {
    async fileHashes() {
      const list = await api.call('GET', await v3('/files'));
      if (!list.ok) throw new ImportError(`Server verweigert die Dateiliste (HTTP ${list.status}${totpHint(await list.text())}).`);
      return new Set(((await list.json()) as { files: { hash: string }[] }).files.map((x) => x.hash));
    },
    async putFile(hash, data, name, folder) {
      // The home folder goes along, as in the web import (review 6.3, R63-3).
      const put = await api.call('PUT', await v3(`/files/${hash}${folder ? `?folder=${encodeURIComponent(folder)}` : ''}`), data, { 'x-file-name': encodeURIComponent(name), 'content-type': 'application/octet-stream' });
      if (!put.ok) throw new ImportError(`Anhang ${name} abgelehnt (HTTP ${put.status}). Es wurde keine Notiz geschrieben.`);
    },
    async trashPaths() {
      const bin = await api.call('GET', await v3('/trash'));
      if (!bin.ok) throw new ImportError(`Server verweigert den Papierkorb (HTTP ${bin.status}).`);
      return new Set(((await bin.json()) as { trash: { path: string }[] }).trash.map((n) => n.path));
    },
    async putNote(path, content) {
      // A new note only (base null, no merge): an existing one answers 409 and is never replaced.
      const put = await api.call('PUT', await v3('/notes'), JSON.stringify({ path, content, baseRev: null, merge: false }), { 'content-type': 'application/json' });
      if (put.ok) return 'ok';
      if (put.status === 409) return 'exists';
      throw new Error(`HTTP ${put.status}`);
    },
    async readNote(path) {
      const cur = await api.call('GET', await v3(`/note?path=${encodeURIComponent(path)}`));
      return cur.ok ? ((await cur.json()) as { content: string }).content : null;
    },
  };
}

/**
 * Writes the converted result. Attachments first: if one fails, no note is written (links would point nowhere).
 * Existing notes (also those in the trash) are never overwritten: a different one makes the import use "Name (Import).md".
 * `sum` is filled as it goes, so a stop in the middle still tells what is already on the server.
 */
/** The deepest folder that holds all these notes ('' for none or the top of the vault). */
export function homeFolder(paths: string[]): string {
  if (paths.length === 0) return '';
  const folders = paths.map((p) => p.split('/').slice(0, -1));
  const first = folders[0] ?? [];
  let n = 0;
  while (n < first.length && folders.every((f) => f[n] === first[n])) n++;
  return first.slice(0, n).join('/');
}

export async function writeToServer(r: ImportResult, target: Api | Sink, sum: WriteSummary = emptySummary()): Promise<WriteSummary> {
  const sink = target instanceof Api ? httpSink(target) : target;
  const have = await sink.fileHashes();
  for (const a of r.attachments) {
    if (have.has(a.hash)) {
      sum.attachmentsKnown++;
      continue;
    }
    await sink.putFile(a.hash, a.data, a.name, homeFolder(r.notes.filter((n) => n.content.includes(`bsa:${a.hash}`)).map((n) => n.path)));
    have.add(a.hash);
    sum.attachmentsSent++;
  }
  const trash = await sink.trashPaths();
  const placed = new Map<string, string>();
  for (const n of r.notes) {
    try {
      let path = n.path;
      for (let attempt = 0; attempt < 6; attempt++) {
        if (!trash.has(path)) {
          const res = await sink.putNote(path, n.content);
          if (res === 'ok') {
            placed.set(n.path, path);
            if (path === n.path) sum.written++;
            else sum.renamed.push(`${n.path} -> ${path}`);
            break;
          }
          if ((await sink.readNote(path)) === n.content) {
            placed.set(n.path, path);
            sum.same++;
            break;
          }
        }
        if (attempt === 5) {
          sum.failed.push(`${n.path} (schon vorhanden und anders)`);
          break;
        }
        path = n.path.replace(/(.md)?$/, ` (Import${attempt > 0 ? ` ${attempt + 1}` : ''})$1`);
      }
    } catch (e) {
      sum.failed.push(`${n.path} (${e instanceof Error ? e.message : String(e)})`);
    }
  }
  // Read everything back: what is on the server has to equal what was converted.
  for (const n of r.notes) {
    const at = placed.get(n.path);
    if (at === undefined) continue;
    if ((await sink.readNote(at)) !== n.content) sum.failed.push(`${n.path} (Gegenprobe fehlgeschlagen)`);
  }
  return sum;
}

export async function importVault(argv: string[], env: NodeJS.ProcessEnv, log: (s: string) => void = console.log): Promise<number> {
  const flags = new Set(argv.filter((a) => a.startsWith('--')));
  const ri = argv.indexOf('--report');
  const reportFile = ri >= 0 ? argv[ri + 1] : undefined;
  const source = argv.find((a, i) => !a.startsWith('--') && argv[i - 1] !== '--report');
  if (!source) {
    log('Benutzung: import-vault <Ordner oder .zip> [--dry-run] [--dates] [--report <Datei>]\nOhne --dry-run: BACKSAIDE_URL und BACKSAIDE_TOKEN setzen (bei Zwei-Faktor einmal auch BACKSAIDE_CODE).');
    return 2;
  }
  let result: ImportResult;
  try {
    result = convertExport(await readSource(source), { dates: flags.has('--dates') });
  } catch (e) {
    log(e instanceof ImportError ? `Abbruch: ${e.message}` : `Quelle nicht lesbar: ${e instanceof Error ? e.message : String(e)}`);
    return 1;
  }
  const text = formatReport(result);
  log(text);
  if (reportFile) await writeFile(reportFile, `${text}\n`, 'utf8');
  if (flags.has('--dry-run')) {
    log('\nTrockenlauf: nichts wurde geschrieben.');
    return 0;
  }
  const url = env.BACKSAIDE_URL;
  const token = env.BACKSAIDE_TOKEN;
  if (!url || !token) {
    log('\nBACKSAIDE_URL und BACKSAIDE_TOKEN fehlen. Nichts wurde geschrieben.');
    return 2;
  }
  const device = env.BACKSAIDE_DEVICE ?? createHash('sha256').update(`import-vault:${hostname()}`).digest('hex').slice(0, 32);
  const api = new Api(url.replace(/\/$/, ''), { authorization: `Bearer ${token}`, 'x-device': device, 'x-device-label': 'Import-Programm' });
  const s = emptySummary();
  try {
    if (env.BACKSAIDE_CODE) {
      const v = await api.call('POST', '/v2/mfa/verify', JSON.stringify({ code: env.BACKSAIDE_CODE }), { 'content-type': 'application/json' });
      if (!v.ok && v.status !== 404) throw new ImportError(`Zwei-Faktor-Code abgelehnt (HTTP ${v.status}).`);
    }
    await writeToServer(result, api, s);
  } catch (e) {
    log(`Abbruch: ${e instanceof Error ? e.message : String(e)}`);
    log(`Stand auf dem Server: ${s.written} Notizen geschrieben, ${s.same} schon gleich vorhanden, ${s.renamed.length} unter neuem Namen, Anhänge neu ${s.attachmentsSent}.`);
    return 1;
  }
  log(`\nGeschrieben: ${s.written} Notizen, ${s.same} schon gleich vorhanden, ${s.renamed.length} unter neuem Namen (Import), Anhänge neu ${s.attachmentsSent}, schon da ${s.attachmentsKnown}.`);
  if (s.renamed.length > 0) log(`Unter neuem Namen:\n  ${s.renamed.join('\n  ')}`);
  if (s.failed.length > 0) {
    log(`FEHLER bei ${s.failed.length} Notizen:\n  ${s.failed.join('\n  ')}`);
    return 1;
  }
  log('Gegenprobe: alle Notizen auf dem Server stimmen mit der Umwandlung überein.');
  return 0;
}
