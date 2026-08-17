/**
 * Tap-along scoring.
 *
 * A tap is judged against the nearest target beat, and the tolerance is a
 * fraction of the beat period rather than a fixed number of milliseconds, so
 * the same windows feel equally strict at 100 and at 150 BPM.
 *
 * The widest window is 0.34 of a beat. Two consecutive targets are at least one
 * beat apart, so one beat's window always closes before the next one opens —
 * which is what lets judgements be recorded in plain chronological order.
 */

export type Grade = 'perfect' | 'good' | 'off' | 'miss';

/** Window edges, as a fraction of one beat. */
export const WINDOW = {
  perfect: 0.07,
  good: 0.17,
  off: 0.34,
} as const;

export const GRADE_COLOR: Record<Grade, string> = {
  perfect: '#4ade80',
  good: '#facc15',
  off: '#fb923c',
  miss: '#ef4444',
};

export const GRADE_LABEL: Record<Grade, string> = {
  perfect: 'Perfect',
  good: 'Good',
  off: 'Off',
  miss: 'Miss',
};

export interface Judgement {
  /** Target beat this resolved against, or -1 for a tap that matched nothing. */
  beatIndex: number;
  /** Audible position when the tap landed. */
  tapTime: number;
  /** Signed error in seconds; negative is early. Null when the beat passed untapped. */
  delta: number | null;
  grade: Grade;
}

export interface Stats {
  total: number;
  hits: number;
  perfect: number;
  accuracy: number;
  streak: number;
  bestStreak: number;
  /** Mean signed error over the taps that hit, in seconds. Null with no hits. */
  meanOffset: number | null;
}

export function gradeFor(absDelta: number, period: number): Grade {
  if (!(period > 0)) return 'miss';
  if (absDelta <= period * WINDOW.perfect) return 'perfect';
  if (absDelta <= period * WINDOW.good) return 'good';
  if (absDelta <= period * WINDOW.off) return 'off';
  return 'miss';
}

export function summarize(judgements: Judgement[]): Stats {
  let hits = 0;
  let perfect = 0;
  let streak = 0;
  let bestStreak = 0;
  let running = 0;
  let offsetSum = 0;
  let offsetCount = 0;

  for (const judgement of judgements) {
    if (judgement.grade === 'miss') {
      running = 0;
      continue;
    }
    hits++;
    if (judgement.grade === 'perfect') perfect++;
    running++;
    if (running > bestStreak) bestStreak = running;
    if (judgement.delta !== null) {
      offsetSum += judgement.delta;
      offsetCount++;
    }
  }
  streak = running;

  return {
    total: judgements.length,
    hits,
    perfect,
    accuracy: judgements.length === 0 ? 0 : hits / judgements.length,
    streak,
    bestStreak,
    meanOffset: offsetCount === 0 ? null : offsetSum / offsetCount,
  };
}

/** Beat period around `index`, used to scale the judging windows. */
export function periodAt(beatTimes: Float64Array, index: number): number {
  if (beatTimes.length < 2) return 0;
  if (index <= 0) return beatTimes[1] - beatTimes[0];
  if (index >= beatTimes.length - 1) return beatTimes[index] - beatTimes[index - 1];
  return beatTimes[index + 1] - beatTimes[index];
}
