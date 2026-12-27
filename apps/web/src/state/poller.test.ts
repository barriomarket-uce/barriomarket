import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { type Polling, Poller } from './poller';

const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);

function aPage() {
  let hidden = false;
  const listeners = new Set<() => void>();
  return {
    isHidden: () => hidden,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    hide: (value: boolean) => {
      hidden = value;
      listeners.forEach((listener) => listener());
    },
  };
}

const read = vi.fn<() => Promise<number>>();
const polling = (more: Partial<Polling<number>> = {}): Polling<number> => ({
  read,
  accept: (value) => value,
  fail: () => 'back-off',
  everyMs: 5_000,
  ...more,
});

beforeEach(() => {
  vi.useFakeTimers();
  read.mockReset().mockResolvedValue(1);
});
afterEach(() => vi.useRealTimers());

test('with a time for the hidden page it reads more slowly, and at once when the page comes back', async () => {
  const page = aPage();
  const poller = new Poller(polling({ everyMsHidden: 15_000 }), page);
  poller.start();
  await wait(5_000);
  expect(read).toHaveBeenCalledTimes(2);
  page.hide(true);
  await wait(14_000);
  expect(read).toHaveBeenCalledTimes(2);
  await wait(1_000);
  expect(read).toHaveBeenCalledTimes(3);
  await wait(1_000);
  page.hide(false);
  expect(read).toHaveBeenCalledTimes(4);
  poller.stop();
  await wait(60_000);
  expect(read).toHaveBeenCalledTimes(4);
});

test('it also starts in a hidden page, if it has a time for it', async () => {
  const page = aPage();
  page.hide(true);
  new Poller(polling(), page).start();
  await wait(60_000);
  expect(read).not.toHaveBeenCalled();
  const poller = new Poller(polling({ everyMsHidden: 15_000 }), page);
  poller.start();
  expect(read).toHaveBeenCalledTimes(1);
  poller.stop();
});

test('hidden, a failure still waits 10, 20 and 30 s when that is longer', async () => {
  const page = aPage();
  page.hide(true);
  read.mockRejectedValue(new Error('x'));
  const poller = new Poller(polling({ everyMsHidden: 15_000 }), page);
  poller.start();
  await wait(0);
  for (const [ms, calls] of [[15_000, 2], [20_000, 3], [30_000, 4], [30_000, 5]] as const) {
    await wait(ms - 1);
    expect(read).toHaveBeenCalledTimes(calls - 1);
    await wait(1);
    expect(read).toHaveBeenCalledTimes(calls);
  }
  poller.stop();
});
