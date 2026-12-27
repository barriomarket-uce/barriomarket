import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { anOrder } from '../orders/testing';
import { Chime } from './chime';
import { NewOrderAlert } from './new-order-alert';

const paid = (id: string) => anOrder({ id, status: 'PAID', version: 1 });
const unpaid = (id: string) => anOrder({ id });

describe('new orders', () => {
  const ring = vi.fn();
  let alert: NewOrderAlert;

  beforeEach(() => {
    vi.useFakeTimers();
    ring.mockReset();
    alert = new NewOrderAlert(ring);
  });
  afterEach(() => {
    alert.stop();
    vi.useRealTimers();
  });

  test('the ones that were there when the app opened do not ring', () => {
    alert.see([paid('a')]);
    alert.see([paid('a')]);
    vi.advanceTimersByTime(60_000);
    expect(ring).not.toHaveBeenCalled();
    expect(alert.getState()).toEqual([]);
  });

  test('an order rings when it is paid, not when it is created, and then every 10 s', () => {
    alert.see([unpaid('a')]);
    alert.see([unpaid('a'), unpaid('b')]);
    expect(ring).not.toHaveBeenCalled();
    alert.see([paid('a'), unpaid('b')]);
    expect(ring).toHaveBeenCalledTimes(1);
    // The reads of the board do not move the next sound
    vi.advanceTimersByTime(5_000);
    alert.see([paid('a')]);
    vi.advanceTimersByTime(5_000);
    expect(ring).toHaveBeenCalledTimes(2);
    expect(alert.getState()).toEqual(['a']);
  });

  test('it stops when somebody else attends it, when the user acts on it, and when it is opened', () => {
    alert.see([]);
    alert.see([paid('a'), paid('b'), paid('c')]);
    expect(ring).toHaveBeenCalledTimes(1);
    alert.see([paid('b'), paid('c')]);
    expect(alert.getState()).toEqual(['b', 'c']);
    alert.attend('b');
    vi.advanceTimersByTime(10_000);
    expect(ring).toHaveBeenCalledTimes(2);
    alert.look('c');
    vi.advanceTimersByTime(60_000);
    alert.see([paid('b'), paid('c')]);
    expect(ring).toHaveBeenCalledTimes(2);
    expect(alert.getState()).toEqual([]);
  });

  test('having opened an order before its payment does not silence it, unless it is still open', () => {
    alert.see([unpaid('a'), unpaid('b')]);
    alert.look('a');
    alert.look('b');
    alert.see([paid('a'), paid('b')]);
    expect(alert.getState()).toEqual(['a']);
    expect(ring).toHaveBeenCalledTimes(1);
  });
});

describe('sound', () => {
  class FakeContext extends EventTarget {
    state = 'suspended';
    currentTime = 0;
    destination = {};
    notes = 0;
    close = vi.fn(async () => undefined);
    resume = vi.fn(async () => {
      this.state = 'running';
      this.dispatchEvent(new Event('statechange'));
    });
    createOscillator() {
      this.notes++;
      return { frequency: {}, connect: (next: unknown) => next, start: vi.fn(), stop: vi.fn() };
    }
    createGain() {
      return { gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() }, connect: vi.fn() };
    }
  }
  const context = () => new FakeContext();
  const chimeWith = (fake: FakeContext | undefined) => new Chime(localStorage, () => fake as unknown as AudioContext | undefined);

  beforeEach(() => localStorage.clear());

  test('it says that the browser blocks it, until the first gesture', async () => {
    const fake = context();
    const chime = chimeWith(fake);
    const stop = chime.start();
    chime.play();
    expect(fake.notes).toBe(0);
    expect(chime.getState()).toEqual({ isOn: true, problem: 'waiting-gesture' });
    document.dispatchEvent(new Event('pointerup'));
    await Promise.resolve();
    expect(chime.getState()).toEqual({ isOn: true, problem: undefined });
    chime.play();
    expect(fake.notes).toBe(2);
    stop();
    expect(fake.close).toHaveBeenCalledOnce();
    document.dispatchEvent(new Event('keydown'));
    expect(fake.resume).toHaveBeenCalledOnce();
  });

  test('the switch is remembered, and turning it on is a sample', async () => {
    const fake = context();
    const chime = chimeWith(fake);
    chime.start();
    chime.turn(false);
    await fake.resume();
    chime.play();
    expect(fake.notes).toBe(0);
    expect(chimeWith(undefined).getState().isOn).toBe(false);
    chime.turn(true);
    await vi.waitFor(() => expect(fake.notes).toBe(2));
    expect(chimeWith(undefined).getState().isOn).toBe(true);
  });

  test('a browser without Web Audio says so and nothing breaks', () => {
    const chime = chimeWith(undefined);
    chime.start()();
    chime.play();
    chime.turn(true);
    expect(chime.getState()).toEqual({ isOn: true, problem: 'unsupported' });
  });
});
