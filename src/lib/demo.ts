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
 * Null until a file is dropped in public/ and the numbers below are measured.
 * Everything that consumes this checks for null, so the app is complete
 * without it — the demo button simply does not appear.
 */
export const DEMO: DemoTrack | null = null;

/* Fill in and swap for the null above once the audio is in place:

export const DEMO: DemoTrack | null = {
  name: 'Demo track',
  url: '/demo.mp3',
  credit: 'Artist — Title (licence)',
  regions: [
    {
      startTime: 0,
      bpm: 128.0,
      rawBpm: 128.0,
      octaveShift: 0,
      inRange: true,
      offset: 0.31,
    },
  ],
  anchors: [1.245],
};

*/
