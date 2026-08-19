/**
 * A measurement, not a feature.
 *
 * The question this answers: can a webcam time a dance step accurately enough
 * to grade it? The app's "perfect" window is ±33 ms at 128 BPM, and a 30 fps
 * camera quantises to 33 ms before any pipeline latency is counted.
 *
 * So: play a click on a known grid, watch for movement, and report the offset
 * distribution. The mean is latency and is correctable — subtract it, the way
 * the tap path already subtracts AudioContext output latency. The spread is
 * the real answer, because nothing can correct for jitter.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { GRID_H, GRID_W, MotionDetector, summarise, type Stats } from './motion';

const BPM = 128;
const PERIOD_MS = (60 / BPM) * 1000;
const LOOKAHEAD_S = 0.2;
const SCHEDULER_MS = 25;

type Phase = 'idle' | 'running' | 'done';

interface Sample {
  /** Signed offset from the nearest audible click, in ms. */
  delta: number;
  energy: number;
}

/** Which frame timestamps this browser actually gives us. */
interface Clocks {
  fps: number;
  hasCaptureTime: boolean;
  /** Gap between the frame callback firing and the frame's own timestamp. */
  callbackLagMs: number;
}

function ms(value: number, digits = 1): string {
  return `${value >= 0 ? '+' : ''}${value.toFixed(digits)} ms`;
}

function Row({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="cal__row">
      <span className="cal__label">{label}</span>
      <span className="cal__value">{value}</span>
      {note && <span className="cal__note">{note}</span>}
    </div>
  );
}

export default function Calibrate() {
  const [phase, setPhase] = useState<Phase>('idle');
  const [error, setError] = useState<string | null>(null);
  const [samples, setSamples] = useState<Sample[]>([]);
  const [clocks, setClocks] = useState<Clocks | null>(null);
  const [energy, setEnergy] = useState(0);
  const [onsetCount, setOnsetCount] = useState(0);

  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const ctxRef = useRef<AudioContext | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const stopRef = useRef<(() => void) | null>(null);

  /** Audible click times, in the performance.now() timebase. */
  const clickTimesRef = useRef<number[]>([]);
  const detectorRef = useRef<MotionDetector | null>(null);

  const stop = useCallback(() => {
    stopRef.current?.();
    stopRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    void ctxRef.current?.close();
    ctxRef.current = null;
  }, []);

  useEffect(() => stop, [stop]);

  const start = useCallback(async () => {
    setError(null);
    setSamples([]);
    setOnsetCount(0);
    setClocks(null);

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        // 60 fps if the camera has it: at 30 the quantisation alone is a whole grade.
        video: { width: 640, height: 480, frameRate: { ideal: 60, min: 24 } },
        audio: false,
      });
    } catch (err) {
      setError(
        err instanceof DOMException && err.name === 'NotAllowedError'
          ? 'Camera access was refused. This page cannot measure anything without it.'
          : 'No camera available on this device.',
      );
      return;
    }

    streamRef.current = stream;
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas) return;

    video.srcObject = stream;
    await video.play();

    const ctx = new AudioContext();
    ctxRef.current = ctx;
    await ctx.resume();

    const draw = canvas.getContext('2d', { willReadFrequently: true });
    if (!draw) return;

    const detector = new MotionDetector();
    detectorRef.current = detector;
    clickTimesRef.current = [];

    // --- map the audio clock onto performance.now() -------------------------
    const outputLatency = (ctx as AudioContext & { outputLatency?: number }).outputLatency ?? ctx.baseLatency ?? 0;
    const toPerformanceTime = (contextTime: number): number => {
      const stamp = ctx.getOutputTimestamp();
      if (stamp.contextTime === undefined || stamp.performanceTime === undefined) {
        return performance.now() + (contextTime - ctx.currentTime) * 1000;
      }
      return stamp.performanceTime + (contextTime - stamp.contextTime) * 1000;
    };

    // --- the click, on a grid we know exactly --------------------------------
    const startedAt = ctx.currentTime + 0.3;
    let nextBeat = 0;
    const scheduler = window.setInterval(() => {
      const horizon = ctx.currentTime + LOOKAHEAD_S;
      while (startedAt + nextBeat * (PERIOD_MS / 1000) < horizon) {
        const when = startedAt + nextBeat * (PERIOD_MS / 1000);
        nextBeat++;
        if (when < ctx.currentTime) continue;

        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'square';
        osc.frequency.setValueAtTime(nextBeat % 4 === 1 ? 1760 : 1200, when);
        gain.gain.setValueAtTime(0.0001, when);
        gain.gain.linearRampToValueAtTime(0.4, when + 0.002);
        gain.gain.exponentialRampToValueAtTime(0.0001, when + 0.04);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(when);
        osc.stop(when + 0.05);
        osc.onended = () => {
          osc.disconnect();
          gain.disconnect();
        };

        // What matters is when it reaches the ear, not when it was scheduled.
        clickTimesRef.current.push(toPerformanceTime(when + outputLatency));
      }
    }, SCHEDULER_MS);

    // --- frames --------------------------------------------------------------
    let frames = 0;
    let firstFrameTime = 0;
    let lastFrameTime = 0;
    let captureTimes = 0;
    let lagTotal = 0;
    let handle = 0;
    let running = true;

    type Meta = VideoFrameCallbackMetadata & { captureTime?: number };

    const onFrame = (now: number, meta: Meta) => {
      if (!running) return;

      // captureTime is the instant the sensor caught it and is what we want.
      // Without it, the callback time is the best available and includes the
      // whole pipeline — which is exactly the latency we are here to measure.
      const hasCapture = typeof meta.captureTime === 'number';
      const time = hasCapture ? (meta.captureTime as number) : now;
      if (hasCapture) captureTimes++;
      lagTotal += now - time;

      frames++;
      if (!firstFrameTime) firstFrameTime = time;
      lastFrameTime = time;

      draw.drawImage(video, 0, 0, GRID_W, GRID_H);
      const pixels = draw.getImageData(0, 0, GRID_W, GRID_H).data;
      const { frame, onset } = detector.push(pixels, time);
      setEnergy(frame.energy);

      if (onset) {
        const clicks = clickTimesRef.current;
        if (clicks.length > 0) {
          let nearest = clicks[0];
          for (const t of clicks) {
            if (Math.abs(t - onset.time) < Math.abs(nearest - onset.time)) nearest = t;
          }
          const delta = onset.time - nearest;
          // Beyond half a beat it matched the wrong click; that is a missed
          // step, not a timing measurement.
          if (Math.abs(delta) < PERIOD_MS / 2) {
            setSamples((current) => [...current, { delta, energy: onset.energy }]);
          }
          setOnsetCount((c) => c + 1);
        }
      }

      handle = video.requestVideoFrameCallback(onFrame);
    };

    handle = video.requestVideoFrameCallback(onFrame);
    setPhase('running');

    stopRef.current = () => {
      running = false;
      window.clearInterval(scheduler);
      video.cancelVideoFrameCallback(handle);
      const seconds = (lastFrameTime - firstFrameTime) / 1000;
      setClocks({
        fps: seconds > 0 ? frames / seconds : 0,
        hasCaptureTime: captureTimes > frames / 2,
        callbackLagMs: frames > 0 ? lagTotal / frames : 0,
      });
    };
  }, []);

  const finish = useCallback(() => {
    stop();
    setPhase('done');
  }, [stop]);

  const deltas = samples.map((s) => s.delta);
  const stats: Stats | null = summarise(deltas);
  // Latency is a constant and can be subtracted; the spread is what is left.
  const corrected = stats ? deltas.map((d) => d - stats.mean) : [];
  const within33 = corrected.filter((d) => Math.abs(d) <= 33).length;
  const within80 = corrected.filter((d) => Math.abs(d) <= 80).length;

  return (
    <div className="cal">
      <h1 className="cal__title">Camera timing test</h1>
      <p className="cal__intro">
        A click plays at {BPM} BPM. Step, clap, or bounce on every beat where the camera can see you.
        Run it for about thirty seconds. Nothing is recorded or uploaded — the frames are turned into
        one number each and thrown away.
      </p>

      {error && <p className="cal__error">{error}</p>}

      <div className="cal__stage">
        <video ref={videoRef} className="cal__video" playsInline muted />
        <canvas ref={canvasRef} width={GRID_W} height={GRID_H} className="cal__canvas" />
        <div className="cal__meter">
          <div className="cal__meter-fill" style={{ width: `${Math.min(100, energy * 6)}%` }} />
        </div>
      </div>

      <div className="cal__actions">
        {phase === 'running' ? (
          <button type="button" className="gate__start cal__button" onClick={finish}>
            <span className="gate__word">Stop</span>
          </button>
        ) : (
          <button type="button" className="gate__start cal__button" onClick={() => void start()}>
            <span className="gate__word">{phase === 'done' ? 'Again' : 'Start'}</span>
          </button>
        )}
      </div>

      <div className="cal__report">
        <Row label="Movement onsets" value={String(onsetCount)} note={`${samples.length} matched a click`} />
        {clocks && (
          <>
            <Row
              label="Camera frame rate"
              value={`${clocks.fps.toFixed(1)} fps`}
              note={`quantisation ±${(1000 / clocks.fps / 2).toFixed(1)} ms`}
            />
            <Row
              label="Frame timestamps"
              value={clocks.hasCaptureTime ? 'captureTime available' : 'callback time only'}
              note={
                clocks.hasCaptureTime
                  ? 'sensor-accurate; pipeline latency excluded'
                  : `includes pipeline latency (callback lag ${clocks.callbackLagMs.toFixed(1)} ms)`
              }
            />
          </>
        )}
        {stats && (
          <>
            <Row label="Mean offset" value={ms(stats.mean)} note="constant latency — correctable" />
            <Row label="Median offset" value={ms(stats.median)} />
            <Row label="Jitter (sd)" value={`±${stats.sd.toFixed(1)} ms`} note="the real limit" />
            <Row label="Range" value={`${ms(stats.min)} to ${ms(stats.max)}`} />
            <Row
              label="Inside ±33 ms"
              value={`${((within33 / deltas.length) * 100).toFixed(0)}%`}
              note="after subtracting the mean — this is the perfect window"
            />
            <Row
              label="Inside ±80 ms"
              value={`${((within80 / deltas.length) * 100).toFixed(0)}%`}
              note="the good window"
            />
          </>
        )}
      </div>

      {phase === 'done' && stats && (
        <p className="cal__verdict">
          {stats.sd <= 25
            ? 'Tight enough to grade. Subtract the mean and the existing windows work as they are.'
            : stats.sd <= 60
              ? 'Usable, but not at ±33 ms. Grading would need wider windows, or fewer grades.'
              : 'Too loose to grade. This can tell you whether someone is moving on the beat, not how well.'}
        </p>
      )}
    </div>
  );
}
