import type { IncomingMessage } from 'node:http';
import { INVITE_LINK_DAYS, InviteError } from '../../app/invites.js';
import { memberLimitText } from './v3.js';
import { clientAddress } from '../../netinfo.js';
import { senderOf } from '../../throttle.js';
import type { Route } from './router.js';
import { HttpError, json, readObject } from './util.js';

/**
 * 9.2.0: invitation links of an ordinary server (app/invites.ts): the admins' list, the public invitation page (token in
 * the body, never in a URL). A probe server answers 404 invites_off (it has its own, api/rest/probe.ts).
 */

const STATUS: Record<InviteError['code'], number> = { invalid: 404, used: 410, expired: 410, rate: 429, full: 409, bad_input: 400, member_limit: 409 };

async function guarded<T>(fn: () => Promise<T> | T, limit: () => number): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof InviteError) throw new HttpError(STATUS[e.code], e.code === 'invalid' || e.code === 'used' || e.code === 'expired' ? `invite_${e.code}` : e.code, e.code === 'member_limit' ? { message: memberLimitText(limit()) } : {});
    throw e;
  }
}

const sender = (req: IncomingMessage): string => senderOf(clientAddress(req));
const token = (b: Record<string, unknown>): string => (typeof b.token === 'string' ? b.token : '');

export function inviteRoutes(): Route[] {
  return [
    {
      method: 'POST', path: '/v3/invite/check', public: true,
      run: async ({ req, res, service }) => {
        const b = await readObject(req);
        if (!service.invites.enabled) throw new HttpError(404, 'invites_off');
        if (service.isLocked) throw new HttpError(503, 'server_locked');
        json(res, 200, await guarded(() => service.invites.check(token(b), sender(req)), () => service.users.maxMembers()));
      },
    },
    {
      method: 'POST', path: '/v3/invite/redeem', public: true,
      run: async ({ req, res, service }) => {
        const b = await readObject(req);
        if (!service.invites.enabled) throw new HttpError(404, 'invites_off');
        if (service.isLocked) throw new HttpError(503, 'server_locked');
        const name = typeof b.name === 'string' ? b.name : '';
        json(res, 201, await guarded(() => service.invites.redeem(token(b), name, sender(req)), () => service.users.maxMembers()));
      },
    },
    {
      method: 'GET', path: '/v3/admin/invites', admin: true, noClaude: true, browserOnly: true,
      run: (c) => {
        if (!c.service.invites.enabled) throw new HttpError(404, 'invites_off');
        json(c.res, 200, { invites: c.service.invites.list(), linkDays: INVITE_LINK_DAYS });
      },
    },
    {
      method: 'POST', path: '/v3/admin/invites', admin: true, noClaude: true, browserOnly: true,
      run: async (c) => {
        if (!c.service.invites.enabled) throw new HttpError(404, 'invites_off');
        const b = await readObject(c.req);
        const label = typeof b.label === 'string' ? b.label : undefined;
        const days = typeof b.linkDays === 'number' ? b.linkDays : INVITE_LINK_DAYS;
        json(c.res, 201, await guarded(() => c.service.invites.create(c.auth.userId, label, days, b.examples !== false), () => c.service.users.maxMembers()));
      },
    },
    {
      method: 'DELETE', path: /^\/v3\/admin\/invites\/([0-9a-f]{16})$/, admin: true, noClaude: true, browserOnly: true,
      run: async (c) => {
        if (!c.service.invites.enabled) throw new HttpError(404, 'invites_off');
        if (!(await c.service.invites.revoke(c.params[0] ?? ''))) throw new HttpError(404, 'not_found');
        json(c.res, 200, { ok: true });
      },
    },
  ];
}
