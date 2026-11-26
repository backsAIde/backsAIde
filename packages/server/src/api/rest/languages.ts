import { LangPackError, LangPackStore } from '../../langpacks.js';
import type { Route } from './router.js';
import { HttpError, json, readJson } from './util.js';

/**
 * Language files of the interface (7.4.5, see langpacks.ts). Everybody signed in lists them and fetches the checked
 * texts of the language they chose; only an admin adds (or replaces) and removes one. Claude keys get nothing here.
 */

const CODE = /^\/v3\/languages\/([a-z]{2}(?:-[A-Z]{2})?)$/;
const store = (dataDir: string): LangPackStore => new LangPackStore(dataDir);

export function languageRoutes(): Route[] {
  return [
    {
      method: 'GET', path: '/v3/languages', noClaude: true,
      run: async (c) => {
        const { languages, broken } = await store(c.service.dataDir).list();
        json(c.res, 200, { languages, ...(c.auth.role === 'admin' ? { broken } : {}) });
      },
    },
    {
      method: 'GET', path: CODE, noClaude: true,
      run: async (c) => {
        const pack = await store(c.service.dataDir).get(c.params[0] ?? '');
        if (!pack) throw new HttpError(404, 'not_found');
        json(c.res, 200, pack);
      },
    },
    {
      method: 'PUT', path: '/v3/languages', noClaude: true, admin: true,
      run: async (c) => {
        const raw = await readJson(c.req);
        try {
          json(c.res, 200, await store(c.service.dataDir).put(raw, Buffer.byteLength(JSON.stringify(raw) ?? '')));
        } catch (e) {
          if (e instanceof LangPackError) throw new HttpError(400, 'invalid_language_file', { errors: e.errors });
          throw e;
        }
      },
    },
    {
      method: 'DELETE', path: CODE, noClaude: true, admin: true,
      run: async (c) => {
        if (!(await store(c.service.dataDir).remove(c.params[0] ?? ''))) throw new HttpError(404, 'not_found');
        json(c.res, 200, { ok: true });
      },
    },
  ];
}
