/**
 * Guest code that runs first in every extension sandbox (6.9). It takes the one host function `__rpc` out of the
 * global object, builds the frozen `bsa` interface on it and the dispatcher the host calls. Everything here is guest
 * code: it runs inside QuickJS with the extension's own rights only, so nothing in it is trusted by the host.
 */
export const GUEST_PRELUDE = String.raw`(() => {
  'use strict';
  const rpc = globalThis.__rpc;
  const done = globalThis.__done;
  delete globalThis.__rpc;
  delete globalThis.__done;
  const call = (method, args) => rpc(method, JSON.stringify(args === undefined ? null : args)).then((t) => JSON.parse(t));
  const handlers = { events: Object.create(null), calls: Object.create(null), schedules: Object.create(null) };
  const reg = (kind) => (name, fn) => {
    if (typeof name !== 'string' || typeof fn !== 'function') throw new TypeError('name and function expected');
    handlers[kind][name] = fn;
  };
  const bsa = {
    notes: Object.freeze({
      list: (folder) => call('notes.list', { folder: folder === undefined ? '' : folder }),
      read: (path) => call('notes.read', { path }),
      write: (path, content, baseRev) => call('notes.write', { path, content, baseRev: baseRev === undefined ? null : baseRev }),
      append: (path, text) => call('notes.append', { path, text }),
    }),
    index: Object.freeze({
      tags: () => call('index.tags', {}),
      tasks: () => call('index.tasks', {}),
      backlinks: (path) => call('index.backlinks', { path }),
    }),
    storage: Object.freeze({
      get: (key) => call('storage.get', { key }),
      set: (key, value) => call('storage.set', { key, value }),
      delete: (key) => call('storage.delete', { key }),
      keys: () => call('storage.keys', {}),
    }),
    settings: () => call('settings.get', {}),
    net: Object.freeze({ fetch: (url, init) => call('net.fetch', Object.assign({}, init || {}, { url })) }),
    log: (...parts) => call('log', { msg: parts.map((p) => String(p)).join(' ') }),
    on: reg('events'),
    handle: reg('calls'),
    onSchedule: reg('schedules'),
  };
  Object.defineProperty(globalThis, 'bsa', { value: Object.freeze(bsa), enumerable: false, writable: false, configurable: false });
  Object.defineProperty(globalThis, '__dispatch', {
    value: (id, kind, name, payload) => {
      const fn = handlers[kind] && handlers[kind][name];
      if (typeof fn !== 'function') {
        done(id, false, 'no handler');
        return;
      }
      Promise.resolve()
        .then(() => fn(JSON.parse(payload)))
        .then(
          (v) => done(id, true, JSON.stringify(v === undefined ? null : v)),
          (e) => done(id, false, String((e && e.message) || e).slice(0, 500)),
        );
    },
    enumerable: false,
    writable: false,
    configurable: false,
  });
})();`;
