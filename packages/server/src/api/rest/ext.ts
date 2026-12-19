import { ExtError } from '../../ext/rights.js';
import { MAX_IMAGE_BYTES } from '../../ext/term/files.js';
import type { Call, Route } from './router.js';
import { requestContext } from '../../reqctx.js';
import type { FingerProof } from '../../finger.js';
import { HttpError, cookie, json, readBytes, readObject } from './util.js';
import { wakeInfo } from '../../wake.js';
import { OCR_MAX_TEXT, OCR_NOTICE_VERSION, OCR_PER_HOUR, cleanTasks, localDay, ocrNote, type OcrTask } from '../../ext/term/texterkennung.js';
import { cleanFolder } from '../../app/vaults.js';
import { FileError } from '../../vault/files.js';

/**
 * REST of the extension system (6.9). Owners of a vault switch extensions on and off there (and the restricted mode),
 * the admin releases high-privilege rights and sets the terminal rules, everybody keeps their own secrets and
 * settings, and the page part of a running extension calls through `/rpc`. Changing routes are browser-only where a
 * person decides something (confirmations, releases, secrets); Claude keys never get here except for the read-only
 * catalogue of extension commands through MCP (see api/mcp).
 */

const VAULT = '([0-9a-f]{16})';
const EXT = '([a-z][a-z0-9-]{1,39})';
const rx = (s: string): RegExp => new RegExp(`^/v3/vaults/${VAULT}${s}$`);
/** An image upload that takes longer than this is cut (review 7.2, finding 6). */
const UPLOAD_TIMEOUT_MS = 60_000;

const STATUS: Record<ExtError['code'], number> = {
  not_found: 404,
  not_enabled: 404,
  denied: 403,
  admin_approval_required: 403,
  bad_request: 400,
  limit: 422,
  busy: 429,
  unavailable: 503,
  conflict: 409,
};

/** Runs a route body and turns extension errors into HTTP answers (messages only from our own code). */
async function guarded(fn: () => Promise<void> | void): Promise<void> {
  try {
    await fn();
  } catch (e) {
    if (e instanceof ExtError) throw new HttpError(STATUS[e.code], e.code, e.message !== e.code ? { message: e.message.slice(0, 200) } : {});
    throw e;
  }
}

function vaultOf(c: Call): string {
  const id = c.params[0] ?? '';
  if (!c.service.vaults.sees(c.principal, id)) throw new HttpError(404, 'not_found');
  return id;
}

const sidOf = (c: Call): string | null => (c.auth.kind === 'browser' ? (cookie(c.req, 'bsa_session') ?? null) : null);

export function extRoutes(): Route[] {
  return [
    // The catalogue for the admin page (with the terminal availability and the refused manifests).
    {
      method: 'GET', path: '/v3/admin/extensions', admin: true, noClaude: true,
      run: (c) => json(c.res, 200, { ...c.service.ext.listFor(c.principal, null), admin: c.service.ext.store.admin, refused: c.service.ext.catalog.refused }),
    },
    {
      method: 'PUT', path: '/v3/admin/extensions/settings', admin: true, noClaude: true, browserOnly: true,
      run: (c) => guarded(async () => json(c.res, 200, { admin: await c.service.ext.setAdmin(await readObject(c.req)) })),
    },
    {
      method: 'PUT', path: new RegExp(`^/v3/admin/extensions/${EXT}/approval$`), admin: true, noClaude: true, browserOnly: true,
      run: (c) => guarded(async () => {
        const b = await readObject(c.req);
        await c.service.ext.setApproval(c.params[0] ?? '', b.users, c.principal.userId, b.perms);
        json(c.res, 200, { ok: true });
      }),
    },
    {
      // Review 6.9c (R69C-1): security entries and refusals are separate; the view can show one kind (`?kind=`).
      method: 'GET', path: '/v3/admin/extensions/audit', admin: true, noClaude: true,
      run: (c) => {
        const k = c.url.searchParams.get('kind');
        const kind = k === 'security' || k === 'refusals' ? k : 'all';
        const store = c.service.ext.store;
        const entries = kind === 'all' ? [...store.auditLog('security').slice(-500), ...store.auditLog('refusals').slice(-500)].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0)) : store.auditLog(kind).slice(-1000);
        json(c.res, 200, { entries, securityLog: store.securityLogInfo() });
      },
    },
    // Per vault: the list with the confirmations, the restricted mode, switching on and off.
    { method: 'GET', path: rx('/extensions'), noClaude: true, run: (c) => json(c.res, 200, { ...c.service.ext.listFor(c.principal, vaultOf(c)), owner: c.service.vaults.can(c.principal, vaultOf(c), '', 'admin') }) },
    {
      method: 'PUT', path: rx('/extensions/restricted'), noClaude: true, browserOnly: true,
      run: (c) => guarded(async () => {
        const b = await readObject(c.req);
        if (typeof b.on !== 'boolean') throw new HttpError(400, 'bad_request');
        await c.service.ext.setRestricted(c.principal, vaultOf(c), b.on);
        json(c.res, 200, { restricted: b.on });
      }),
    },
    {
      method: 'PUT', path: rx(`/extensions/${EXT}`), noClaude: true, browserOnly: true,
      run: (c) => guarded(async () => {
        const v = vaultOf(c);
        const b = await readObject(c.req);
        if (b.enabled === true) await c.service.ext.enable(c.principal, v, c.params[1] ?? '', b.permissions);
        else if (b.enabled === false) await c.service.ext.disable(c.principal, v, c.params[1] ?? '');
        else throw new HttpError(400, 'bad_request');
        json(c.res, 200, { ok: true });
      }),
    },
    // What the page loads (only extensions running for this person here).
    { method: 'GET', path: rx('/ext/contributions'), noClaude: true, run: (c) => json(c.res, 200, { extensions: c.service.ext.contributions(c.principal, vaultOf(c)) }) },
    {
      method: 'POST', path: rx(`/ext/${EXT}/rpc`), noClaude: true,
      run: (c) => guarded(async () => {
        const v = vaultOf(c);
        const b = await readObject(c.req);
        if (typeof b.method !== 'string') throw new HttpError(400, 'bad_request');
        const result = await c.service.ext.rpc(c.principal, v, c.params[1] ?? '', b.method, b.args ?? null);
        json(c.res, 200, { result: result ?? null });
      }),
    },
    { method: 'GET', path: rx(`/ext/${EXT}/settings`), noClaude: true, run: (c) => guarded(async () => json(c.res, 200, { values: await c.service.ext.settings(c.principal, vaultOf(c), c.params[1] ?? '') })) },
    {
      method: 'PUT', path: rx(`/ext/${EXT}/settings`), noClaude: true,
      run: (c) => guarded(async () => {
        const b = await readObject(c.req);
        json(c.res, 200, { values: await c.service.ext.putSettings(c.principal, vaultOf(c), c.params[1] ?? '', b.values) });
      }),
    },
    // CLI commands of extensions (the `backsaide ext` command line calls this with a device key).
    {
      method: 'POST', path: rx(`/ext/${EXT}/cli/([a-z][a-z0-9-]{0,39})`), noClaude: true,
      run: (c) => guarded(async () => {
        const b = await readObject(c.req);
        json(c.res, 200, { result: (await c.service.ext.command(c.principal, vaultOf(c), c.params[1] ?? '', 'cli', c.params[2] ?? '', b.input ?? null)) ?? null });
      }),
    },
    // Terminal sessions (process:terminal): open here, attach over WebSocket (browser) or HTTP rounds (app).
    {
      method: 'POST', path: rx(`/ext/${EXT}/terminal`), module: 'cockpit', noClaude: true,
      run: (c) => guarded(async () => {
        const v = vaultOf(c);
        const b = await readObject(c.req);
        const program = b.program === undefined || b.program === null ? null : typeof b.program === 'string' && /^[a-z0-9][a-z0-9._-]{0,39}$/.test(b.program) ? b.program : '';
        if (program === '') throw new HttpError(400, 'bad_request');
        const cols = typeof b.cols === 'number' ? b.cols : 80;
        const rows = typeof b.rows === 'number' ? b.rows : 24;
        if (b.title !== undefined && b.title !== null && (typeof b.title !== 'string' || b.title.length > 200)) throw new HttpError(400, 'bad_request');
        const title = typeof b.title === 'string' ? b.title : null;
        // 7.1: Claude Code with one of the person's own agents (the server checks it exists).
        if (b.agent !== undefined && b.agent !== null && (typeof b.agent !== 'string' || b.agent.length > 80)) throw new HttpError(400, 'bad_request');
        const agent = typeof b.agent === 'string' ? b.agent : null;
        // 7.6.0: Claude starts in one of the person's project folders (the service checks the name).
        if (b.project !== undefined && b.project !== null && (typeof b.project !== 'string' || b.project.length > 60)) throw new HttpError(400, 'bad_project');
        const project = typeof b.project === 'string' ? b.project : null;
        // 7.7.0: also in the Claude app (Remote Control); a flag only, the name comes from the title on the server.
        if (b.app !== undefined && typeof b.app !== 'boolean') throw new HttpError(400, 'bad_request');
        // 8.2 (security review 8.2, D3): a fresh code of the authenticator app for a session on the person's computer.
        if (b.code !== undefined && b.code !== null && (typeof b.code !== 'string' || b.code.length > 20)) throw new HttpError(400, 'bad_request');
        const code = typeof b.code === 'string' ? b.code : null;
        // 8.6.0: or the phone's screen lock (app only): a challenge of /v3/me/finger/challenge and the app's signature.
        let finger: FingerProof | null = null;
        if (b.finger !== undefined && b.finger !== null) {
          const f = b.finger as Record<string, unknown>;
          if (typeof f !== 'object' || Array.isArray(f) || typeof f.challenge !== 'string' || f.challenge.length > 80 || typeof f.signature !== 'string' || f.signature.length > 200) throw new HttpError(400, 'bad_request');
          finger = { challenge: f.challenge, signature: f.signature, kind: c.auth.kind, device: requestContext(c.req).device };
        }
        // 8.4.0: Claude Code as a chat session (stream-json lines), optionally resuming one of the person's sessions.
        if (b.chat !== undefined && typeof b.chat !== 'boolean') throw new HttpError(400, 'bad_request');
        if (b.resume !== undefined && b.resume !== null && (typeof b.resume !== 'string' || b.resume.length > 36)) throw new HttpError(400, 'bad_request');
        const resume = typeof b.resume === 'string' ? b.resume : null;
        json(c.res, 201, await c.service.ext.terminal.open(c.principal, sidOf(c), v, c.params[1] ?? '', program, cols, rows, { title, agent, project, app: b.app === true, code, finger, chat: b.chat === true, resume }));
      }),
    },
    // 7.6.0: the person's project folders where Claude runs for them now (their computer or the server).
    {
      method: 'GET', path: rx(`/ext/${EXT}/projects`), module: 'cockpit', noClaude: true,
      run: (c) => guarded(async () => json(c.res, 200, await c.service.ext.terminal.projects(c.principal, vaultOf(c), c.params[1] ?? ''))),
    },
    // 8.7.0: which of the person's computers a new session tries first (`{ id }` of `machines`, null: pairing order).
    {
      method: 'PUT', path: rx(`/ext/${EXT}/machine`), module: 'cockpit', noClaude: true,
      run: (c) => guarded(async () => {
        const b = await readObject(c.req);
        if (b.id !== null && typeof b.id !== 'string') throw new HttpError(400, 'bad_request');
        await c.service.ext.terminal.setFirstMachine(c.principal, vaultOf(c), c.params[1] ?? '', b.id);
        json(c.res, 200, { ok: true });
      }),
    },
    // 7.3: the person's own computer (Rechner-Agent): connected or not, and where Claude Code starts now.
    {
      method: 'GET', path: /^\/v3\/me\/rechner$/, module: 'cockpit', noClaude: true,
      run: (c) => {
        const term = c.service.ext.terminal;
        // 8.5.0: how the agent can wake this server when it sleeps (Wake-on-LAN, only in the home network).
        // 9.1.0: `paired` (a Rechner-Agent is paired, connected or not) lets the app tell a missing agent from none.
        json(c.res, 200, { rechner: term.rechner.info(c.auth.userId), paired: c.service.ext.agentGate.hasRechner(c.auth.userId), claudeStarts: term.claudePlace(c.auth.userId), running: term.rechner.running(c.auth.userId), wake: wakeInfo() });
      },
    },
    // 9.1.0: text recognition from photos (ext/term/texterkennung.ts): the person's switch, off by default.
    {
      method: 'GET', path: /^\/v3\/me\/texterkennung$/, module: 'cockpit', noClaude: true,
      run: (c) => {
        const term = c.service.ext.terminal;
        const on = c.service.users.user(c.auth.userId)?.texterkennung;
        json(c.res, 200, {
          on: on?.version === OCR_NOTICE_VERSION, ...(on ? { at: on.at } : {}), notice: OCR_NOTICE_VERSION,
          perHour: OCR_PER_HOUR, left: term.texterkennung.rate.left(c.auth.userId, Date.now()),
          claudeStarts: term.claudePlace(c.auth.userId), rechner: term.rechner.info(c.auth.userId)?.name ?? null,
        });
      },
    },
    // Switching on needs the confirmed notice (`confirm: true`); the time and the notice's version are kept with the person.
    {
      method: 'PUT', path: /^\/v3\/me\/texterkennung$/, module: 'cockpit', noClaude: true,
      run: async (c) => {
        const b = await readObject(c.req);
        if (typeof b.on !== 'boolean') throw new HttpError(400, 'bad_request');
        if (b.on && b.confirm !== true) throw new HttpError(400, 'confirm_required');
        const at = new Date().toISOString();
        await c.service.users.setTexterkennung(c.auth.userId, b.on ? { at, version: OCR_NOTICE_VERSION } : null);
        if (!b.on) c.service.ext.terminal.texterkennung.dropUser(c.auth.userId);
        json(c.res, 200, { on: b.on, ...(b.on ? { at } : {}) });
      },
    },
    // Recognises the text in a picture (`{ image: base64 }`, png/jpg/gif/webp; the 6 MiB body holds about 4.5 MiB of it):
    // a proposal, nothing is written. The checks come before the body is read.
    {
      method: 'POST', path: rx('/texterkennung'), module: 'cockpit', noClaude: true,
      run: async (c) => {
        const v = vaultOf(c);
        const term = c.service.ext.terminal;
        try {
          term.ocrReady(c.principal, v);
        } catch (e) {
          c.res.setHeader('connection', 'close');
          throw e;
        }
        const b = await readObject(c.req);
        if (typeof b.image !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(b.image)) throw new HttpError(400, 'bad_request');
        const bytes = Buffer.from(b.image, 'base64');
        if (bytes.length === 0) throw new HttpError(400, 'bad_request');
        json(c.res, 200, await term.recognize(c.principal, v, bytes));
      },
    },
    // The person confirms a proposal: a new note (text and/or dates, the mark, the photo as attachment) in this vault.
    {
      method: 'POST', path: rx('/texterkennung/([0-9a-f]{32})'), module: 'cockpit', noClaude: true,
      run: async (c) => {
        const v = vaultOf(c);
        const job = c.params[1] ?? '';
        const ocr = c.service.ext.terminal.texterkennung;
        if (!ocr.photo(c.auth.userId, job)) throw new HttpError(404, 'ocr_gone');
        const b = await readObject(c.req);
        if (b.text !== null && (typeof b.text !== 'string' || b.text.length > 2 * OCR_MAX_TEXT)) throw new HttpError(400, 'bad_request', { field: 'text' });
        const text = typeof b.text === 'string' && b.text.trim() !== '' ? b.text : null;
        const tasks = cleanTasks(b.tasks);
        if (text === null && tasks.length === 0) throw new HttpError(400, 'nothing_chosen');
        const folder = cleanFolder(typeof b.folder === 'string' ? b.folder : '');
        if (folder === null) throw new HttpError(400, 'bad_folder');
        if (!c.service.vaults.can(c.principal, v, folder, 'append')) throw new HttpError(403, 'forbidden');
        // Security review 9.1: the proposal is taken out before anything is written, so a second confirmation at the same
        // time finds nothing (no second note); it goes back when writing fails.
        const photo = ocr.take(c.auth.userId, job);
        if (!photo) throw new HttpError(404, 'ocr_gone');
        try {
          return await confirmOcr(c, v, folder, photo, text, tasks);
        } catch (e) {
          ocr.restore(job, photo);
          throw e;
        }
      },
    },
    // The person throws the proposal away: the photo leaves the server's memory, nothing was written.
    {
      method: 'DELETE', path: rx('/texterkennung/([0-9a-f]{32})'), module: 'cockpit', noClaude: true,
      run: (c) => {
        vaultOf(c);
        c.service.ext.terminal.texterkennung.drop(c.auth.userId, c.params[1] ?? '');
        json(c.res, 200, { ok: true });
      },
    },
    // 7.3: a freshly paired device becomes a Rechner-Agent (only within ten minutes of its first call); from then on
    // its key works only for the Rechner channel and these two routes.
    {
      method: 'POST', path: /^\/v3\/me\/rechner\/register$/, module: 'cockpit', noClaude: true,
      run: (c) => guarded(async () => {
        if (c.auth.kind !== 'app' || c.session.reserve) throw new HttpError(403, 'device_key_only');
        const own = c.service.devices.devices().find((d) => d.owner === c.auth.keyId);
        await c.service.ext.agentGate.registerRechner(c.auth.keyId, c.auth.userId, own ? Date.parse(own.firstSeen) : null);
        json(c.res, 200, { ok: true });
      }),
    },
    // 7.3: the Rechner-Agent unpairs itself ("rechner trennen"): its device key and its notes key are revoked.
    {
      method: 'POST', path: /^\/v3\/me\/rechner\/abmelden$/, noClaude: true,
      run: (c) => guarded(async () => {
        if (!c.service.ext.agentGate.isRechner(c.auth.keyId)) throw new HttpError(403, 'not_a_rechner');
        await c.service.ext.agentGate.forgetRechner(c.auth.keyId, true);
        c.service.ext.terminal.rechner.sweep();
        json(c.res, 200, { ok: true });
      }),
    },
    // 7.1: the person's own running sessions of this extension (to attach them again after a reload).
    {
      method: 'GET', path: rx(`/ext/${EXT}/terminal`), module: 'cockpit', noClaude: true,
      run: (c) => guarded(async () => {
        json(c.res, 200, { sessions: c.service.ext.terminal.list(c.principal, sidOf(c), vaultOf(c), c.params[1] ?? '') });
      }),
    },
    {
      method: 'POST', path: /^\/v3\/ext\/terminal\/([0-9a-f]{32})\/io$/, module: 'cockpit', noClaude: true,
      run: async (c) => json(c.res, 200, c.service.ext.terminal.io(c.principal, sidOf(c), c.params[0] ?? '', await readObject(c.req))),
    },
    {
      method: 'DELETE', path: /^\/v3\/ext\/terminal\/([0-9a-f]{32})$/, noClaude: true,
      run: (c) => {
        c.service.ext.terminal.close(c.principal, sidOf(c), c.params[0] ?? '');
        json(c.res, 200, { ok: true });
      },
    },
    // 7.2: an image dropped or pasted into a terminal (Agenten-Cockpit): only the session's owner, only images by content,
    // at most 10 MiB; it lands in the person's ~/arbeit/bilder and the answer names its path.
    {
      method: 'POST', path: rx(`/ext/${EXT}/terminal/([0-9a-f]{32})/datei`), noClaude: true,
      run: (c) => guarded(async () => {
        const v = vaultOf(c);
        const term = c.service.ext.terminal;
        const ext = c.params[1] ?? '';
        const id = c.params[2] ?? '';
        // Review 7.2 (finding 6): owner and session are checked before a byte of the body is read; a refused upload
        // closes the connection (its body stays unread).
        try {
          term.checkFile(c.principal, sidOf(c), v, ext, id);
        } catch (e) {
          c.res.setHeader('connection', 'close');
          throw e;
        }
        const announced = Number(c.req.headers['content-length']);
        if (Number.isFinite(announced) && announced > MAX_IMAGE_BYTES) {
          c.res.setHeader('connection', 'close');
          throw new HttpError(413, 'too_large', { maxBytes: MAX_IMAGE_BYTES });
        }
        if (!term.uploadStart(c.auth.userId)) {
          c.res.setHeader('connection', 'close');
          throw new HttpError(429, 'upload_busy', { message: 'Es wird schon ein Bild hochgeladen. Bitte kurz warten.' });
        }
        try {
          // A slow sender must not hold the upload (and the person's one upload) for ever.
          c.req.setTimeout(UPLOAD_TIMEOUT_MS, () => c.req.destroy(new Error('upload timeout')));
          const bytes = await readBytes(c.req, MAX_IMAGE_BYTES);
          const name = c.url.searchParams.get('name');
          json(c.res, 201, await term.putFile(c.principal, sidOf(c), v, ext, id, bytes, name === null ? null : name.slice(0, 200)));
        } finally {
          term.uploadDone(c.auth.userId);
        }
      }),
    },
    // 7.1: a renamed tab; the server keeps the name for the list after a reload.
    {
      method: 'PATCH', path: /^\/v3\/ext\/terminal\/([0-9a-f]{32})$/, noClaude: true,
      run: async (c) => {
        const b = await readObject(c.req);
        c.service.ext.terminal.rename(c.principal, sidOf(c), c.params[0] ?? '', b.title);
        json(c.res, 200, { ok: true });
      },
    },
    // Secrets of the person: names only out, values only in.
    {
      // Review 6.9c (observation 1): "Claude may use the secrets of this extension", per person, off by default.
      method: 'PUT', path: new RegExp(`^/v3/me/extensions/${EXT}/claude-secrets$`), noClaude: true, browserOnly: true,
      run: (c) => guarded(async () => {
        const b = await readObject(c.req);
        await c.service.ext.setClaudeSecrets(c.principal, c.params[0] ?? '', b.allow);
        json(c.res, 200, { allow: b.allow });
      }),
    },
    { method: 'GET', path: '/v3/me/secrets', noClaude: true, run: (c) => guarded(async () => json(c.res, 200, { names: await c.service.ext.secretNames(c.principal) })) },
    {
      method: 'PUT', path: /^\/v3\/me\/secrets\/([a-z0-9_-]{1,40})$/, noClaude: true, browserOnly: true,
      run: (c) => guarded(async () => {
        const b = await readObject(c.req);
        if (typeof b.value !== 'string') throw new HttpError(400, 'bad_request');
        await c.service.ext.setSecret(c.principal, c.params[0] ?? '', b.value);
        json(c.res, 200, { ok: true });
      }),
    },
    {
      method: 'DELETE', path: /^\/v3\/me\/secrets\/([a-z0-9_-]{1,40})$/, noClaude: true, browserOnly: true,
      run: (c) => guarded(async () => {
        await c.service.ext.setSecret(c.principal, c.params[0] ?? '', null);
        json(c.res, 200, { ok: true });
      }),
    },
  ];
}

/**
 * 9.1.0: writes the note of a confirmed text recognition proposal: the photo as attachment, then a new note under a
 * free name. When no name is free, the attachment is taken out again (security review 9.1), nothing stays behind.
 */
async function confirmOcr(c: Call, v: string, folder: string, photo: { bytes: Buffer; ext: string }, text: string | null, tasks: OcrTask[]): Promise<void> {
  const now = new Date();
  const p = (n: number): string => String(n).padStart(2, '0');
  const stamp = `${localDay(now)} ${p(now.getHours())}${p(now.getMinutes())}`;
  const fileName = `Foto ${stamp.replace(' ', '-')}.${photo.ext}`;
  let meta;
  let had = false;
  // 9.2.0 (security review): the limit per vault holds for a photo too.
  const full = c.service.attachmentRoom(c.principal.userId, v, null, photo.bytes.length);
  if (full) throw new HttpError(507, full.code, full.message ? { message: full.message } : undefined);
  try {
    meta = await c.service.files.put(photo.bytes, fileName);
    had = c.service.vaults.hasFile(meta.hash, v);
    await c.service.vaults.assignFile(meta.hash, v, folder, { name: meta.name, at: meta.createdAt });
  } catch (e) {
    if (e instanceof FileError) throw new HttpError(e.code === 'store_full' ? 507 : e.code === 'too_large' ? 413 : 400, e.code);
    throw e;
  }
  const content = ocrNote({ text, tasks, hash: meta.hash, name: fileName, at: now });
  const base = `${folder ? `${folder}/` : ''}Text aus Foto ${stamp}`;
  for (let i = 1; i <= 20; i++) {
    const path = `${base}${i > 1 ? ` (${i})` : ''}.md`;
    const r = await c.service.notes.write(c.principal, v, path, content, null, 'reject');
    if (r.ok) {
      return json(c.res, 201, { note: { id: r.note.id, path: r.note.path, rev: r.note.rev } });
    }
  }
  if (!had) await c.service.vaults.unassignFile(meta.hash, v).catch(() => false);
  throw new HttpError(409, 'conflict');
}
