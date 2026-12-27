import { vi } from 'vitest';

/** Web Audio does not exist in jsdom. It starts suspended, as in a page that the user has not touched. */
export class FakeAudioContext extends EventTarget {
  currentTime = 0;
  destination = {};
  notes = 0;
  close = vi.fn(async () => undefined);
  resume = vi.fn(async () => {
    this.state = 'running';
    this.dispatchEvent(new Event('statechange'));
  });

  constructor(public state: 'suspended' | 'running' = 'suspended') {
    super();
  }

  createOscillator() {
    this.notes++;
    return { frequency: {}, connect: (next: unknown) => next, start: vi.fn(), stop: vi.fn() };
  }

  createGain() {
    return { gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() }, connect: vi.fn() };
  }
}
