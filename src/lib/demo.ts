/**
 * The bundled track, already tuned.
 *
 * A cold start is the worst version of this app: you land on an empty drop
 * zone, and even once you find a file the grid is a guess until you have
 * pressed T in the right place. The demo skips both — the tempo and the 1 are
 * stored here rather than detected, so it opens on a finished grid and you can
 * hear what a correct one sounds like before tuning your own.
 *
 * The numbers below are the output of one tuning session, not a computation:
 * `offset` is the absolute time of a beat in that region, and each `anchors`
 * entry is the time of a beat that is a 1. Re-tune by loading the file
 * normally, getting the grid right, and copying the values off the tuning
 * screen.
 */

import type { Region } from './grid';

export interface DemoTrack {
  /** Shown wherever a filename would be. */
  name: string;
  /** Served from public/, so this is a root-relative path. */
  url: string;
  /** Credit line for the drop zone. Omit for a track that needs none. */
  credit?: string;
  regions: Region[];
  /** Times of beats that are a 1, ascending. */
  anchors: number[];
}

/**
 * Measured off public/demo.mp3 — 2:30, 128 BPM, one tempo the whole way.
 *
 * The tempo is exactly 128: fitting the beat grid to the last 30 seconds
 * leaves it 4.7 ms out over the full two and a half minutes, where 128.01
 * drifts nearly twice as far. So one region, no drift, no second region.
 *
 * The anchor is the one number here that came from inference rather than
 * measurement. Loudness cannot tell a 1 from a 5 — this track marks both, and
 * they scored within 3% of each other. Chord changes can: they concentrate
 * entering this beat and avoid the beat four later by a factor of nearly two.
 * If it still sounds a count off, press T on a real 1 and copy the new time
 * off the tuning screen.
 */
export const DEMO: DemoTrack | null = {
  name: 'Demo track',
  url: '/demo.mp3',
  regions: [
    {
      startTime: 0,
      bpm: 128,
      // Nothing was detected, so there is nothing to correct: the raw value is
      // the corrected one and the octave shift is zero.
      rawBpm: 128,
      octaveShift: 0,
      inRange: true,
      offset: 0.3551,
    },
  ],
  anchors: [1.7614],
};
