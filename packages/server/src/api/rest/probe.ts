import type { IncomingMessage } from 'node:http';
import { PROBE_ACCESS_DAYS, ProbeError } from '../../app/probe.js';
import { clientAddress } from '../../netinfo.js';
import { senderOf } from '../../throttle.js';
import type { Route } from './router.js';
import { HttpError, json, readObject } from './util.js';

/**
 * 9.1.0 probe server: the owner's invitations, the public invitation page (token in the body, never in a URL), and the
 * tester's "Ich bin noch da". Off servers answer 404 probe_off on all of them.
 */

const STATUS: Record<ProbeError['code'], number> = { invalid: 404, used: 410, expired: 410, rate: 429, full: 409, bad_input: 400, member_limit: 409 };

async function guarded<T>(fn: () => Promise<T> | T): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof ProbeError) throw new HttpError(STATUS[e.code], e.code === 'invalid' ? 'invite_invalid' : e.code === 'used' ? 'invite_used' : e.code === 'expired' ? 'invite_expired' : e.code, e.code === 'member_limit' ? { message: 'Der Probe-Server ist gerade voll. Bitte frag die Person, die dich eingeladen hat.' } : {});
    throw e;
  }
}

const sender = (req: IncomingMessage): string => senderOf(clientAddress(req));
const token = (b: Record<string, unknown>): string => (typeof b.token === 'string' ? b.token : '');

export function probeRoutes(): Route[] {
  return [
    // ---- public: the invitation page ----
    {
      method: 'POST', path: '/v3/probe/invite/check', public: true,
      run: async ({ req, res, service }) => {
        const b = await readObject(req);
        if (!service.probe.enabled) throw new HttpError(404, 'probe_off');
        if (service.isLocked) throw new HttpError(503, 'server_locked');
        json(res, 200, await guarded(() => service.probe.check(token(b), sender(req))));
      },
    },
    {
      method: 'POST', path: '/v3/probe/invite/redeem', public: true,
      run: async ({ req, res, service }) => {
        const b = await readObject(req);
        if (!service.probe.enabled) throw new HttpError(404, 'probe_off');
        if (service.isLocked) throw new HttpError(503, 'server_locked');
        const name = typeof b.name === 'string' ? b.name : '';
        json(res, 201, await guarded(() => service.probe.redeem(token(b), name, { adult: b.adult === true, rules: b.rules === true }, sender(req))));
      },
    },

    // ---- the tester: still here (the page's countdown) ----
    {
      method: 'POST', path: '/v3/probe/alive',
      run: (c) => {
        if (!c.service.probe.enabled) throw new HttpError(404, 'probe_off');
        c.service.probe.touch(c.auth.userId);
        json(c.res, 200, { ok: true });
      },
    },

    // ---- the owner: invitations (people only, in the browser) ----
    {
      method: 'GET', path: '/v3/admin/probe/invites', owner: true, noClaude: true, browserOnly: true,
      run: (c) => {
        if (!c.service.probe.enabled) throw new HttpError(404, 'probe_off');
        json(c.res, 200, { invites: c.service.probe.list(), accessDays: PROBE_ACCESS_DAYS });
      },
    },
    {
      method: 'POST', path: '/v3/admin/probe/invites', owner: true, noClaude: true, browserOnly: true,
      run: async (c) => {
        if (!c.service.probe.enabled) throw new HttpError(404, 'probe_off');
        const b = await readObject(c.req);
        const label = typeof b.label === 'string' ? b.label : undefined;
        const days = typeof b.accessDays === 'number' ? b.accessDays : PROBE_ACCESS_DAYS;
        json(c.res, 201, await guarded(() => c.service.probe.create(label, days)));
      },
    },
    {
      method: 'DELETE', path: /^\/v3\/admin\/probe\/invites\/([0-9a-f]{16})$/, owner: true, noClaude: true, browserOnly: true,
      run: async (c) => {
        if (!c.service.probe.enabled) throw new HttpError(404, 'probe_off');
        if (!(await c.service.probe.revoke(c.params[0] ?? ''))) throw new HttpError(404, 'not_found');
        json(c.res, 200, { ok: true });
      },
    },
  ];
}

