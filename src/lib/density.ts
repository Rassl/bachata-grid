/**
 * Percussive density: how busy the track is at each moment.
 *
 * Bachata does not change tempo when it goes into a mambo — it changes how many
 * hits fit between the beats. The güira starts flying, the bongó fills in, and
 * it *feels* faster while the grid stays exactly where it was. Measuring onsets
 * per beat shows that directly.
 *
 * This is a measurement, not a classifier. It says "there are four hits per
 * beat here and two over there"; it does not decide what to call a section.
 *
 * Method: high-pass to isolate the metal and skins from bass and voice, take an
 * RMS envelope, half-wave rectify its difference for onset strength, then pick
 * peaks against a local adaptive threshold.
 */

/** Samples per envelope frame. About 5ms at 48 kHz. */
const HOP = 256;
/** Güira and bongó live well above the bass and most of the vocal. */
const HIGHPASS_HZ = 3000;
/** Two onsets closer than this are one hit. */
const REFRACTORY_SECONDS = 0.03;
/** Half-width of the local window the threshold is measured over. */
const THRESHOLD_FRAMES = 20;
const THRESHOLD_FACTOR = 1.6;

export interface DensityResult {
  onsetTimes: Float64Array;
  /** Mean onsets per beat across the track, for context. */
  mean: number;
}

/**
 * One pass over the samples: biquad state is carried inline so no filtered copy
 * of the audio is ever allocated. A four-minute track would otherwise cost an
 * extra 45 MB.
 */
export function computeOnsets(channel: Float32Array, sampleRate: number): DensityResult {
  const frames = Math.floor(channel.length / HOP);
  if (frames < 4 || !(sampleRate > 0)) return { onsetTimes: new Float64Array(0), mean: 0 };

  // Audio EQ Cookbook high-pass.
  const w0 = (2 * Math.PI * HIGHPASS_HZ) / sampleRate;
  const cosW = Math.cos(w0);
  const alpha = Math.sin(w0) / 2; // Q = 1/sqrt(2) would be 0.707; this is Q = 1
  const a0 = 1 + alpha;
  const b0 = ((1 + cosW) / 2) / a0;
  const b1 = (-(1 + cosW)) / a0;
  const b2 = ((1 + cosW) / 2) / a0;
  const a1 = (-2 * cosW) / a0;
  const a2 = (1 - alpha) / a0;

  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;

  const envelope = new Float32Array(frames);
  let cursor = 0;
  for (let f = 0; f < frames; f++) {
    let sum = 0;
    for (let i = 0; i < HOP; i++) {
      const x0 = channel[cursor++];
      const y0 = b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
      x2 = x1;
      x1 = x0;
      y2 = y1;
      y1 = y0;
      sum += y0 * y0;
    }
    envelope[f] = Math.sqrt(sum / HOP);
  }

  const flux = new Float32Array(frames);
  for (let f = 1; f < frames; f++) {
    const rise = envelope[f] - envelope[f - 1];
    if (rise > 0) flux[f] = rise;
  }

  // Running sum for the local mean, so the threshold follows quiet and loud
  // passages instead of being tuned to the whole track at once.
  const prefix = new Float64Array(frames + 1);
  for (let f = 0; f < frames; f++) prefix[f + 1] = prefix[f] + flux[f];

  let globalSum = 0;
  for (let f = 0; f < frames; f++) globalSum += flux[f];
  const floor = (globalSum / frames) * 0.3;

  const refractoryFrames = Math.max(1, Math.round((REFRACTORY_SECONDS * sampleRate) / HOP));
  const onsets: number[] = [];
  let lastOnsetFrame = -refractoryFrames;

  for (let f = 1; f < frames - 1; f++) {
    const value = flux[f];
    if (value <= floor) continue;
    if (value < flux[f - 1] || value < flux[f + 1]) continue;
    if (f - lastOnsetFrame < refractoryFrames) continue;

    const from = Math.max(0, f - THRESHOLD_FRAMES);
    const to = Math.min(frames, f + THRESHOLD_FRAMES + 1);
    const localMean = (prefix[to] - prefix[from]) / (to - from);
    if (value < localMean * THRESHOLD_FACTOR) continue;

    onsets.push((f * HOP) / sampleRate);
    lastOnsetFrame = f;
  }

  return { onsetTimes: Float64Array.from(onsets), mean: 0 };
}

/**
 * Onsets falling inside each beat. The last beat is measured over the average
 * of the others, since it has no successor to bound it.
 */
export function onsetsPerBeat(onsetTimes: Float64Array, beatTimes: Float64Array): Float32Array {
  const n = beatTimes.length;
  const perBeat = new Float32Array(n);
  if (n === 0 || onsetTimes.length === 0) return perBeat;

  let cursor = 0;
  for (let i = 0; i < n; i++) {
    const start = beatTimes[i];
    const end = i + 1 < n ? beatTimes[i + 1] : start + (n > 1 ? beatTimes[i] - beatTimes[i - 1] : 0.5);

    while (cursor < onsetTimes.length && onsetTimes[cursor] < start) cursor++;
    let count = 0;
    let scan = cursor;
    while (scan < onsetTimes.length && onsetTimes[scan] < end) {
      count++;
      scan++;
    }
    perBeat[i] = count;
  }

  return perBeat;
}

/** Mean of a density array, ignoring the empty case. */
export function meanDensity(perBeat: Float32Array): number {
  if (perBeat.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < perBeat.length; i++) sum += perBeat[i];
  return sum / perBeat.length;
}

/**
 * Smoothed density, so the lane shows the shape of a section rather than the
 * jitter of individual beats. Window is in beats.
 */
export function smoothDensity(perBeat: Float32Array, window = 8): Float32Array {
  const n = perBeat.length;
  const out = new Float32Array(n);
  if (n === 0) return out;
  const half = Math.max(1, Math.floor(window / 2));

  const prefix = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) prefix[i + 1] = prefix[i] + perBeat[i];

  for (let i = 0; i < n; i++) {
    const from = Math.max(0, i - half);
    const to = Math.min(n, i + half + 1);
    out[i] = (prefix[to] - prefix[from]) / (to - from);
  }
  return out;
}
