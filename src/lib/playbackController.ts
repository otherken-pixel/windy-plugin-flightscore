/**
 * Single-owner playback session controller (PB-01..PB-03).
 *
 * Guarantees:
 * - At most one active playback session exists at any time.
 * - `stop()` increments the monotonic `sessionId`, cancels the interval handle immediately,
 *   and freezes at the current progress frame without changing the planned ETD.
 * - Late callbacks or stale writes from an earlier session are ignored (`isCurrentSession`).
 * - `scrubTo()` and `stepBy()` stop active playback and move only the requested frame.
 * - `resetToPlan()` is kept explicitly separate from `stop()`.
 */

export interface PlaybackScheduler {
  setInterval: (fn: () => void, ms: number) => ReturnType<typeof setInterval>;
  clearInterval: (handle: ReturnType<typeof setInterval>) => void;
}

const DEFAULT_SCHEDULER: PlaybackScheduler = {
  setInterval: (fn, ms) => setInterval(fn, ms),
  clearInterval: (handle) => clearInterval(handle),
};

export class PlaybackController {
  private sessionId = 0;
  private playing = false;
  private progressPct = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private readonly scheduler: PlaybackScheduler;

  constructor(scheduler: PlaybackScheduler = DEFAULT_SCHEDULER) {
    this.scheduler = scheduler;
  }

  get isPlaying(): boolean {
    return this.playing;
  }

  get currentProgressPct(): number {
    return this.progressPct;
  }

  get activeSessionId(): number {
    return this.sessionId;
  }

  isCurrentSession(id: number): boolean {
    return this.playing && id === this.sessionId;
  }

  private clearTimer(): void {
    if (this.timer != null) {
      this.scheduler.clearInterval(this.timer);
      this.timer = null;
    }
  }

  /**
   * Start a new single-owner playback session. Any earlier session is cancelled first.
   * Calls `onFrame` immediately for the starting frame, then advances by `stepPct` every `intervalMs`.
   */
  start(opts: {
    startPct?: number;
    stepPct?: number;
    intervalMs?: number;
    onFrame: (pct: number, sessionId: number) => void;
    onStop?: (frozenPct: number) => void;
  }): number {
    this.clearTimer();
    const mySession = ++this.sessionId;
    this.playing = true;
    const stepPct = opts.stepPct ?? 10;
    const intervalMs = opts.intervalMs ?? 900;
    const initPct = opts.startPct !== undefined ? opts.startPct : this.progressPct >= 100 ? 0 : this.progressPct;
    this.progressPct = Math.min(100, Math.max(0, Math.round(initPct)));

    opts.onFrame(this.progressPct, mySession);

    this.timer = this.scheduler.setInterval(() => {
      if (!this.isCurrentSession(mySession)) {
        this.clearTimer();
        return;
      }
      if (this.progressPct >= 100) {
        this.stop(opts.onStop);
        return;
      }
      const next = Math.min(100, this.progressPct + stepPct);
      this.progressPct = next;
      if (!this.isCurrentSession(mySession)) return;
      opts.onFrame(next, mySession);
      if (next >= 100) {
        this.stop(opts.onStop);
      }
    }, intervalMs);

    return mySession;
  }

  /**
   * Stop playback immediately, cancelling timers and invalidating the active session ID.
   * Freezes at the current frame without modifying planned ETD.
   */
  stop(onStop?: (frozenPct: number) => void): { wasPlaying: boolean; frozenPct: number } {
    const wasPlaying = this.playing;
    this.playing = false;
    this.sessionId += 1;
    this.clearTimer();
    if (wasPlaying && onStop) {
      onStop(this.progressPct);
    }
    return { wasPlaying, frozenPct: this.progressPct };
  }

  /** Stop playback and move only to the requested frame (never restarts playback). */
  scrubTo(pct: number, onFrame: (pct: number) => void): void {
    this.stop();
    this.progressPct = Math.min(100, Math.max(0, Math.round(pct)));
    onFrame(this.progressPct);
  }

  /** Stop playback and step by `deltaPct` without restarting playback. */
  stepBy(deltaPct: number, onFrame: (pct: number) => void): void {
    this.scrubTo(this.progressPct + deltaPct, onFrame);
  }

  /** Stop playback and reset progress back to 0% (separate from `stop()`). */
  resetToPlan(onReset?: () => void): void {
    this.stop();
    this.progressPct = 0;
    onReset?.();
  }

  dispose(): void {
    this.stop();
  }
}
