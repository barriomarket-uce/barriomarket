/** State that lives outside React and is read with useSyncExternalStore. */
export abstract class Observable<T> {
  private readonly listeners = new Set<() => void>();

  protected constructor(private state: T) {}

  readonly getState = (): T => this.state;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  protected change(state: T): void {
    this.state = state;
    this.listeners.forEach((listener) => listener());
  }
}
