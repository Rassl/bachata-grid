/**
 * The beat grid as a list of segments rather than a single formula.
 *
 * A track is described by two independent things:
 *
 *   regions  — where the beats fall. Each region owns a tempo and a phase, and
 *              runs until the next region starts. One region covering the whole
 *              track is the ordinary case.
 *   anchors  — where the 8-count starts. Each anchor re-derives the count from
 *              its beat forward, leaving everything before it alone.
 *
 * They are separate because a phrase shift is not a tempo change: a pickup bar
 * moves the count without moving a single beat, and a band drifting faster
 * moves the beats without resetting the count.
 *
 * Anchors are stored as times, not beat indices, because adding a region
 * renumbers every beat after it.
 */

import { nearestBeatIndex } from './tempo';

export interface Region {
  /** Where this region takes over. The first region always starts at 0. */
  startTime: number;
  /** Corrected tempo. */
  bpm: number;
  /** What the detector reported before octave correction. */
  rawBpm: number;
  octaveShift: number;
  inRange: boolean;
  /** Absolute time of one beat in this region; the rest follow at 60/bpm. */
  offset: number;
}

export interface Grid {
  beatTimes: Float64Array;
  /** counts[i] is 1..8 for beat i. */
  counts: Uint8Array;
  /** 1-based phrase number, restarting at each anchor. */
  phrases: Int32Array;
  /** Anchor beat indices, ascending. Empty when nothing is anchored. */
  anchorIndices: number[];
}

/** Backstop against a pathological tempo producing an unbounded grid. */
const MAX_BEATS = 200_000;

/** A region shorter than this has too few beats for the detector to work on. */
export const MIN_REGION_SECONDS = 6;

export const EMPTY_GRID: Grid = {
  beatTimes: new Float64Array(0),
  counts: new Uint8Array(0),
  phrases: new Int32Array(0),
  anchorIndices: [],
};

/** Sorted copy with the first region pinned to 0. */
export function normalizeRegions(regions: Region[]): Region[] {
  const sorted = [...regions].sort((a, b) => a.startTime - b.startTime);
  if (sorted.length > 0) sorted[0] = { ...sorted[0], startTime: 0 };
  return sorted;
}

/** The region governing `time`. */
export function regionAt(regions: Region[], time: number): Region | null {
  let found: Region | null = null;
  for (const region of regions) {
    if (region.startTime <= time) found = region;
    else break;
  }
  return found ?? regions[0] ?? null;
}

/** Where a region ends: the next region's start, or the end of the track. */
export function regionEnd(regions: Region[], index: number, duration: number): number {
  return index + 1 < regions.length ? regions[index + 1].startTime : duration;
}

export function buildBeatTimes(regions: Region[], duration: number): Float64Array {
  const times: number[] = [];

  for (let r = 0; r < regions.length; r++) {
    const region = regions[r];
    const end = Math.min(duration, regionEnd(regions, r, duration));
    const period = 60 / region.bpm;

    if (!Number.isFinite(period) || period <= 0 || end <= region.startTime) continue;

    let k = Math.ceil((region.startTime - region.offset) / period);
    for (;;) {
      const t = region.offset + k * period;
      if (t >= end) break;
      // The epsilon keeps a beat sitting exactly on the boundary from being
      // dropped by floating point noise.
      if (t >= region.startTime - 1e-9) times.push(t);
      k++;
      if (times.length >= MAX_BEATS) return Float64Array.from(times);
    }
  }

  return Float64Array.from(times);
}

export function buildGrid(regions: Region[], duration: number, anchorTimes: number[]): Grid {
  const beatTimes = buildBeatTimes(regions, duration);
  const n = beatTimes.length;
  const counts = new Uint8Array(n);
  const phrases = new Int32Array(n);

  if (n === 0) return { beatTimes, counts, phrases, anchorIndices: [] };

  // Snap each anchor to a beat, then drop duplicates that landed together.
  const snapped = anchorTimes
    .map((time) => nearestBeatIndex(beatTimes, time))
    .filter((index) => index >= 0)
    .sort((a, b) => a - b);
  const anchorIndices = snapped.filter((index, i) => i === 0 || index !== snapped[i - 1]);

  let a = 0;
  for (let i = 0; i < n; i++) {
    while (a + 1 < anchorIndices.length && anchorIndices[a + 1] <= i) a++;
    // Beats before the first anchor extrapolate backwards from it.
    const anchor = anchorIndices.length > 0 ? anchorIndices[a] : 0;
    counts[i] = (((i - anchor) % 8) + 8) % 8 + 1;
    phrases[i] = Math.floor((i - anchor) / 8) + 1;
  }

  return { beatTimes, counts, phrases, anchorIndices };
}
