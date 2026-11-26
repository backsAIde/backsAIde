import { Worker } from 'node:worker_threads';
import type { FromWorker, SandboxLimits, ToWorker } from './worker.js';

/**
 * One extension's server part, as seen from the main thread (6.9). It owns the worker (see worker.ts), answers the
 * guest's calls through `onRpc` (where every right is checked), and enforces the limits the guest cannot see:
 *
 * - each round is interrupted by QuickJS after `roundMs`; a round that still runs `watchdogMs` later (QuickJS does not
 *   ask its interrupt handler under memory pressure) gets the whole worker terminated;
 * - each invocation has a wall-clock limit (`wallMs`, waiting for host calls included) and a CPU budget (`cpuMs`);
 * - at most `queue` invocations wait; host calls per invocation and in flight are capped;
 * - after a limit was hit the runtime is thrown away and a new one is started for the next invocation; a server part
 *   that hits limits again and again cools down first (review 6.9c: each restart compiles WebAssembly again);
 * - memory: QuickJS heap `memory` plus the worker's V8 heap (`workerOldMb` + `workerYoungMb`), 32 MB together by
 *   default, so the 24 sandboxes of the pool stay within 768 MB of heap (review 6.9c; a worker thread's native stack
 *   and code come on top).
 */

export interface SandboxOptions extends SandboxLimits {
  /** V8 heap of the worker (its own JavaScript, not the guest's): old and young generation, MB. */
  workerOldMb: number;
  workerYoungMb: number;
  /** Restarts after limits in a row (no good invocation between) before the sandbox cools down. */
  cooldownAfter: number;
  /** First cool-down; it doubles with every further restart in a row, up to `cooldownMaxMs`. */
  cooldownMs: number;
  cooldownMaxMs: number;
  watchdogMs: number;
  wallMs: number;
  queue: number;
  /** Host calls one invocation may make. */
  callsPerInvocation: number;
  /** Bytes of one answer or call argument. */
  messageBytes: number;
  /** Start of the worker and the WebAssembly module (slow on a Pi). */
  startMs: number;
  /** An unused sandbox is shut down after this long. */
  idleMs: number;
}

export const DEFAULT_SANDBOX: SandboxOptions = {
  memory: 12 << 20,
  workerOldMb: 16,
  workerYoungMb: 4,
  cooldownAfter: 3,
  cooldownMs: 5000,
  cooldownMaxMs: 300_000,
  stack: 512 << 10,
  roundMs: 50,
  cpuMs: 2000,
  watchdogMs: 300,
  wallMs: 30_000,
  queue: 32,
  callsPerInvocation: 500,
  messageBytes: 1024 * 1024,
  startMs: 20_000,
  idleMs: 120_000,
};

export type SandboxErrorCode = 'limit' | 'timeout' | 'guest' | 'no_handler' | 'busy' | 'load' | 'closed';

export class SandboxError extends Error {
  constructor(readonly code: SandboxErrorCode, message?: string) {
    super(message ?? code);
  }
}

export type RpcHandler = (method: string, args: unknown) => Promise<unknown>;

interface Invocation {
  id: number;
  calls: number;
  /** Bytes of the host call arguments so far. */
  bytes: number;
  timer: NodeJS.Timeout;
  resolve(v: unknown): void;
  reject(e: SandboxError): void;
}

/** Where the worker code lives: the bundle itself (single-file server) or the TypeScript source (tests, `npm start`). */
/**
 * The worker of a bundled server is its own small script, put into the bundle as text by scripts/build-server.mjs
 * (review 6.9c: the whole 11 MB server file as worker code needed about 48 MB of heap just to load, above the 32 MB of a
 * sandbox). Outside the bundle (tests, `npm start`) the TypeScript source is the worker.
 */
declare const __BSA_EXT_WORKER__: string | undefined;
const EMBEDDED_WORKER: string | null = typeof __BSA_EXT_WORKER__ === 'string' ? __BSA_EXT_WORKER__ : null;

function workerEntry(): string | URL {
  if (typeof __filename === 'string') return __filename;
  const url = import.meta.url;
  return new URL(url.endsWith('.ts') ? './worker.ts' : './worker.js', url);
}

/**
 * Has the round that started at `startedNs` (monotonic nanoseconds, 0 = no round) run past `limitMs` at `nowNs`?
 * Bigint arithmetic on `process.hrtime.bigint()` never wraps (review 6.9c).
 */
export function roundOverdue(startedNs: bigint, nowNs: bigint, limitMs: number): boolean {
  return startedNs !== 0n && nowNs - startedNs > BigInt(Math.round(limitMs * 1e6));
}

export class Sandbox {
  private worker: Worker | null = null;
  private starting: Promise<Worker> | null = null;
  private readonly beat = new BigInt64Array(new SharedArrayBuffer(8));
  /** Restarts after limits without a good invocation between, and until when new invocations wait out a cool-down. */
  private streak = 0;
  private coolUntil = 0;
  private watchdog: NodeJS.Timeout | null = null;
  private idle: NodeJS.Timeout | null = null;
  private readonly running = new Map<number, Invocation>();
  private nextId = 1;
  private waiting = 0;
  private closed = false;
  /** How often the worker had to be thrown away (tests and the admin page). */
  restarts = 0;

  constructor(
    private readonly code: string,
    private readonly onRpc: RpcHandler,
    private readonly opts: SandboxOptions = DEFAULT_SANDBOX,
    private readonly onEvent: (what: 'limit' | 'restart', detail: string) => void = () => undefined,
  ) {}

  /** Calls a handler of the guest: an event, a call (`bsa.handle`) or a schedule. */
  async invoke(kind: 'events' | 'calls' | 'schedules', name: string, payload: unknown): Promise<unknown> {
    if (this.closed) throw new SandboxError('closed');
    if (Date.now() < this.coolUntil) throw new SandboxError('busy', 'cooling down after repeated limits');
    if (this.waiting + this.running.size >= this.opts.queue) throw new SandboxError('busy');
    const text = JSON.stringify(payload ?? null);
    if (Buffer.byteLength(text) > this.opts.messageBytes) throw new SandboxError('guest', 'payload too large');
    this.waiting++;
    let w: Worker;
    try {
      w = await this.ready();
    } finally {
      this.waiting--;
    }
    this.touch();
    const id = this.nextId++;
    return new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.kill('timeout');
      }, this.opts.wallMs);
      this.running.set(id, { id, calls: 0, bytes: 0, timer, resolve, reject });
      w.postMessage({ type: 'invoke', id, kind, name: name.slice(0, 80), payload: text } satisfies ToWorker);
    });
  }

  /** Is an invocation running or waiting (the pool never evicts such a sandbox)? */
  get active(): boolean {
    return this.waiting + this.running.size > 0;
  }

  close(): void {
    this.closed = true;
    this.kill('closed');
    if (this.idle) clearTimeout(this.idle);
  }

  private touch(): void {
    if (this.idle) clearTimeout(this.idle);
    this.idle = setTimeout(() => {
      if (this.running.size === 0 && this.waiting === 0) this.kill('closed', false);
    }, this.opts.idleMs);
    this.idle.unref();
  }

  /** Ends the worker; every open invocation fails with `code`. */
  private kill(code: SandboxErrorCode, restart = true): void {
    const w = this.worker;
    this.worker = null;
    this.starting = null;
    if (this.watchdog) clearInterval(this.watchdog);
    this.watchdog = null;
    Atomics.store(this.beat, 0, 0n);
    if (w) {
      void w.terminate().catch(() => undefined);
      if (restart && code !== 'closed') {
        this.restarts++;
        this.onEvent('restart', code);
        this.streak++;
        if (this.streak >= this.opts.cooldownAfter) this.coolUntil = Date.now() + Math.min(this.opts.cooldownMaxMs, this.opts.cooldownMs * 2 ** (this.streak - this.opts.cooldownAfter));
      }
    }
    for (const inv of this.running.values()) {
      clearTimeout(inv.timer);
      inv.reject(new SandboxError(code));
    }
    this.running.clear();
  }

  private ready(): Promise<Worker> {
    if (this.worker) return Promise.resolve(this.worker);
    this.starting ??= this.start();
    return this.starting;
  }

  private start(): Promise<Worker> {
    return new Promise<Worker>((resolve, reject) => {
      // The worker's own JavaScript heap is small: the guest lives in WebAssembly memory with its own limit.
      const w = new Worker(EMBEDDED_WORKER ?? workerEntry(), { eval: EMBEDDED_WORKER !== null, workerData: { bsaExtWorker: true, beat: this.beat }, resourceLimits: { maxOldGenerationSizeMb: this.opts.workerOldMb, maxYoungGenerationSizeMb: this.opts.workerYoungMb }, stdout: true, stderr: true });
      const startTimer = setTimeout(() => {
        void w.terminate();
        reject(new SandboxError('load', 'start timeout'));
      }, this.opts.startMs);
      let loaded = false;
      w.on('error', () => {
        clearTimeout(startTimer);
        if (!loaded) reject(new SandboxError('load', 'worker failed'));
        if (this.worker === w) this.kill('limit');
      });
      w.on('exit', () => {
        clearTimeout(startTimer);
        if (!loaded) reject(new SandboxError('load', 'worker ended'));
        if (this.worker === w) this.kill('limit');
      });
      w.on('message', (m: FromWorker) => {
        if (m.type === 'ready') {
          w.postMessage({ type: 'load', code: this.code, limits: { memory: this.opts.memory, stack: this.opts.stack, roundMs: this.opts.roundMs, cpuMs: this.opts.cpuMs } } satisfies ToWorker);
          return;
        }
        if (m.type === 'loaded') {
          clearTimeout(startTimer);
          // Closed while starting (evicted, switched off): the worker must not come back outside the pool (review 6.9c).
          if (this.closed) {
            void w.terminate();
            reject(new SandboxError('closed'));
            return;
          }
          if (!m.ok) {
            void w.terminate();
            reject(new SandboxError('load', m.error ?? 'load failed'));
            return;
          }
          loaded = true;
          this.worker = w;
          this.watchdog = setInterval(() => this.check(), Math.max(20, Math.floor(this.opts.watchdogMs / 3)));
          this.watchdog.unref();
          resolve(w);
          return;
        }
        if (this.worker !== w) return;
        this.onMessage(w, m);
      });
    });
  }

  /** The watchdog: a round that runs far past its budget means QuickJS did not interrupt it. */
  private check(): void {
    if (roundOverdue(Atomics.load(this.beat, 0), process.hrtime.bigint(), this.opts.roundMs + this.opts.watchdogMs)) {
      this.onEvent('limit', 'watchdog');
      this.kill('limit');
    }
  }

  private onMessage(w: Worker, m: FromWorker): void {
    if (m.type === 'poisoned') {
      // The invocation that hit the limit got its answer already; the runtime is not used again.
      this.onEvent('limit', m.reason);
      this.kill('limit');
      return;
    }
    if (m.type === 'done') {
      const inv = this.running.get(m.id);
      if (!inv) return;
      this.running.delete(m.id);
      clearTimeout(inv.timer);
      if (!m.ok) {
        inv.reject(new SandboxError(m.code ?? 'guest', m.value.slice(0, 500)));
        // A limit leaves the runtime unusable: the worker goes now, before anything else is sent to it.
        if (m.code === 'limit') {
          this.onEvent('limit', 'guest');
          this.kill('limit');
        }
        return;
      }
      if (Buffer.byteLength(m.value) > this.opts.messageBytes) {
        inv.reject(new SandboxError('guest', 'answer too large'));
        return;
      }
      try {
        inv.resolve(JSON.parse(m.value) as unknown);
        this.streak = 0;
      } catch {
        inv.reject(new SandboxError('guest', 'answer is not JSON'));
      }
      return;
    }
    if (m.type === 'rpc') {
      const inv = this.running.get(m.id);
      const answer = (ok: boolean, value: string): void => {
        if (this.worker !== w) return;
        w.postMessage({ type: 'rpc', callId: m.callId, ok, value } satisfies ToWorker);
      };
      // A call outside of a running invocation (left-over promise chains) is refused: every call must belong to one.
      if (!inv) return answer(false, 'no invocation');
      if (++inv.calls > this.opts.callsPerInvocation) return answer(false, 'too many calls');
      if (Buffer.byteLength(m.args) > this.opts.messageBytes) return answer(false, 'arguments too large');
      // All host calls of one invocation together (review 6.9: 500 calls of almost 1 MB each loaded the main thread).
      inv.bytes += Buffer.byteLength(m.args);
      if (inv.bytes > 8 * this.opts.messageBytes) return answer(false, 'too much data');
      let args: unknown;
      try {
        args = JSON.parse(m.args) as unknown;
      } catch {
        return answer(false, 'arguments are not JSON');
      }
      this.onRpc(m.method, args).then(
        (v) => {
          const text = JSON.stringify(v ?? null);
          if (Buffer.byteLength(text) > this.opts.messageBytes) answer(false, 'answer too large');
          else answer(true, text);
        },
        (e: unknown) => answer(false, e instanceof Error ? e.message.slice(0, 300) : 'denied'),
      );
    }
  }
}
