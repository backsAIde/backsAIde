import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_SANDBOX, Sandbox, SandboxError } from '../src/ext/sandbox/sandbox.js';

/** The server sandbox alone (6.9): QuickJS in a worker, limits, the one call channel. */

const opts = { ...DEFAULT_SANDBOX, cpuMs: 400, wallMs: 4000, memory: 8 << 20, idleMs: 5000 };

function box(code: string, calls: { method: string; args: unknown }[] = [], answer: (m: string, a: unknown) => Promise<unknown> = async () => 'ok') {
  return new Sandbox(code, async (method, args) => {
    calls.push({ method, args });
    return answer(method, args);
  }, opts);
}

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return 'resolved';
  } catch (e) {
    return e instanceof SandboxError ? e.code : 'other';
  }
}

test('a handler runs, calls the host through the one channel and answers JSON', async () => {
  const calls: { method: string; args: unknown }[] = [];
  const s = box(`bsa.handle('sum', async (x) => { const r = await bsa.notes.read('a.md'); return { sum: x.a + x.b, r }; });`, calls, async () => ({ content: 'hi' }));
  try {
    assert.deepEqual(await s.invoke('calls', 'sum', { a: 2, b: 3 }), { sum: 5, r: { content: 'hi' } });
    assert.deepEqual(calls, [{ method: 'notes.read', args: { path: 'a.md' } }]);
    assert.equal(await code(s.invoke('calls', 'nope', {})), 'no_handler');
  } finally {
    s.close();
  }
});

test('the guest sees no host: no require, process, fetch, timers, file system or hidden host function', async () => {
  const s = box(`bsa.handle('probe', () => {
    const g = globalThis;
    const names = ['require', 'process', 'fetch', 'XMLHttpRequest', 'WebSocket', 'setTimeout', 'setInterval', 'Deno', 'Bun', 'module', 'exports', '__rpc', '__done', 'Buffer', 'os', 'std'];
    const seen = names.filter((n) => typeof g[n] !== 'undefined');
    let fnThis = 'none';
    try { fnThis = typeof Function('return this')().process; } catch (e) { fnThis = 'threw'; }
    return { seen, fnThis, frozen: Object.isFrozen(bsa) };
  });`);
  try {
    assert.deepEqual(await s.invoke('calls', 'probe', null), { seen: [], fnThis: 'undefined', frozen: true });
  } finally {
    s.close();
  }
});

test('dynamic import of a module fails', async () => {
  const s = box(`bsa.handle('imp', async () => { try { await import('fs'); return 'loaded'; } catch (e) { return 'failed'; } });`);
  try {
    assert.equal(await s.invoke('calls', 'imp', null), 'failed');
  } finally {
    s.close();
  }
});

test('endless loops are stopped: synchronous, after await, in a promise chain', async () => {
  const s = box(`
    bsa.handle('sync', () => { for (;;) {} });
    bsa.handle('later', async () => { await bsa.log('x'); for (;;) {} });
    bsa.handle('chain', () => { const spin = () => Promise.resolve().then(spin); spin(); return new Promise(() => {}); });
    bsa.handle('stubborn', () => { for (;;) { try { for (;;) {} } catch (e) {} } });
    bsa.handle('ok', () => 1);
  `);
  try {
    for (const name of ['sync', 'later', 'chain', 'stubborn']) {
      // Warm (a fresh worker takes a while to start on a busy machine); the time counts the stop only.
      assert.equal(await s.invoke('calls', 'ok', null), 1);
      const t = Date.now();
      assert.equal(await code(s.invoke('calls', name, null)), 'limit', name);
      assert.ok(Date.now() - t < 3000, `${name} stopped in time`);
    }
    // A fresh runtime takes the next call.
    assert.equal(await s.invoke('calls', 'ok', null), 1);
    assert.ok(s.restarts >= 4);
  } finally {
    s.close();
  }
});

test('memory bombs and deep recursion are stopped and the host stays responsive', async () => {
  const s = box(`
    bsa.handle('strings', () => { let a = ['x']; for (;;) a.push(a[a.length - 1] + a[a.length - 1].slice(0, 1000)); });
    bsa.handle('objects', () => { const a = []; for (;;) a.push({ a: 1, b: [1, 2, 3] }); });
    bsa.handle('buffers', () => { const a = []; for (;;) a.push(new ArrayBuffer(1 << 20)); });
    bsa.handle('deep', () => { const f = () => f(); return f(); });
  `);
  let lag = 0;
  let last = Date.now();
  const tick = setInterval(() => {
    const now = Date.now();
    lag = Math.max(lag, now - last - 10);
    last = now;
  }, 10);
  try {
    for (const name of ['strings', 'objects', 'buffers']) assert.equal(await code(s.invoke('calls', name, null)), 'limit', name);
    assert.notEqual(await code(s.invoke('calls', 'deep', null)), 'resolved');
    assert.ok(lag < 250, `main thread lag ${lag} ms`);
  } finally {
    clearInterval(tick);
    s.close();
  }
});

test('a guest waiting forever on nothing hits the wall-clock limit', async () => {
  const s = new Sandbox(`bsa.handle('wait', () => new Promise(() => {}));`, async () => null, { ...opts, wallMs: 300 });
  try {
    assert.equal(await code(s.invoke('calls', 'wait', null)), 'timeout');
  } finally {
    s.close();
  }
});

test('host call errors reach the guest as plain messages; calls are capped per invocation', async () => {
  const s = new Sandbox(
    `bsa.handle('deny', async () => { try { await bsa.notes.read('x'); return 'read'; } catch (e) { return String(e.message); } });
     bsa.handle('flood', async () => { let n = 0; for (;;) { try { await bsa.log('x'); n++; } catch (e) { return n; } } });`,
    async (m) => {
      if (m === 'notes.read') throw new Error('denied');
      return null;
    },
    { ...opts, callsPerInvocation: 20 },
  );
  try {
    assert.equal(await s.invoke('calls', 'deny', null), 'denied');
    assert.equal(await s.invoke('calls', 'flood', null), 20);
  } finally {
    s.close();
  }
});

test('broken code does not load; too many waiting invocations are refused', async () => {
  const bad = box('this is not javascript');
  assert.equal(await code(bad.invoke('calls', 'x', null)), 'load');
  bad.close();
  const s = new Sandbox(`bsa.handle('slow', () => new Promise(() => {}));`, async () => null, { ...opts, queue: 2, wallMs: 2000 });
  try {
    const a = s.invoke('calls', 'slow', null).catch(() => undefined);
    const b = s.invoke('calls', 'slow', null).catch(() => undefined);
    assert.equal(await code(s.invoke('calls', 'slow', null)), 'busy');
    s.close();
    await Promise.all([a, b]);
  } finally {
    s.close();
  }
});
