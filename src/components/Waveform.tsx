/**
 * The waveform, the beat grid, the 8-count strip and the playhead, all drawn
 * with Canvas 2D into one element.
 *
 * Two tick weights, not three: a short tick on every beat, and a full-height
 * ember line on every 1. The 1 is the only beat worth colouring.
 *
 * Peaks are reduced once per view window (page + canvas size), never per frame.
 * The per-frame work is only the strokes and the playhead.
 */

import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { computePeaks, type PeakWindow } from '../lib/peaks';
import type { Grid, Region } from '../lib/grid';
import { GRADE_COLOR, type Judgement } from '../lib/practice';
import { beatIndexAt, firstBeatAtOrAfter, formatTime } from '../lib/tempo';

const COUNT_ROW_H = 32;
const PHRASE_ROW_H = 15;
const RULER_H = 18;
const WAVE_PADDING = 8;

const BEAT_TICK_H = 9;

const COLOR = {
  well: '#0c0a10',
  wellEdge: '#241e2e',
  wave: '#544a63',
  beatTick: 'rgba(242, 236, 228, 0.16)',
  one: '#ff9e3d',
  region: '#a78bfa',
  text: '#f2ece4',
  muted: '#6b6178',
  ruler: '#3a3247',
  playhead: '#ff5c7a',
} as const;

const MONO = 'ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace';

const RULER_STEPS = [0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120];

export interface WaveformHandle {
  draw: () => void;
}

export interface WaveformProps {
  channel: Float32Array;
  sampleRate: number;
  duration: number;
  grid: Grid;
  regions: Region[];
  /** Practice taps to mark on the track; empty when not practising. */
  judgements: Judgement[];
  /** Zoom: the track is split into this many equal pages. */
  pages: number;
  clickMode: 'seek' | 'anchor';
  getPosition: () => number;
  onSeek: (time: number) => void;
  onAnchor: (time: number) => void;
}

interface Size {
  cssW: number;
  cssH: number;
  dpr: number;
}

export const Waveform = forwardRef<WaveformHandle, WaveformProps>(function Waveform(props, ref) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const sizeRef = useRef<Size>({ cssW: 0, cssH: 0, dpr: 1 });
  const peaksRef = useRef<{ key: string; channel: Float32Array; window: PeakWindow } | null>(null);

  // Mirror props so the imperative draw() always reads current values without
  // being rebuilt on every render.
  const propsRef = useRef(props);
  propsRef.current = props;

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    const p = propsRef.current;
    const { cssW, cssH, dpr } = sizeRef.current;
    if (cssW <= 0 || cssH <= 0) return;

    const waveTop = COUNT_ROW_H + PHRASE_ROW_H;
    const waveBottom = cssH - RULER_H;
    const waveH = waveBottom - waveTop;
    if (waveH <= 0) return;

    const { beatTimes, counts, phrases, anchorIndices } = p.grid;
    const anchored = anchorIndices.length > 0;

    const pages = Math.max(1, p.pages);
    const pageDuration = p.duration / pages;
    const position = p.getPosition();
    const page = Math.min(pages - 1, Math.max(0, Math.floor(position / pageDuration)));
    const viewStart = page * pageDuration;
    const viewEnd = page === pages - 1 ? p.duration : viewStart + pageDuration;
    const viewSpan = Math.max(1e-6, viewEnd - viewStart);

    const columns = Math.max(1, Math.round(cssW * dpr));
    const xOf = (t: number) => ((t - viewStart) / viewSpan) * cssW;

    // --- peaks: recomputed only when the window or the canvas changes -------
    // The channel is compared by identity so a new track never reuses old peaks.
    const key = `${columns}|${page}|${pages}`;
    let cached = peaksRef.current;
    if (!cached || cached.key !== key || cached.channel !== p.channel) {
      cached = {
        key,
        channel: p.channel,
        window: computePeaks(p.channel, viewStart * p.sampleRate, viewEnd * p.sampleRate, columns),
      };
      peaksRef.current = cached;
    }
    const peaks = cached.window;

    // --- background --------------------------------------------------------
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);
    ctx.fillStyle = COLOR.well;
    ctx.fillRect(0, waveTop, cssW, waveH);

    // --- waveform, drawn in device pixels so it stays crisp on retina ------
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const midY = ((waveTop + waveBottom) / 2) * dpr;
    const halfH = Math.max(1, (waveH / 2 - WAVE_PADDING) * dpr);
    ctx.fillStyle = COLOR.wave;
    for (let col = 0; col < peaks.columns; col++) {
      const min = peaks.data[col * 2];
      const max = peaks.data[col * 2 + 1];
      const top = Math.round(midY - max * halfH);
      const height = Math.max(1, Math.round((max - min) * halfH));
      ctx.fillRect(col, top, 1, height);
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // --- which beats are on screen -----------------------------------------
    const firstBeat = firstBeatAtOrAfter(beatTimes, viewStart);
    const lastBeat = beatIndexAt(beatTimes, viewEnd);
    const visibleBeats = lastBeat - firstBeat + 1;
    // Beats are no longer evenly spaced across the whole track, so density is
    // measured from what is actually on screen.
    const beatSpacing = visibleBeats > 0 ? cssW / visibleBeats : cssW;

    const showBeatTicks = beatSpacing >= 3.5;
    const showDigits = beatSpacing >= 12;
    const showPhraseLabels = beatSpacing * 8 >= 30;

    const currentBeat = beatIndexAt(beatTimes, position);
    const ghost = anchored ? 1 : 0.34;
    const anchorSet = new Set(anchorIndices);

    ctx.textBaseline = 'middle';

    // --- grid --------------------------------------------------------------
    for (let i = firstBeat; i <= lastBeat; i++) {
      const x = Math.round(xOf(beatTimes[i])) + 0.5;
      const count = counts[i];

      if (count === 1) {
        const isAnchor = anchorSet.has(i);
        ctx.save();
        ctx.globalAlpha = ghost;
        ctx.strokeStyle = COLOR.one;
        ctx.lineWidth = isAnchor ? 2 : 1;
        if (!anchored) ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(x, waveTop);
        ctx.lineTo(x, waveBottom);
        ctx.stroke();

        // A tapped "1" gets a marker so you can see where you put it.
        if (isAnchor) {
          ctx.setLineDash([]);
          ctx.fillStyle = COLOR.one;
          ctx.beginPath();
          ctx.moveTo(x - 5, waveTop);
          ctx.lineTo(x + 5, waveTop);
          ctx.lineTo(x, waveTop + 7);
          ctx.closePath();
          ctx.fill();
        }
        ctx.restore();

        if (showPhraseLabels) {
          ctx.save();
          ctx.globalAlpha = ghost;
          ctx.fillStyle = COLOR.one;
          ctx.font = `500 10px ${MONO}`;
          ctx.textAlign = 'left';
          ctx.fillText(String(phrases[i]), x + 4, COUNT_ROW_H + PHRASE_ROW_H / 2);
          ctx.restore();
        }
      } else {
        if (!showBeatTicks) continue;
        ctx.strokeStyle = COLOR.beatTick;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x, waveBottom - BEAT_TICK_H);
        ctx.lineTo(x, waveBottom);
        ctx.stroke();
      }
    }

    // --- region boundaries -------------------------------------------------
    // The first region starts at 0 and needs no line; it is not a change.
    for (let r = 1; r < p.regions.length; r++) {
      const region = p.regions[r];
      if (region.startTime < viewStart || region.startTime > viewEnd) continue;
      const x = Math.round(xOf(region.startTime)) + 0.5;

      ctx.save();
      ctx.strokeStyle = COLOR.region;
      ctx.lineWidth = 1;
      ctx.setLineDash([2, 4]);
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, waveBottom);
      ctx.stroke();
      ctx.restore();

      ctx.fillStyle = COLOR.region;
      ctx.font = `500 10px ${MONO}`;
      ctx.textAlign = 'left';
      ctx.fillText(`${region.bpm.toFixed(1)}`, x + 4, waveBottom - 8);
    }

    // --- the 8-count strip -------------------------------------------------
    if (showDigits) {
      ctx.save();
      ctx.globalAlpha = ghost;
      ctx.textAlign = 'center';
      for (let i = firstBeat; i <= lastBeat; i++) {
        const x = xOf(beatTimes[i]);
        if (x < -8 || x > cssW + 8) continue;
        const count = counts[i];
        const isCurrent = i === currentBeat;

        if (isCurrent) {
          ctx.save();
          ctx.globalAlpha = ghost * 0.22;
          ctx.fillStyle = COLOR.playhead;
          ctx.fillRect(x - 8, 4, 16, COUNT_ROW_H - 8);
          ctx.restore();
        }

        if (count === 1) {
          ctx.fillStyle = COLOR.one;
          ctx.font = `600 15px ${MONO}`;
        } else {
          ctx.fillStyle = isCurrent ? COLOR.text : COLOR.muted;
          ctx.font = `400 12px ${MONO}`;
        }

        ctx.fillText(String(count), x, COUNT_ROW_H / 2);
      }
      ctx.restore();
    }

    // --- practice taps -----------------------------------------------------
    // Drawn hanging from the top of the well, clear of the beat ticks below.
    for (const judgement of p.judgements) {
      if (judgement.delta === null) continue;
      if (judgement.tapTime < viewStart || judgement.tapTime > viewEnd) continue;
      const x = Math.round(xOf(judgement.tapTime)) + 0.5;

      ctx.strokeStyle = GRADE_COLOR[judgement.grade];
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, waveTop + 1);
      ctx.lineTo(x, waveTop + 11);
      ctx.stroke();

      ctx.fillStyle = GRADE_COLOR[judgement.grade];
      ctx.beginPath();
      ctx.arc(x, waveTop + 13, 1.8, 0, Math.PI * 2);
      ctx.fill();
    }

    // --- time ruler --------------------------------------------------------
    const step = RULER_STEPS.find((s) => (s / viewSpan) * cssW >= 64) ?? RULER_STEPS[RULER_STEPS.length - 1];
    ctx.fillStyle = COLOR.ruler;
    ctx.strokeStyle = COLOR.ruler;
    ctx.font = `400 10px ${MONO}`;
    ctx.textAlign = 'left';
    for (let t = Math.ceil(viewStart / step) * step; t <= viewEnd; t += step) {
      const x = Math.round(xOf(t)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(x, waveBottom);
      ctx.lineTo(x, waveBottom + 4);
      ctx.stroke();
      ctx.fillText(formatTime(t), x + 4, waveBottom + RULER_H / 2 + 1);
    }

    // --- well edge ---------------------------------------------------------
    ctx.strokeStyle = COLOR.wellEdge;
    ctx.lineWidth = 1;
    ctx.strokeRect(0.5, waveTop + 0.5, cssW - 1, waveH - 1);

    // --- playhead ----------------------------------------------------------
    const px = xOf(position);
    if (px >= -1 && px <= cssW + 1) {
      const x = Math.round(px) + 0.5;
      ctx.strokeStyle = COLOR.playhead;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, waveBottom);
      ctx.stroke();

      ctx.fillStyle = COLOR.playhead;
      ctx.beginPath();
      ctx.moveTo(x - 4, 0);
      ctx.lineTo(x + 4, 0);
      ctx.lineTo(x, 6);
      ctx.closePath();
      ctx.fill();
    }
  }, []);

  useImperativeHandle(ref, () => ({ draw }), [draw]);

  // Size the backing store to the device pixel ratio.
  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    if (!wrap || !canvas) return;

    const resize = () => {
      const dpr = window.devicePixelRatio || 1;
      const cssW = wrap.clientWidth;
      const cssH = wrap.clientHeight;
      const w = Math.round(cssW * dpr);
      const h = Math.round(cssH * dpr);
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      sizeRef.current = { cssW, cssH, dpr };
      peaksRef.current = null;
      draw();
    };

    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(wrap);
    window.addEventListener('resize', resize);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', resize);
    };
  }, [draw]);

  // Redraw whenever anything the picture depends on changes.
  useEffect(() => {
    draw();
  });

  const handlePointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width === 0) return;

    const p = propsRef.current;
    const pages = Math.max(1, p.pages);
    const pageDuration = p.duration / pages;
    const page = Math.min(pages - 1, Math.max(0, Math.floor(p.getPosition() / pageDuration)));
    const viewStart = page * pageDuration;
    const viewEnd = page === pages - 1 ? p.duration : viewStart + pageDuration;

    const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
    const time = viewStart + ratio * (viewEnd - viewStart);

    // Shift inverts whichever mode is active, so either one is always reachable.
    const anchoring = event.shiftKey ? p.clickMode === 'seek' : p.clickMode === 'anchor';
    if (anchoring) p.onAnchor(time);
    else p.onSeek(time);
  };

  return (
    <div className="waveform" ref={wrapRef}>
      <canvas
        ref={canvasRef}
        className={`waveform__canvas waveform__canvas--${props.clickMode}`}
        onPointerDown={handlePointerDown}
      />
    </div>
  );
});
