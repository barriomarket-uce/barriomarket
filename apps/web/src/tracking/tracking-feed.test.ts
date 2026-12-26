import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { HttpError, NetworkError, SessionEndedError } from '../api/errors';
import { ORDER_ID } from '../orders/testing';
import type { TrackPoint } from './messages';
import { ended, position, TICKET } from './testing';
import { InvalidTrackingError } from './tracking-api';
import { type Socket, TrackingFeed, type TrackingSource } from './tracking-feed';

const URL = 'ws://server.example/ws/v1/tracking';

class FakeSocket implements Socket {
  onopen: Socket['onopen'] = null;
  onmessage: Socket['onmessage'] = null;
  onclose: Socket['onclose'] = null;
  isClosed = false;
  constructor(readonly url: string, readonly protocols: string[]) {}
  close = () => void (this.isClosed = true);
  opens = () => this.onopen?.call(this as never, new Event('open'));
  sends = (data: unknown) => this.onmessage?.call(this as never, new MessageEvent('message', { data }));
  /** The other side ends it */
  ends = (code: number) => {
    this.isClosed = true;
    this.onclose?.call(this as never, { code } as CloseEvent);
  };
}

let hidden: boolean;
let visibilityChanged: () => void;
let online: () => void;
let sockets: FakeSocket[];
let feed: TrackingFeed;
const ticket = vi.fn<TrackingSource['ticket']>();
const track = vi.fn<TrackingSource['track']>();
const isStillInTransit = vi.fn<TrackingSource['isStillInTransit']>();

const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const status = () => feed.getState().status;
const moments = () => feed.getState().points.map(({ ts }) => ts);
const at = (ts: number): TrackPoint => ({ lat: -0.18, lon: -78.47, ts });
const last = () => {
  const socket = sockets.at(-1);
  if (!socket) throw new Error('No socket');
  return socket;
};
const setHidden = (value: boolean) => {
  hidden = value;
  visibilityChanged();
};
/** Starts, connects and gets a first position */
const live = async (ts = 100) => {
  feed.start();
  await wait(0);
  last().opens();
  last().sends(position(ts));
};

beforeEach(() => {
  vi.useFakeTimers();
  hidden = false;
  visibilityChanged = online = () => undefined;
  sockets = [];
  ticket.mockReset().mockResolvedValue(TICKET);
  track.mockReset().mockResolvedValue([]);
  isStillInTransit.mockReset().mockResolvedValue(false);
  feed = new TrackingFeed(ORDER_ID, URL, { ticket, track, isStillInTransit }, {
    visibility: {
      isHidden: () => hidden,
      subscribe: (listener) => {
        visibilityChanged = listener;
        return () => (visibilityChanged = () => undefined);
      },
    },
    onOnline: (listener) => {
      online = listener;
      return () => (online = () => undefined);
    },
    open: (url, protocols) => {
      expect(sockets.every(({ isClosed }) => isClosed), 'one connection at a time').toBe(true);
      sockets.push(new FakeSocket(url, protocols));
      return last();
    },
    // The longest wait: 1, 2, 4, 8, 16, 30, 30 s
    random: () => 1,
  });
});

afterEach(() => {
  feed.stop();
  vi.useRealTimers();
});

describe('connection', () => {
  test('the ticket goes next to the subprotocol and never in the address', async () => {
    await live();
    expect(last()).toMatchObject({ url: URL, protocols: ['bm.tracking.v1', TICKET] });
    expect(ticket).toHaveBeenCalledTimes(1);
  });

  test('the first saved position is shown at once, without a warning', async () => {
    feed.start();
    await wait(0);
    last().opens();
    expect(feed.getState()).toEqual({ status: 'connecting', points: [] });
    last().sends(position(100));
    expect(feed.getState()).toEqual({ status: 'live', points: [at(100)] });
  });

  test('ignores what is not a later position', async () => {
    await live();
    for (const data of [position(100), position(99), 'x', position(200, { type: 'eta' }), position(200, { orderId: 'other' })]) last().sends(data);
    expect(moments()).toEqual([100]);
    last().sends(position(101));
    expect(moments()).toEqual([100, 101]);
  });

  test('leaving closes it, and nothing arrives later', async () => {
    await live();
    const socket = last();
    feed.stop();
    expect(socket.isClosed).toBe(true);
    socket.sends(position(200));
    socket.ends(1006);
    online();
    await wait(120_000);
    expect(moments()).toEqual([100]);
    expect(ticket).toHaveBeenCalledTimes(1);
  });

  test('leaving while the ticket is on its way opens nothing', async () => {
    let answer: (value: string) => void = () => undefined;
    ticket.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    feed.start();
    feed.stop();
    expect(ticket.mock.calls[0]?.[0].aborted).toBe(true);
    answer(TICKET);
    await wait(60_000);
    expect(sockets).toEqual([]);
  });

  test('React starts, stops and starts again in development', async () => {
    feed.start();
    feed.stop();
    feed.start();
    await wait(0);
    expect(sockets).toHaveLength(1);
  });
});

describe('close codes', () => {
  test.each([1001, 1005, 1006, 1011, 1013])('%i: another ticket after a wait', async (code) => {
    await live();
    last().ends(code);
    expect(feed.getState()).toEqual({ status: 'lost', points: [at(100)] });
    await wait(999);
    expect(ticket).toHaveBeenCalledTimes(1);
    await wait(1);
    expect(ticket).toHaveBeenCalledTimes(2);
    expect(sockets).toHaveLength(2);
  });

  test('ended: the order is read again and nothing reconnects', async () => {
    await live();
    last().sends(ended);
    expect(status()).toBe('finished');
    last().ends(1000);
    online();
    setHidden(false);
    feed.start();
    await wait(120_000);
    expect(isStillInTransit).toHaveBeenCalledTimes(1);
    expect(ticket).toHaveBeenCalledTimes(1);
  });

  test('1000 without its message ends too', async () => {
    await live();
    last().ends(1000);
    await wait(120_000);
    expect(status()).toBe('finished');
    expect(ticket).toHaveBeenCalledTimes(1);
  });

  test('1008 is an error of the app: it is reported, without the ticket, and nothing reconnects', async () => {
    const report = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await live();
    last().ends(1008);
    await wait(120_000);
    expect(status()).toBe('failed');
    expect(ticket).toHaveBeenCalledTimes(1);
    expect(report).toHaveBeenCalledOnce();
    expect(JSON.stringify(report.mock.calls)).not.toContain(TICKET);
  });
});

describe('waits', () => {
  /** Seconds between tickets, while nothing works */
  const waits = async (count: number) => {
    const gaps: number[] = [];
    for (let i = 0; i < count; i++) {
      const calls = ticket.mock.calls.length;
      let seconds = 0;
      while (ticket.mock.calls.length === calls && seconds < 100) {
        await wait(1_000);
        seconds++;
      }
      gaps.push(seconds);
    }
    return gaps;
  };

  test('grow up to 30 s', async () => {
    ticket.mockRejectedValue(new NetworkError('x'));
    feed.start();
    await wait(0);
    expect(await waits(7)).toEqual([1, 2, 4, 8, 16, 30, 30]);
  });

  test('half of them is at random', async () => {
    const random = vi.fn(() => 0);
    const other = new TrackingFeed(ORDER_ID, URL, { ticket, track, isStillInTransit }, { random });
    ticket.mockRejectedValue(new HttpError(429));
    other.start();
    await wait(499);
    expect(ticket).toHaveBeenCalledTimes(1);
    await wait(1);
    expect(ticket).toHaveBeenCalledTimes(2);
    other.stop();
  });

  test('a 503 waits at least what Retry-After says', async () => {
    ticket.mockRejectedValue(new HttpError(503, 5_000));
    feed.start();
    await wait(0);
    expect(await waits(5)).toEqual([5, 5, 5, 8, 16]);
  });

  test('without opening in 10 s it counts as a cut', async () => {
    feed.start();
    await wait(9_999);
    expect(status()).toBe('connecting');
    await wait(1);
    expect(status()).toBe('lost');
    expect(last().isClosed).toBe(true);
  });

  test('when the network comes back it does not wait', async () => {
    await live();
    last().ends(1006);
    online();
    await wait(0);
    expect(sockets).toHaveLength(2);
    expect(status()).toBe('lost');
  });

  test('three connections that only bring the saved position keep the warning and wait more each time; a new one ends both', async () => {
    await live();
    const changes = vi.fn();
    last().ends(1006);
    feed.subscribe(() => changes(status()));
    const gaps: number[] = [];
    for (let i = 0; i < 3; i++) {
      const calls = ticket.mock.calls.length;
      let waited = 0;
      while (ticket.mock.calls.length === calls) {
        await wait(1_000);
        waited++;
      }
      gaps.push(waited);
      last().opens();
      last().sends(position(100));
      expect(status()).toBe('lost');
    }
    // The first follows the cut; the others, 30 s of silence
    expect(gaps).toEqual([1, 30 + 2, 30 + 4]);
    expect(changes.mock.calls.flat()).not.toContain('live');

    last().sends(position(101));
    expect(feed.getState()).toEqual({ status: 'live', points: [at(100), at(101)] });
    last().ends(1006);
    const calls = ticket.mock.calls.length;
    await wait(1_000);
    expect(ticket).toHaveBeenCalledTimes(calls + 1);
  });

  test('30 s without a new position is a cut, although the connection stays open until the next one', async () => {
    await live();
    await wait(29_000);
    last().sends(position(100));
    expect(status()).toBe('live');
    await wait(1_000);
    expect(status()).toBe('lost');
    expect(last().isClosed).toBe(false);
    // The courier has signal again before the next try
    last().sends(position(130));
    expect(status()).toBe('live');
    await wait(20_000);
    expect(ticket).toHaveBeenCalledTimes(1);
  });
});

describe('ticket refused', () => {
  test('409: the order is read again; if it is over, nothing else is asked', async () => {
    ticket.mockRejectedValue(new HttpError(409));
    feed.start();
    await wait(120_000);
    expect(isStillInTransit).toHaveBeenCalledTimes(1);
    expect(ticket).toHaveBeenCalledTimes(1);
  });

  test('409 with an order that is still on its way tries again', async () => {
    ticket.mockRejectedValueOnce(new HttpError(409));
    isStillInTransit.mockResolvedValue(true);
    feed.start();
    await wait(1_000);
    expect(ticket).toHaveBeenCalledTimes(2);
    expect(sockets).toHaveLength(1);
  });

  test.each([new HttpError(404), new HttpError(403), new HttpError(400), new InvalidTrackingError('x')])('%s: does not insist', async (error) => {
    ticket.mockRejectedValue(error);
    feed.start();
    await wait(120_000);
    expect(status()).toBe('failed');
    expect(ticket).toHaveBeenCalledTimes(1);
  });

  test('without a session it stops', async () => {
    ticket.mockRejectedValue(new SessionEndedError('x'));
    feed.start();
    await wait(120_000);
    expect(ticket).toHaveBeenCalledTimes(1);
  });
});

describe('hidden page', () => {
  test('closes, and coming back brings what was missed', async () => {
    track.mockResolvedValueOnce([at(90), at(95)]);
    await live();
    setHidden(true);
    expect(last().isClosed).toBe(true);
    online();
    await wait(300_000);
    expect(ticket).toHaveBeenCalledTimes(1);

    track.mockResolvedValueOnce([at(100), at(200), at(300)]);
    setHidden(false);
    await wait(0);
    expect(ticket).toHaveBeenCalledTimes(2);
    expect(track).toHaveBeenLastCalledWith(expect.anything(), 95);
    // The route alone does not say that there is a live position
    expect(status()).toBe('lost');
    last().opens();
    last().sends(position(400));
    expect(status()).toBe('live');
    expect(moments()).toEqual([90, 95, 100, 200, 300, 400]);
  });

  test('a page that opens hidden asks for nothing', async () => {
    hidden = true;
    feed.start();
    await wait(60_000);
    expect(ticket).not.toHaveBeenCalled();
    setHidden(false);
    await wait(0);
    expect(sockets).toHaveLength(1);
  });
});

describe('saved route', () => {
  test('joins the live positions, whatever arrives first', async () => {
    let answer: (points: TrackPoint[]) => void = () => undefined;
    track.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    await live(3);
    last().sends(position(5));
    answer([at(1), at(2), at(3), at(4)]);
    await wait(0);
    expect(feed.getState()).toMatchObject({ status: 'live' });
    expect(moments()).toEqual([1, 2, 3, 4, 5]);
  });

  test('a temporary failure is tried again, and the live positions do not depend on it', async () => {
    track.mockRejectedValueOnce(new HttpError(503, 2_000)).mockResolvedValueOnce([at(1)]);
    await live();
    expect(status()).toBe('live');
    await wait(1_999);
    expect(track).toHaveBeenCalledTimes(1);
    await wait(1);
    expect(moments()).toEqual([1, 100]);
  });

  test('gives up after three tries', async () => {
    track.mockRejectedValue(new HttpError(503));
    await live();
    await wait(20_000);
    expect(track).toHaveBeenCalledTimes(3);
    expect(status()).toBe('live');
  });
});
