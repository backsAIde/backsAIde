import { HELP_BUILTIN, HELP_SLOTS } from '@backsaide/core';
import { HelpError, HelpStore, type HelpKind } from '../../app/hilfe.js';
import type { Route } from './router.js';
import { HttpError, json, readBytes } from './util.js';

/**
 * 9.2.0: the help videos. Everybody signed in learns which places have a video (built in or uploaded); admins upload,
 * replace and delete them in the browser. The files themselves are served by ui.ts under /hilfe/.
 */

const STATUS: Record<HelpError['code'], [number, string]> = {
  slot: [404, 'Diesen Video-Platz gibt es nicht.'],
  format: [415, 'Bitte ein MP4-Video (H.264) bzw. ein JPG-Bild hochladen.'],
  too_large: [413, 'Die Datei ist zu groß: Videos höchstens 50 MB, Standbilder höchstens 2 MB.'],
};

const kindOf = (s: string | undefined): HelpKind => (s === 'bild' ? 'bild' : 'video');

async function guarded<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof HelpError) {
      const [status, message] = STATUS[e.code];
      throw new HttpError(status, `help_${e.code}`, { message });
    }
    throw e;
  }
}

export function hilfeRoutes(): Route[] {
  return [
    {
      // Public like the videos themselves (the application page has a place too); it only says which places have one.
      // Taken back for the server by an admin: no place has a video.
      method: 'GET', path: '/v3/hilfe', public: true,
      run: async (c) => {
        if (c.service.isLocked) throw new HttpError(503, 'server_locked');
        const own = await c.service.hilfe.list();
        const off = c.service.users.serverModules().hilfe === false;
        // list() follows HELP_SLOTS, so the titles come in the same order.
        json(c.res, 200, {
          slots: own.map((s, i) => {
            const builtin = HELP_BUILTIN.has(s.id);
            return { id: s.id, title: HELP_SLOTS[i]?.title ?? s.id, video: !off && (s.video || builtin), uploaded: s.video, still: s.bild || builtin, builtin };
          }),
        });
      },
    },
    {
      method: 'PUT', path: /^\/v3\/admin\/hilfe\/([a-z-]+)\/(video|bild)$/, admin: true, noClaude: true, browserOnly: true, rawBody: true,
      run: async (c) => {
        const kind = kindOf(c.params[1]);
        const body = await readBytes(c.req, HelpStore.maxBytes(kind));
        await guarded(() => c.service.hilfe.put(c.params[0] ?? '', kind, body));
        json(c.res, 200, { ok: true });
      },
    },
    {
      method: 'DELETE', path: /^\/v3\/admin\/hilfe\/([a-z-]+)\/(video|bild)$/, admin: true, noClaude: true, browserOnly: true,
      run: async (c) => {
        if (!(await guarded(() => c.service.hilfe.remove(c.params[0] ?? '', kindOf(c.params[1]))))) throw new HttpError(404, 'not_found');
        json(c.res, 200, { ok: true });
      },
    },
  ];
}
