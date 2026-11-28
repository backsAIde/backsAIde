import type { IncomingMessage } from 'node:http';
import { clientAddress } from '../../netinfo.js';
import { senderOf } from '../../throttle.js';
import { TargetError, ZustandError } from '../../zustand/center.js';
import { LzError } from '../../zustand/lebenszeichen.js';
import type { Call, Route } from './router.js';
import { HttpError, json, readObject } from './util.js';

/**
 * 7.5.0 (plan item 13): the backup centre ("Sicherung"), the self-monitoring ("Zustand") and the status address for
 * outside monitors (Uptime Kuma and the like).
 *
 * Admins see and run everything; the folders (where the whole server's backups go) are the owner's choice, like the
 * number of backups kept. Claude keys and reserve keys get nothing here (the router refuses them). Changes only from
 * the signed-in browser. The status address is public but answers only with the right token (404 otherwise, also while
 * it is off), at most 30 times a minute per sender.
 */

const STATUS_PER_MIN = 30;

/**
 * At most `max` calls per sender in a window, for at most `cap` senders (7.5.1, security review): when full, expired
 * windows go; a sender still counting is never dropped (that would reset its limit), so while all are active a new
 * sender waits. Before 7.5.1 the whole map was cleared above 5000 senders, which reset every active limit.
 */
export class SenderWindow {
  private readonly hits = new Map<string, { n: number; since: number }>();

  constructor(
    private readonly max: number,
    private readonly windowMs: number,
    private readonly cap: number,
  ) {}

  allow(key: string, now: number = Date.now()): boolean {
    const h = this.hits.get(key);
    if (h && now - h.since < this.windowMs) {
      h.n++;
      return h.n <= this.max;
    }
    if (!h && this.hits.size >= this.cap) {
      for (const [k, v] of this.hits) if (now - v.since >= this.windowMs) this.hits.delete(k);
      if (this.hits.size >= this.cap) return false;
    }
    this.hits.set(key, { n: 1, since: now });
    return true;
  }

  get size(): number {
    return this.hits.size;
  }
}

const statusWindow = new SenderWindow(STATUS_PER_MIN, 60_000, 5000);

function statusRate(req: IncomingMessage): boolean {
  return statusWindow.allow(senderOf(clientAddress(req)));
}

function refusal(e: unknown): never {
  if (e instanceof ZustandError) {
    const status = { no_target: 409, busy: 409, rate: 429, from_env: 409, no_backup: 409, no_space: 507 }[e.code];
    throw new HttpError(status, e.code);
  }
  if (e instanceof TargetError) throw new HttpError(400, `target_${e.code}`);
  if (e instanceof LzError) throw new HttpError(e.code === 'rate' ? 429 : e.code === 'not_set' ? 409 : 400, e.code);
  throw e;
}

async function statusAnswer(c: { res: Parameters<typeof json>[0]; req: IncomingMessage; service: Call['service'] }, token: string): Promise<void> {
  if (!statusRate(c.req)) throw new HttpError(429, 'slow_down', {}, { 'retry-after': '60' });
  if (!(await c.service.zustand.statusTokenValid(token))) throw new HttpError(404, 'not_found');
  const s = await c.service.zustand.publicStatus();
  // 503 when something is critical, so a plain HTTP monitor sees it too; the word "ok" appears only when all is well.
  json(c.res, s.status === 'critical' ? 503 : 200, s);
}

export function zustandRoutes(): Route[] {
  return [
    {
      method: 'GET', path: '/v3/admin/sicherung', admin: true, noClaude: true, device: 'none',
      run: async (c) => json(c.res, 200, await c.service.zustand.backupOverview()),
    },
    {
      method: 'POST', path: '/v3/admin/sicherung/jetzt', admin: true, noClaude: true, browserOnly: true, device: 'none',
      run: async (c) => {
        try {
          const { done } = await c.service.zustand.startBackupNow();
          void done.catch(() => undefined);
        } catch (e) {
          refusal(e);
        }
        json(c.res, 202, { started: true });
      },
    },
    {
      method: 'POST', path: '/v3/admin/sicherung/test', admin: true, noClaude: true, browserOnly: true, device: 'none',
      run: async (c) => {
        try {
          const { done } = await c.service.zustand.startRestoreTest();
          void done.catch(() => undefined);
        } catch (e) {
          refusal(e);
        }
        json(c.res, 202, { started: true });
      },
    },
    {
      // The folders: the owner only (a backup holds the whole server); a folder fixed by the environment stays.
      method: 'PUT', path: '/v3/admin/sicherung/ziele', owner: true, admin: true, noClaude: true, browserOnly: true, device: 'none',
      run: async (c) => {
        const b = await readObject(c.req);
        const patch: { primary?: unknown; second?: unknown } = {};
        if ('primary' in b) patch.primary = b.primary;
        if ('second' in b) patch.second = b.second;
        try {
          const t = await c.service.zustand.setTargets(patch);
          json(c.res, 200, { primary: c.service.zustand.primaryDir, second: c.service.zustand.secondDir, saved: t });
        } catch (e) {
          refusal(e);
        }
      },
    },
    {
      method: 'GET', path: '/v3/admin/zustand', admin: true, noClaude: true, device: 'none',
      run: async (c) => json(c.res, 200, await c.service.zustand.report()),
    },
    {
      method: 'GET', path: '/v3/admin/zustand/status-url', admin: true, noClaude: true, device: 'none',
      run: async (c) => json(c.res, 200, await c.service.zustand.statusTokenInfo()),
    },
    {
      // Makes a new token (the old one stops at once); shown once.
      method: 'POST', path: '/v3/admin/zustand/status-url', admin: true, noClaude: true, browserOnly: true, device: 'none',
      run: async (c) => json(c.res, 201, { token: await c.service.zustand.rotateStatusToken() }),
    },
    {
      method: 'DELETE', path: '/v3/admin/zustand/status-url', admin: true, noClaude: true, browserOnly: true, device: 'none',
      run: async (c) => {
        await c.service.zustand.revokeStatusToken();
        json(c.res, 200, { enabled: false });
      },
    },
    // 8.3.0: heartbeat and alerts to an outside monitor. The owner only (it sends data out of the server), in the
    // browser; the address is shown masked after saving.
    {
      method: 'GET', path: '/v3/admin/zustand/lebenszeichen', owner: true, admin: true, noClaude: true, device: 'none',
      run: async (c) => json(c.res, 200, await c.service.zustand.lebenszeichen.info()),
    },
    {
      method: 'PUT', path: '/v3/admin/zustand/lebenszeichen', owner: true, admin: true, noClaude: true, browserOnly: true, device: 'none',
      run: async (c) => {
        const b = await readObject(c.req);
        try {
          await c.service.zustand.lebenszeichen.configure({ kind: b.kind, url: b.url, consent: b.consent });
        } catch (e) {
          refusal(e);
        }
        json(c.res, 200, await c.service.zustand.lebenszeichen.info());
      },
    },
    {
      method: 'DELETE', path: '/v3/admin/zustand/lebenszeichen', owner: true, admin: true, noClaude: true, browserOnly: true, device: 'none',
      run: async (c) => {
        await c.service.zustand.lebenszeichen.disable();
        json(c.res, 200, await c.service.zustand.lebenszeichen.info());
      },
    },
    {
      method: 'POST', path: '/v3/admin/zustand/lebenszeichen/test', owner: true, admin: true, noClaude: true, browserOnly: true, device: 'none',
      run: async (c) => {
        let r: { ok: boolean; error: string | null } = { ok: false, error: null };
        try {
          r = await c.service.zustand.lebenszeichen.test();
        } catch (e) {
          refusal(e);
        }
        json(c.res, 200, { ...r, ...(await c.service.zustand.lebenszeichen.info()) });
      },
    },
    // The status address: in the path (for monitors that cannot send headers) or as a bearer token on /v3/status.
    { method: 'GET', path: /^\/v3\/status\/([^/]{1,200})$/, public: true, run: async (c) => statusAnswer(c, c.params[0] ?? '') },
    {
      method: 'GET', path: '/v3/status', public: true,
      run: async (c) => {
        const h = c.req.headers.authorization ?? '';
        await statusAnswer(c, h.startsWith('Bearer ') ? h.slice(7).trim() : '');
      },
    },
  ];
}
