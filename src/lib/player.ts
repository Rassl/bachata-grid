/**
 * Playback transport plus the optional click on the 1.
 *
 * Position is derived from the clock, not from a counter:
 *   position = ctx.currentTime - startedAt + seekOffset
 *
 * The metronome uses the standard lookahead pattern — a coarse timer wakes up
 * often enough to schedule the next few clicks at exact AudioContext times, so
 * timing never depends on when the callback actually ran.
 */

const LOOKAHEAD_SECONDS = 0.25;
const SCHEDULER_INTERVAL_MS = 25;

const CLICK_ONE = { frequency: 1760, gain: 0.5 };

export class Player {
  private readonly ctx: AudioContext;
  private buffer: AudioBuffer | null = null;
  private source: AudioBufferSourceNode | null = null;

  private startedAt = 0;
  private seekOffset = 0;
  private pausedAt = 0;
  private isPlaying = false;

  private beatTimes: Float64Array = new Float64Array(0);
  private counts: Uint8Array = new Uint8Array(0);
  private nextBeatToSchedule = 0;
  private schedulerId: number | null = null;

  /** Fires when the track reaches its end on its own. */
  onEnded: (() => void) | null = null;

  clickEnabled = false;

  constructor(ctx: AudioContext) {
    this.ctx = ctx;
  }

  get playing(): boolean {
    return this.isPlaying;
  }

  get duration(): number {
    return this.buffer?.duration ?? 0;
  }

  get position(): number {
    if (!this.isPlaying) return this.pausedAt;
    const elapsed = this.ctx.currentTime - this.startedAt + this.seekOffset;
    return Math.min(Math.max(0, elapsed), this.duration);
  }

  /**
   * How far ahead the clock runs of what the speakers are actually producing.
   * Without this, every tap in practice mode reads as late by the length of the
   * output buffer.
   */
  get outputLatency(): number {
    const ctx = this.ctx as AudioContext & { outputLatency?: number };
    const latency = ctx.outputLatency ?? ctx.baseLatency ?? 0;
    // Bogus values have been seen on some drivers; ignore anything implausible.
    return Number.isFinite(latency) && latency >= 0 && latency < 1 ? latency : 0;
  }

  /** The position the listener is hearing right now. */
  get audiblePosition(): number {
    return Math.max(0, this.position - this.outputLatency);
  }

  load(buffer: AudioBuffer): void {
    this.stop();
    this.buffer = buffer;
    this.pausedAt = 0;
    this.seekOffset = 0;
  }

  /**
   * Read live by the scheduler, so re-anchoring mid-playback takes effect on
   * the next beat rather than needing a restart.
   */
  setGrid(beatTimes: Float64Array, counts: Uint8Array): void {
    this.beatTimes = beatTimes;
    this.counts = counts;
  }

  async play(): Promise<void> {
    if (!this.buffer || this.isPlaying) return;
    if (this.ctx.state === 'suspended') await this.ctx.resume();

    const from = this.pausedAt >= this.duration - 0.01 ? 0 : this.pausedAt;

    const source = this.ctx.createBufferSource();
    source.buffer = this.buffer;
    source.connect(this.ctx.destination);
    // Detached in stop(), so this only ever fires on a natural end.
    source.onended = () => {
      this.isPlaying = false;
      this.pausedAt = this.duration;
      this.stopScheduler();
      this.source = null;
      this.onEnded?.();
    };

    this.source = source;
    this.seekOffset = from;
    this.startedAt = this.ctx.currentTime;
    this.isPlaying = true;
    source.start(0, from);

    this.resetScheduler(from);
    this.startScheduler();
  }

  pause(): void {
    if (!this.isPlaying) return;
    const at = this.position;
    this.stop();
    this.pausedAt = at;
  }

  /** Move the playhead. Keeps playing if it was playing. */
  seek(time: number): void {
    const target = Math.min(Math.max(0, time), this.duration);
    if (this.isPlaying) {
      this.stop();
      this.pausedAt = target;
      void this.play();
    } else {
      this.pausedAt = target;
    }
  }

  stop(): void {
    this.stopScheduler();
    if (this.source) {
      // Detach first so stopping does not look like the track ending.
      this.source.onended = null;
      try {
        this.source.stop();
      } catch {
        // Already stopped; nothing to undo.
      }
      this.source.disconnect();
      this.source = null;
    }
    this.isPlaying = false;
  }

  dispose(): void {
    this.stop();
    this.buffer = null;
    this.onEnded = null;
  }

  // --- metronome ----------------------------------------------------------

  private resetScheduler(fromPosition: number): void {
    let i = 0;
    while (i < this.beatTimes.length && this.beatTimes[i] < fromPosition) i++;
    this.nextBeatToSchedule = i;
  }

  private startScheduler(): void {
    if (this.schedulerId !== null) return;
    this.schedulerId = window.setInterval(() => this.scheduleAhead(), SCHEDULER_INTERVAL_MS);
  }

  private stopScheduler(): void {
    if (this.schedulerId !== null) {
      window.clearInterval(this.schedulerId);
      this.schedulerId = null;
    }
  }

  private scheduleAhead(): void {
    if (!this.isPlaying) return;

    const horizon = this.position + LOOKAHEAD_SECONDS;
    while (
      this.nextBeatToSchedule < this.beatTimes.length &&
      this.beatTimes[this.nextBeatToSchedule] < horizon
    ) {
      const beatIndex = this.nextBeatToSchedule;
      this.nextBeatToSchedule++;

      if (!this.clickEnabled) continue;
      if (this.counts[beatIndex] !== 1) continue;

      const when = this.startedAt + (this.beatTimes[beatIndex] - this.seekOffset);
      if (when < this.ctx.currentTime) continue;

      this.emitClick(when, CLICK_ONE);
    }
  }

  private emitClick(when: number, voice: { frequency: number; gain: number }): void {
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    osc.type = 'square';
    osc.frequency.setValueAtTime(voice.frequency, when);

    gain.gain.setValueAtTime(0.0001, when);
    gain.gain.linearRampToValueAtTime(voice.gain, when + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.0001, when + 0.045);

    osc.connect(gain);
    gain.connect(this.ctx.destination);

    osc.start(when);
    osc.stop(when + 0.06);
    osc.onended = () => {
      osc.disconnect();
      gain.disconnect();
    };
  }
}
