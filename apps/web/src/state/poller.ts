const failureDelay = (failures: number) => [10_000, 20_000][failures] ?? 30_000;

export interface PageVisibility {
  isHidden(): boolean;
  /** Calls the listener when it changes; returns how to stop */
  subscribe(listener: () => void): () => void;
}

export const documentVisibility: PageVisibility = {
  isHidden: () => document.hidden,
  subscribe: (listener) => {
    document.addEventListener('visibilitychange', listener);
    return () => document.removeEventListener('visibilitychange', listener);
  },
};

export interface Polling<T> {
  read: (signal: AbortSignal) => Promise<T>;
  /** Takes what was read and gives what refresh answers */
  accept: (value: T) => T;
  /** back-off waits longer after each failure in a row; stop waits for the page to come back; a number, those ms */
  fail: (error: unknown) => 'back-off' | 'stop' | number;
  everyMs: number;
  /** Without it, nothing is read while the page is hidden */
  everyMsHidden?: number;
  /** Nothing else can change */
  isOver?: () => boolean;
}

/** Reads something again and again, one read at a time, from start to stop. */
export class Poller<T> {
  private running = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private reading: Promise<T | undefined> | undefined;
  private abort = new AbortController();
  private failures = 0;
  private stopListening: () => void = () => undefined;

  constructor(
    private readonly polling: Polling<T>,
    private readonly visibility: PageVisibility = documentVisibility,
  ) {}

  start(): void {
    if (this.running) return;
    this.running = true;
    this.abort = new AbortController();
    this.stopListening = this.visibility.subscribe(() => {
      if (this.visibility.isHidden()) this.schedule(this.polling.everyMs);
      else if (!this.isOver()) void this.next();
    });
    if (!this.isPaused() && !this.isOver()) void this.next();
  }

  stop(): void {
    this.running = false;
    clearTimeout(this.timer);
    this.abort.abort();
    this.reading = undefined;
    this.stopListening();
  }

  /** A read that starts after this call. Undefined when it fails; the state of the owner tells the rest. */
  async refresh(): Promise<T | undefined> {
    await this.reading;
    return this.next();
  }

  private next(): Promise<T | undefined> {
    if (!this.running) return Promise.resolve(undefined);
    if (this.reading) return this.reading;
    clearTimeout(this.timer);
    const { signal } = this.abort;
    const reading = this.polling
      .read(signal)
      .then(
        (value) => (signal.aborted ? undefined : this.accept(value)),
        (error: unknown) => (signal.aborted ? undefined : this.fail(error)),
      )
      .then((value) => {
        if (signal.aborted) return undefined;
        this.reading = undefined;
        return value;
      });
    this.reading = reading;
    return reading;
  }

  private accept(value: T): T {
    this.failures = 0;
    const accepted = this.polling.accept(value);
    this.schedule(this.polling.everyMs);
    return accepted;
  }

  private fail(error: unknown): undefined {
    const wait = this.polling.fail(error);
    if (wait === 'stop') return;
    this.schedule(wait === 'back-off' ? failureDelay(this.failures++) : wait);
  }

  private isOver(): boolean {
    return this.polling.isOver?.() ?? false;
  }

  private isPaused(): boolean {
    return this.visibility.isHidden() && this.polling.everyMsHidden === undefined;
  }

  private schedule(delay: number): void {
    clearTimeout(this.timer);
    if (!this.running || this.isOver() || this.isPaused()) return;
    const least = this.visibility.isHidden() ? (this.polling.everyMsHidden ?? 0) : 0;
    this.timer = setTimeout(() => void this.next(), Math.max(delay, least));
  }
}
