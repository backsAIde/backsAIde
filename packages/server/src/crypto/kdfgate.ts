/**
 * Server-wide limit for key checks. Each check costs a scrypt run (32 MB, about a tenth of a second on a Pi), so many
 * wrong keys from many addresses at once could otherwise fill the memory and the CPU. At most `active` checks run at the
 * same time, up to `queued` more wait their turn, and anything beyond that is turned away at once (the caller answers 503).
 */
export class KdfGate {
  private running = 0;
  private readonly waiting: (() => void)[] = [];

  constructor(
    private readonly active = 2,
    private readonly queued = 32,
  ) {}

  /** Runs `fn` when a place is free; returns 'busy' without running it when the queue is full. */
  async run<T>(fn: () => Promise<T>): Promise<T | 'busy'> {
    if (this.running >= this.active) {
      if (this.waiting.length >= this.queued) return 'busy';
      await new Promise<void>((resolve) => this.waiting.push(resolve));
    } else {
      this.running++;
    }
    try {
      return await fn();
    } finally {
      // The place goes straight to the next one in line, so `running` stays the same while someone waits.
      const next = this.waiting.shift();
      if (next) next();
      else this.running--;
    }
  }
}
