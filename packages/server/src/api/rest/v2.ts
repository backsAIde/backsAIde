import { createHash } from 'node:crypto';
import { PROBE_MAX_VAULT } from '../../app/probe.js';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { CryptoError } from '../../crypto/envelope.js';
import { LEGAL_DOCS, legalText, type LegalDoc } from '../../legal.js';
import { checkOperator } from '../../operator.js';
import { isOwnProbe } from '../../zustand/probes.js';
import { isNonce, isTlsPin } from '../../ausweis.js';
import { isLinkToken } from '../../mail/links.js';
import { SlidingLimit } from '../../throttle.js';
import { disposition, exportsRunning } from '../../umzug/stream.js';
import { EDITION, INTERN, VERSION } from '../../version.generated.js';
import { streamExport } from '../../export.js';
import { BackupError, RESTORE_MAX_BYTES, answerOffer, backupBusy, backupFileName, backupOffer, readConfig, readStatus, streamBackup, writeConfig } from '../../backup.js';
import { clientAddress, isSecure } from '../../netinfo.js';
import { requestContext } from '../../reqctx.js';
import type { UpdateControl } from '../../update/control.js';
import { AutoUpdateError } from '../../update/auto.js';
import { MAX_UPLOAD_BYTES, importBusy, runWebImport } from '../../webimport.js';
import { MAX_SKILL_UPLOAD, runSkillImport } from '../../skills/importer.js';
import { SkillError, cleanFolder } from '../../skills/skillmd.js';
import { FileError, cleanFileName } from '../../vault/files.js';
import type { NoteRecord } from '../../vault/vault.js';
import { cleanFolder as cleanVaultFolder } from '../../app/vaults.js';
import type { Service } from '../../service.js';
import { blocked, busy, denied, deviceGate, type Call, type Route } from './router.js';
import { DeviceLimitError } from '../../app/users.js';
import { HttpError, cookie, decodeLabel, isObj, json, readBytes, readJson } from './util.js';
import { OPEN_SOURCE_NOTE, legacyLicense, legacyServerState } from './legacy-license.js';

/**
 * REST v2. Since 6.4 its note part only reads (GET notes, changes, note, files) for apps from before 6.3; their write
 * paths answer 410 `app_update_required`. The account and administration routes (session, codes, keys, licence,
 * settings, backup, update, skills, export, import) stay the API of the page until they move to v3. It works
 * on the caller's personal vault, with the same rights checks as v3 (the personal vault belongs to its user).
 */

const HEARTBEAT_MS = 25_000;
/** 8.5.0: public mail link downloads and wake requests per sender and minute (256-bit links cannot be guessed; this protects a Pi). */
const linkLimit = new SlidingLimit(20);
const weckLimit = new SlidingLimit(20);
/** 8.5.0 (security review, finding 12): every identity answer costs a signature. */
const ausweisLimit = new SlidingLimit(60);
/** 8.5.0 (security review, finding 4): link downloads at the same time (each holds the whole file in memory). */
const LINK_PARALLEL = 2;
let linkActive = 0;

export interface V2Env {
  updater?: UpdateControl;
  selfTls: () => { pin: string; certPem: string; lan?: string[] } | null;
  /** 8.6.0: public address of the server ("https://host") or null; pairing links and QR codes use it. */
  publicOrigin?: () => string | null;
}

const meta = (n: NoteRecord): { path: string; rev: number; updatedAt: string; deleted: boolean } => ({ path: n.path, rev: n.rev, updatedAt: n.updatedAt, deleted: n.deleted });
const full = (n: NoteRecord): NoteRecord => ({ path: n.path, content: n.content, rev: n.rev, updatedAt: n.updatedAt, deleted: n.deleted });

/** The caller's own vault, which v2 works on. */
const own = (c: Call): string => c.service.personalVault(c.session.userId);

export function v2Routes(env: V2Env): Route[] {
  // 9.0.0: set once a restart was asked for; a second request in the remaining half second is refused. Review 9.0.0
  // (L4): shared by both restart routes, so they never close the service twice.
  let restarting = false;
  // Review 9.0.0 (L4): a restart would cut off what is running; refused with 409 `busy` until it is done.
  const restartBusy = (service: Service): string | null =>
    backupBusy() ? 'backup_download' : service.restartBlocker ?? (exportsRunning() > 0 ? 'export' : importBusy() ? 'import' : null);
  /** The updater's restart, or 409 `no_self_restart` where nobody would start the process again. */
  const selfRestart = (): (() => void) => {
    const restart = env.updater?.restartsItself === true ? env.updater.restartNow : undefined;
    if (!restart) throw new HttpError(409, 'no_self_restart');
    return restart;
  };
  /** Flushes the stores and ends the process half a second after the answer went out. */
  // Security review 9.0.0: something that started in the half second before (a backup download, an export, an import)
  // is not cut off; the restart waits for it, checked once a second, at most ten minutes.
  const restartSoon = (service: Service, restart: () => void): void => {
    const deadline = Date.now() + 600_000;
    const attempt = (): void => {
      if (restartBusy(service) && Date.now() < deadline) { setTimeout(attempt, 1000).unref(); return; }
      void service.close().catch(() => undefined).finally(() => restart());
    };
    setTimeout(attempt, 500).unref();
  };
  const r: Route[] = [
    {
      method: 'GET', path: '/v2/health', public: true,
      run: ({ res, service, url }) => {
        const t = env.selfTls();
        json(res, 200, { ok: true, locked: service.isLocked, setup: service.awaitingSetup, ...(service.migrationBlocked ? { migrationBlocked: true } : {}), protocol: 2, api: 3, version: VERSION, edition: EDITION, ...(INTERN ? { intern: true } : {}), ...(isOwnProbe(url.searchParams.get('selbsttest')) ? { selbsttest: true } : {}), operator: service.operator.publicData()?.name ?? null, ...(t ? { pin: t.pin, lan: t.lan ?? [] } : {}), ausweis: service.ausweis.fingerprint, publicUrl: env.publicOrigin?.() ?? null, ...(service.probe.enabled ? { probe: true } : {}) });
      },
    },
    {
      // 8.5.0: a file too large for a mail, shared by its owner with a link (mail/links.ts). No sign-in; only a download,
      // never shown under this origin; nothing cached; the address does not travel on as a referrer.
      method: 'GET', path: /^\/v2\/link\/([A-Za-z0-9_-]{43})$/, public: true,
      run: async ({ res, service, req, params }) => {
        if (!linkLimit.allow(clientAddress(req))) throw new HttpError(429, 'too_many_attempts');
        const token = params[0] ?? '';
        if (!isLinkToken(token)) throw new HttpError(404, 'not_found');
        if (!service.links.ready) throw new HttpError(503, 'locked', { message: 'Der Server ist gerade gesperrt. Bitte später noch einmal versuchen.' });
        if (linkActive >= LINK_PARALLEL) throw new HttpError(503, 'busy', { message: 'Gerade laufen schon Downloads. Bitte gleich noch einmal versuchen.' });
        linkActive++;
        res.on('close', () => linkActive--);
        const r = await service.links.use(token);
        if (!r) throw new HttpError(404, 'not_found', { message: 'Diesen Link gibt es nicht (mehr): abgelaufen oder vom Absender gesperrt.' });
        const owner = { userId: r.userId, keyId: '', claude: false };
        if (!service.users.user(r.userId) || !service.vaults.sees(owner, r.vault) || !service.vaults.canReadFile(owner, r.hash)) throw new HttpError(404, 'not_found', { message: 'Diesen Link gibt es nicht (mehr).' });
        const f = await service.files.get(r.hash);
        if (!f) throw new HttpError(404, 'not_found');
        res.writeHead(200, {
          'content-type': 'application/octet-stream',
          'content-length': f.data.length,
          'content-disposition': disposition(r.name),
          'x-content-type-options': 'nosniff',
          'content-security-policy': "default-src 'none'; sandbox",
          'referrer-policy': 'no-referrer',
          'cache-control': 'no-store',
          'x-robots-tag': 'noindex, nofollow',
        });
        res.end(f.data);
      },
    },
    {
      // 8.5.0: Weckposten. Wakes a computer the admin listed (Verwaltung); the same answer whether listed or not.
      method: 'POST', path: '/v2/wecken', public: true,
      run: async ({ res, service, req }) => {
        if (!weckLimit.allow(clientAddress(req))) throw new HttpError(429, 'too_many_attempts');
        const b = await readJson(req).catch(() => ({}));
        void service.weckposten.wake(isObj(b) ? b.mac : undefined).catch(() => undefined);
        json(res, 202, { ok: true });
      },
    },
    {
      // 8.5.0: the server signs the caller's nonce with its identity key. Public and before any sign-in on purpose:
      // clients ask this before they send a key, a pairing code or a device secret. The fingerprint in /v2/health
      // alone proves nothing (anybody can copy it); only the signature does. Bound to the TLS key the client sees
      // (`tls`), so another server cannot pass the question on to this one and use the answer.
      method: 'GET', path: '/v2/ausweis', public: true,
      run: async ({ res, service, url, req }) => {
        if (!ausweisLimit.allow(clientAddress(req))) throw new HttpError(429, 'too_many_attempts');
        const nonce = url.searchParams.get('nonce');
        const tls = url.searchParams.get('tls');
        if (!isNonce(nonce) || !isTlsPin(tls)) throw new HttpError(400, 'bad_nonce');
        let own = await service.tlsPins.pins();
        if (own.length && !own.includes(tls)) own = await service.tlsPins.refresh();
        // Second review 8.5.0 (finding 3): keys named by the owner but none found: no identity rather than an unbound one.
        if (!own.length && service.tlsPins.explicit) throw new HttpError(503, 'no_tls_known');
        const a = service.ausweis.answer(nonce, tls, own);
        // The TLS key the client sees is not this server's: the question was relayed by another server. Nothing is signed.
        if (a === 'not_mine') throw new HttpError(409, 'not_my_tls');
        if (!a) throw new HttpError(503, 'no_identity');
        res.setHeader('cache-control', 'no-store');
        json(res, 200, a);
      },
    },
    {
      method: 'GET', path: '/v2/tls/cert.pem', public: true,
      run: ({ res }) => {
        const t = env.selfTls();
        if (!t) throw new HttpError(404, 'not_found');
        res.writeHead(200, { 'content-type': 'application/x-pem-file', 'content-disposition': 'attachment; filename="backsAIde-Heimnetz.crt"', 'cache-control': 'no-store' });
        res.end(t.certPem);
      },
    },
    {
      method: 'GET', path: '/v2/operator', public: true,
      run: ({ res, service }) => json(res, 200, { configured: service.operator.configured, operator: service.operator.publicData(), locked: service.isLocked, setup: service.awaitingSetup, serverId: service.publicServerId, emergencyReadyAt: service.reserveStatus().emergencyReadyAt }),
    },
    {
      method: 'GET', path: /^\/v2\/legal\/(.+)$/, public: true,
      run: ({ res, service, params }) => {
        const doc = params[0] ?? '';
        if (!(LEGAL_DOCS as readonly string[]).includes(doc)) throw new HttpError(404, 'not_found');
        json(res, 200, legalText(doc as LegalDoc, service.operator.publicData()));
      },
    },
    {
      // Only an admin sets who runs the server (the imprint and the legal texts name them).
      method: 'POST', path: '/v2/operator', noClaude: true, device: 'none', admin: true,
      run: async ({ req, res, service }) => {
        const b = await readJson(req);
        if (!isObj(b) || b.accepted !== true) throw new HttpError(400, 'not_accepted');
        const c = checkOperator(b);
        if (!c.ok) throw new HttpError(400, 'invalid', { field: c.field });
        if (!(await service.setOperator(c.value, c.publish))) throw new HttpError(409, 'already_set');
        json(res, 201, { ok: true, operator: c.value, publish: service.operator.publishing });
      },
    },
    {
      // The owner confirms a newer version of the operator's duties (6.1: further users).
      method: 'POST', path: '/v2/operator/reconfirm', device: 'none', noClaude: true, browserOnly: true, owner: true,
      run: async (c) => {
        const b = await readJson(c.req);
        if (!isObj(b) || b.accepted !== true) throw new HttpError(400, 'not_accepted');
        const k = c.service.keys.masterKey;
        if (!k || !(await c.service.operator.reconfirm(k))) throw new HttpError(409, 'not_set');
        json(c.res, 200, { ok: true, textVersion: c.service.operator.info()?.textVersion ?? null });
      },
    },
    {
      method: 'GET', path: '/v2/operator/own', device: 'none', noClaude: true, admin: true,
      // Only the owner (first admin) confirms newer terms.
      run: (c) => json(c.res, 200, { operator: c.service.operator.ownData(), publish: c.service.operator.publishing, reconfirm: c.service.operator.needsReconfirm && c.service.users.user(c.auth.userId)?.mfaFile === 'mfa.bin', textVersion: c.service.operator.info()?.textVersion ?? null }),
    },
    {
      method: 'POST', path: '/v2/operator/publish', device: 'none', noClaude: true, browserOnly: true, admin: true,
      run: async ({ req, res, service }) => {
        const b = await readJson(req);
        if (!isObj(b) || typeof b.publish !== 'boolean') throw new HttpError(400, 'bad_request');
        const r = await service.setOperatorPublish(b.publish);
        if (r === 'company') throw new HttpError(400, 'company_needs_imprint');
        if (r === 'not_set') throw new HttpError(409, 'not_set');
        json(res, 200, { publish: service.operator.publishing });
      },
    },
    {
      method: 'POST', path: '/v2/emergency', public: true,
      run: async ({ req, res, service }) => {
        const b = await readJson(req);
        const r = await service.redeemEmergency(isObj(b) && typeof b.code === 'string' ? b.code.slice(0, 200) : '', clientAddress(req));
        if (r.ok) return json(res, 201, { token: r.token, readyAt: r.readyAt });
        const status = { 'rate-limited': 429, locked: 503, off: 403, waiting: 409 }[r.reason as string] ?? 400;
        const code = { 'rate-limited': 'too_many_attempts', locked: 'server_locked', off: 'emergency_off', waiting: 'emergency_waiting' }[r.reason as string] ?? `code_${r.reason}`;
        throw new HttpError(status, code, r.reason === 'waiting' ? { readyAt: service.reserveStatus().emergencyReadyAt } : {});
      },
    },
    {
      method: 'POST', path: '/v2/setup', public: true,
      run: async ({ req, res, service }) => {
        const b = await readJson(req);
        const r = await service.completeSetup(isObj(b) && typeof b.code === 'string' ? b.code : '', clientAddress(req));
        if (r === 'rate-limited') throw new HttpError(429, 'too_many_attempts');
        if (r === 'done') throw new HttpError(409, 'already_set_up');
        if (!r) throw new HttpError(401, 'invalid_code');
        // 9.1.19 (owner): a fresh server starts with every module on (no "what for" question); a restored one keeps its own.
        await service.users.enableAllModules().catch(() => undefined);
        json(res, 201, r);
      },
    },
    { method: 'POST', path: '/v2/setup/restore', public: true, rawBody: true, run: setupRestore },
    {
      method: 'POST', path: '/v2/pair', public: true,
      run: async ({ req, res, service }) => {
        if (service.awaitingSetup) throw new HttpError(409, 'setup_pending');
        const b = await readJson(req);
        // 403 device_limit: the app hands on only the status, and 409 already means a server not set up yet (7.0).
        const r = await service.pair(isObj(b) && typeof b.code === 'string' ? b.code.slice(0, 40) : '', isObj(b) && typeof b.label === 'string' ? b.label.slice(0, 60) : '', clientAddress(req)).catch((e: unknown) => {
          if (e instanceof DeviceLimitError) throw new HttpError(403, 'device_limit');
          throw e;
        });
        if (r === 'rate-limited') throw new HttpError(429, 'too_many_attempts');
        if (r === 'locked') throw new HttpError(503, 'server_locked');
        if (!r) throw new HttpError(401, 'invalid_code');
        json(res, 201, r);
      },
    },
    { method: 'POST', path: '/v2/session', public: true, run: webLogin },
    {
      method: 'DELETE', path: '/v2/session', public: true,
      // 7.2: `?grund=leerlauf` is the page's own idle sign-out: the person's terminals keep running for a while and come
      // back after a new sign-in with the same key. Without it (the person signs out) they end.
      run: ({ req, res, url, service }) => {
        service.endWebSession(cookie(req, 'bsa_session'), url.searchParams.get('grund') === 'leerlauf');
        res.setHeader('set-cookie', ['bsa_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0', 'bsa_dev=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0']);
        json(res, 200, { ok: true });
      },
    },
    {
      method: 'POST', path: '/v2/import', module: 'umzug', noClaude: true,
      run: async ({ req, res, url, service, session }) => {
        const announced = Number(req.headers['content-length']);
        if (Number.isFinite(announced) && announced > MAX_UPLOAD_BYTES) {
          res.setHeader('connection', 'close');
          throw new HttpError(413, 'too_large', { maxBytes: MAX_UPLOAD_BYTES });
        }
        const body = await readBytes(req, MAX_UPLOAD_BYTES);
        const vaultId = service.personalVault(session.userId);
        json(res, 200, await runWebImport(service, url.searchParams.get('name') ?? '', new Uint8Array(body), url.searchParams.get('dry') === '1', url.searchParams.get('dates') === '1', { vaultId, principal: service.principal(session, requestContext(req).kind === 'browser' ? 'browser' : 'app') }));
      },
    },
    { method: 'GET', path: /^\/v2\/skills(\/.*)?$/, run: (c) => {
      // 8.0.0: the person always sees their library (review M2); Claude only while the module is on.
      if (c.auth.claude && !c.service.users.moduleOn(c.auth.userId, 'skills')) throw new HttpError(404, 'module_off');
      return skillRoute(c);
    } },
    { method: 'POST', path: /^\/v2\/skills(\/.*)?$/, module: 'skills', noClaude: true, run: skillRoute },
    { method: 'DELETE', path: /^\/v2\/skills(\/.*)?$/, noClaude: true, run: skillRoute },
    {
      method: 'GET', path: '/v2/update', noClaude: true,
      run: async ({ res }) => json(res, 200, env.updater ? await env.updater.status() : { enabled: false, current: VERSION, available: null, restartsItself: false, pending: null }),
    },
    {
      // 8.3.0: the automatic update; only the owner sees and switches it, switching on only with consent, in the browser.
      method: 'GET', path: '/v2/update/auto', noClaude: true, owner: true,
      run: async ({ res }) => json(res, 200, env.updater?.auto ? await env.updater.auto.state() : { an: false, consentAt: null, possible: false, last: null }),
    },
    {
      method: 'PUT', path: '/v2/update/auto', noClaude: true, owner: true, browserOnly: true,
      run: async ({ req, res }) => {
        if (!env.updater?.auto) throw new HttpError(409, 'not_possible');
        const b = await readJson(req);
        if (!isObj(b) || typeof b.an !== 'boolean') throw new HttpError(400, 'bad_request', { field: 'an' });
        try {
          await env.updater.auto.set(b.an, b.einverstanden === true);
        } catch (e) {
          if (e instanceof AutoUpdateError) throw new HttpError(e.message === 'consent_required' ? 400 : 409, e.message);
          throw e;
        }
        json(res, 200, await env.updater.auto.state());
      },
    },
    {
      method: 'POST', path: '/v2/update/apply', noClaude: true, admin: true,
      run: async ({ res }) => {
        if (!env.updater) throw new HttpError(404, 'not_found');
        try {
          json(res, 200, { ok: true, version: await env.updater.apply(), restartsItself: (await env.updater.status()).restartsItself });
        } catch (e) {
          throw new HttpError(400, 'update_failed', { message: e instanceof Error ? e.message : String(e) });
        }
      },
    },
    // The former licence routes (7.0): stubs for apps and pages of 6.x, see legacy-license.ts. Nothing is locked.
    { method: 'GET', path: '/v2/license', device: 'touch', run: ({ res, service, session }) => json(res, 200, legacyLicense(service, session.userId)) },
    { method: 'POST', path: '/v2/license/redeem', noClaude: true, device: 'none', run: ({ res }) => json(res, 410, { error: 'open_source', message: OPEN_SOURCE_NOTE, server: legacyServerState() }) },
    { method: 'POST', path: '/v2/session/active', device: 'none', run: ({ res }) => json(res, 200, { ok: true }) },
    { method: 'POST', path: '/v2/license/ack', device: 'none', noClaude: true, run: ({ res }) => json(res, 200, { ok: true, server: legacyServerState() }) },
    // Second factor of the caller's user. Approving a device and the status stay reachable for devices that are still locked.
    { method: 'GET', path: '/v2/mfa', device: 'none', run: async ({ res, service, session }) => json(res, 200, await service.mfaStatus(session)) },
    {
      method: 'POST', path: '/v2/mfa/verify', device: 'none', noClaude: true,
      run: async ({ req, res, service, session }) => {
        const b = await readJson(req);
        const dev = requestContext(req).device;
        if (typeof dev !== 'string' || !/^[0-9a-f]{32}$/.test(dev)) throw new HttpError(400, 'device_required');
        const r = await service.mfaApprove(session, dev, isObj(b) && typeof b.code === 'string' ? b.code : '');
        if (r === 'rate-limited') throw new HttpError(429, 'too_many_attempts', { retryAfter: service.mfaRetryAfter(session.userId) });
        if (r === 'bad') throw new HttpError(401, 'totp_invalid', { ...(service.mfaRetryAfter(session.userId) > 0 ? { retryAfter: service.mfaRetryAfter(session.userId) } : {}) });
        // The device keeps this secret in its encrypted storage and sends it as X-Device-Secret from now on.
        res.setHeader('x-device-secret', r.secret);
        json(res, 200, { ok: true, deviceSecret: r.secret });
      },
    },
    {
      method: 'POST', path: '/v2/mfa/reset', noClaude: true, reserve: true, device: 'none',
      run: async ({ res, service, session }) => {
        if (!session.reserve) throw new HttpError(404, 'not_found');
        await service.mfaResetByReserve();
        json(res, 200, { ok: true });
      },
    },
    {
      method: 'POST', path: '/v2/mfa/begin', noClaude: true, device: 'none',
      run: async ({ res, service, session }) => {
        const r = await service.mfaBegin(session);
        if (r === 'already_on') throw new HttpError(409, 'already_on');
        json(res, 201, r);
      },
    },
    {
      method: 'POST', path: '/v2/mfa/activate', noClaude: true, device: 'none',
      run: async ({ req, res, service, session }) => {
        const b = await readJson(req);
        const ctx = requestContext(req);
        const r = await service.mfaActivate(isObj(b) && typeof b.code === 'string' ? b.code : '', session, ctx.kind === 'app' ? ctx.device : undefined);
        if (r === 'rate-limited') throw new HttpError(429, 'too_many_attempts', { retryAfter: service.mfaRetryAfter(session.userId) });
        if (!r) throw new HttpError(400, 'totp_invalid');
        if (r.secret) res.setHeader('x-device-secret', r.secret);
        json(res, 200, { backup: r.backup, ...(r.secret ? { deviceSecret: r.secret } : {}) });
      },
    },
    {
      method: 'POST', path: '/v2/mfa/disable', noClaude: true, device: 'none',
      run: async ({ req, res, service, session }) => {
        const b = await readJson(req);
        const r = await service.mfaDisable(session, isObj(b) && typeof b.code === 'string' ? b.code : '');
        if (r === 'required') throw new HttpError(403, 'mfa_required');
        if (r === 'rate-limited') throw new HttpError(429, 'too_many_attempts', { retryAfter: service.mfaRetryAfter(session.userId) });
        if (r === 'bad') throw new HttpError(401, 'totp_invalid');
        json(res, 200, { ok: true });
      },
    },
    { method: 'POST', path: '/v2/mfa/dismiss', noClaude: true, device: 'none', run: async ({ res, service, session }) => { await service.mfaDismiss(session); json(res, 200, { ok: true }); } },
    // Reserve and emergency keys belong to the owner of the server: only the owner (or the reserve key itself) handles them.
    { method: 'GET', path: '/v2/reserve', noClaude: true, owner: true, run: ({ res, service }) => json(res, 200, service.reserveStatus()) },
    { method: 'POST', path: '/v2/reserve', noClaude: true, reserve: true, owner: true, run: async ({ res, service }) => json(res, 201, await service.createReserve()) },
    {
      method: 'POST', path: '/v2/reserve/confirm', noClaude: true, reserve: true, owner: true,
      run: async ({ req, res, service, session }) => {
        const b = await readJson(req);
        if (!isObj(b) || typeof b.id !== 'string' || !(await service.confirmReserve(b.id, session.reserve === true))) throw new HttpError(400, 'bad_request');
        json(res, 200, { ok: true });
      },
    },
    { method: 'POST', path: '/v2/emergency/cancel', noClaude: true, owner: true, run: async ({ res, service }) => json(res, 200, { ok: true, cancelled: await service.cancelEmergency() }) },
    {
      method: 'PUT', path: '/v2/emergency/enabled', noClaude: true, owner: true,
      run: async ({ req, res, service }) => {
        const b = await readJson(req);
        if (!isObj(b) || typeof b.enabled !== 'boolean') throw new HttpError(400, 'bad_request');
        await service.setEmergencyEnabled(b.enabled);
        json(res, 200, { ok: true });
      },
    },
    { method: 'POST', path: '/v2/reserve/dismiss', noClaude: true, owner: true, run: async ({ res, service }) => { await service.dismissReserveNotice(); json(res, 200, { ok: true }); } },
    // 8.2.1 (review 8.2, B3b): a new master key for the server, staged now and put in place at the next start.
    // `restartsItself`: a service manager starts the server again after it ended itself (BSA_RESTART_AFTER_UPDATE=1).
    { method: 'GET', path: '/v2/master-key', noClaude: true, admin: true, run: ({ res, service }) => json(res, 200, { ...service.masterKeyStatus(), restartsItself: env.updater?.restartsItself === true }) },
    {
      method: 'POST', path: '/v2/master-key/rotate', noClaude: true, browserOnly: true, admin: true,
      run: async ({ res, service }) => {
        const r = await service.stageMasterRotation();
        if (r === 'legacy_keys') throw new HttpError(409, 'legacy_keys', { count: service.masterKeyStatus().legacyKeys });
        json(res, 200, { ok: true, ...service.masterKeyStatus(), restartsItself: env.updater?.restartsItself === true });
      },
    },
    {
      // Only while a rotation waits and only where the process is started again: stores are flushed, then it ends.
      method: 'POST', path: '/v2/master-key/restart', noClaude: true, browserOnly: true, admin: true,
      run: ({ res, service }) => {
        if (restarting) throw new HttpError(409, 'restarting');
        if (!service.masterKeyStatus().pending) throw new HttpError(409, 'nothing_pending');
        const restart = selfRestart();
        const what = restartBusy(service);
        if (what) throw new HttpError(409, 'busy', { what });
        restarting = true;
        json(res, 200, { ok: true });
        restartSoon(service, restart);
      },
    },
    // 9.0.0 (design audit F2): restart the server without a new master key. Admins in the browser, with an explicit
    // `confirm: true`; logged in the security log first. Same way out as the restart after a key rotation: the stores are
    // flushed, the process ends with code 0 and the service manager starts it again (systemd Restart=always, the
    // Windows service loop, Docker `restart: unless-stopped`; all with BSA_RESTART_AFTER_UPDATE=1). Without that
    // nobody would start it again, so the route refuses (409 no_self_restart). After the start the server is locked
    // until a device of an admin signs in, as after every restart.
    { method: 'GET', path: '/v2/server/restart', noClaude: true, admin: true, run: ({ res }) => json(res, 200, { restartsItself: env.updater?.restartsItself === true, restarting }) },
    {
      method: 'POST', path: '/v2/server/restart', noClaude: true, browserOnly: true, admin: true,
      run: async (c) => {
        const b = await readJson(c.req);
        if (!isObj(b) || b.confirm !== true) throw new HttpError(400, 'confirm_required');
        const restart = selfRestart();
        if (restarting) throw new HttpError(409, 'restarting');
        const what = restartBusy(c.service);
        if (what) throw new HttpError(409, 'busy', { what });
        restarting = true;
        // Review 9.0.0 (L5): no restart without its entry in the security log.
        if (!(await c.service.logServerRestart(c.auth.userId))) {
          restarting = false;
          throw new HttpError(503, 'audit_unavailable');
        }
        json(c.res, 202, { ok: true, restarting: true });
        restartSoon(c.service, restart);
      },
    },
    // The backup is the whole data folder of the server (all users, all keys): only for the owner.
    { method: 'GET', path: '/v2/backup', noClaude: true, owner: true, run: backupDownload },
    {
      method: 'GET', path: '/v2/backup/status', noClaude: true,
      run: async ({ req, res, service, session }) => {
        const s = await readStatus(service.dataDir);
        const c = await readConfig(service.dataDir);
        const admin = service.users.isAdmin(session.userId);
        json(res, 200, {
          // 8.2.1 (audit A6): when and how the automatic backup of the whole server last ran is for admins only.
          automatic: service.backupDir !== null, lastAuto: admin ? (s.lastAuto ?? null) : null, lastAutoError: admin ? (s.lastAutoError ?? null) : null, lastDownload: s.lastDownload ?? null,
          notes: service.notes.list(null, service.personalVault(session.userId)).length, keep: c.keep, offerDays: c.offerDays,
          offer: admin && requestContext(req).kind === 'browser' ? await backupOffer(service.dataDir, service.backupDir, Date.now(), await service.zustand.primaryLedger()) : null,
        });
      },
    },
    {
      method: 'POST', path: '/v2/backup/config', noClaude: true, browserOnly: true, owner: true,
      run: async ({ req, res, service }) => {
        try {
          json(res, 200, await writeConfig(service.dataDir, await readJson(req)));
        } catch (e) {
          if (e instanceof BackupError) throw new HttpError(400, 'backup_config');
          throw e;
        }
      },
    },
    {
      method: 'POST', path: '/v2/backup/old', noClaude: true, browserOnly: true, owner: true,
      run: async ({ req, res, service }) => {
        const body = (await readJson(req)) as { action?: unknown; count?: unknown; days?: unknown } | null;
        const action = body?.action;
        if (action !== 'delete' && action !== 'later') throw new HttpError(400, 'bad_action');
        const shown = typeof body?.count === 'number' && typeof body.days === 'number' ? { count: body.count, days: body.days } : undefined;
        try {
          json(res, 200, { deleted: await answerOffer(service.dataDir, service.backupDir, action, shown, Date.now(), await service.zustand.primaryLedger()) });
        } catch (e) {
          if (e instanceof BackupError) throw new HttpError(409, `offer_${e.code}`);
          throw e;
        }
      },
    },
    { method: 'GET', path: '/v2/export', noClaude: true, run: async (c) => streamExport(c.service, c.res, own(c), c.principal) },
    {
      method: 'GET', path: '/v2/files',
      run: (c) => json(c.res, 200, { files: c.service.vaults.filesOf(own(c)).filter((f) => c.service.vaults.canReadFile(c.principal, f.hash)), usedBytes: c.service.files.usedBytes, maxFileBytes: c.service.files.maxFileBytes }),
    },
    { method: 'GET', path: /^\/v2\/files\/(.*)$/, run: (c) => fileGet(c, c.params[0] ?? '') },
    { method: 'PUT', path: /^\/v2\/files\/(.*)$/, run: () => updateRequired() },
    {
      method: 'GET', path: '/v2/notes',
      run: (c) => json(c.res, 200, { rev: c.service.notes.visibleRevision(c.principal, own(c), 0), notes: c.service.notes.list(c.principal, own(c)).map(meta) }),
    },
    {
      method: 'GET', path: '/v2/changes',
      run: (c) => {
        const since = Number(c.url.searchParams.get('since') ?? '0');
        if (!Number.isInteger(since) || since < 0) throw new HttpError(400, 'bad_since');
        json(c.res, 200, { rev: c.service.notes.visibleRevision(c.principal, own(c), since), changes: c.service.notes.changes(c.principal, own(c), since).map(full) });
      },
    },
    {
      method: 'GET', path: /^\/v2\/notes\/(.+)$/,
      run: (c) => {
        const n = c.service.notes.read(c.principal, own(c), c.params[0] ?? '');
        if (!n) throw new HttpError(404, 'not_found');
        json(c.res, 200, full(n));
      },
    },
    // 6.4: the old app's write paths end here. Writing went around the live documents (Yjs) of 6.2; an app from before
    // 6.3 reads on but has to be updated to write (roadmap part E.4). Versions, restore, trash and the event stream of
    // v2 are gone (the page and the app use v3).
    { method: 'PUT', path: /^\/v2\/notes\/(.+)$/, run: () => updateRequired() },
    { method: 'DELETE', path: /^\/v2\/notes\/(.+)$/, run: () => updateRequired() },
    { method: 'GET', path: '/v2/settings', run: async (c) => json(c.res, 200, await c.service.getSettings(c.session.userId)) },
    {
      method: 'PUT', path: '/v2/settings', noClaude: true,
      run: async (c) => {
        await c.service.setSettings(await readJson(c.req), c.session.userId);
        json(c.res, 200, { ok: true });
      },
    },
    {
      // A pairing code for a new device of the caller's own user.
      // 8.2.1 (audit A1): the code releases the new device past the second factor, so it needs a fresh code itself
      // (not with a reserve key, which switches the factor off instead).
      method: 'POST', path: '/v2/pairings', noClaude: true, reserve: true, freshCode: (c) => !c.session.reserve,
      run: async (c) => {
        // A reserve key is the way back after losing the authenticator too: it switches the factor off (everybody sees a notice).
        if (c.session.reserve) await c.service.mfaResetByReserve();
        const owner = c.service.users.owner().id;
        // A code that could only fail on the key limit is not made (7.0).
        c.service.assertDeviceRoom(c.session.userId);
        try {
          json(c.res, 201, await c.service.pairings.create(c.session.userId === owner ? undefined : c.session.userId));
        } catch {
          throw new HttpError(429, 'too_many_open_codes');
        }
      },
    },
    {
      method: 'GET', path: '/v2/tokens', noClaude: true, reserve: true,
      run: async (c) => {
        // The own user's keys (admins see every key, as the owner did in 5.x).
        const admin = c.service.users.isAdmin(c.session.userId);
        const devs = new Map(c.service.devices.devices().map((d) => [d.owner, d] as const));
        const tokens = await Promise.all(c.service
          .tokens()
          .filter((t) => !t.reserve && (admin || c.service.users.device(t.id)?.userId === c.session.userId))
          .map(async ({ id, label }) => {
            const d = devs.get(id);
            const u = c.service.users.device(id);
            // 8.6.0 (security review): since when the person's own device has the screen-lock way (shown, removable).
            const finger = u?.userId === c.session.userId ? await c.service.fingerSinceOfKey(id) : null;
            return { id, label, kind: d?.kind ?? null, lastUsed: d?.lastSeen ?? null, ...(u ? { user: u.userId } : {}), ...(finger !== null ? { finger } : {}) };
          }));
        json(c.res, 200, { tokens, current: c.session.tokenId });
      },
    },
    {
      method: 'POST', path: '/v2/tokens', noClaude: true,
      // 8.2.1 (audit A1): a Claude key works without a code for good, so making one needs a fresh code (while the module
      // is off, the route refuses it anyway: 404 first, as before).
      freshCode: (c, b) => isObj(b) && b.mcp === true && c.service.users.moduleOn(c.session.userId, 'claude'),
      run: async (c) => {
        const b = c.body;
        const label = isObj(b) && typeof b.label === 'string' && b.label.trim() ? b.label.trim() : 'Neues Gerät';
        // 8.0.0 (security review M1): no new Claude key while the Claude module is off.
        if (isObj(b) && b.mcp === true && !c.service.users.moduleOn(c.session.userId, 'claude')) throw new HttpError(404, 'module_off');
        json(c.res, 201, await c.service.addToken(label, { mcp: isObj(b) && b.mcp === true, userId: c.session.userId }));
      },
    },
    {
      method: 'DELETE', path: /^\/v2\/tokens\/(.+)$/, noClaude: true, reserve: true,
      run: async (c) => {
        const id = c.params[0] ?? '';
        if (id === c.session.tokenId) throw new HttpError(400, 'cannot_revoke_current');
        if (c.service.tokens().some((t) => t.id === id && t.reserve)) throw new HttpError(400, 'reserve_key');
        const dev = c.service.users.device(id);
        // Members revoke only their own devices; admins any except the owner's (only the owner and the reserve key do that).
        if (!c.session.reserve && !c.service.users.isAdmin(c.session.userId) && dev?.userId !== c.session.userId) throw new HttpError(404, 'not_found');
        if (!c.session.reserve && dev && dev.userId !== c.session.userId && dev.userId === c.service.users.owner().id) throw new HttpError(403, 'owner_device');
        try {
          await c.service.revokeToken(id);
        } catch (e) {
          if (e instanceof CryptoError) throw new HttpError(400, 'cannot_revoke_last');
          throw e;
        }
        json(c.res, 200, { ok: true });
      },
    },
  ];
  return r;
}

async function setupRestore({ req, res, service }: { req: IncomingMessage; res: ServerResponse; service: Service }): Promise<void> {
  const announced = Number(req.headers['content-length']);
  if (Number.isFinite(announced) && announced > RESTORE_MAX_BYTES) {
    res.setHeader('connection', 'close');
    throw new HttpError(413, 'too_large');
  }
  req.setTimeout(120_000, () => req.destroy());
  const code = String(req.headers['x-setup-code'] ?? '').slice(0, 60);
  const key = String(req.headers['x-restore-key'] ?? '').trim().slice(0, 201);
  const r = await service.restoreFromBackup(code, key, req, clientAddress(req)).finally(() => req.setTimeout(0));
  if (r === 'ok') return json(res, 201, { ok: true });
  res.setHeader('connection', 'close');
  if (r === 'rate-limited') throw new HttpError(429, 'too_many_attempts');
  if (r === 'busy') throw busy();
  if (r === 'done') throw new HttpError(409, 'already_set_up');
  if (r === null) throw new HttpError(401, 'invalid_code');
  if (r === 'wrong_key') throw new HttpError(401, 'wrong_key');
  if (r === 'too_large') throw new HttpError(413, 'too_large');
  throw new HttpError(400, `backup_${r}`);
}

async function webLogin({ req, res, service }: { req: IncomingMessage; res: ServerResponse; service: Service }): Promise<void> {
  if (service.awaitingSetup) throw new HttpError(409, 'setup_pending');
  const b = await readJson(req);
  const r = await service.authenticate(isObj(b) && typeof b.token === 'string' ? b.token : undefined, clientAddress(req));
  if (r === 'rate-limited') throw blocked(service, req);
  if (r === 'busy') throw busy();
  if (r === 'admin_only') throw new HttpError(503, 'server_locked', { adminOnly: true });
  if (!r) throw denied(service, req);
  // A reserve key may open a browser session (for the emergency steps); a Claude key and, 8.2.1 (audit A2), the device
  // key of a Rechner-Agent or the key of the Agenten-Cockpit never do.
  const kind = service.keyKind(r);
  if (kind === 'mcp') throw new HttpError(403, 'mcp_key');
  if (kind === 'agent') throw new HttpError(403, 'agent_key');
  const gate = await service.mfaWebLogin(r, isObj(b) && typeof b.code === 'string' ? b.code : undefined, clientAddress(req));
  if (gate === 'need_code') throw new HttpError(401, 'totp_required');
  if (gate === 'rate-limited') throw new HttpError(429, 'too_many_attempts', { retryAfter: service.mfaRetryAfter(r.userId) });
  if (gate === 'bad_code') throw new HttpError(401, 'totp_invalid', { ...(service.mfaRetryAfter(r.userId) > 0 ? { retryAfter: service.mfaRetryAfter(r.userId) } : {}) });
  const w = service.createWebSession(r);
  const secure = isSecure(req) ? '; Secure' : '';
  const attrs = `; HttpOnly; SameSite=Strict; Path=/; Max-Age=${30 * 24 * 3600}${secure}`;
  res.setHeader('set-cookie', [`bsa_session=${w.sid}${attrs}`, `bsa_dev=${w.device}${attrs}`]);
  json(res, 200, { ok: true });
}

async function backupDownload({ res, service }: Call): Promise<void> {
  if (backupBusy()) throw new HttpError(429, 'backup_running');
  res.setTimeout(120_000, () => res.destroy());
  res.writeHead(200, {
    'content-type': 'application/octet-stream',
    'content-disposition': `attachment; filename="${backupFileName()}"`,
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  try {
    await streamBackup(service.dataDir, service.withWritesPaused, res);
    res.setTimeout(0);
  } catch {
    res.destroy();
  }
}

/**
 * Attachments, addressed by the SHA-256 of their bytes. Readable for whoever may read a vault (or a note) the file
 * belongs to. Pictures are shown inline only when their first bytes say PNG, JPEG, GIF or WebP; everything else is a
 * download. The headers keep a file from ever running as a page.
 */
export async function fileGet(c: Call, hash: string): Promise<void> {
  if (!/^[0-9a-f]{64}$/.test(hash)) throw new HttpError(400, 'bad_hash');
  if (!c.service.vaults.canReadFile(c.principal, hash)) throw new HttpError(404, 'not_found');
  const f = await c.service.files.get(hash);
  if (!f) throw new HttpError(404, 'not_found');
  // 8.2.1 (review 8.2 B5): the name as a vault the caller may read sees it, never another vault's uploader's.
  const name = c.service.vaults.fileNameFor(c.principal, f.meta);
  const ascii = name.replace(/[^\x20-\x7e]|["\\%]/g, '_');
  // 6.5: a PDF (by its first bytes) says so, still as a download: the app hands the PDF viewer only pictures and PDF
  // files (MainActivity.passThrough), the viewer reads the bytes with fetch.
  const pdf = f.meta.mime === 'application/octet-stream' && f.data.subarray(0, 5).toString('latin1') === '%PDF-';
  c.res.writeHead(200, {
    'content-type': pdf ? 'application/pdf' : f.meta.mime,
    'content-length': f.data.length,
    'content-disposition': f.meta.inline ? 'inline' : `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`,
    'x-content-type-options': 'nosniff',
    'content-security-policy': "default-src 'none'; sandbox",
    'cross-origin-resource-policy': 'same-origin',
    'cache-control': 'no-store',
  });
  c.res.end(f.data);
}

/** Stores an attachment and assigns it to the vault; needs the right to add to the vault. */
export async function filePut(c: Call, hash: string, vaultId: string): Promise<void> {
  if (!/^[0-9a-f]{64}$/.test(hash)) throw new HttpError(400, 'bad_hash');
  // The folder of the note the file is attached to (6.2, review 6.1 IR-1): reading the file later needs the right there.
  const folder = cleanVaultFolder(c.url.searchParams.get('folder') ?? '');
  if (folder === null) throw new HttpError(400, 'bad_folder');
  if (!c.service.vaults.can(c.principal, vaultId, folder, 'append')) throw new HttpError(403, 'forbidden');
  const raw = c.req.headers['x-file-name'];
  const announced = Number(c.req.headers['content-length']);
  if (Number.isFinite(announced) && announced > c.service.files.maxFileBytes) {
    c.res.setHeader('connection', 'close');
    throw new HttpError(413, 'too_large');
  }
  const body = await readBytes(c.req, c.service.files.maxFileBytes);
  if (createHash('sha256').update(body).digest('hex') !== hash) throw new HttpError(400, 'hash_mismatch');
  // 9.1.13: a tester of a probe server keeps at most PROBE_MAX_VAULT of attachments in a vault.
  if (c.service.probe.isTester(c.principal.userId) && !c.service.vaults.hasFile(hash, vaultId)) {
    const used = c.service.vaults.filesOf(vaultId).reduce((n, f) => n + f.size, 0);
    if (used + body.length > PROBE_MAX_VAULT) throw new HttpError(507, 'store_full');
  }
  try {
    const given = typeof raw === 'string' ? decodeLabel(raw) : '';
    const meta = await c.service.files.put(body, given);
    await c.service.vaults.assignFile(meta.hash, vaultId, folder, { name: meta.name, at: meta.createdAt });
    // The same bytes may already be stored under the name somebody else gave them: answer with the caller's own name.
    json(c.res, 200, { file: { ...meta, name: cleanFileName(given) } });
  } catch (e) {
    if (e instanceof FileError) throw new HttpError(e.code === 'store_full' ? 507 : e.code === 'too_large' ? 413 : 400, e.code);
    throw e;
  }
}

/** Live change events of one vault (server-sent events). */
/**
 * Change events of a vault. `filtered` (REST v3, vaults of several people): only changes of notes the caller may read
 * are announced, with their own revision, so the stream does not tell when or how often hidden notes change (review
 * 6.0, finding 8). The personal vault of v2 has no hidden notes for its owner.
 */
export function events(c: Call, vaultId: string, filtered = false): void {
  const { req, res, service } = c;
  const sid = cookie(req, 'bsa_session');
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
  // 8.2.5: a write after the end threw an unhandled error and stopped the server; an ended stream takes nothing more.
  res.on('error', () => undefined);
  const write = (s: string): void => {
    if (!res.writableEnded && !res.destroyed) res.write(s);
  };
  const send = (rev: number): void => write(`data: ${JSON.stringify({ rev })}\n\n`);
  const store = service.vaults.store(vaultId);
  send(filtered ? service.notes.visibleRevision(c.principal, vaultId, 0) : store.revision);
  const off = filtered
    ? store.onCommit((n) => {
        if (service.notes.visible(c.principal, vaultId, n)) send(n.rev);
      })
    : service.notes.onChange((v, rev) => {
        if (v === vaultId) send(rev);
      });
  // 7.5: in a shared vault the stream also says when the chat or the presence changed (only that, no content), and it
  // counts as being in the vault. It ends at once when the person loses the vault.
  let ended = false;
  const offChat = filtered && service.chat.allowed(c.principal, vaultId)
    ? service.chat.attach({
        principal: c.principal,
        vaultId,
        send: (event, data) => write(`event: ${event}\ndata: ${data}\n\n`),
        end: () => {
          if (ended) return;
          ended = true;
          done();
          res.end();
        },
      })
    : () => undefined;
  // 8.2.4: the person's own Vorgänge changed (a cockpit session runs): only that, no content, not to Claude.
  const offVorgaenge = filtered && !c.principal.claude
    ? service.onVorgaenge((userId) => {
        if (userId === c.principal.userId) write('event: vorgaenge\ndata: {}\n\n');
      })
    : () => undefined;
  const fromCookie = sid !== undefined && !req.headers.authorization && service.webSession(sid, false) !== null;
  const beat = setInterval(() => {
    // A stream opened with a key ends when that key is revoked (review 6.1, L4).
    const w = fromCookie ? service.webSession(sid, false) : service.tokens().some((t) => t.id === c.session.tokenId) ? true : null;
    if (w === null || w === 'idle') {
      done();
      res.end();
      return;
    }
    write(': keep-alive\n\n');
  }, HEARTBEAT_MS);
  function done(): void {
    off();
    offChat();
    offVorgaenge();
    clearInterval(beat);
  }
  req.on('close', done);
  res.on('close', done);
}

/**
 * Skill library: shared by the server. Everyone signed in may read it; changing it (import, switch, delete) is only
 * possible for an admin in the browser. Claude only reads, over /mcp.
 */
async function skillRoute(c: Call): Promise<void> {
  const { req, res, url, method, path, service } = c;
  const store = service.skills;
  const write = method !== 'GET' && method !== 'HEAD';
  if (write && c.auth.kind !== 'browser') throw new HttpError(403, 'browser_only');
  if (write && c.auth.role !== 'admin') throw new HttpError(403, 'forbidden');
  try {
    if (path === '/v2/skills' && method === 'GET') {
      const trash = url.searchParams.get('trash') === '1';
      return json(res, 200, { skills: store.list(trash), usedBytes: store.usedBytes });
    }
    if (path === '/v2/skills/import' && method === 'POST') {
      const announced = Number(req.headers['content-length']);
      if (Number.isFinite(announced) && announced > MAX_SKILL_UPLOAD) {
        res.setHeader('connection', 'close');
        throw new HttpError(413, 'too_large', { maxBytes: MAX_SKILL_UPLOAD });
      }
      const body = await readBytes(req, MAX_SKILL_UPLOAD);
      const replace = new Set((url.searchParams.get('replace') ?? '').split(',').map((s) => s.trim()).filter(Boolean));
      let folderRaw = '';
      try {
        folderRaw = decodeURIComponent(String(req.headers['x-skill-folder'] ?? ''));
      } catch {
        throw new HttpError(400, 'bad_folder');
      }
      const into = cleanFolder(folderRaw);
      if (into === null) throw new HttpError(400, 'bad_folder');
      return json(res, 200, await runSkillImport(store, url.searchParams.get('name') ?? '', new Uint8Array(body), url.searchParams.get('dry') === '1', replace, into));
    }
    if (path === '/v2/skills/folder-move' && method === 'POST') {
      const b = await readJson(req);
      if (!isObj(b) || typeof b.from !== 'string' || typeof b.to !== 'string') throw new HttpError(400, 'bad_request');
      return json(res, 200, { moved: await store.moveFolder(b.from, b.to) });
    }
    const m = /^\/v2\/skills\/([a-z0-9-]{1,64})(\/(file|enabled|restore|folder))?$/.exec(path);
    if (!m) throw new HttpError(404, 'not_found');
    const name = m[1] as string;
    const sub = m[3];
    const meta = store.meta(name);
    if (!meta) throw new HttpError(404, 'not_found');
    if (!sub && method === 'GET') {
      const md = await store.file(name, 'SKILL.md');
      return json(res, 200, { skill: meta, text: md ? md.toString('utf8') : '' });
    }
    if (sub === 'file' && method === 'GET') {
      const p = url.searchParams.get('path') ?? '';
      const data = await store.file(name, p);
      if (!data) throw new HttpError(404, 'not_found');
      res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': `attachment; filename="${encodeURIComponent(p.split('/').pop() ?? 'datei')}"`, 'x-content-type-options': 'nosniff', 'cache-control': 'no-store' });
      res.end(data);
      return;
    }
    if (sub === 'enabled' && method === 'POST') {
      const b = await readJson(req);
      if (!isObj(b) || typeof b.enabled !== 'boolean') throw new HttpError(400, 'bad_request');
      return json(res, 200, { skill: await store.setEnabled(name, b.enabled) });
    }
    if (sub === 'folder' && method === 'POST') {
      const b = await readJson(req);
      if (!isObj(b) || typeof b.folder !== 'string') throw new HttpError(400, 'bad_request');
      return json(res, 200, { skill: await store.setFolder(name, b.folder) });
    }
    if (sub === 'restore' && method === 'POST') return json(res, 200, { skill: await store.restore(name) });
    if (!sub && method === 'DELETE') {
      if (url.searchParams.get('purge') === '1') {
        await store.purge(name);
        return json(res, 200, { ok: true });
      }
      return json(res, 200, { skill: await store.trash(name) });
    }
    throw new HttpError(405, 'method_not_allowed');
  } catch (e) {
    if (e instanceof SkillError) throw new HttpError(400, 'skill_error', { message: e.message });
    throw e;
  }
}

export { deviceGate };

/** Answer of the old app's write paths since 6.4: 410 with a text the 5.x app shows as the reason. */
function updateRequired(): never {
  throw new HttpError(410, 'app_update_required', { message: 'Bitte die App aktualisieren: Diese App-Version kann nur noch lesen. Die neue App gibt es auf der Seite /download deines Servers.' });
}
