import { isMainThread, parentPort, workerData } from 'node:worker_threads';
import { newQuickJSWASMModuleFromVariant, type QuickJSSyncVariant, type QuickJSContext, type QuickJSDeferredPromise, type QuickJSRuntime } from 'quickjs-emscripten-core';
import variant from '@jitl/quickjs-singlefile-cjs-release-sync';
import { GUEST_PRELUDE } from './prelude.js';

/**
 * The worker thread of one extension's server part (6.9). The security boundary is QuickJS compiled to WebAssembly:
 * the guest code sees only the JavaScript language, a frozen `bsa` object written in the guest itself, and one host
 * function `__rpc(method, argsJson)` that hands a JSON string to the main thread. The worker is NOT a boundary (it
 * runs in the server process); it exists so the main thread can kill a guest that is stuck where QuickJS does not ask
 * its interrupt handler (memory pressure, measured up to 6 s in the spike) and so a damaged runtime is thrown away.
 *
 * Only strings cross: the main thread decides every call (rights, folders, hosts, secrets), this side knows nothing.
 * The shared `beat` tells the main thread when a guest round started (0 = idle), for its watchdog: the monotonic clock
 * `process.hrtime.bigint()` in nanoseconds (review 6.9c: `Date.now() % 2e9` wrapped about every 23 days).
 */

export interface SandboxLimits {
  /** Bytes of the guest heap. */
  memory: number;
  /** Bytes of the guest stack. */
  stack: number;
  /** Milliseconds one round (evaluation or a batch of promise jobs) may run before it is interrupted. */
  roundMs: number;
  /** Milliseconds of guest running time per invocation, all rounds together. */
  cpuMs: number;
}

export type ToWorker =
  | { type: 'load'; code: string; limits: SandboxLimits }
  | { type: 'invoke'; id: number; kind: 'events' | 'calls' | 'schedules'; name: string; payload: string }
  | { type: 'rpc'; callId: number; ok: boolean; value: string };

export type FromWorker =
  | { type: 'loaded'; ok: boolean; error?: string }
  | { type: 'rpc'; id: number; callId: number; method: string; args: string }
  | { type: 'done'; id: number; ok: boolean; value: string; code?: 'guest' | 'limit' | 'no_handler' }
  | { type: 'poisoned'; reason: string }
  | { type: 'ready' };

class LimitHit extends Error {}

/** The variant module is CommonJS: depending on the loader its default export arrives wrapped once more. */
function variantOf(m: unknown): QuickJSSyncVariant {
  const inner = (m as { default?: unknown }).default;
  return (inner && typeof inner === 'object' && 'type' in inner ? inner : m) as QuickJSSyncVariant;
}

export async function startExtWorker(beat: BigInt64Array): Promise<void> {
  const port = parentPort;
  if (!port) return;
  const QuickJS = await newQuickJSWASMModuleFromVariant(variantOf(variant));
  let rt: QuickJSRuntime | null = null;
  let vm: QuickJSContext | null = null;
  let limits: SandboxLimits = { memory: 32 << 20, stack: 512 << 10, roundMs: 50, cpuMs: 1000 };
  let deadline = 0;
  /** Set when the interrupt handler stopped guest code in the current round (the guest may have caught it). */
  let interrupted = false;
  /** The invocation whose guest code runs now (rounds are charged to it). */
  let current = 0;
  const used = new Map<number, number>();
  const pending = new Map<number, { d: QuickJSDeferredPromise; id: number }>();
  let nextCall = 1;
  let poisoned = false;

  const poison = (reason: string): void => {
    if (poisoned) return;
    poisoned = true;
    port.postMessage({ type: 'poisoned', reason } satisfies FromWorker);
  };

  /** Runs one round of guest code with the interrupt deadline, charging the time to an invocation. */
  const round = <T>(id: number, fn: () => T): T => {
    const spent = used.get(id) ?? 0;
    if (spent >= limits.cpuMs) throw new LimitHit('cpu');
    const start = Date.now();
    current = id;
    // Loading (id 0) compiles the code on a cold WebAssembly module: it gets the whole CPU budget as one round.
    deadline = start + (id === 0 ? limits.cpuMs : Math.min(limits.roundMs, limits.cpuMs - spent));
    Atomics.store(beat, 0, process.hrtime.bigint());
    interrupted = false;
    try {
      const r = fn();
      // An interrupt the guest swallowed (try/catch, a rejected promise job) still ends the invocation.
      if (interrupted) throw new LimitHit('interrupted');
      return r;
    } finally {
      Atomics.store(beat, 0, 0n);
      used.set(id, spent + (Date.now() - start));
    }
  };

  const pump = (id: number): void => {
    if (!rt || poisoned) return;
    const r = round(id, () => rt?.executePendingJobs());
    if (r && 'error' in r && r.error) {
      const msg = vm?.dump(r.error);
      r.error.dispose();
      const text = typeof msg === 'object' && msg && 'message' in msg ? String((msg as { message: unknown }).message) : String(msg);
      if (/interrupted|out of memory/i.test(text)) throw new LimitHit(text);
    }
  };

  const finish = (id: number, ok: boolean, value: string, code?: 'guest' | 'limit' | 'no_handler'): void => {
    used.delete(id);
    port.postMessage({ type: 'done', id, ok, value: value.slice(0, 1024 * 1024 + 16), ...(code ? { code } : {}) } satisfies FromWorker);
  };

  const fail = (id: number, e: unknown): void => {
    if (e instanceof LimitHit || (e instanceof Error && /interrupted|out of memory|memory/i.test(e.message))) {
      finish(id, false, e instanceof Error ? e.message : 'limit', 'limit');
      // After an interrupt or a memory error the runtime may be in a bad state (spike 1.3): give it up.
      poison('limit');
      return;
    }
    finish(id, false, e instanceof Error ? e.message.slice(0, 500) : 'error', 'guest');
  };

  port.on('message', (m: ToWorker) => {
    if (poisoned) return;
    try {
      if (m.type === 'load') {
        limits = m.limits;
        rt = QuickJS.newRuntime();
        rt.setMemoryLimit(limits.memory);
        rt.setMaxStackSize(limits.stack);
        rt.setInterruptHandler(() => {
          if (Date.now() <= deadline) return false;
          interrupted = true;
          return true;
        });
        vm = rt.newContext();
        const ctx = vm;
        const rpcFn = ctx.newFunction('__rpc', (mh, ah) => {
          const method = ctx.getString(mh);
          const args = ctx.getString(ah);
          const d = ctx.newPromise();
          const callId = nextCall++;
          pending.set(callId, { d, id: current });
          port.postMessage({ type: 'rpc', id: current, callId, method: method.slice(0, 80), args } satisfies FromWorker);
          return d.handle;
        });
        ctx.setProp(ctx.global, '__rpc', rpcFn);
        rpcFn.dispose();
        const doneFn = ctx.newFunction('__done', (ih, okh, vh) => {
          const id = ctx.getNumber(ih);
          const ok = ctx.dump(okh) === true;
          const value = ctx.typeof(vh) === 'string' ? ctx.getString(vh) : 'null';
          if (!ok && /interrupted|out of memory/i.test(value)) {
            // The guest's own promise chain saw the interrupt; the runtime is given up all the same.
            finish(id, false, value, 'limit');
            poison('limit');
            return;
          }
          finish(id, ok, value, ok ? undefined : value === 'no handler' ? 'no_handler' : 'guest');
        });
        ctx.setProp(ctx.global, '__done', doneFn);
        doneFn.dispose();
        for (const [code, name] of [[GUEST_PRELUDE, 'prelude.js'], [m.code, 'extension.js']] as const) {
          const r = round(0, () => ctx.evalCode(code, name));
          if (r.error) {
            const err = ctx.dump(r.error) as unknown;
            r.error.dispose();
            const text = typeof err === 'object' && err && 'message' in err ? String((err as { message: unknown }).message) : String(err);
            port.postMessage({ type: 'loaded', ok: false, error: text.slice(0, 300) } satisfies FromWorker);
            if (/interrupted|out of memory/i.test(text)) poison('limit');
            return;
          }
          r.value.dispose();
        }
        pump(0);
        used.delete(0);
        port.postMessage({ type: 'loaded', ok: true } satisfies FromWorker);
        return;
      }
      if (!vm) return;
      const ctx = vm;
      if (m.type === 'invoke') {
        try {
          const r = round(m.id, () => ctx.evalCode(`__dispatch(${m.id}, ${JSON.stringify(m.kind)}, ${JSON.stringify(m.name)}, ${JSON.stringify(m.payload)})`, 'dispatch.js'));
          if (r.error) {
            const err = ctx.dump(r.error) as unknown;
            r.error.dispose();
            throw new Error(typeof err === 'object' && err && 'message' in err ? String((err as { message: unknown }).message) : String(err));
          }
          r.value.dispose();
          pump(m.id);
        } catch (e) {
          fail(m.id, e);
        }
        return;
      }
      if (m.type === 'rpc') {
        const p = pending.get(m.callId);
        if (!p) return;
        pending.delete(m.callId);
        const value = m.ok ? ctx.newString(m.value) : ctx.newError(m.value.slice(0, 300));
        if (m.ok) p.d.resolve(value);
        else p.d.reject(value);
        value.dispose();
        p.d.dispose();
        try {
          pump(p.id);
        } catch (e) {
          fail(p.id, e);
        }
      }
    } catch (e) {
      if (m.type === 'load') port.postMessage({ type: 'loaded', ok: false, error: e instanceof Error ? e.message.slice(0, 200) : 'error' } satisfies FromWorker);
      poison(e instanceof Error ? e.message.slice(0, 200) : 'error');
    }
  });
  port.postMessage({ type: 'ready' } satisfies FromWorker);
}

export const isExtWorker = (): boolean => !isMainThread && (workerData as { bsaExtWorker?: boolean } | null)?.bsaExtWorker === true;

if (isExtWorker()) void startExtWorker((workerData as { beat: BigInt64Array }).beat);
