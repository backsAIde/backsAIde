import { MCP_SERVER_LIMIT, MODULES, PRESETS, RATING_CHOICES, cleanSwitches, mcpNameOk, mcpTokenOk, mcpUrlOk, presetSwitches, type PresetId, type RatingChoice } from '@backsaide/core';
import type { ServerResponse } from 'node:http';
import { CLOSE } from '../../collab/room.js';
import { MAX_SYNC_BYTES, MAX_SYNC_FRAMES } from '../../collab/service.js';
import { CryptoError } from '../../crypto/envelope.js';
import { archiveInfo, purgeArchive } from '../../app/migrate.js';
import { ExportError, runExport } from '../../umzug/stream.js';
import { requestContext } from '../../reqctx.js';
import type { StoredNote } from '../../storage/notes.js';
import type { ClaudeAccess, RuleRole, ServerRole, VaultRole } from '../../users/directory.js';
import { MAX_UPLOAD_BYTES, runWebImport } from '../../webimport.js';
import { freshCode, type Call, type Route } from './router.js';
import { HttpError, baseRev, isObj, json, readBytes, readObject, str } from './util.js';
import { legacyLicense } from './legacy-license.js';
import { MAX_USERS, MemberLimitError } from '../../app/users.js';
import { parseMeldung } from '../../app/vorgaenge.js';
import { CHAT_MAX_CHARS, ChatError } from '../../app/chat.js';
import { VaultError } from '../../vault/vault.js';
import { isKontrollwort } from '../../ausweis.js';
import { wakeInfo } from '../../wake.js';
import { parseHint } from '../../hinweise.js';
import { vorgaengeAllowed, vorgaengeListeText, vorgangText } from '../mcp/tools.js';
import { myTasks, taskOverview } from '../../app/assignments.js';
import { clientAddress } from '../../netinfo.js';
import { newsLang } from '../../neuigkeiten.js';

/** The German message of a refused new person (7.0). */
export function memberLimitText(limit: number): string {
  return `Dieser Server hat schon ${limit === 1 ? 'eine Person' : `${limit} Personen`} (das Höchstmaß, das der Admin eingestellt hat). Eine weitere Person kann erst dazukommen, wenn ein Admin unter Verwaltung, Benutzer die Höchstzahl erhöht oder jemanden entfernt.`;
}
import { events, fileGet, filePut } from './v2.js';
import { ownsVault } from '../../vaults/acl.js';
import { deflateRawSync } from 'node:zlib';
import { statfs } from 'node:fs/promises';
import { freemem, totalmem } from 'node:os';
import { EDITION, INTERN, VERSION } from '../../version.generated.js';
import { QueryError, cleanTagName, toCsv, toHtmlDocument, toJsonRows, toMarkdown, toXlsxTable, type PropertyValue, type QueryResult } from '@backsaide/core';
import { BaseBusy, BaseFailure, type BaseRequest } from '../../app/bases.js';
import { QueryBusy, parseSort, type QueryRequest } from '../../app/query.js';

/**
 * REST v3 (6.0): users, devices, vaults with members and rights, notes by id, the index (backlinks, links, tags,
 * properties, tasks), attachments per vault. Every vault route checks first that the caller sees the vault (else
 * 404, so other vaults do not even show that they exist); every note operation is checked again in the services.
 */

const VAULT = '([0-9a-f]{16})';
const NOTE = '([0-9a-f]{16})';
const rx = (s: string): RegExp => new RegExp(`^/v3/vaults/${VAULT}${s}$`);

const SERVER_ROLES: readonly ServerRole[] = ['admin', 'member'];
const VAULT_ROLES: readonly VaultRole[] = ['owner', 'editor', 'reader'];
const MB = 1024 * 1024;
/** Exceptions never make somebody an owner (that is a membership, and a personal vault has only one owner). */
const RULE_ROLES: readonly RuleRole[] = ['editor', 'reader', 'none'];
const CLAUDE: readonly ClaudeAccess[] = ['none', 'read', 'append', 'write'];

const noteMeta = (n: StoredNote): { id: string; path: string; rev: number; updatedAt: string; createdAt: string } => ({ id: n.id, path: n.path, rev: n.rev, updatedAt: n.updatedAt, createdAt: n.createdAt });
const noteFull = (n: StoredNote): Record<string, unknown> => ({ ...noteMeta(n), content: n.content, deleted: n.deleted });

/** 8.3.0: the language of the release notes: ?lang= of the page, else the person's setting. */
async function newsLangOf(c: Call): Promise<'de' | 'en'> {
  const q = c.url.searchParams.get('lang');
  return newsLang(q ?? (await c.service.users.getSettings(c.auth.userId)).language ?? 'de');
}

/** 8.6.0 (review hardening): the screen-lock routes only for the app's native side (header X-BSA-Native: 1). */
function nativeOnly(c: Call): void {
  if (c.req.headers['x-bsa-native'] !== '1') throw new HttpError(403, 'finger_unavailable');
}

/** The vault of the route, if the caller sees it at all. */
function vaultOf(c: Call): string {
  const id = c.params[0] ?? '';
  if (!c.service.vaults.sees(c.principal, id)) throw new HttpError(404, 'not_found');
  return id;
}

/** Review 7.2 (finding 1): Vorgänge for a Claude key only with the read right on at least one whole vault. */
function vorgaengeReadable(c: Call): void {
  if (c.auth.claude && vorgaengeAllowed(c.service, c.principal, 'read') !== 'ok') throw new HttpError(403, 'forbidden');
}

/** 7.5: a chat route: the vault must be seen (404 otherwise), errors of the chat as HTTP answers. */
async function chatCall(c: Call, run: (vaultId: string) => void | Promise<void>): Promise<void> {
  const v = vaultOf(c);
  try {
    await run(v);
  } catch (e) {
    if (!(e instanceof ChatError)) throw e;
    const status = { not_found: 404, forbidden: 403, empty: 400, invalid: 400, too_long: 413, rate: 429, unavailable: 503 }[e.code];
    throw new HttpError(status, e.code === 'too_long' ? 'too_long' : e.code === 'rate' ? 'slow_down' : e.code === 'unavailable' ? 'chat_unavailable' : e.code, e.code === 'too_long' ? { maxChars: CHAT_MAX_CHARS } : undefined);
  }
}

/** Vault administration (members, rules, name): only its owners; Claude never. */
function vaultAdmin(c: Call): string {
  const id = vaultOf(c);
  if (c.auth.claude || !c.service.vaults.can(c.principal, id, '', 'admin')) throw new HttpError(403, 'forbidden');
  return id;
}

function noteOf(c: Call, vaultId: string): StoredNote {
  const n = c.service.notes.readById(c.principal, vaultId, c.params[1] ?? '');
  if (!n) throw new HttpError(404, 'not_found');
  return n;
}

function pick<T extends string>(v: unknown, allowed: readonly T[], field: string): T {
  if (typeof v !== 'string' || !(allowed as readonly string[]).includes(v)) throw new HttpError(400, 'bad_request', { field });
  return v as T;
}

const read = (c: Call, vaultId: string) => c.service.vaults.reader(c.principal, vaultId);

/** Merge or extract would show text to people who cannot read its note (review 6.5c, R65C-2/3/3b). */
const readersDiffer = (): HttpError => new HttpError(409, 'readers_differ', { message: 'Nicht möglich: Die Zielnotiz lesen Personen, die die Quelle nicht lesen dürfen. Der Text bleibt, wo er ist.' });

/** May the caller change this note? Shown to the page (6.1) so a reader gets no edit buttons; the server decides anyway. */
const writable = (c: Call, vaultId: string, n: StoredNote): boolean => c.service.vaults.can(c.principal, vaultId, n.path, 'overwrite', n.id);

export function v3Routes(): Route[] {
  return [
    {
      method: 'GET', path: '/v3/me', device: 'touch',
      run: async (c) => {
        const mfa = await c.service.mfaStatus(c.session);
        json(c.res, 200, {
          user: { id: c.auth.userId, name: c.auth.userName, role: c.auth.role, owner: c.service.users.user(c.auth.userId)?.mfaFile === 'mfa.bin' },
          device: { keyId: c.auth.keyId, kind: c.auth.kind, id: requestContext(c.req).device ?? null },
          vaults: c.service.vaults.vaultsFor(c.principal),
          mfa,
          presence: c.service.users.user(c.auth.userId)?.presence !== false,
          // 7.2: false when the browser has no idle sign-out for this person (their confirmed choice, allowed by the admin).
          autoAbmeldung: !c.service.users.idleExempt(c.auth.userId),
          // 7.4.2: true when an admin granted the person 30 minutes instead of 10 (the page waits as long as the server).
          abmeldungLang: c.service.users.longIdleGranted(c.auth.userId),
          // 8.0.0: which modules are on for this person; an admin also learns whether the start suggestion is open.
          modules: c.service.users.modulesFor(c.auth.userId),
          modulesFree: c.service.users.serverModules(),
          ...(c.auth.role === 'admin' && c.service.users.modulesPending() ? { modulesPending: true } : {}),
          // 9.1.0: on a probe server, the times of the idle warning and the reset, and the end of a tester's access.
          ...(c.service.probe.enabled ? { probe: c.service.probe.status(c.auth.userId) } : {}),
        });
      },
    },
    {
      // 8.0.0: the person switches released modules on or off for themself.
      method: 'PUT', path: '/v3/me/modules', noClaude: true,
      run: async (c) => {
        const b = await readObject(c.req);
        await c.service.users.setUserModules(c.auth.userId, cleanSwitches(b.modules));
        json(c.res, 200, { modules: c.service.users.modulesFor(c.auth.userId) });
      },
    },
    {
      // 8.0.0: the person's further MCP servers for the cockpit (keys are never sent back, only whether there is one).
      // Review 8.0.0 (M2): the person always sees their own list (to remove entries), also with the cockpit off.
      method: 'GET', path: '/v3/me/mcp-servers', noClaude: true,
      run: (c) => json(c.res, 200, { servers: c.service.users.mcpServers(c.auth.userId).map((s) => ({ name: s.name, url: s.url, key: s.token !== undefined })), limit: MCP_SERVER_LIMIT, allowed: c.service.users.mcpExtraAllowed() }),
    },
    {
      method: 'PUT', path: '/v3/me/mcp-servers', module: 'cockpit', noClaude: true, browserOnly: true,
      run: async (c) => {
        const b = await readObject(c.req);
        if (!c.service.users.mcpExtraAllowed()) throw new HttpError(403, 'mcp_extra_off', { message: 'Der Admin erlaubt auf diesem Server keine weiteren MCP-Server.' });
        if (!mcpNameOk(b.name)) throw new HttpError(400, 'bad_request', { field: 'name', message: 'Name: Kleinbuchstaben, Ziffern und Bindestrich, höchstens 32 Zeichen (nicht „backsaide“, „claude“, „anthropic“).' });
        if (!mcpUrlOk(b.url)) throw new HttpError(400, 'bad_request', { field: 'url', message: 'Adresse: nur https://, ohne Benutzername oder Passwort darin.' });
        if (b.token !== undefined && b.token !== null && b.token !== '' && !mcpTokenOk(b.token)) throw new HttpError(400, 'bad_request', { field: 'token' });
        try {
          await c.service.users.putMcpServer(c.auth.userId, { name: b.name, url: b.url, token: b.token === undefined || b.token === null ? null : (b.token as string) });
        } catch (e) {
          if (e instanceof Error && e.message === 'too many') throw new HttpError(409, 'limit', { message: `Höchstens ${MCP_SERVER_LIMIT} weitere MCP-Server.` });
          throw e;
        }
        json(c.res, 200, { ok: true });
      },
    },
    {
      method: 'DELETE', path: /^\/v3\/me\/mcp-servers\/([a-z0-9-]{1,32})$/, noClaude: true, browserOnly: true,
      run: async (c) => {
        await c.service.users.deleteMcpServer(c.auth.userId, c.params[0] ?? '');
        json(c.res, 200, { ok: true });
      },
    },
    {
      // 8.0.0: the modules of this server (names, explanations, what they need) and the admin's release.
      method: 'GET', path: '/v3/admin/modules', admin: true, noClaude: true,
      run: (c) => json(c.res, 200, { modules: MODULES, server: c.service.users.serverModules(), pending: c.service.users.modulesPending(), presets: PRESETS, mcpExtra: c.service.users.mcpExtraAllowed() }),
    },
    {
      // 8.0.0: the admin releases or withdraws modules, or takes a start suggestion (which ends the wait of a fresh setup).
      method: 'PUT', path: '/v3/admin/modules', admin: true, noClaude: true, browserOnly: true,
      run: async (c) => {
        const b = await readObject(c.req);
        let sw = cleanSwitches(b.modules);
        if (b.preset !== undefined) {
          if (typeof b.preset !== 'string' || !Object.hasOwn(PRESETS, b.preset)) throw new HttpError(400, 'bad_request', { field: 'preset' });
          sw = { ...presetSwitches(b.preset as PresetId), ...sw };
        }
        if (b.mcpExtra !== undefined && typeof b.mcpExtra !== 'boolean') throw new HttpError(400, 'bad_request', { field: 'mcpExtra' });
        await c.service.users.setServerModules(sw, { chosen: b.chosen === true || b.preset !== undefined, ...(typeof b.mcpExtra === 'boolean' ? { mcpExtra: b.mcpExtra } : {}) });
        json(c.res, 200, { server: c.service.users.serverModules(), pending: c.service.users.modulesPending() });
      },
    },
    // 6.3: the person's own presence (name and cursor in open notes) on or off; off takes it away from others at once.
    {
      method: 'PUT', path: '/v3/me/presence', noClaude: true, device: 'touch',
      run: async (c) => {
        const b = await readObject(c.req);
        if (typeof b.on !== 'boolean') throw new HttpError(400, 'bad_request', { field: 'on' });
        await c.service.users.setPresence(c.auth.userId, b.on);
        json(c.res, 200, { presence: b.on });
      },
    },
    // 8.3.0: Was ist neu. The page asks once at start; the person confirms with "Verstanden" (stored with the user).
    // Claude keys see and mark nothing. Language: ?lang=, else the person's setting; every language but German gets English.
    {
      method: 'GET', path: '/v3/me/neuigkeiten', noClaude: true,
      run: async (c) => json(c.res, 200, { current: c.service.users.news.current, unseen: c.service.users.unseenNews(c.auth.userId, await newsLangOf(c)) }),
    },
    {
      method: 'POST', path: '/v3/me/neuigkeiten/gesehen', noClaude: true,
      run: async (c) => {
        await c.service.users.markNewsSeen(c.auth.userId);
        json(c.res, 200, { ok: true, current: c.service.users.news.current });
      },
    },
    // 8.8.0: the rating prompt. The page asks once at start; the choice is kept with the person (all devices). Claude keys
    // neither see nor set it.
    {
      method: 'GET', path: '/v3/me/bewertung', noClaude: true,
      run: (c) => json(c.res, 200, { due: c.service.users.ratingDue(c.auth.userId) }),
    },
    {
      method: 'POST', path: '/v3/me/bewertung', noClaude: true,
      run: async (c) => {
        const b = await readObject(c.req);
        if (!RATING_CHOICES.includes(b.wahl as RatingChoice)) throw new HttpError(400, 'bad_request', { field: 'wahl' });
        await c.service.users.setRating(c.auth.userId, b.wahl as RatingChoice);
        json(c.res, 200, { due: false });
      },
    },
    // 9.0.0 (design audit F1): hints the person dismissed ("Später"), kept with the person on the server (all devices),
    // with a fingerprint of the content: a changed content shows the hint again. Claude keys neither see nor set them.
    {
      method: 'GET', path: '/v3/me/hinweise', noClaude: true,
      run: async (c) => json(c.res, 200, { seen: await c.service.users.hintsSeen(c.auth.userId) }),
    },
    {
      method: 'POST', path: '/v3/me/hinweise', noClaude: true,
      run: async (c) => {
        const r = parseHint(await readObject(c.req));
        if ('field' in r) throw new HttpError(400, 'bad_request', { field: r.field });
        if ((await c.service.users.dismissHint(c.auth.userId, r)) === 'too_many') throw new HttpError(429, 'too_many');
        json(c.res, 200, { seen: await c.service.users.hintsSeen(c.auth.userId) });
      },
    },
    // 8.6.0: the phone's screen lock instead of the authenticator code for Claude on the person's computer (finger.ts).
    // Only the app's own device (bearer key, device secret); the app's page cannot reach these paths (Net.java), only its
    // native side. Enrolling needs one fresh authenticator code, checked after the device is known to qualify.
    // Review 8.6.0 (hardening): they also need the header X-BSA-Native: 1, which only the app's native side sends
    // (Net.requestOwn); a request the page makes through the app never carries it. Not an identity: a second fence.
    {
      method: 'GET', path: '/v3/me/finger', noClaude: true,
      run: async (c) => {
        nativeOnly(c);
        json(c.res, 200, await c.service.fingerStatus(c.session, c.auth.kind, requestContext(c.req).device));
      },
    },
    {
      method: 'POST', path: '/v3/me/finger', noClaude: true,
      run: async (c) => {
        nativeOnly(c);
        const b = await readObject(c.req);
        const device = requestContext(c.req).device;
        if (!(await c.service.fingerStatus(c.session, c.auth.kind, device)).available) throw new HttpError(403, 'finger_unavailable');
        await freshCode(c, b);
        const r = await c.service.fingerEnrol(c.session, c.auth.kind, device, b.publicKey);
        if (r === 'bad_key') throw new HttpError(400, 'bad_key');
        if (r !== 'ok') throw new HttpError(403, 'finger_unavailable');
        json(c.res, 200, { enrolled: true });
      },
    },
    {
      method: 'DELETE', path: '/v3/me/finger', noClaude: true,
      run: async (c) => {
        nativeOnly(c);
        if (!(await c.service.fingerRemove(c.session, c.auth.kind, requestContext(c.req).device))) throw new HttpError(403, 'finger_unavailable');
        json(c.res, 200, { enrolled: false });
      },
    },
    {
      method: 'POST', path: '/v3/me/finger/challenge', noClaude: true,
      run: async (c) => {
        nativeOnly(c);
        const b = await readObject(c.req);
        if (b.purpose !== 'rechner') throw new HttpError(400, 'bad_request');
        const challenge = await c.service.fingerChallenge(c.session, c.auth.kind, requestContext(c.req).device, 'rechner');
        if (challenge === null) throw new HttpError(403, 'finger_unavailable');
        json(c.res, 200, { challenge });
      },
    },
    // 8.5.0: how the person's own devices (the app) can wake this server from standby. Not for Claude keys.
    { method: 'GET', path: '/v3/me/server-wake', noClaude: true, run: async (c) => json(c.res, 200, { ...wakeInfo(), weckposten: (await c.service.weckposten.list()).posten }) },
    // 8.5.0: Weckposten: the computers this server may wake for the person's devices on the way (admin).
    { method: 'GET', path: '/v3/admin/wecken', admin: true, noClaude: true, run: async (c) => json(c.res, 200, { ...(await c.service.weckposten.list()), own: wakeInfo() }) },
    {
      method: 'PUT', path: '/v3/admin/wecken', admin: true, noClaude: true, browserOnly: true,
      run: async (c) => {
        const b = await readObject(c.req);
        try {
          json(c.res, 200, await c.service.weckposten.set(b.macs, b.posten));
        } catch {
          throw new HttpError(400, 'bad_request', { field: 'macs', message: 'Bitte MAC-Adressen wie aa:bb:cc:dd:ee:ff (höchstens 10) und als Weckposten nur eine https-Adresse ohne Pfad.' });
        }
      },
    },
    // 8.5.0: the Kontrollwort for Claude's identity check. The page learns only whether one is set, never the word.
    {
      method: 'GET', path: '/v3/me/kontrollwort', noClaude: true,
      run: async (c) => json(c.res, 200, { set: (await c.service.kontrollwort(c.auth.userId)) !== null }),
    },
    {
      method: 'PUT', path: '/v3/me/kontrollwort', noClaude: true, browserOnly: true,
      run: async (c) => {
        const word = (await readObject(c.req)).word;
        if (word !== null && !isKontrollwort(word)) throw new HttpError(400, 'invalid_kontrollwort');
        await c.service.setKontrollwort(c.auth.userId, word);
        json(c.res, 200, { ok: true, set: word !== null });
      },
    },
    {
      method: 'GET', path: '/v3/neuigkeiten', noClaude: true,
      run: async (c) => json(c.res, 200, { current: c.service.users.news.current, notes: c.service.users.allNews(await newsLangOf(c)) }),
    },
    // Information for a person about the data kept about them (GDPR Art. 15, legal check 6.0): as a file to keep.
    { method: 'GET', path: '/v3/me/export', noClaude: true, device: 'none', run: async (c) => sendPersonal(c, c.auth.userId) },
    {
      method: 'GET', path: /^\/v3\/users\/([0-9a-f]{16})\/export$/, admin: true, noClaude: true, browserOnly: true, device: 'none',
      run: async (c) => {
        if (!c.service.users.user(c.params[0] ?? '')) throw new HttpError(404, 'not_found');
        await sendPersonal(c, c.params[0] ?? '', true);
      },
    },
    // The former licence route (7.0): a stub for apps and pages of 6.x, see legacy-license.ts.
    { method: 'GET', path: '/v3/license', device: 'touch', run: (c) => json(c.res, 200, legacyLicense(c.service, c.auth.userId)) },

    // ---- Vorgänge (7.2): the person's own shared work state; the person always comes from the sign-in ----
    // Review 7.2 (finding 1): a Claude key reads them only with the read right on a whole vault, and never writes them.
    {
      method: 'GET', path: '/v3/vorgaenge', module: 'cockpit', device: 'touch',
      run: async (c) => {
        vorgaengeReadable(c);
        const all = await c.service.vorgaenge.list(c.auth.userId);
        // Review 8.2 (C3): a Claude key gets the same framed text as the MCP tool, never the bare texts.
        if (c.auth.claude) return json(c.res, 200, { gerahmt: true, text: vorgaengeListeText(all) });
        // 8.2.4: `cockpitLaeuft` (a Claude terminal of the person runs): the list then asks again every few seconds.
        json(c.res, 200, { vorgaenge: all, ausCockpit: c.service.users.user(c.auth.userId)?.vorgaengeSync !== false, fuerClaude: c.service.users.user(c.auth.userId)?.vorgaengeClaude !== false, cockpitLaeuft: c.service.extIfRunning?.terminal.vorgangSync.running(c.auth.userId) ?? false });
      },
    },
    {
      method: 'GET', path: /^\/v3\/vorgaenge\/([A-Za-z0-9-]{1,64})$/, module: 'cockpit', device: 'touch',
      run: async (c) => {
        vorgaengeReadable(c);
        const v = await c.service.vorgaenge.get(c.auth.userId, c.params[0] ?? '');
        if (!v) throw new HttpError(404, 'not_found');
        if (c.auth.claude) return json(c.res, 200, { gerahmt: true, text: vorgangText(v) });
        json(c.res, 200, v);
      },
    },
    {
      method: 'POST', path: '/v3/vorgaenge', module: 'cockpit', noClaude: true, device: 'touch',
      run: async (c) => {
        let m;
        try {
          m = parseMeldung(await readObject(c.req));
        } catch (e) {
          if (e instanceof VaultError) throw new HttpError(400, 'bad_request', { message: e.message });
          throw e;
        }
        // Review 7.2 (finding 2): only the server's own cockpit reading is "cockpit"; the browser or app says pc or andere.
        if (m.quelle === 'cockpit') m.quelle = 'andere';
        m.herkunft = 'browser';
        try {
          json(c.res, 200, { id: await c.service.vorgaenge.report(c.auth.userId, m) });
        } catch (e) {
          if (e instanceof VaultError) throw new HttpError(409, 'conflict', { message: e.message });
          throw e;
        }
      },
    },
    // Review 7.2 (finding 5): the person deletes one or all of their Vorgänge; never a Claude key.
    {
      method: 'DELETE', path: '/v3/vorgaenge', noClaude: true, device: 'touch',
      run: async (c) => {
        const ids = await c.service.vorgaenge.removeAll(c.auth.userId);
        // Review 7.2 (H1): a running cockpit session does not bring a deleted Vorgang back.
        c.service.extIfRunning?.terminal.vorgangSync.forbid(c.auth.userId, ids);
        json(c.res, 200, { deleted: ids.length });
      },
    },
    {
      method: 'DELETE', path: /^\/v3\/vorgaenge\/([A-Za-z0-9-]{1,64})$/, noClaude: true, device: 'touch',
      run: async (c) => {
        const id = c.params[0] ?? '';
        if (!(await c.service.vorgaenge.remove(c.auth.userId, id))) throw new HttpError(404, 'not_found');
        c.service.extIfRunning?.terminal.vorgangSync.forbid(c.auth.userId, [id]);
        json(c.res, 200, { ok: true });
      },
    },
    // The person's setting "keep agent cockpit sessions as Vorgänge" (default on).
    {
      method: 'PUT', path: '/v3/me/vorgaenge-cockpit', noClaude: true, device: 'touch',
      run: async (c) => {
        const b = await readObject(c.req);
        if (typeof b.on !== 'boolean') throw new HttpError(400, 'bad_request', { field: 'on' });
        await c.service.users.setVorgaengeSync(c.auth.userId, b.on);
        json(c.res, 200, { ausCockpit: b.on });
      },
    },
    // The person's setting "Claude connections may read and report Vorgänge" (default on; the cockpit's own key always).
    {
      method: 'PUT', path: '/v3/me/vorgaenge-claude', noClaude: true, device: 'touch',
      run: async (c) => {
        const b = await readObject(c.req);
        if (typeof b.on !== 'boolean') throw new HttpError(400, 'bad_request', { field: 'on' });
        await c.service.users.setVorgaengeClaude(c.auth.userId, b.on);
        json(c.res, 200, { fuerClaude: b.on });
      },
    },
    // 7.2: the idle sign-out of the person's browser sessions. On at any time; off only with a fresh access key of the
    // person and a code of the authenticator app (see Service.setAutoSignOut). Browser only: the app has no idle sign-out.
    { method: 'GET', path: '/v3/me/auto-abmeldung', noClaude: true, browserOnly: true, device: 'touch', run: async (c) => json(c.res, 200, await c.service.autoSignOutStatus(c.auth.userId)) },
    {
      method: 'PUT', path: '/v3/me/auto-abmeldung', noClaude: true, browserOnly: true, device: 'touch',
      run: async (c) => {
        const b = await readObject(c.req);
        if (typeof b.on !== 'boolean') throw new HttpError(400, 'bad_request', { field: 'on' });
        const proof = { token: typeof b.token === 'string' ? b.token.slice(0, 201) : '', code: typeof b.code === 'string' ? b.code.slice(0, 40) : '' };
        const r = await c.service.setAutoSignOut(c.session, b.on, clientAddress(c.req), proof);
        if (r === 'forbidden') throw new HttpError(403, 'auto_signout_forbidden', { message: 'Der Admin dieses Servers erlaubt nicht, die automatische Abmeldung abzuschalten.' });
        if (r === 'no_mfa') throw new HttpError(409, 'mfa_required', { message: 'Dafür muss die Zwei-Faktor-Anmeldung eingerichtet sein. Richte sie zuerst unter Schlüssel ein.' });
        if (r === 'rate-limited') throw new HttpError(429, 'too_many_attempts', { retryAfter: Math.max(c.service.retryAfter(clientAddress(c.req)), c.service.mfaRetryAfter(c.auth.userId)) });
        if (r === 'busy') throw new HttpError(503, 'busy', { message: 'Der Server ist gerade ausgelastet. Bitte gleich noch einmal versuchen.' });
        // 403, not 401: a 401 would make the page think the sign-in itself was lost.
        if (r === 'key') throw new HttpError(403, 'key_invalid', { message: 'Der Zugangsschlüssel stimmt nicht oder gehört nicht zu dir.' });
        if (r === 'code') throw new HttpError(403, 'totp_invalid', { message: 'Der Code aus der Authenticator-App stimmt nicht (oder wurde schon benutzt).' });
        json(c.res, 200, await c.service.autoSignOutStatus(c.auth.userId));
      },
    },
    {
      // 7.4.2: the person asks the server owner for 30 minutes instead of 10 (antrag true), or withdraws the request or
      // gives the granted time back (false). Only an admin can grant it (PUT /v3/admin/users/<id>/lange-abmeldung).
      method: 'PUT', path: '/v3/me/auto-abmeldung/lang', noClaude: true, browserOnly: true, device: 'touch',
      run: async (c) => {
        const b = await readObject(c.req);
        if (typeof b.antrag !== 'boolean') throw new HttpError(400, 'bad_request', { field: 'antrag' });
        await c.service.requestLongIdle(c.auth.userId, b.antrag);
        json(c.res, 200, await c.service.autoSignOutStatus(c.auth.userId));
      },
    },

    // ---- users (admins) ----
    {
      method: 'GET', path: '/v3/users', admin: true, noClaude: true,
      run: (c) => json(c.res, 200, { users: c.service.users.users().map((u) => ({ id: u.id, name: u.name, role: u.role, createdAt: u.createdAt, devices: c.service.users.devicesOf(u.id).length, owner: u.mfaFile === 'mfa.bin', langeAbmeldung: u.langeAbmeldung ?? 'aus', heimnetz: u.heimnetz === true, einwilligung: u.einwilligung ? { at: u.einwilligung.at, version: u.einwilligung.version } : null })), maxMembers: c.service.users.maxMembers(), idleOptOut: c.service.users.idleOptOutAllowed() }),
    },
    {
      method: 'POST', path: '/v3/users', admin: true, noClaude: true, browserOnly: true,
      run: async (c) => {
        const b = await readObject(c.req);
        let made: Awaited<ReturnType<typeof c.service.createUser>>;
        try {
          // 9.2.0: `examples` fills the new personal vault with example notes (the page ticks it by default).
          made = await c.service.createUser(str(b, 'name', 80), b.role === undefined ? 'member' : pick(b.role, SERVER_ROLES, 'role'), b.examples === true);
        } catch (e) {
          if (e instanceof MemberLimitError) throw new HttpError(409, 'member_limit', { limit: e.limit, message: memberLimitText(e.limit) });
          throw e;
        }
        json(c.res, 201, made);
      },
    },
    {
      // 7.4: the overview for the server operator: version, running time, disk and memory, people, devices, connected
      // computers and cockpit sessions. Numbers and names only, never note content.
      method: 'GET', path: '/v3/admin/overview', admin: true, noClaude: true,
      run: async (c) => {
        const users = c.service.users.users();
        const names = new Map(users.map((u) => [u.id, u.name] as const));
        const term = c.service.ext.terminal;
        let disk: { free: number; total: number } | null = null;
        try {
          const st = await statfs(c.service.dataDir);
          disk = { free: st.bavail * st.bsize, total: st.blocks * st.bsize };
        } catch {
          disk = null;
        }
        json(c.res, 200, {
          version: VERSION,
          edition: EDITION,
          ...(INTERN ? { intern: true } : {}),
          startedAt: new Date(Date.now() - process.uptime() * 1000).toISOString(),
          platform: `${process.platform} ${process.arch}`,
          node: process.version,
          memory: { free: freemem(), total: totalmem() },
          disk,
          people: users.length,
          maxMembers: c.service.users.maxMembers(),
          devices: c.service.devices.devices().length,
          claudeOn: c.service.ext.store.admin.claudeOn ?? 'pc',
          sessions: term.counts(),
          rechner: term.rechner.all().map((r) => ({ person: names.get(r.userId) ?? 'unbekannt', name: r.name, version: r.version, ...(r.edition ? { edition: r.edition } : {}), since: r.since, running: r.running, max: r.max })),
        });
      },
    },
    {
      // 7.0: the member limit (default 10), set by an admin; stored in the encrypted directory, checked when people are made.
      method: 'PUT', path: '/v3/admin/members', admin: true, noClaude: true, browserOnly: true,
      run: async (c) => {
        const b = await readObject(c.req);
        const n = b.maxMembers;
        if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > MAX_USERS) throw new HttpError(400, 'bad_request', { field: 'maxMembers', message: `Bitte eine ganze Zahl von 1 bis ${MAX_USERS} angeben.` });
        json(c.res, 200, { maxMembers: await c.service.users.setMaxMembers(n), members: c.service.users.users().length });
      },
    },
    {
      // 9.2.0: the attachment limit per vault in MB (null: none, the default). Stored in the encrypted directory.
      method: 'GET', path: '/v3/admin/speicher', admin: true, noClaude: true,
      run: (c) => {
        const max = c.service.users.vaultFilesMax();
        const owners = new Map(c.service.users.users().map((u) => [u.id, u.name] as const));
        const used = c.service.vaults.fileBytes();
        const vaults = c.service.users.directory.data.vaults.map((v) => ({ id: v.id, name: v.name, kind: v.kind, ...(v.ownerId ? { owner: owners.get(v.ownerId) ?? '' } : {}), usedMb: Math.ceil((used.get(v.id) ?? 0) / MB) }));
        json(c.res, 200, { vaultMaxMb: max === null ? null : Math.round(max / MB), vaults });
      },
    },
    {
      method: 'PUT', path: '/v3/admin/speicher', admin: true, noClaude: true, browserOnly: true,
      run: async (c) => {
        const b = await readObject(c.req);
        const n = b.vaultMaxMb;
        if (n !== null && (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > 1_000_000)) throw new HttpError(400, 'bad_request', { field: 'vaultMaxMb', message: 'Bitte eine ganze Zahl in MB angeben oder die Grenze ausschalten.' });
        await c.service.users.setVaultFilesMax(n === null ? null : n * MB);
        json(c.res, 200, { vaultMaxMb: n });
      },
    },
    {
      // 7.2: may people switch off the idle sign-out of their browser (default yes)? Forbidden: it applies to all again.
      method: 'PUT', path: '/v3/admin/auto-abmeldung', admin: true, noClaude: true, browserOnly: true,
      run: async (c) => {
        const b = await readObject(c.req);
        if (typeof b.allowed !== 'boolean') throw new HttpError(400, 'bad_request', { field: 'allowed' });
        await c.service.setIdleOptOutAllowed(c.auth.userId, b.allowed);
        json(c.res, 200, { idleOptOut: b.allowed });
      },
    },
    {
      // 7.4.2: an admin grants one person 30 minutes without input before the sign-out (frei true), or refuses the
      // request / takes the time back (false). Works at once: the server asks the directory on every request.
      method: 'PUT', path: /^\/v3\/admin\/users\/([0-9a-f]{16})\/lange-abmeldung$/, admin: true, noClaude: true, browserOnly: true,
      run: async (c) => {
        const id = c.params[0] ?? '';
        if (!c.service.users.user(id)) throw new HttpError(404, 'not_found');
        const b = await readObject(c.req);
        if (typeof b.frei !== 'boolean') throw new HttpError(400, 'bad_request', { field: 'frei' });
        await c.service.grantLongIdle(c.auth.userId, id, b.frei);
        json(c.res, 200, { langeAbmeldung: c.service.users.user(id)?.langeAbmeldung ?? 'aus' });
      },
    },
    {
      // 8.3.0: only the owner, in the browser, opens or closes the home network for one person's cockpit sessions. Closing
      // works at once for running sessions too (the port filter forgets the person's system user).
      method: 'PUT', path: /^\/v3\/admin\/users\/([0-9a-f]{16})\/heimnetz$/, admin: true, owner: true, noClaude: true, browserOnly: true,
      run: async (c) => {
        const id = c.params[0] ?? '';
        if (!c.service.users.user(id)) throw new HttpError(404, 'not_found');
        const b = await readObject(c.req);
        if (typeof b.an !== 'boolean') throw new HttpError(400, 'bad_request', { field: 'an' });
        // Opening: the helper first, the wish is kept only when it worked. Closing: the wish goes first, then the helper
        // (closing never fails for the caller: with no helper or no cockpit user nothing is open).
        let offen: boolean | null = false;
        if (b.an) {
          try {
            offen = await c.service.ext.terminal.syncHeimnetz(id, true);
          } catch {
            throw new HttpError(409, 'heimnetz_unavailable', { message: 'Das Heimnetz ließ sich nicht freigeben: Für diese Person ist das Agenten-Cockpit auf dem Server nicht eingerichtet, oder seine Systemteile sind älter als 8.3.0.' });
          }
          await c.service.users.setHeimnetz(id, true);
        } else {
          await c.service.users.setHeimnetz(id, false);
          offen = await c.service.ext.terminal.syncHeimnetz(id, false).catch(() => false);
        }
        json(c.res, 200, { heimnetz: c.service.users.heimnetz(id), offen });
      },
    },
    {
      method: 'PATCH', path: /^\/v3\/users\/([0-9a-f]{16})$/, admin: true, noClaude: true, browserOnly: true,
      run: async (c) => {
        const b = await readObject(c.req);
        const u = await c.service.updateUser(c.params[0] ?? '', { ...(typeof b.name === 'string' ? { name: b.name } : {}), ...(b.role !== undefined ? { role: pick(b.role, SERVER_ROLES, 'role') } : {}) });
        // 8.1.0 (review H1): only the public fields, never mail passwords, MCP keys or the sealed key.
        json(c.res, 200, { user: { id: u.id, name: u.name, role: u.role, createdAt: u.createdAt } });
      },
    },
    {
      method: 'DELETE', path: /^\/v3\/users\/([0-9a-f]{16})$/, admin: true, noClaude: true, browserOnly: true,
      run: async (c) => {
        const id = c.params[0] ?? '';
        if (id === c.auth.userId) throw new HttpError(400, 'cannot_remove_self');
        if (!c.service.users.user(id)) throw new HttpError(404, 'not_found');
        try {
          await c.service.deleteUser(id);
        } catch (e) {
          if (e instanceof CryptoError) throw new HttpError(400, 'owner_stays');
          throw e;
        }
        json(c.res, 200, { ok: true });
      },
    },
    {
      // A pairing code for the first device of a user who has none yet (that user then sets up their own second factor).
      // For a user who already has devices only the user makes codes, in their own session (POST /v2/pairings).
      // 8.2.1 (audit A1): a code an admin makes for themself releases the new device past the factor: fresh code first.
      method: 'POST', path: /^\/v3\/users\/([0-9a-f]{16})\/pairing$/, admin: true, noClaude: true, browserOnly: true, freshCode: (c) => c.params[0] === c.auth.userId,
      run: async (c) => {
        const id = c.params[0] ?? '';
        const u = c.service.users.user(id);
        if (!u) throw new HttpError(404, 'not_found');
        if (id !== c.auth.userId && (u.mfaFile === 'mfa.bin' || c.service.users.devicesOf(id).length > 0)) throw new HttpError(403, 'user_has_devices');
        try {
          json(c.res, 201, await c.service.pairings.create(id === c.service.users.owner().id ? undefined : id, id !== c.auth.userId));
        } catch {
          throw new HttpError(429, 'too_many_open_codes');
        }
      },
    },

    // ---- devices ----
    {
      method: 'GET', path: '/v3/devices', noClaude: true,
      run: (c) => {
        const all = c.url.searchParams.get('all') === '1' && c.auth.role === 'admin';
        const lic = new Map(c.service.devices.devices().map((d) => [d.owner, d] as const));
        const devices = c.service.users.directory.data.devices
          .filter((d) => all || d.userId === c.auth.userId)
          .map((d) => {
            const l = lic.get(d.keyId);
            // `legacy`: a key from 6.0 or older that still seals the master key until it is used once (review 6.1, M2).
            return { keyId: d.keyId, userId: d.userId, kind: d.kind, name: d.name, createdAt: d.createdAt, lastUsed: l?.lastSeen ?? null, current: d.keyId === c.auth.keyId, legacy: c.service.keys.keystore?.isUserScoped(d.keyId) === false, ...revokeAt(c, d.keyId) };
          });
        json(c.res, 200, { devices });
      },
    },
    {
      method: 'PATCH', path: /^\/v3\/devices\/([0-9a-f]{16})$/, noClaude: true,
      run: async (c) => {
        const d = ownDevice(c);
        const b = await readObject(c.req);
        await c.service.users.renameDevice(d, str(b, 'name', 60));
        json(c.res, 200, { ok: true });
      },
    },
    {
      // 8.6.0 (security review): the person removes the screen-lock way of one of their own devices (browser device
      // list). No code: it only takes a way away, the device falls back to the authenticator code.
      method: 'DELETE', path: /^\/v3\/devices\/([0-9a-f]{16})\/finger$/, noClaude: true,
      run: async (c) => {
        const id = c.params[0] ?? '';
        if (c.service.users.device(id)?.userId !== c.auth.userId) throw new HttpError(404, 'not_found');
        json(c.res, 200, { removed: await c.service.fingerRemoveByKey(c.auth.userId, id) });
      },
    },
    {
      method: 'DELETE', path: /^\/v3\/devices\/([0-9a-f]{16})$/, noClaude: true,
      run: async (c) => {
        const d = ownDevice(c);
        if (d === c.auth.keyId) throw new HttpError(400, 'cannot_revoke_current');
        // Another admin cannot lock the owner out by revoking the owner's devices.
        if (c.service.users.device(d)?.userId === c.service.users.owner().id && c.auth.userId !== c.service.users.owner().id) throw new HttpError(403, 'owner_device');
        if (c.service.tokens().some((t) => t.id === d && t.reserve)) throw new HttpError(400, 'reserve_key');
        try {
          await c.service.revokeToken(d);
        } catch (e) {
          if (e instanceof CryptoError) throw new HttpError(400, 'cannot_revoke_last');
          throw e;
        }
        json(c.res, 200, { ok: true });
      },
    },
    {
      method: 'GET', path: /^\/v3\/devices\/([0-9a-f]{16})\/claude$/, noClaude: true,
      run: (c) => {
        const keyId = ownDevice(c, 'claude');
        json(c.res, 200, { rules: c.service.vaults.claudeRules(keyId), offers: c.service.vaults.claudeOffers(keyId), default: 'append', defaults: { personal: 'append', shared: 'none' } });
      },
    },
    {
      // 7.5.1: wider rules of a replaced connection wait as an offer; only the person takes them over or drops them.
      method: 'POST', path: /^\/v3\/devices\/([0-9a-f]{16})\/claude\/offers$/, noClaude: true, browserOnly: true,
      run: async (c) => {
        const keyId = ownDevice(c, 'claude');
        if (c.service.users.device(keyId)?.userId !== c.auth.userId) throw new HttpError(403, 'forbidden');
        const b = await readObject(c.req);
        if (typeof b.accept !== 'boolean') throw new HttpError(400, 'invalid');
        await c.service.vaults.answerClaudeOffers(keyId, b.accept);
        json(c.res, 200, { rules: c.service.vaults.claudeRules(keyId), offers: c.service.vaults.claudeOffers(keyId) });
      },
    },
    {
      // What one Claude connection may do in a vault or folder: none, read, append (default) or write (replace too).
      method: 'PUT', path: /^\/v3\/devices\/([0-9a-f]{16})\/claude$/, noClaude: true, browserOnly: true,
      run: async (c) => {
        // Only the person whose Claude connection it is decides what it may do (an admin may revoke it, not widen it).
        const keyId = ownDevice(c, 'claude');
        if (c.service.users.device(keyId)?.userId !== c.auth.userId) throw new HttpError(403, 'forbidden');
        const b = await readObject(c.req);
        const vaultId = str(b, 'vault', 16);
        if (!c.service.vaults.sees({ ...c.principal, claude: false }, vaultId)) throw new HttpError(404, 'not_found');
        const access = b.access === null ? null : pick(b.access, CLAUDE, 'access');
        // Review 8.2 (C4): a vault (shared, or somebody else's personal one) is opened to Claude only by its owners ("none"
        // and removing a rule stay open to all).
        if (access !== null && access !== 'none' && !ownsVault(c.service.vaults.dir, c.principal.userId, vaultId)) {
          throw new HttpError(403, 'owner_only', { message: 'Nur Besitzer dieses Tresors können Claude dort Zugriff geben. Bitte eine Besitzerin oder einen Besitzer des Tresors, das mit allen Mitgliedern abzustimmen.' });
        }
        await c.service.vaults.setClaudeRule(keyId, vaultId, typeof b.folder === 'string' ? b.folder : '', access);
        json(c.res, 200, { rules: c.service.vaults.claudeRules(keyId) });
      },
    },

    // ---- vaults ----
    { method: 'GET', path: '/v3/vaults', run: (c) => json(c.res, 200, { vaults: c.service.vaults.vaultsFor(c.principal) }) },
    {
      method: 'POST', path: '/v3/vaults', admin: true, noClaude: true,
      run: async (c) => {
        const b = await readObject(c.req);
        const v = await c.service.vaults.create(str(b, 'name', 80), 'shared', c.auth.userId);
        json(c.res, 201, { vault: { id: v.id, name: v.name, kind: v.kind } });
      },
    },
    {
      method: 'PATCH', path: rx(''), noClaude: true,
      run: async (c) => {
        const id = vaultAdmin(c);
        await c.service.vaults.rename(id, str(await readObject(c.req), 'name', 80));
        json(c.res, 200, { ok: true });
      },
    },
    {
      method: 'DELETE', path: rx(''), noClaude: true, browserOnly: true,
      run: async (c) => {
        const id = vaultAdmin(c);
        if (c.service.vaults.vault(id)?.kind === 'personal') throw new HttpError(400, 'personal_vault');
        await c.service.vaults.remove(id);
        await c.service.workspace.dropVault(id);
        await c.service.ext.dropVault(id);
        json(c.res, 200, { ok: true });
      },
    },
    // Names of the members are not for Claude (review 6.1, IR-8): they would go to the model for nothing.
    { method: 'GET', path: rx('/members'), noClaude: true, run: (c) => json(c.res, 200, { members: c.service.vaults.members(vaultOf(c)) }) },
    {
      method: 'PUT', path: new RegExp(`^/v3/vaults/${VAULT}/members/([0-9a-f]{16})$`), noClaude: true,
      run: async (c) => {
        const id = vaultAdmin(c);
        const b = await readObject(c.req);
        await c.service.vaults.setMember(id, c.params[1] ?? '', b.role === null ? null : pick(b.role, VAULT_ROLES, 'role'));
        json(c.res, 200, { members: c.service.vaults.members(id) });
      },
    },
    { method: 'GET', path: rx('/rules'), noClaude: true, run: (c) => json(c.res, 200, { rules: c.service.vaults.rules(vaultAdmin(c)) }) },
    {
      method: 'PUT', path: rx('/rules'), noClaude: true,
      run: async (c) => {
        const id = vaultAdmin(c);
        const b = await readObject(c.req);
        const userId = str(b, 'userId', 16);
        const target = typeof b.noteId === 'string' ? { noteId: b.noteId } : { folder: typeof b.folder === 'string' ? b.folder : '' };
        await c.service.vaults.setRule(id, userId, target, b.role === null ? null : pick(b.role, RULE_ROLES, 'role'));
        json(c.res, 200, { rules: c.service.vaults.rules(id) });
      },
    },

    // ---- notes ----
    {
      method: 'GET', path: rx('/notes'),
      run: (c) => {
        const v = vaultOf(c);
        json(c.res, 200, { rev: c.service.notes.visibleRevision(c.principal, v, 0), notes: c.service.notes.list(c.principal, v).map((n) => ({ ...noteMeta(n), write: writable(c, v, n) })) });
      },
    },
    {
      method: 'GET', path: rx('/note'),
      run: (c) => {
        const v = vaultOf(c);
        const n = c.service.notes.read(c.principal, v, c.url.searchParams.get('path') ?? '');
        if (!n) throw new HttpError(404, 'not_found');
        json(c.res, 200, { ...noteFull(n), write: writable(c, v, n) });
      },
    },
    { method: 'GET', path: rx(`/notes/${NOTE}`), run: (c) => { const v = vaultOf(c); const n = noteOf(c, v); json(c.res, 200, { ...noteFull(n), write: writable(c, v, n) }); } },
    // 6.3: one round of the live document over HTTP (the Android app; same messages and checks as the WebSocket).
    {
      method: 'POST', path: rx(`/notes/${NOTE}/sync`), noClaude: true, device: 'touch',
      run: async (c) => {
        const v = vaultOf(c);
        noteOf(c, v);
        const b = await readObject(c.req);
        const list = b.m;
        if (!Array.isArray(list) || list.length > MAX_SYNC_FRAMES) throw new HttpError(400, 'bad_request', { field: 'm' });
        const frames = list.map((x: unknown) => {
          if (typeof x !== 'string' || x.length > (MAX_SYNC_BYTES * 4) / 3 + 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(x)) throw new HttpError(400, 'bad_request', { field: 'm' });
          return new Uint8Array(Buffer.from(x, 'base64'));
        });
        if (b.epoch !== undefined && (typeof b.epoch !== 'string' || !/^[0-9a-f]{32}$/.test(b.epoch))) throw new HttpError(400, 'bad_request', { field: 'epoch' });
        // Changes only together with the epoch they belong to: an honest client knows it once it holds changes, and
        // changes of another document must never be merged (review 6.3, A-4). Sync step 1 alone needs none.
        if (b.epoch === undefined && frames.some((f) => f[0] === 0 && f[1] !== 0)) throw new HttpError(409, 'epoch_required');
        const r = await c.service.collab.syncOnce({ principal: c.principal, userName: c.auth.userName, vaultId: v, noteId: c.params[1] ?? '', device: requestContext(c.req).device ?? null, frames, ...(typeof b.epoch === 'string' ? { epoch: b.epoch } : {}) });
        const enc = (f: Uint8Array): string => Buffer.from(f.buffer, f.byteOffset, f.length).toString('base64');
        if ('stale' in r) throw new HttpError(409, 'epoch', { m: r.stale.map(enc) });
        if ('refused' in r) {
          const status = r.refused === CLOSE.forbidden ? 403 : r.refused === CLOSE.gone ? 404 : r.refused === CLOSE.tooLarge ? 413 : r.refused === CLOSE.rate ? 429 : 400;
          throw new HttpError(status, 'sync_refused', { close: r.refused });
        }
        json(c.res, 200, { m: r.frames.map(enc) });
      },
    },
    {
      // Writing a whole text needs the revision it was based on (null: a new note). A stale base is merged three ways;
      // when that is not possible the answer is 409 with the current note, to read again and retry.
      method: 'PUT', path: rx('/notes'),
      run: async (c) => {
        const id = vaultOf(c);
        const b = await readObject(c.req);
        if (!('baseRev' in b)) throw new HttpError(400, 'base_rev_required');
        if (typeof b.content !== 'string') throw new HttpError(400, 'bad_request', { field: 'content' });
        // merge: false refuses a stale base; 'copy' (6.4, the app's offline queue) keeps a refused text as a conflict
        // copy next to the note and names it in the 409; anything else merges three ways.
        const mode = b.merge === false ? 'reject' : b.merge === 'copy' ? 'copy' : 'merge';
        const r = await c.service.notes.write(c.principal, id, str(b, 'path'), b.content, baseRev(b.baseRev), mode);
        if (r.ok) return json(c.res, 200, { note: noteMeta(r.note), merged: r.merged === true });
        throw new HttpError(409, 'conflict', { current: r.current ? noteFull(r.current) : null, ...(mode === 'copy' ? { copy: r.copy ? noteMeta(r.copy) : null } : {}) });
      },
    },
    {
      method: 'POST', path: rx('/append'),
      run: async (c) => {
        const id = vaultOf(c);
        const b = await readObject(c.req);
        if (typeof b.text !== 'string') throw new HttpError(400, 'bad_request', { field: 'text' });
        json(c.res, 200, { note: noteMeta(await c.service.notes.append(c.principal, id, str(b, 'path'), b.text)) });
      },
    },
    {
      method: 'POST', path: rx(`/notes/${NOTE}/move`),
      run: async (c) => {
        const id = vaultOf(c);
        const n = noteOf(c, id);
        const b = await readObject(c.req);
        const r = await c.service.notes.move(c.principal, id, n.path, str(b, 'to'), b.baseRev === undefined ? 'any' : baseRev(b.baseRev));
        if (!r.ok) throw new HttpError(409, 'conflict', { current: r.current ? noteMeta(r.current) : null });
        json(c.res, 200, { note: noteMeta(r.note), updated: r.updated, skipped: r.skipped });
      },
    },
    {
      // Review 8.2 (C5): rename or move a whole folder in one call; the folder rules of Claude and of people go with it.
      method: 'POST', path: rx('/folders/move'), noClaude: true,
      run: async (c) => {
        const id = vaultOf(c);
        const b = await readObject(c.req);
        json(c.res, 200, await c.service.notes.moveFolder(c.principal, id, str(b, 'from', 300), str(b, 'to', 300)));
      },
    },
    {
      // Note composer (6.5): merge this note into another one; links follow, the note goes to the trash.
      method: 'POST', path: rx(`/notes/${NOTE}/merge`), noClaude: true, device: 'touch',
      run: async (c) => {
        const id = vaultOf(c);
        const n = noteOf(c, id);
        const b = await readObject(c.req);
        const into = c.service.notes.readById(c.principal, id, str(b, 'into', 16));
        if (!into) throw new HttpError(404, 'not_found');
        const r = await c.service.notes.merge(c.principal, id, n.path, into.path, b.at === 'start' ? 'start' : 'end');
        if (!r.ok) throw r.reason === 'readers' ? readersDiffer() : new HttpError(409, 'conflict');
        json(c.res, 200, { note: noteMeta(r.note), updated: r.updated, skipped: r.skipped });
      },
    },
    {
      // Note composer, extract selection (6.6, review 6.5c R65C-3b): the server puts the text into the target with the
      // readers check of merge; the page then replaces the selection in its live editor.
      method: 'POST', path: rx(`/notes/${NOTE}/extract`), noClaude: true, device: 'touch',
      run: async (c) => {
        const id = vaultOf(c);
        const n = noteOf(c, id);
        const b = await readObject(c.req);
        if (typeof b.text !== 'string' || b.text.length === 0 || b.text.length > 1_000_000) throw new HttpError(400, 'bad_request', { field: 'text' });
        const at = b.at === 'start' ? 'start' : 'end';
        let target: { into: string } | { newPath: string; content: string };
        if (typeof b.into === 'string') target = { into: str(b, 'into', 16) };
        else {
          if (typeof b.content !== 'string' || b.content.length > 2_000_000) throw new HttpError(400, 'bad_request', { field: 'content' });
          target = { newPath: str(b, 'path', 1000), content: b.content };
        }
        const r = await c.service.notes.extract(c.principal, id, n.id, b.text, target, at);
        if (!r.ok) throw r.reason === 'readers' ? readersDiffer() : r.reason === 'not_in_source' ? new HttpError(400, 'not_in_source') : new HttpError(409, 'conflict');
        json(c.res, 200, { note: noteMeta(r.note) });
      },
    },
    {
      // Create a note only when it is not there yet (6.6: daily notes, `/daily` links); idempotent, one at a time per
      // path, so two devices at the same moment get one note. 201 created, 200 it was there (its text is answered).
      method: 'POST', path: rx('/notes/ensure'), device: 'touch',
      run: async (c) => {
        const id = vaultOf(c);
        const b = await readObject(c.req);
        if (typeof b.content !== 'string') throw new HttpError(400, 'bad_request', { field: 'content' });
        const r = await c.service.notes.ensure(c.principal, id, str(b, 'path', 1000), b.content);
        if (!r) throw new HttpError(409, 'conflict', { current: null });
        json(c.res, r.created ? 201 : 200, { created: r.created, note: { ...noteFull(r.note), write: writable(c, id, r.note) } });
      },
    },
    {
      // A conflict copy the server places (review 6.4c, F1): next to the note, or 409 `no_copy` (the page then saves
      // the text in the person's personal vault). The page never names a copy in a shared vault itself.
      method: 'POST', path: rx('/conflict-copy'), noClaude: true, device: 'touch',
      run: async (c) => {
        const id = vaultOf(c);
        const b = await readObject(c.req);
        if (typeof b.content !== 'string') throw new HttpError(400, 'bad_request', { field: 'content' });
        const n = await c.service.notes.conflictCopy(c.principal, id, str(b, 'path', 1000), b.content);
        if (!n) throw new HttpError(409, 'no_copy');
        json(c.res, 201, { note: noteMeta(n) });
      },
    },
    {
      // Tag Wrangler (6.5): rename or merge a tag in every note the caller may write. `dry: true` only counts.
      method: 'POST', path: rx('/tags/rename'), noClaude: true, device: 'touch',
      run: async (c) => {
        const id = vaultOf(c);
        const b = await readObject(c.req);
        const from = cleanTagName(str(b, 'from', 210));
        const to = cleanTagName(str(b, 'to', 210));
        if (!from || !to) throw new HttpError(400, 'bad_tag');
        // Renaming a tag into one of its own children would rename again and again.
        if (to.toLowerCase().startsWith(`${from.toLowerCase()}/`)) throw new HttpError(400, 'bad_tag');
        const r = await c.service.notes.renameTag(c.principal, id, from, to, b.dry === true);
        json(c.res, 200, { notes: r.updated.length + r.skipped.length, updated: r.updated.length, skipped: r.skipped.length, merge: r.merge, ...(b.dry === true ? {} : { paths: r.updated }) });
      },
    },
    {
      // Work area per person and vault (6.5): layout, bookmarks, workspaces, homepage, recent notes, CSS snippets.
      method: 'GET', path: rx('/workspace'), noClaude: true, device: 'touch',
      run: async (c) => json(c.res, 200, await c.service.workspace.get(c.principal, c.service.notes, vaultOf(c))),
    },
    {
      method: 'PUT', path: rx('/workspace'), noClaude: true, device: 'touch',
      run: async (c) => {
        const id = vaultOf(c);
        json(c.res, 200, await c.service.workspace.put(c.principal, c.service.notes, id, await readObject(c.req)));
      },
    },
    {
      method: 'DELETE', path: rx(`/notes/${NOTE}`),
      run: async (c) => {
        const id = vaultOf(c);
        const n = noteOf(c, id);
        const raw = c.url.searchParams.get('baseRev');
        const r = await c.service.notes.remove(c.principal, id, n.path, raw === null ? 'any' : baseRev(Number(raw)));
        if (!r.ok) throw new HttpError(409, 'conflict', { current: r.current ? noteMeta(r.current) : null });
        json(c.res, 200, { note: { path: r.note.path, rev: r.note.rev, deleted: true } });
      },
    },
    {
      method: 'GET', path: rx(`/notes/${NOTE}/versions`),
      run: async (c) => {
        const id = vaultOf(c);
        const n = noteOf(c, id);
        json(c.res, 200, { versions: (await c.service.notes.versions(c.principal, id, n.path)).map((v) => ({ rev: v.rev, updatedAt: v.updatedAt, path: v.path })) });
      },
    },
    {
      method: 'GET', path: rx('/versions'),
      run: async (c) => {
        const id = vaultOf(c);
        const all = await c.service.notes.versions(c.principal, id, c.url.searchParams.get('path') ?? '');
        const rev = c.url.searchParams.get('rev');
        if (rev === null) return json(c.res, 200, { versions: all.map((v) => ({ rev: v.rev, updatedAt: v.updatedAt, path: v.path })) });
        const v = all.find((x) => x.rev === Number(rev));
        if (!v) throw new HttpError(404, 'not_found');
        json(c.res, 200, v);
      },
    },
    {
      method: 'POST', path: rx('/restore'),
      run: async (c) => {
        const id = vaultOf(c);
        const b = await readObject(c.req);
        if (typeof b.rev !== 'number') throw new HttpError(400, 'bad_request', { field: 'rev' });
        const r = await c.service.notes.restore(c.principal, id, str(b, 'path'), b.rev);
        if (!r.ok) throw new HttpError(409, 'conflict');
        json(c.res, 200, { note: noteMeta(r.note) });
      },
    },
    { method: 'GET', path: rx('/trash'), run: async (c) => json(c.res, 200, { trash: await c.service.notes.trash(c.principal, vaultOf(c)) }) },
    {
      // Erase a note with all versions for good (empty the trash for it, right to erasure).
      method: 'DELETE', path: rx('/trash'), noClaude: true,
      run: async (c) => {
        const done = await c.service.notes.purge(c.principal, vaultOf(c), c.url.searchParams.get('path') ?? '');
        if (!done) throw new HttpError(404, 'not_found');
        json(c.res, 200, { ok: true });
      },
    },
    {
      method: 'GET', path: rx('/changes'),
      run: (c) => {
        const id = vaultOf(c);
        const since = Number(c.url.searchParams.get('since') ?? '0');
        if (!Number.isInteger(since) || since < 0) throw new HttpError(400, 'bad_since');
        const changes = c.service.notes.changes(c.principal, id, since);
        // The cursor is the newest change the caller may see, so the number of hidden changes does not show (finding 8).
        const rev = changes.reduce((m, n) => Math.max(m, n.rev), since);
        json(c.res, 200, { rev, changes: changes.map((n) => (n.deleted ? { id: n.id, path: n.path, rev: n.rev, deleted: true } : { ...noteFull(n), write: writable(c, id, n) })) });
      },
    },
    { method: 'GET', path: rx('/events'), run: (c) => events(c, vaultOf(c), true) },

    // ---- 7.5: chat and presence of a shared vault (people only: never Claude, never a reserve key) ----
    {
      // Review 8.0.0 (M2): reading stays (one's own messages must stay findable to delete them); writing needs the module.
      method: 'GET', path: rx('/chat'), noClaude: true, device: 'touch',
      run: (c) => chatCall(c, (v) => {
        const after = Number(c.url.searchParams.get('after') ?? '0');
        json(c.res, 200, c.service.chat.list(c.principal, v, Number.isInteger(after) && after > 0 ? after : 0));
      }),
    },
    {
      method: 'POST', path: rx('/chat'), module: 'chat', noClaude: true, device: 'touch',
      run: (c) => chatCall(c, async (v) => {
        const b = await readObject(c.req);
        json(c.res, 201, { message: await c.service.chat.post(c.principal, v, b.text) });
      }),
    },
    {
      method: 'DELETE', path: rx('/chat/([0-9a-f]{16})'), noClaude: true, device: 'touch',
      run: (c) => chatCall(c, async (v) => {
        await c.service.chat.remove(c.principal, v, c.params[1] ?? '');
        json(c.res, 200, { ok: true });
      }),
    },
    {
      method: 'POST', path: rx('/chat/read'), module: 'chat', noClaude: true, device: 'touch',
      run: (c) => chatCall(c, async (v) => json(c.res, 200, { unread: await c.service.chat.markRead(c.principal, v, (await readObject(c.req)).seq) })),
    },
    {
      method: 'PUT', path: rx('/chat/settings'), module: 'chat', noClaude: true, device: 'touch',
      run: (c) => chatCall(c, async (v) => json(c.res, 200, { retentionDays: await c.service.chat.setRetention(c.principal, v, (await readObject(c.req)).days) })),
    },
    { method: 'GET', path: rx('/presence'), module: 'chat', noClaude: true, device: 'touch', run: (c) => chatCall(c, (v) => json(c.res, 200, { people: c.service.chat.presence(c.principal, v) })) },

    // ---- index ----
    // 7.5 "Meine Aufgaben": tasks naming the caller over every vault they see (open first; `status=all` adds done ones).
    {
      method: 'GET', path: '/v3/tasks/mine', module: 'aufgaben', noClaude: true,
      run: (c) => json(c.res, 200, myTasks(c.service.vaults, c.principal, c.auth.userName, c.url.searchParams.get('status') === 'all' ? 'all' : 'open')),
    },
    { method: 'GET', path: rx(`/notes/${NOTE}/backlinks`), run: (c) => { const v = vaultOf(c); const n = noteOf(c, v); json(c.res, 200, { backlinks: c.service.vaults.index(v).backlinks(n.id, read(c, v)).map((b) => ({ id: b.id, path: b.path, links: b.links.map((l) => ({ link: l.raw, line: l.line, embed: l.embed })) })) }); } },
    { method: 'GET', path: rx(`/notes/${NOTE}/links`), run: (c) => { const v = vaultOf(c); const n = noteOf(c, v); json(c.res, 200, { links: c.service.vaults.index(v).outgoing(n.id, read(c, v)) }); } },
    { method: 'GET', path: rx(`/notes/${NOTE}/meta`), run: (c) => { const v = vaultOf(c); const n = noteOf(c, v); json(c.res, 200, { meta: c.service.vaults.index(v).meta(n.id) }); } },
    { method: 'GET', path: rx('/tags'), run: (c) => { const v = vaultOf(c); const tag = c.url.searchParams.get('tag'); json(c.res, 200, tag ? { tag, notes: c.service.vaults.index(v).withTag(tag, read(c, v)) } : { tags: c.service.vaults.index(v).tags(read(c, v)) }); } },
    { method: 'GET', path: rx('/properties'), run: (c) => { const v = vaultOf(c); const name = c.url.searchParams.get('name'); json(c.res, 200, name ? { name, notes: c.service.vaults.index(v).withProperty(name, read(c, v)) } : { properties: c.service.vaults.index(v).properties(read(c, v)) }); } },
    {
      method: 'GET', path: rx('/tasks'), module: 'aufgaben',
      run: (c) => {
        const v = vaultOf(c);
        const s = c.url.searchParams.get('status');
        json(c.res, 200, { tasks: c.service.vaults.index(v).tasks(read(c, v), s === 'open' || s === 'done' ? s : 'all') });
      },
    },
    // 7.5: open and done tasks per person (`@Name` in the task line), only from notes the caller may read; members'
    // names are not for Claude (review 6.1, IR-8).
    { method: 'GET', path: rx('/tasks/overview'), module: 'aufgaben', noClaude: true, run: (c) => json(c.res, 200, { people: taskOverview(c.service.vaults, c.principal, vaultOf(c)) }) },
    { method: 'GET', path: rx('/unresolved'), run: (c) => { const v = vaultOf(c); json(c.res, 200, { unresolved: c.service.vaults.index(v).unresolved(read(c, v)) }); } },
    {
      method: 'GET', path: rx('/resolve'),
      run: (c) => {
        const v = vaultOf(c);
        const r = c.service.vaults.index(v).resolve(c.url.searchParams.get('link') ?? '', c.url.searchParams.get('from') ?? '', read(c, v));
        // Probing names must not tell which hidden notes exist: a target the person may not read is "unresolved" here.
        json(c.res, 200, r === null || r === 'no_access' ? { status: 'unresolved' } : { status: 'resolved', ...r });
      },
    },
    {
      // 6.4: Obsidian search syntax (core/query), rights-filtered; hits with highlighted snippets.
      method: 'GET', path: rx('/query'),
      run: async (c) => {
        const v = vaultOf(c);
        const p = c.url.searchParams;
        const limit = Number(p.get('limit') ?? '200');
        const snippets = Number(p.get('snippets') ?? '5');
        const r = await runSearch(c, v, { q: p.get('q') ?? '', sort: parseSort(p.get('sort')), limit: Number.isInteger(limit) && limit > 0 ? Math.min(limit, 1000) : 200, matchCase: p.get('case') === '1', snippets: Number.isInteger(snippets) && snippets >= 0 ? Math.min(snippets, 20) : 5 });
        json(c.res, 200, r);
      },
    },
    {
      // 6.7: a base (.base file by path or the YAML of a `base` block), computed with the caller's rights.
      method: 'POST', path: rx('/base'), module: 'ansichten',
      run: async (c) => {
        const v = vaultOf(c);
        const b = await readObject(c.req);
        const req = baseRequest(b);
        // Review 6.9c (R69C-5): the rows for a view type of an extension, computed with the extension's folders too.
        if (b.ext !== undefined) req.scope = extScope(c, v, b.ext);
        // 6.8: also the export formats of an Ansicht (html, rows = JSON rows, xlsx = JSON with the workbook as base64).
        const format = b.format === 'csv' || b.format === 'markdown' || b.format === 'html' || b.format === 'rows' || b.format === 'xlsx' ? b.format : 'json';
        const title = typeof b.title === 'string' && b.title.length <= 200 ? b.title : 'Ansicht';
        // The answer is made inside the person's budget and refused above 8 MB (review 6.7c, R67C-3).
        const text = bases(() => c.service.bases.run(c.principal, v, req, format === 'csv' ? toCsv : format === 'markdown' ? toMarkdown : format === 'html' ? (r) => toHtmlDocument(r, title)
          : format === 'rows' ? toJsonRows : format === 'xlsx' ? (r) => JSON.stringify({ data: Buffer.from(toXlsxTable(r, title, (d) => deflateRawSync(d))).toString('base64') }) : (r) => JSON.stringify(r)));
        send(c, format === 'xlsx' || format === 'rows' ? 'json' : format, text);
      },
    },
    {
      // 6.7: Dataview query (DQL subset, no JavaScript).
      method: 'POST', path: rx('/dql'), module: 'ansichten',
      run: async (c) => {
        const v = vaultOf(c);
        const b = await readObject(c.req);
        const q = str(b, 'q', 8000);
        send(c, 'json', bases(() => c.service.bases.dql(c.principal, v, q, optPath(b, 'this'), (r) => JSON.stringify(r))));
      },
    },
    {
      // 6.7: tasks across the vault (Tasks plugin query; without `q` the open tasks by due date).
      method: 'POST', path: rx('/tasks/query'), module: 'aufgaben',
      run: async (c) => {
        const v = vaultOf(c);
        const b = await readObject(c.req);
        const q = typeof b.q === 'string' && b.q.length <= 8000 ? b.q : null;
        send(c, 'json', bases(() => c.service.bases.tasks(c.principal, v, q, (r) => JSON.stringify(r))));
      },
    },
    {
      // 6.7: one property of a note (table cell, Kanban card): only its lines change; open editors get it via Yjs.
      method: 'POST', path: rx(`/notes/${NOTE}/property`),
      run: async (c) => {
        const v = vaultOf(c);
        const b = await readObject(c.req);
        const name = str(b, 'name', 100);
        const value = b.remove === true ? undefined : propertyValue(b.value);
        const r = await basesAsync(() => c.service.bases.setProperty(c.principal, v, c.params[1] ?? '', name, value));
        if (!r.ok) throw new HttpError(409, 'conflict');
        json(c.res, 200, { note: noteMeta(r.note) });
      },
    },
    {
      // 6.7: check or uncheck a task (Tasks, Dataview TASK) when the line still holds the text the page showed.
      method: 'POST', path: rx(`/notes/${NOTE}/task`),
      run: async (c) => {
        const v = vaultOf(c);
        const b = await readObject(c.req);
        const line = b.line;
        if (typeof line !== 'number' || !Number.isInteger(line) || line < 0 || typeof b.text !== 'string' || typeof b.done !== 'boolean') throw new HttpError(400, 'bad_request');
        const text = b.text;
        const done = b.done;
        const r = await basesAsync(() => c.service.bases.toggleTask(c.principal, v, c.params[1] ?? '', line, text, done));
        if (!r || !r.ok) throw new HttpError(409, 'conflict');
        json(c.res, 200, { note: noteMeta(r.note) });
      },
    },
    {
      // Plain text search of 6.0 (kept for older pages and scripts), now on the query engine as one phrase.
      method: 'GET', path: rx('/search'),
      run: async (c) => {
        const v = vaultOf(c);
        const q = c.url.searchParams.get('q') ?? '';
        if (!q || q.length > 200) throw new HttpError(400, 'bad_query');
        const r = await runSearch(c, v, { q: phrase(q), limit: 100, snippets: 1 });
        json(c.res, 200, { hits: r.hits.map((h) => ({ id: c.service.vaults.store(v).get(h.path)?.id ?? '', path: h.path, snippet: (h.snippets[0]?.text ?? '').replace(/\s+/g, ' ') })) });
      },
    },

    // ---- attachments ----
    { method: 'GET', path: rx('/files'), run: (c) => { const v = vaultOf(c); json(c.res, 200, { files: c.service.vaults.filesOf(v).filter((f) => c.service.vaults.canReadFile(c.principal, f.hash)) }); } },
    { method: 'GET', path: rx('/files/([0-9a-f]{64})'), run: (c) => { vaultOf(c); return fileGet(c, c.params[1] ?? ''); } },
    { method: 'PUT', path: rx('/files/([0-9a-f]{64})'), run: (c) => filePut(c, c.params[1] ?? '', vaultOf(c)) },
    {
      // Takes an attachment out of the vault; the file is deleted for good when no vault keeps it.
      method: 'DELETE', path: rx('/files/([0-9a-f]{64})'), noClaude: true,
      run: async (c) => {
        const v = vaultOf(c);
        const hash = c.params[1] ?? '';
        if (!c.service.vaults.can(c.principal, v, '', 'overwrite')) throw new HttpError(403, 'forbidden');
        // Every note of the vault that uses the attachment must be one the caller may change (review 6.0, finding 9):
        // else an editor locked out of a folder could delete the pictures of the notes in it.
        const users = c.service.vaults.notesUsingFile(v, hash);
        if (users.some((n) => !c.service.vaults.can(c.principal, v, n.path, 'overwrite', n.id))) throw new HttpError(403, 'forbidden');
        if (!(await c.service.vaults.unassignFile(hash, v))) throw new HttpError(404, 'not_found');
        json(c.res, 200, { ok: true });
      },
    },
    {
      method: 'POST', path: '/v3/admin/files/gc', admin: true, noClaude: true,
      run: async (c) => {
        const b = await readObject(c.req);
        const r = await c.service.vaults.collectGarbage(b.dry !== false);
        // Names and hashes only for vaults the admin sees; attachments of other people's vaults are only counted.
        const sees = (v: string): boolean => c.service.vaults.sees(c.principal, v);
        const shown = r.removed.filter((x) => x.vaults.every(sees));
        json(c.res, 200, { removed: shown, hidden: r.removed.length - shown.length, bytes: r.bytes });
      },
    },
    {
      // 6.8: folder and vault exports and the "Umzug" packages (?target=markdown|obsidian|logseq|notion|joplin|enex,
      // ?folder=, ?as=json for the app). Same rights as viewing; never for Claude keys; GET changes nothing.
      method: 'GET', path: rx('/export'), noClaude: true,
      run: async (c) => {
        const v = vaultOf(c);
        // 8.0.0: the plain export (the person's notes as a ZIP, "Meine Daten") is never switched off; only the move into
        // another program (an export target) belongs to the module Import und Umzug.
        if (c.url.searchParams.has('target') && !c.service.users.moduleOn(c.auth.userId, 'umzug')) throw new HttpError(404, 'module_off');
        try {
          await runExport(c.service, c.res, v, c.principal, c.url.searchParams);
        } catch (e) {
          if (e instanceof ExportError) throw new HttpError(e.status, e.code);
          throw e;
        }
      },
    },
    // The 5.x archive of a migrated server (review 6.0, finding 10): shown to the owner with the advice to delete it.
    { method: 'GET', path: '/v3/admin/archive', owner: true, noClaude: true, device: 'none', run: async (c) => json(c.res, 200, await archiveInfo(c.service.dataDir)) },
    {
      method: 'DELETE', path: '/v3/admin/archive', owner: true, noClaude: true, browserOnly: true, device: 'none',
      run: async (c) => {
        try {
          json(c.res, 200, { deleted: await purgeArchive(c.service.dataDir) });
        } catch {
          throw new HttpError(409, 'migration_unfinished');
        }
      },
    },
    {
      method: 'POST', path: rx('/import'), module: 'umzug',
      run: async (c) => {
        const v = vaultOf(c);
        if (!c.service.vaults.can(c.principal, v, '', 'append')) throw new HttpError(403, 'forbidden');
        const announced = Number(c.req.headers['content-length']);
        if (Number.isFinite(announced) && announced > MAX_UPLOAD_BYTES) {
          c.res.setHeader('connection', 'close');
          throw new HttpError(413, 'too_large', { maxBytes: MAX_UPLOAD_BYTES });
        }
        const body = await readBytes(c.req, MAX_UPLOAD_BYTES);
        json(c.res, 200, await runWebImport(c.service, c.url.searchParams.get('name') ?? '', new Uint8Array(body), c.url.searchParams.get('dry') === '1', c.url.searchParams.get('dates') === '1', { vaultId: v, principal: c.principal }));
      },
    },
  ];
}

async function sendPersonal(c: Call, userId: string, forAdmin = false): Promise<void> {
  const data = await c.service.personalData(userId, forAdmin);
  const body = Buffer.from(`${JSON.stringify(data, null, 2)}\n`);
  c.res.writeHead(200, {
    'content-type': 'application/json; charset=utf-8',
    'content-disposition': `attachment; filename="backsAIde-Auskunft-${new Date().toISOString().slice(0, 10)}.json"`,
    'content-length': body.length,
    'cache-control': 'no-store',
  });
  c.res.end(body);
}

/** When an old key (6.0 or older) of a member will be revoked if it stays unused (review 6.1, IR-7). */
function revokeAt(c: Call, keyId: string): { revokeAt?: string } {
  const t = c.service.staleRevokeAt(keyId);
  return t === null ? {} : { revokeAt: new Date(t).toISOString() };
}

/** A device of the caller (admins: any). `kind` limits it to one kind. */
function ownDevice(c: Call, kind?: 'claude'): string {
  const id = c.params[0] ?? '';
  const d = c.service.users.device(id);
  if (!d || (d.userId !== c.auth.userId && c.auth.role !== 'admin') || (kind && d.kind !== kind)) throw new HttpError(404, 'not_found');
  return id;
}


/** Runs a search for the caller; maps the engine's errors to HTTP answers. */
async function runSearch(c: Call, vaultId: string, req: QueryRequest): Promise<QueryResult> {
  try {
    return await c.service.query.run(c.principal, vaultId, req);
  } catch (e) {
    if (e instanceof QueryBusy) throw new HttpError(429, 'query_budget', { retryAfter: e.retryAfter }, { 'retry-after': String(e.retryAfter) });
    if (e instanceof QueryError && e.code === 'too_large') throw new HttpError(413, 'too_large', { reason: e.code });
    if (e instanceof QueryError) throw new HttpError(e.code === 'timeout' ? 422 : 400, e.code === 'timeout' ? 'query_timeout' : 'bad_query', { reason: e.code });
    throw e;
  }
}

/** A text as one quoted phrase of the search syntax. */
export function phrase(text: string): string {
  return `"${text.replace(/[\\"]/g, (ch) => '\\' + ch)}"`;
}

// ---- 6.7: bases, Dataview, tasks ----

function optPath(b: Record<string, unknown>, key: string): string | null {
  const v = b[key];
  return typeof v === 'string' && v !== '' && v.length <= 1024 ? v : null;
}

/**
 * The folders of an extension that runs here for this person and declares a view type (`ext:<id>:<view>`); 404 for
 * anything else (the same for unknown, switched off and without view types).
 */
function extScope(c: Call, vaultId: string, ext: unknown): (path: string) => boolean {
  if (typeof ext !== 'string' || !/^[a-z][a-z0-9-]{1,39}$/.test(ext)) throw new HttpError(404, 'not_found');
  let eff;
  try {
    eff = c.service.ext.rights.effective(c.principal, vaultId, ext);
  } catch {
    throw new HttpError(404, 'not_found');
  }
  if (eff.manifest.contributes.baseViews.length === 0) throw new HttpError(404, 'not_found');
  const perms = eff.perms;
  return (path) => perms.canRead(path);
}

/** The body of POST /base, checked. */
function baseRequest(b: Record<string, unknown>): BaseRequest {
  const req: BaseRequest = {};
  if (typeof b.source === 'string') {
    if (b.source.length > 256 * 1024) throw new HttpError(413, 'too_large');
    req.source = b.source;
  }
  const path = optPath(b, 'path');
  if (path) req.path = path;
  if (req.source === undefined && !req.path) throw new HttpError(400, 'bad_request', { field: 'source' });
  if (typeof b.view === 'string' && b.view.length <= 200) req.view = b.view;
  else if (typeof b.view === 'number' && Number.isInteger(b.view) && b.view >= 0) req.view = b.view;
  const self = optPath(b, 'this');
  if (self) req.thisPath = self;
  if (typeof b.search === 'string' && b.search.length <= 200) req.search = b.search;
  if (Array.isArray(b.sort)) {
    req.sort = b.sort.slice(0, 20).flatMap((s: unknown) => {
      if (!isObj(s) || typeof s.property !== 'string' || s.property.length > 200) return [];
      return [{ property: s.property, direction: s.direction === 'DESC' ? ('DESC' as const) : ('ASC' as const) }];
    });
  }
  if (typeof b.maxRows === 'number' && Number.isInteger(b.maxRows) && b.maxRows > 0) req.maxRows = b.maxRows;
  return req;
}

/** A property value from JSON: text, number, yes/no, empty, or a list of those. */
function propertyValue(v: unknown): PropertyValue {
  const scalar = (x: unknown): PropertyValue => {
    if (x === null || typeof x === 'boolean') return x;
    if (typeof x === 'number' && Number.isFinite(x)) return x;
    if (typeof x === 'string' && x.length <= 10_000) return x;
    throw new HttpError(400, 'bad_request', { field: 'value' });
  };
  if (Array.isArray(v)) {
    if (v.length > 1000) throw new HttpError(400, 'bad_request', { field: 'value' });
    return v.map(scalar);
  }
  return scalar(v);
}

/** A finished answer of a base, DQL or tasks route. */
function send(c: { res: ServerResponse }, format: 'json' | 'csv' | 'markdown' | 'html', text: string): void {
  // An HTML export is data for a download; this origin never shows it as a page.
  const type = format === 'csv' ? 'text/csv' : format === 'markdown' ? 'text/markdown' : format === 'html' ? 'text/plain' : 'application/json';
  c.res.writeHead(200, { 'content-type': `${type}; charset=utf-8`, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'content-length': Buffer.byteLength(text) });
  c.res.end(text);
}

function baseHttpError(e: unknown): unknown {
  if (e instanceof BaseBusy) return new HttpError(429, 'base_budget', { retryAfter: e.retryAfter }, { 'retry-after': String(e.retryAfter) });
  if (e instanceof BaseFailure) {
    if (e.code === 'not_found') return new HttpError(404, 'not_found');
    if (e.code === 'bad_base' || e.code === 'bad_request') return new HttpError(400, e.code, { message: e.message.slice(0, 300) });
    if (e.code === 'too_large') return new HttpError(413, 'too_large', { message: e.message });
    return new HttpError(422, e.code);
  }
  return e;
}

function bases<T>(fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    throw baseHttpError(e);
  }
}

async function basesAsync<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    throw baseHttpError(e);
  }
}
