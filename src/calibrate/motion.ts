/**
 * Movement onsets from a camera, without a pose model.
 *
 * Timing does not need to know which limb moved — only when. Frame-difference
 * energy gives that for the cost of one downscaled draw per frame, against the
 * several megabytes of WASM a landmark model would cost. If this turns out to
 * be precise enough, pose estimation buys us labels, not accuracy.
 *
 * Energy is the mean absolute luma change per pixel between consecutive
 * frames. An onset is a local maximum that clears a threshold derived from the
 * recent past, so it adapts to the room rather than to a tuned constant.
 */

/** Analysis resolution. Small on purpose: this is a timing signal, not a picture. */
export const GRID_W = 96;
export const GRID_H = 72;

/** The window the adaptive threshold is computed over. */
const HISTORY_MS = 1500;

/** No two onsets closer than this. A step cannot land twice in 180 ms. */
const REFRACTORY_MS = 180;

/** How far above the recent spread an energy peak must sit to count. */
const THRESHOLD_SD = 1.6;

export interface Frame {
  /** Best available capture time, in the performance.now() timebase. */
  time: number;
  /** Whole-frame motion energy. */
  energy: number;
  /** Lower third only — where feet are, when they are in shot at all. */
  lowerEnergy: number;
}

export interface Onset {
  time: number;
  energy: number;
}

export class MotionDetector {
  private previous: Uint8ClampedArray | null = null;
  private history: Frame[] = [];
  private lastOnset = -Infinity;
  /** Energy of the frame before last, for the local-maximum test. */
  private pending: Frame | null = null;

  readonly onsets: Onset[] = [];

  /** Feed one frame's pixels. Returns the onset it completed, if any. */
  push(pixels: Uint8ClampedArray, time: number): { frame: Frame; onset: Onset | null } {
    const luma = new Uint8ClampedArray(GRID_W * GRID_H);
    for (let i = 0, p = 0; i < luma.length; i++, p += 4) {
      // Rough luma is plenty; the signal is the change, not the colour.
      luma[i] = (pixels[p] * 77 + pixels[p + 1] * 150 + pixels[p + 2] * 29) >> 8;
    }

    let total = 0;
    let lower = 0;
    const lowerStart = GRID_W * Math.floor(GRID_H * (2 / 3));

    if (this.previous) {
      for (let i = 0; i < luma.length; i++) {
        const d = Math.abs(luma[i] - this.previous[i]);
        total += d;
        if (i >= lowerStart) lower += d;
      }
    }

    this.previous = luma;

    const frame: Frame = {
      time,
      energy: total / luma.length,
      lowerEnergy: lower / (luma.length - lowerStart),
    };

    this.history.push(frame);
    const cutoff = time - HISTORY_MS;
    while (this.history.length > 2 && this.history[0].time < cutoff) this.history.shift();

    return { frame, onset: this.detect(frame) };
  }

  /**
   * A frame is an onset once the frame after it exists and is quieter — so
   * detection lags reality by exactly one frame, which the caller must account
   * for when interpreting the numbers.
   */
  private detect(frame: Frame): Onset | null {
    const previous = this.pending;
    this.pending = frame;
    if (!previous || this.history.length < 8) return null;

    const values = this.history.map((f) => f.energy);
    const mean = values.reduce((a, b) => a + b, 0) / values.length;
    const sd = Math.sqrt(values.reduce((a, b) => a + (b - mean) ** 2, 0) / values.length);
    const threshold = mean + THRESHOLD_SD * sd;

    const isPeak = previous.energy >= threshold && previous.energy > frame.energy;
    if (!isPeak || previous.time - this.lastOnset < REFRACTORY_MS) return null;

    this.lastOnset = previous.time;
    const onset = { time: previous.time, energy: previous.energy };
    this.onsets.push(onset);
    return onset;
  }
}

export interface Stats {
  count: number;
  mean: number;
  sd: number;
  median: number;
  min: number;
  max: number;
}

export function summarise(values: number[]): Stats | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const sd = Math.sqrt(values.reduce((a, b) => a + (b - mean) ** 2, 0) / values.length);
  return {
    count: values.length,
    mean,
    sd,
    median: sorted[Math.floor(sorted.length / 2)],
    min: sorted[0],
    max: sorted[sorted.length - 1],
  };
}
