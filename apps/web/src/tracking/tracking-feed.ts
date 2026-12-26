import { HttpError, SessionEndedError } from '../api/errors';
import { documentVisibility, type PageVisibility } from '../orders/order-watcher';
import { Observable } from '../state/observable';
import { parseMessage, SUBPROTOCOL, type TrackPoint } from './messages';
import { mergePoints } from './track';
import { InvalidTrackingError } from './tracking-api';

/** From asking for the ticket until the WebSocket opens */
const OPEN_TIMEOUT_MS = 10_000;
/** The courier reports every 5 s. The browser does not show the pings of the server, so a dead connection only looks silent. */
const SILENCE_MS = 30_000;
const FIRST_WAIT_MS = 1_000;
const MAX_WAIT_MS = 30_000;
const TRACK_TRIES = 3;

export interface TrackingState {
  /**
   * connecting: nothing has arrived and nothing has failed.
   * live: the last position is recent. lost: it may not be; the feed keeps trying.
   * finished: the trip ended. failed: there will be no live position.
   */
  status: 'connecting' | 'live' | 'lost' | 'finished' | 'failed';
  /** The route so far, in order. The courier is at the last one */
  points: readonly TrackPoint[];
}

/** What tracking-service gives about one order. */
export interface TrackingSource {
  ticket(signal: AbortSignal): Promise<string>;
  track(signal: AbortSignal, after?: number): Promise<readonly TrackPoint[]>;
  /** The trip seems to be over: reads the order again, and says if it is still on its way */
  isStillInTransit(): Promise<boolean>;
}

export type Socket = Pick<WebSocket, 'close' | 'onopen' | 'onmessage' | 'onclose'>;

export interface FeedOptions {
  visibility?: PageVisibility;
  /** Calls the listener when the network comes back; returns how to stop */
  onOnline?: (listener: () => void) => () => void;
  open?: (url: string, protocols: string[]) => Socket;
  random?: () => number;
}

function browserOnline(listener: () => void): () => void {
  window.addEventListener('online', listener);
  return () => window.removeEventListener('online', listener);
}

/**
 * Follows the courier of an order (libs/contracts/ws/tracking.md): one WebSocket at a time, each with its own
 * ticket, while the page is visible. It only gives positions; the status of the order comes from its reads.
 *
 * "live" depends on the positions, not on the connection. After a cut, or 30 s without a new one, only a
 * position later than the last known gives it back: neither opening nor the saved position do. So when it is
 * the phone of the courier that has no signal, the screen does not blink with each new connection.
 */
export class TrackingFeed extends Observable<TrackingState> {
  private readonly visibility: PageVisibility;
  private readonly onOnline: (listener: () => void) => () => void;
  private readonly open: (url: string, protocols: string[]) => Socket;
  private readonly random: () => number;

  private running = false;
  private isOver = false;
  private stopListening: () => void = () => undefined;
  /** Of the current connection: its ticket, its route and its socket */
  private abort = new AbortController();
  private socket: Socket | undefined;
  /** The next thing that happens by itself: giving up on the opening or on the silence, or trying again */
  private timer: ReturnType<typeof setTimeout> | undefined;
  private isWaiting = false;
  private tries = 0;
  /** A position is new when it is later than this */
  private newest = -1;
  /** The saved route is complete up to here */
  private covered: number | undefined;

  constructor(
    private readonly orderId: string,
    private readonly url: string,
    private readonly source: TrackingSource,
    options: FeedOptions = {},
  ) {
    super({ status: 'connecting', points: [] });
    this.visibility = options.visibility ?? documentVisibility;
    this.onOnline = options.onOnline ?? browserOnline;
    this.open = options.open ?? ((address, protocols) => new WebSocket(address, protocols));
    this.random = options.random ?? Math.random;
  }

  start(): void {
    if (this.running || this.isOver) return;
    this.running = true;
    const unsubscribe = [
      // Hidden, nobody looks at the map and a phone cuts the connection anyway
      this.visibility.subscribe(() => (this.visibility.isHidden() ? this.pause() : this.connect())),
      this.onOnline(() => {
        if (this.visibility.isHidden()) return;
        this.pause();
        this.connect();
      }),
    ];
    this.stopListening = () => unsubscribe.forEach((stop) => stop());
    if (!this.visibility.isHidden()) this.connect();
  }

  stop(): void {
    this.running = false;
    this.stopListening();
    this.disconnect();
  }

  private pause(): void {
    this.disconnect();
    if (this.getState().status === 'live') this.markLost();
  }

  private disconnect(): void {
    clearTimeout(this.timer);
    this.isWaiting = false;
    this.abort.abort();
    const { socket } = this;
    // First, so that its events are no longer listened to
    this.socket = undefined;
    socket?.close();
  }

  private connect(): void {
    if (!this.running) return;
    this.disconnect();
    this.abort = new AbortController();
    const { signal } = this.abort;
    this.timer = setTimeout(() => {
      this.disconnect();
      this.retry();
    }, OPEN_TIMEOUT_MS);
    void this.loadTrack(signal);
    this.source.ticket(signal).then(
      (ticket) => {
        if (!signal.aborted) this.listen(ticket);
      },
      (error: unknown) => {
        if (!signal.aborted) this.refused(error, signal);
      },
    );
  }

  private listen(ticket: string): void {
    const socket = this.open(this.url, [SUBPROTOCOL, ticket]);
    this.socket = socket;
    const isCurrent = () => this.socket === socket;
    socket.onopen = () => {
      if (isCurrent()) this.expectPosition();
    };
    socket.onmessage = ({ data }: MessageEvent<unknown>) => {
      const message = isCurrent() ? parseMessage(data, this.orderId) : undefined;
      if (message?.type === 'ended') this.finish();
      else if (message && message.point.ts > this.newest) this.accept(message.point);
    };
    socket.onclose = ({ code }: CloseEvent) => {
      if (!isCurrent()) return;
      this.socket = undefined;
      if (code === 1000) this.finish();
      else if (code === 1008) {
        console.error('Tracking: the server says that this app broke the contract (1008)');
        this.end('failed');
      } else if (!this.isWaiting) this.retry();
    };
  }

  private expectPosition(): void {
    clearTimeout(this.timer);
    this.isWaiting = false;
    // The connection stays open during the wait, in case a position does arrive
    this.timer = setTimeout(() => this.retry(), SILENCE_MS);
  }

  private accept(point: TrackPoint): void {
    this.newest = point.ts;
    this.tries = 0;
    this.expectPosition();
    this.change({ status: 'live', points: mergePoints(this.getState().points, [point]) });
  }

  private refused(error: unknown, signal: AbortSignal): void {
    if (error instanceof SessionEndedError) return this.disconnect();
    if (error instanceof InvalidTrackingError) return this.end('failed');
    if (!(error instanceof HttpError)) return this.retry();
    if (error.status === 409) {
      // It is not on its way, or not any more. The reads of the order decide, and they may be behind
      clearTimeout(this.timer);
      void this.source.isStillInTransit().then((isStill) => {
        if (isStill && !signal.aborted) this.retry();
      });
    } else if (error.status === 429 || error.status >= 500) this.retry(error.retryAfterMs);
    else this.end('failed');
  }

  /** Another connection after a growing wait. Only a new position makes it short again. */
  private retry(atLeastMs = 0): void {
    clearTimeout(this.timer);
    this.markLost();
    const longest = Math.min(FIRST_WAIT_MS * 2 ** this.tries, MAX_WAIT_MS);
    this.tries = Math.min(this.tries + 1, 10);
    this.isWaiting = true;
    // Half of it at random, so that the clients of a server that stops do not come back all at once
    this.timer = setTimeout(() => this.connect(), Math.max((longest * (1 + this.random())) / 2, atLeastMs));
  }

  private markLost(): void {
    const { points } = this.getState();
    this.newest = Math.max(this.newest, points.at(-1)?.ts ?? -1);
    this.change({ status: 'lost', points });
  }

  private finish(): void {
    this.end('finished');
    void this.source.isStillInTransit();
  }

  private end(status: 'finished' | 'failed'): void {
    this.isOver = true;
    this.stop();
    this.change({ ...this.getState(), status });
  }

  /** What was saved since the last time. Without it, the map still has the live positions. */
  private async loadTrack(signal: AbortSignal): Promise<void> {
    for (let left = TRACK_TRIES; left > 0; left--) {
      try {
        const saved = await this.source.track(signal, this.covered);
        if (signal.aborted) return;
        this.covered = saved.at(-1)?.ts ?? this.covered;
        const { status, points } = this.getState();
        this.change({ status, points: mergePoints(points, saved) });
        return;
      } catch (error) {
        const isTemporary = !(error instanceof HttpError) || error.status === 429 || error.status >= 500;
        if (signal.aborted || !isTemporary || error instanceof SessionEndedError) return;
        const wait = Math.max(error instanceof HttpError ? (error.retryAfterMs ?? 0) : 0, FIRST_WAIT_MS);
        await new Promise((resolve) => setTimeout(resolve, wait));
        if (signal.aborted) return;
      }
    }
  }
}
