/**
 * Per-column min/max reduction of the waveform.
 *
 * One pass over the visible sample range produces two floats per pixel column,
 * interleaved as [min0, max0, min1, max1, ...]. Recomputed only when the view
 * window or the canvas size changes — never per frame.
 */

export interface PeakWindow {
  /** Interleaved min/max pairs, length = columns * 2. */
  data: Float32Array;
  columns: number;
  startSample: number;
  endSample: number;
}

export function computePeaks(
  channel: Float32Array,
  startSample: number,
  endSample: number,
  columns: number,
): PeakWindow {
  const cols = Math.max(1, Math.floor(columns));
  const data = new Float32Array(cols * 2);

  const from = Math.max(0, Math.min(channel.length, Math.floor(startSample)));
  const to = Math.max(from, Math.min(channel.length, Math.ceil(endSample)));
  const span = to - from;

  if (span <= 0) return { data, columns: cols, startSample: from, endSample: to };

  const samplesPerColumn = span / cols;

  for (let col = 0; col < cols; col++) {
    const sliceStart = from + Math.floor(col * samplesPerColumn);
    // Always read at least one sample, even when zoomed past 1 sample/column.
    const sliceEnd = Math.max(sliceStart + 1, from + Math.floor((col + 1) * samplesPerColumn));
    const end = Math.min(to, sliceEnd);

    let min = 1;
    let max = -1;
    for (let i = sliceStart; i < end; i++) {
      const v = channel[i];
      if (v < min) min = v;
      if (v > max) max = v;
    }
    if (min > max) {
      min = 0;
      max = 0;
    }
    data[col * 2] = min;
    data[col * 2 + 1] = max;
  }

  return { data, columns: cols, startSample: from, endSample: to };
}
