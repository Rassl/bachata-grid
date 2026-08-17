/**
 * Tempo helpers: octave normalization, beat grid construction, 8-count math.
 *
 * Bachata sits in a 100-150 BPM window. Beat detectors routinely report a
 * multiple or a fraction of the real tempo (an "octave error"), so the raw
 * value gets folded back into that window by powers of two.
 */

export const BPM_MIN = 100;
export const BPM_MAX = 150;

/** Largest octave shift we will consider in either direction. */
const MAX_OCTAVE_SHIFT = 6;

export interface OctaveFix {
  /** The bpm after folding. */
  bpm: number;
  /** Power of two applied: -1 means halved, +1 means doubled. */
  shift: number;
  /** False when no octave of the raw value lands inside [100, 150]. */
  inRange: boolean;
}

/**
 * Fold `rawBpm` into [BPM_MIN, BPM_MAX] by repeatedly halving or doubling.
 *
 * The window spans a factor of 1.5, which is narrower than an octave, so some
 * inputs have no octave inside it at all (99 doubles to 198, which halves back
 * to 99). Those cannot be resolved by looping, so we pick the octave closest to
 * the window's geometric center and report `inRange: false` — the UI surfaces
 * that as a caveat instead of silently presenting a guess as a clean read.
 */
export function normalizeOctave(rawBpm: number): OctaveFix {
  if (!Number.isFinite(rawBpm) || rawBpm <= 0) {
    throw new RangeError(`Cannot normalize a bpm of ${rawBpm}`);
  }

  for (let shift = -MAX_OCTAVE_SHIFT; shift <= MAX_OCTAVE_SHIFT; shift++) {
    const bpm = rawBpm * 2 ** shift;
    if (bpm >= BPM_MIN && bpm <= BPM_MAX) {
      return { bpm, shift, inRange: true };
    }
  }

  const center = Math.sqrt(BPM_MIN * BPM_MAX);
  let best: OctaveFix = { bpm: rawBpm, shift: 0, inRange: false };
  let bestDistance = Infinity;
  for (let shift = -MAX_OCTAVE_SHIFT; shift <= MAX_OCTAVE_SHIFT; shift++) {
    const bpm = rawBpm * 2 ** shift;
    const distance = Math.abs(Math.log2(bpm / center));
    if (distance < bestDistance) {
      bestDistance = distance;
      best = { bpm, shift, inRange: false };
    }
  }
  return best;
}

/** Index of the beat closest to `time`. Returns -1 for an empty grid. */
export function nearestBeatIndex(beatTimes: Float64Array, time: number): number {
  const n = beatTimes.length;
  if (n === 0) return -1;

  let lo = 0;
  let hi = n - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (beatTimes[mid] < time) lo = mid + 1;
    else hi = mid;
  }
  if (lo > 0 && Math.abs(beatTimes[lo - 1] - time) <= Math.abs(beatTimes[lo] - time)) {
    return lo - 1;
  }
  return lo;
}

/**
 * Index of the last beat at or before `time`, or -1 if `time` precedes the
 * whole grid. This is the beat you are currently "on", which is what the count
 * readout and the metronome both key off.
 */
export function beatIndexAt(beatTimes: Float64Array, time: number): number {
  const n = beatTimes.length;
  if (n === 0 || time < beatTimes[0]) return -1;

  let lo = 0;
  let hi = n - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (beatTimes[mid] <= time) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** First beat index at or after `time`, or `n` if there is none. */
export function firstBeatAtOrAfter(beatTimes: Float64Array, time: number): number {
  const n = beatTimes.length;
  let lo = 0;
  let hi = n;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (beatTimes[mid] < time) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) seconds = 0;
  const whole = Math.floor(seconds);
  const minutes = Math.floor(whole / 60);
  const secs = whole % 60;
  return `${minutes}:${String(secs).padStart(2, '0')}`;
}

export function formatTimePrecise(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) seconds = 0;
  const minutes = Math.floor(seconds / 60);
  const secs = seconds - minutes * 60;
  return `${minutes}:${secs.toFixed(2).padStart(5, '0')}`;
}
