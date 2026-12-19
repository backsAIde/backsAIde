import type { IncomingMessage } from 'node:http';
import { ApplyError } from '../../app/applications.js';
import { MemberLimitError } from '../../app/users.js';
import { clientAddress } from '../../netinfo.js';
import { senderOf } from '../../throttle.js';
import type { Route } from './router.js';
import { HttpError, json, readObject } from './util.js';
import { memberLimitText } from './v3.js';

/**
 * 7.5 "Bewerbung mit Freigabe": the public routes of the application page and the status link, and the admin routes
 * of the Verwaltung. The public routes need no sign-in; the router takes JSON only for them, and only from this
 * server's own page or a native client (see PublicRoute). A locked server takes and shows nothing (the data key is not there): 503 server_locked. The status link's
 * token is sent in the body, never in a URL (no server or proxy log sees it).
 */

const STATUS: Record<string, number> = { unavailable: 503, off: 404, invalid: 400, consent: 400, age: 400, consent_changed: 409, rate: 429, full: 503, not_found: 404, not_open: 409, not_accepted: 409, picked_up: 409, gone: 410, account_active: 409, codes: 429 };

function applyHttp(e: unknown): unknown {
  if (e instanceof ApplyError) return new HttpError(STATUS[e.code] ?? 400, e.code === 'off' ? 'applications_off' : e.code === 'unavailable' ? 'applications_unavailable' : e.code, e.field ? { field: e.field } : {});
  if (e instanceof MemberLimitError) return new HttpError(409, 'member_limit', { limit: e.limit, message: memberLimitText(e.limit) });
  return e;
}

async function guarded<T>(fn: () => Promise<T> | T): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    throw applyHttp(e);
  }
}

const sender = (req: IncomingMessage): string => senderOf(clientAddress(req));

export function applyRoutes(): Route[] {
  return [
    // ---- public: the application page and the private status link ----
    {
      method: 'GET', path: '/v3/apply', public: true, module: 'bewerbungen',
      // 7.5.1: unavailable (community.sqlite of a newer version) looks like "off" from outside.
      // 9.1.19: a probe server says so while locked too, so the page is titled "Einladung anfordern" from the start.
      run: ({ res, service }) => {
        const probe = service.probe.enabled ? { probe: true } : {};
        json(res, 200, service.isLocked ? { available: false, reason: 'locked', ...probe } : service.applicationsUnavailable ? { available: false, reason: 'off', ...probe } : service.applications.publicInfo());
      },
    },
    {
      method: 'POST', path: '/v3/apply', public: true, module: 'bewerbungen',
      run: async ({ req, res, service }) => {
        const b = await readObject(req);
        if (service.isLocked) throw new HttpError(503, 'server_locked');
        json(res, 201, await guarded(() => service.applications.apply(b, sender(req))));
      },
    },
    {
      method: 'POST', path: '/v3/apply/status', public: true, module: 'bewerbungen',
      run: async ({ req, res, service }) => {
        const b = await readObject(req);
        if (service.isLocked) throw new HttpError(503, 'server_locked');
        json(res, 200, await guarded(() => service.applications.status(b.token, sender(req))));
      },
    },
    {
      method: 'POST', path: '/v3/apply/withdraw', public: true, module: 'bewerbungen',
      run: async ({ req, res, service }) => {
        const b = await readObject(req);
        if (service.isLocked) throw new HttpError(503, 'server_locked');
        await guarded(() => service.applications.withdraw(b.token, sender(req)));
        json(res, 200, { ok: true });
      },
    },
    {
      method: 'POST', path: '/v3/apply/pickup', public: true, module: 'bewerbungen',
      run: async ({ req, res, service }) => {
        const b = await readObject(req);
        if (service.isLocked) throw new HttpError(503, 'server_locked');
        json(res, 201, await guarded(() => service.applications.pickup(b.token, sender(req))));
      },
    },

    // ---- admins (people only: never Claude, never a reserve key; personal data, so only in the browser) ----
    {
      method: 'GET', path: '/v3/admin/applications', admin: true, noClaude: true, browserOnly: true,
      run: async (c) => json(c.res, 200, await guarded(() => ({ ...c.service.applications.settings, ...c.service.applications.list(), people: c.service.users.users().length, maxMembers: c.service.users.maxMembers() }))),
    },
    {
      // Only the number of open applications (the badge of the Verwaltung): no personal data.
      method: 'GET', path: '/v3/admin/applications/count', admin: true, noClaude: true,
      run: (c) => json(c.res, 200, c.service.applicationsUnavailable ? { enabled: false, open: 0, unavailable: true } : { enabled: c.service.applications.settings.enabled, open: c.service.applications.openCount() }),
    },
    {
      method: 'PUT', path: '/v3/admin/applications/settings', admin: true, noClaude: true, browserOnly: true,
      run: async (c) => {
        const b = await readObject(c.req);
        // 9.1.19: `notify` names a mailbox of the calling admin (checked in setSettings), never of somebody else.
        json(c.res, 200, await guarded(() => c.service.applications.setSettings({ enabled: b.enabled, intro: b.intro, notify: b.notify }, c.auth.userId)));
      },
    },
    {
      method: 'POST', path: /^\/v3\/admin\/applications\/([0-9a-f]{16})\/accept$/, admin: true, noClaude: true, browserOnly: true,
      run: async (c) => json(c.res, 200, await guarded(() => c.service.applications.accept(c.params[0] ?? ''))),
    },
    {
      method: 'POST', path: /^\/v3\/admin\/applications\/([0-9a-f]{16})\/reject$/, admin: true, noClaude: true, browserOnly: true,
      run: async (c) => {
        await guarded(() => c.service.applications.reject(c.params[0] ?? ''));
        json(c.res, 200, { ok: true });
      },
    },
  ];
}
