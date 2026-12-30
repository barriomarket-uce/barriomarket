/** Calls with the same key at the same time share one execution. */
export class SingleFlight<Value> {
  private readonly running = new Map<string, Promise<Value>>();

  run(key: string, work: () => Promise<Value>): Promise<Value> {
    const current = this.running.get(key);
    if (current) return current;
    const started = work().finally(() => this.running.delete(key));
    this.running.set(key, started);
    return started;
  }
}

/**
 * For when nothing says if the running execution started before a change: whoever arrives during one waits for the
 * next, which all of them share. When the running one fails, so do they, instead of waiting for another failure.
 */
export class NextFlight<Value> {
  private running?: Promise<Value>;
  private next?: Promise<Value>;

  constructor(private readonly work: () => Promise<Value>) {}

  run(): Promise<Value> {
    if (!this.running) return this.start();
    if (!this.next) {
      const next = this.running.then(() => this.start());
      const forget = () => {
        if (this.next === next) this.next = undefined;
      };
      next.then(forget, forget);
      this.next = next;
    }
    return this.next;
  }

  private start(): Promise<Value> {
    // Whoever arrives from now on is not part of the ones that waited
    this.next = undefined;
    const started = this.work().finally(() => (this.running = undefined));
    this.running = started;
    return started;
  }
}
