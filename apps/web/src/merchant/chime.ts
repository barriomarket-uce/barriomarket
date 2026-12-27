import { Observable } from '../state/observable';

const SWITCH_KEY = 'bm.order-sound';
/** Two notes, one after the other: frequency in Hz and when it starts, in seconds */
const NOTES = [
  [880, 0],
  [1_175, 0.18],
] as const;
const NOTE_SECONDS = 0.45;

export interface ChimeState {
  isOn: boolean;
  /** waiting-gesture: the browser plays nothing until the user touches the page. unsupported: it never will */
  problem?: 'waiting-gesture' | 'unsupported';
}

const newContext = () => ('AudioContext' in window ? new AudioContext() : undefined);

/** The sound of a new order. It is made here, so there is no file to load and the CSP does not change. */
export class Chime extends Observable<ChimeState> {
  private context: AudioContext | undefined;

  constructor(
    private readonly storage: Storage,
    private readonly createContext: () => AudioContext | undefined = newContext,
  ) {
    super({ isOn: storage.getItem(SWITCH_KEY) !== 'off' });
  }

  /** Gives how to stop. */
  start(): () => void {
    const context = this.createContext();
    this.context = context;
    this.showProblem();
    if (!context) return () => undefined;
    // Any gesture is enough, wherever it is
    const unlock = () => {
      if (context.state !== 'running') void context.resume().catch(() => undefined);
    };
    const showProblem = () => this.context === context && this.showProblem();
    const gestures = ['pointerup', 'keydown'] as const;
    context.addEventListener('statechange', showProblem);
    gestures.forEach((gesture) => document.addEventListener(gesture, unlock, true));
    return () => {
      gestures.forEach((gesture) => document.removeEventListener(gesture, unlock, true));
      context.removeEventListener('statechange', showProblem);
      this.context = undefined;
      void context.close().catch(() => undefined);
    };
  }

  /** Turning it on plays it once, so the user knows how it sounds. */
  turn(isOn: boolean): void {
    this.storage.setItem(SWITCH_KEY, isOn ? 'on' : 'off');
    this.change({ ...this.getState(), isOn });
    if (isOn) void this.context?.resume().then(this.play, () => undefined);
  }

  readonly play = (): void => {
    const context = this.context;
    if (!this.getState().isOn || context?.state !== 'running') return;
    for (const [frequency, delay] of NOTES) {
      const start = context.currentTime + delay;
      const note = context.createOscillator();
      const volume = context.createGain();
      note.frequency.value = frequency;
      volume.gain.setValueAtTime(0.0001, start);
      volume.gain.exponentialRampToValueAtTime(0.4, start + 0.02);
      volume.gain.exponentialRampToValueAtTime(0.0001, start + NOTE_SECONDS);
      note.connect(volume).connect(context.destination);
      note.start(start);
      note.stop(start + NOTE_SECONDS);
    }
  };

  private showProblem(): void {
    const { isOn } = this.getState();
    const problem = !this.context ? 'unsupported' : this.context.state === 'running' ? undefined : 'waiting-gesture';
    this.change({ isOn, problem });
  }
}
