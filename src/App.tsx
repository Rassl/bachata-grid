import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { guess } from 'web-audio-beat-detector';
import { DropZone } from './components/DropZone';
import { Waveform, type WaveformHandle } from './components/Waveform';
import {
  AudioError,
  checkFileType,
  decodeFile,
  fetchAudio,
  FILE_ACCEPT,
  firstChannel,
  formatBytes,
  getAudioContext,
  isLargeFile,
  primeAudio,
} from './lib/audio';
import { DEMO } from './lib/demo';
import { SIMPLE } from './lib/mode';
import { NARROW_QUERY, TOUCH_QUERY, useMediaQuery } from './lib/useMediaQuery';
import {
  buildGrid,
  EMPTY_GRID,
  MIN_REGION_SECONDS,
  normalizeRegions,
  regionAt,
  type Region,
} from './lib/grid';
import { PhraseWheel } from './components/PhraseWheel';
import { StartGate } from './components/StartGate';
import { PracticePanel } from './components/PracticePanel';
import { Player } from './lib/player';
import { GRADE_COLOR, gradeFor, periodAt, summarize, WINDOW, type Judgement } from './lib/practice';
import {
  beatIndexAt,
  BPM_MAX,
  BPM_MIN,
  firstBeatAtOrAfter,
  formatTime,
  formatTimePrecise,
  nearestBeatIndex,
  normalizeOctave,
} from './lib/tempo';

type Phase = 'idle' | 'decoding' | 'detecting' | 'ready';
type ClickMode = 'seek' | 'anchor';

interface Track {
  name: string;
  size: number;
  buffer: AudioBuffer;
  channel: Float32Array;
}

const ZOOM_LEVELS = [1, 2, 4, 8, 16, 32];

/**
 * Playback speeds on the tuning screen. Half speed doubles the width of every
 * beat in real time, which is what makes a 1 placeable by ear; below that the
 * pulse falls apart and you lose the thing you were listening for.
 */
const RATES = [1, 0.75, 0.5];
const NO_JUDGEMENTS: Judgement[] = [];

/**
 * A new tap this close to an existing anchor replaces it instead of adding
 * one. Correcting a mistap is common; a genuine phrase change less than an
 * 8-count after the previous one is not.
 */
const ANCHOR_REPLACE_BEATS = 8;

const BUSY_LABEL: Record<Phase, string> = {
  idle: '',
  decoding: 'Decoding audio',
  detecting: 'Detecting tempo',
  ready: '',
};

/**
 * Pixels a beat needs before the 8-count strip is worth drawing. Just above the
 * canvas's own 12px cutoff for digits — going higher makes the powers-of-two
 * zoom overshoot to a needlessly deep level.
 */
const READABLE_PX_PER_BEAT = 13;

/**
 * A whole track across a phone screen puts beats a few pixels apart, which
 * makes the count strip unreadable. On narrow screens open at a zoom level that
 * keeps the digits legible instead; wide screens still start on the whole track.
 */
function initialPages(duration: number, bpm: number, narrow: boolean, width: number): number {
  if (!narrow || !(duration > 0) || !(bpm > 0)) return 1;
  const maxPageSeconds = (width * 60) / (READABLE_PX_PER_BEAT * bpm);
  if (!(maxPageSeconds > 0)) return 1;
  return ZOOM_LEVELS.find((level) => duration / level <= maxPageSeconds) ?? ZOOM_LEVELS[ZOOM_LEVELS.length - 1];
}

function octaveNote(shift: number): string {
  if (shift === 0) return 'no octave correction';
  if (shift === -1) return 'halved';
  if (shift === 1) return 'doubled';
  if (shift < 0) return `divided by ${2 ** -shift}`;
  return `multiplied by ${2 ** shift}`;
}

export default function App() {
  const [phase, setPhase] = useState<Phase>('idle');
  const [error, setError] = useState<string | null>(null);
  const [notices, setNotices] = useState<string[]>([]);
  const [track, setTrack] = useState<Track | null>(null);

  const [regions, setRegions] = useState<Region[]>([]);
  const [anchorTimes, setAnchorTimes] = useState<number[]>([]);
  const [redetecting, setRedetecting] = useState(false);

  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState(0);
  const [clickOn, setClickOn] = useState(false);
  const [clickMode, setClickMode] = useState<ClickMode>('seek');
  const [pages, setPages] = useState(1);
  const [rate, setRate] = useState(1);

  const [practice, setPractice] = useState(false);
  const [judgements, setJudgements] = useState<Judgement[]>([]);

  /** Corrections live on their own screen; playing is the default one. */
  const [tuning, setTuning] = useState(false);

  const touch = useMediaQuery(TOUCH_QUERY);
  const narrow = useMediaQuery(NARROW_QUERY);

  const playerRef = useRef<Player | null>(null);
  const waveRef = useRef<WaveformHandle>(null);
  const replaceInputRef = useRef<HTMLInputElement>(null);
  /** Target beats already scored, so one beat cannot be tapped twice. */
  const matchedRef = useRef<Set<number>>(new Set());
  /** First target whose window has not closed yet. */
  const nextTargetRef = useRef(0);

  const duration = track?.buffer.duration ?? 0;

  const grid = useMemo(
    () => (track ? buildGrid(regions, duration, anchorTimes) : EMPTY_GRID),
    [track, regions, duration, anchorTimes],
  );

  const getPlayer = useCallback((): Player => {
    if (!playerRef.current) playerRef.current = new Player(getAudioContext());
    return playerRef.current;
  }, []);

  const getPosition = useCallback(() => playerRef.current?.position ?? 0, []);

  // --- loading -----------------------------------------------------------

  /** Clear whatever is loaded, so a new track starts from nothing. */
  const clearForLoad = useCallback(() => {
    playerRef.current?.stop();
    setTrack(null);
    setRegions([]);
    setAnchorTimes([]);
    setPlaying(false);
    setPosition(0);
    setPages(1);
    setPhase('decoding');
  }, []);

  /** Hand a decoded buffer and the grid that goes with it to the player and the view. */
  const installTrack = useCallback(
    (name: string, size: number, buffer: AudioBuffer, nextRegions: Region[], anchors: number[]) => {
      const player = getPlayer();
      player.load(buffer);
      player.clickEnabled = clickOn;

      setTrack({ name, size, buffer, channel: firstChannel(buffer) });
      setRegions(nextRegions);
      setAnchorTimes(anchors);
      setPages(initialPages(buffer.duration, nextRegions[0]?.bpm ?? 0, narrow, window.innerWidth));
      setPhase('ready');
    },
    [getPlayer, clickOn, narrow],
  );

  const handleFile = useCallback(
    async (file: File) => {
      setError(null);
      setNotices([]);

      try {
        checkFileType(file);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'This file type is not supported.');
        return;
      }

      // Still inside the gesture that picked the file — iOS needs that.
      primeAudio();

      if (isLargeFile(file)) {
        setNotices([
          `${file.name} is ${formatBytes(file.size)}. Files over 50 MB decode slowly and hold a lot of memory — ` +
            'this may take a while, or run out of memory on a small machine.',
        ]);
      }

      clearForLoad();

      try {
        const buffer = await decodeFile(file);

        setPhase('detecting');
        let detected: { bpm: number; offset: number };
        try {
          detected = await guess(buffer);
        } catch {
          throw new AudioError(
            'No steady tempo found in this track. The detector needs a clear, sustained pulse — ' +
              'try a longer excerpt or a track with a stronger beat.',
          );
        }

        if (!detected || !Number.isFinite(detected.bpm) || detected.bpm <= 0) {
          throw new AudioError(
            'The tempo detector returned no usable BPM for this track. Try a different file or a longer excerpt.',
          );
        }

        const offset = Number.isFinite(detected.offset) ? Math.max(0, detected.offset) : 0;
        const fix = normalizeOctave(detected.bpm);
        const region: Region = {
          startTime: 0,
          bpm: fix.bpm,
          rawBpm: detected.bpm,
          octaveShift: fix.shift,
          inRange: fix.inRange,
          offset,
        };

        if (buildGrid([region], buffer.duration, []).beatTimes.length === 0) {
          throw new AudioError(
            'The detected beat lands past the end of this track, so there is no grid to draw. Try a longer file.',
          );
        }

        if (!fix.inRange) {
          setNotices((current) => [
            ...current,
            `No halving or doubling of the detected ${detected.bpm.toFixed(1)} BPM lands in the ${BPM_MIN}–${BPM_MAX} bachata range ` +
              `— the range is narrower than an octave, so some tempos have no fit. Showing the closest at ` +
              `${fix.bpm.toFixed(1)} BPM; check the grid against the track before trusting it.`,
          ]);
        }

        installTrack(file.name, file.size, buffer, [region], []);
      } catch (err) {
        setPhase('idle');
        setError(
          err instanceof AudioError
            ? err.message
            : 'Something went wrong while loading this track. Try a different file.',
        );
      }
    },
    [clearForLoad, installTrack],
  );

  /**
   * The bundled track. Its tempo and its 1 are stored rather than detected, so
   * this never calls guess() — it opens on a finished grid.
   */
  const loadDemo = useCallback(async (): Promise<boolean> => {
    if (!DEMO) return false;
    setError(null);
    setNotices([]);

    // Still inside the click that asked for it — iOS needs that.
    primeAudio();
    clearForLoad();

    try {
      const { buffer, size } = await fetchAudio(DEMO.url);
      installTrack(DEMO.name, size, buffer, normalizeRegions(DEMO.regions), DEMO.anchors);
      return true;
    } catch (err) {
      setPhase('idle');
      setError(
        err instanceof AudioError ? err.message : 'The demo track could not be loaded. Try your own file instead.',
      );
      return false;
    }
  }, [clearForLoad, installTrack]);

  /**
   * The trimmed view's one button: load the clip, start it, and start scoring.
   * The player is driven directly rather than through togglePlay, because the
   * track state it reads has not landed yet in this tick.
   */
  const startTry = useCallback(async () => {
    if (!(await loadDemo())) return;
    setPractice(true);
    const player = playerRef.current;
    if (!player) return;
    await player.play();
    setPlaying(true);
  }, [loadDemo]);

  // Dropping a file outside the drop zone would otherwise make the browser
  // navigate to it and lose the session.
  useEffect(() => {
    const allowDrop = (event: DragEvent) => event.preventDefault();
    const onDrop = (event: DragEvent) => {
      event.preventDefault();
      const file = event.dataTransfer?.files?.[0];
      if (file) void handleFile(file);
    };
    window.addEventListener('dragover', allowDrop);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragover', allowDrop);
      window.removeEventListener('drop', onDrop);
    };
  }, [handleFile]);

  // --- keep the player in sync with the grid -----------------------------

  useEffect(() => {
    playerRef.current?.setGrid(grid.beatTimes, grid.counts);
  }, [grid]);

  useEffect(() => {
    if (playerRef.current) playerRef.current.clickEnabled = clickOn;
  }, [clickOn]);

  useEffect(() => {
    if (playerRef.current) playerRef.current.playbackRate = rate;
  }, [rate]);

  useEffect(() => {
    const player = playerRef.current;
    if (!player) return;
    player.onEnded = () => {
      setPlaying(false);
      setPosition(player.duration);
    };
    return () => {
      player.onEnded = null;
    };
  }, [track]);

  useEffect(() => () => playerRef.current?.dispose(), []);

  // --- transport ---------------------------------------------------------

  const togglePlay = useCallback(() => {
    const player = playerRef.current;
    if (!player || !track) return;
    if (player.playing) {
      player.pause();
      setPlaying(false);
      setPosition(player.position);
    } else {
      void player.play().then(() => setPlaying(true));
    }
  }, [track]);

  // --- practice ----------------------------------------------------------

  const resetPractice = useCallback(() => {
    setJudgements([]);
    matchedRef.current = new Set();
    nextTargetRef.current = firstBeatAtOrAfter(grid.beatTimes, playerRef.current?.position ?? 0);
  }, [grid.beatTimes]);

  const registerTap = useCallback(() => {
    const player = playerRef.current;
    if (!player || !player.playing || grid.beatTimes.length === 0) return;

    // Judge against what the listener heard, not what the clock has reached.
    const tapTime = player.audiblePosition;
    const beatIndex = nearestBeatIndex(grid.beatTimes, tapTime);
    if (beatIndex < 0) return;

    const delta = tapTime - grid.beatTimes[beatIndex];
    const period = periodAt(grid.beatTimes, beatIndex);

    let grade = gradeFor(Math.abs(delta), period);
    // A beat already scored cannot be scored again, so a double tap is a miss.
    if (grade !== 'miss' && matchedRef.current.has(beatIndex)) grade = 'miss';

    if (grade === 'miss') {
      setJudgements((current) => [...current, { beatIndex: -1, tapTime, delta, grade: 'miss' }]);
      return;
    }

    matchedRef.current.add(beatIndex);
    setJudgements((current) => [...current, { beatIndex, tapTime, delta, grade }]);
  }, [grid.beatTimes]);

  const seekTo = useCallback(
    (time: number) => {
      const player = playerRef.current;
      if (!player) return;
      player.seek(time);
      setPosition(player.position);
      // Jumping around would re-score beats already counted, so the run restarts.
      if (practice) resetPractice();
    },
    [practice, resetPractice],
  );

  // Starting a run, switching exercise, or changing the grid invalidates the score.
  useEffect(() => {
    if (practice) resetPractice();
  }, [practice, resetPractice]);

  // --- anchors -----------------------------------------------------------

  const anchorAt = useCallback(
    (time: number) => {
      const index = nearestBeatIndex(grid.beatTimes, time);
      if (index < 0) return;
      const beatTime = grid.beatTimes[index];

      setAnchorTimes((current) => {
        // Replace a nearby anchor rather than stacking a second one next to it.
        const nearby = current.findIndex((existing) => {
          const existingIndex = nearestBeatIndex(grid.beatTimes, existing);
          return Math.abs(existingIndex - index) < ANCHOR_REPLACE_BEATS;
        });
        const next = nearby === -1 ? [...current, beatTime] : current.map((v, i) => (i === nearby ? beatTime : v));
        return next.sort((a, b) => a - b);
      });
    },
    [grid.beatTimes],
  );

  const tapOne = useCallback(() => {
    const player = playerRef.current;
    if (!player || !track) return;
    anchorAt(player.position);
  }, [anchorAt, track]);

  const removeAnchor = useCallback((time: number) => {
    setAnchorTimes((current) => current.filter((v) => v !== time));
  }, []);

  // --- tempo regions -----------------------------------------------------

  const nextRegionStart = useMemo(() => {
    const next = regions.find((r) => r.startTime > position + 0.001);
    return next ? next.startTime : duration;
  }, [regions, position, duration]);

  const redetectWindow = nextRegionStart - position;
  const canRedetect = track !== null && !redetecting && redetectWindow >= MIN_REGION_SECONDS;

  const redetectFromHere = useCallback(async () => {
    if (!track) return;
    const start = position;
    const end = nextRegionStart;

    if (end - start < MIN_REGION_SECONDS) {
      setError(
        `Re-detecting needs at least ${MIN_REGION_SECONDS} seconds to analyse, and there are only ` +
          `${(end - start).toFixed(1)} left before the next region or the end of the track.`,
      );
      return;
    }

    setError(null);
    setRedetecting(true);
    try {
      const detected = await guess(track.buffer, start, end - start);
      if (!detected || !Number.isFinite(detected.bpm) || detected.bpm <= 0) {
        throw new AudioError('No usable tempo in that stretch.');
      }

      const fix = normalizeOctave(detected.bpm);
      // The detector reports its offset relative to the window it analysed.
      const offset = start + (Number.isFinite(detected.offset) ? Math.max(0, detected.offset) : 0);

      setRegions((current) =>
        normalizeRegions([
          ...current.filter((r) => Math.abs(r.startTime - start) > 0.001),
          {
            startTime: start,
            bpm: fix.bpm,
            rawBpm: detected.bpm,
            octaveShift: fix.shift,
            inRange: fix.inRange,
            offset,
          },
        ]),
      );
    } catch (err) {
      setError(
        err instanceof AudioError
          ? err.message
          : `No steady tempo found between ${formatTime(start)} and ${formatTime(end)}. ` +
            'Try starting somewhere with a clearer pulse, or covering a longer stretch.',
      );
    } finally {
      setRedetecting(false);
    }
  }, [track, position, nextRegionStart]);

  const removeRegion = useCallback((startTime: number) => {
    setRegions((current) => normalizeRegions(current.filter((r) => r.startTime !== startTime)));
  }, []);

  // --- animation frame ---------------------------------------------------

  const lastTenth = useRef(-1);
  const lastBeat = useRef(-2);

  useEffect(() => {
    if (!playing || !track) return;
    const player = playerRef.current;
    if (!player) return;

    const beatTimes = grid.beatTimes;
    let raf = 0;

    const tick = () => {
      waveRef.current?.draw();
      const pos = player.position;
      const tenth = Math.floor(pos * 10);
      const beat = beatIndexAt(beatTimes, pos);
      if (tenth !== lastTenth.current || beat !== lastBeat.current) {
        lastTenth.current = tenth;
        lastBeat.current = beat;
        setPosition(pos);
      }

      // Close the window on any target the playhead has gone past. A target
      // still unmatched by then was never tapped.
      if (practice) {
        const audible = player.audiblePosition;
        let pointer = nextTargetRef.current;
        const missed: Judgement[] = [];
        while (pointer < beatTimes.length) {
          const window = periodAt(beatTimes, pointer) * WINDOW.off;
          if (audible <= beatTimes[pointer] + window) break;
          if (!matchedRef.current.has(pointer)) {
            missed.push({ beatIndex: pointer, tapTime: beatTimes[pointer], delta: null, grade: 'miss' });
          }
          pointer++;
        }
        if (pointer !== nextTargetRef.current) {
          nextTargetRef.current = pointer;
          if (missed.length > 0) setJudgements((current) => [...current, ...missed]);
        }
      }

      raf = requestAnimationFrame(tick);
    };

    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, track, grid, practice]);

  // --- keyboard ----------------------------------------------------------

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || event.repeat) return;
      const tag = (event.target as HTMLElement | null)?.tagName ?? '';
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(tag)) return;

      if (event.code === 'Space') {
        // While practising, space is the tap key wherever focus happens to be —
        // otherwise the play button would swallow it mid-run.
        if (practice) {
          event.preventDefault();
          registerTap();
          return;
        }
        // Let a focused button keep its native space-to-activate behaviour.
        if (tag === 'BUTTON') return;
        event.preventDefault();
        togglePlay();
      } else if (event.key === 'Escape' && practice) {
        event.preventDefault();
        setPractice(false);
      } else if (event.key === 't' || event.key === 'T') {
        event.preventDefault();
        tapOne();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [togglePlay, tapOne, practice, registerTap]);

  // --- derived readouts --------------------------------------------------

  const currentBeat = beatIndexAt(grid.beatTimes, position);
  const currentCount = currentBeat >= 0 ? grid.counts[currentBeat] : null;
  const currentRegion = regionAt(regions, position);
  const anchored = grid.anchorIndices.length > 0;

  const stats = useMemo(() => summarize(judgements), [judgements]);
  const lastJudgement = judgements.length > 0 ? judgements[judgements.length - 1] : null;
  const lastGrade = lastJudgement ? lastJudgement.grade : null;
  /**
   * Only a real tap flashes the screen. A beat the playhead passes untapped is
   * also a miss, and someone who stops tapping would otherwise get a red strobe
   * twice a second.
   */
  const flash = practice && lastJudgement && lastJudgement.delta !== null ? lastJudgement : null;

  const pageDuration = duration / Math.max(1, pages);
  const currentPage = Math.min(pages - 1, Math.max(0, Math.floor(position / pageDuration)));
  const busy = phase === 'decoding' || phase === 'detecting';

  return (
    <div className={`app${practice && narrow ? ' app--tapping' : ''}`}>
      {/* Keyed on the tap count so the animation restarts even when the same
          grade comes up twice in a row. */}
      {flash && (
        <div
          key={judgements.length}
          className="flash"
          style={{ color: GRADE_COLOR[flash.grade] }}
          aria-hidden="true"
        />
      )}

      <header className="masthead">
        <h1 className="masthead__mark">
          bachata<span>grid</span>
        </h1>
        {tuning && <span className="masthead__where">Tuning the grid</span>}
        {track && !SIMPLE ? (
          <button
            type="button"
            className="masthead__switch"
            onClick={() => {
              // Space is the tap key while practising; the tuning screen needs
              // it back for play/pause.
              setPractice(false);
              // Slow playback belongs to tuning. Carrying it back to the play
              // screen would leave the track quietly wrong.
              setRate(1);
              setTuning((current) => !current);
            }}
          >
            {tuning ? 'Done' : 'Tune'}
          </button>
        ) : (
          !track && <p className="masthead__note">Nothing is uploaded. Everything runs in this tab.</p>
        )}
      </header>

      {error && (
        <p className="alert alert--error" role="alert">
          {error}
        </p>
      )}
      {notices.map((message) => (
        <p className="alert alert--notice" role="status" key={message}>
          {message}
        </p>
      ))}

      {!track ? (
        SIMPLE && DEMO ? (
          <StartGate busy={busy} busyLabel={BUSY_LABEL[phase]} onStart={() => void startTry()} />
        ) : (
          <DropZone
            onFile={handleFile}
            onDemo={DEMO ? loadDemo : null}
            demoCredit={DEMO?.credit ?? null}
            busy={busy}
            busyLabel={BUSY_LABEL[phase]}
          />
        )
      ) : (
        <main className={`view${tuning ? ' view--tune' : ' view--play'}`}>
          {!tuning && (
            <PhraseWheel
              count={currentCount}
              anchored={anchored}
              bpm={currentRegion ? currentRegion.bpm : null}
              stats={practice ? stats : null}
              lastGrade={lastGrade}
              onSetOne={tapOne}
            />
          )}

          <Waveform
            ref={waveRef}
            channel={track.channel}
            sampleRate={track.buffer.sampleRate}
            duration={duration}
            grid={grid}
            regions={regions}
            judgements={practice ? judgements : NO_JUDGEMENTS}
            pages={pages}
            clickMode={clickMode}
            getPosition={getPosition}
            onSeek={seekTo}
            onAnchor={anchorAt}
          />

          {!tuning && practice && (
            <PracticePanel
              stats={stats}
              playing={playing}
              clickOn={clickOn}
              onTap={registerTap}
              onReset={resetPractice}
            />
          )}

          <section className="bar">
            <button
              type="button"
              className="play"
              aria-label={playing ? 'Pause' : 'Play'}
              onClick={togglePlay}
            >
              <span className={`play__glyph play__glyph--${playing ? 'pause' : 'play'}`} />
            </button>

            <span className="clock">
              {formatTimePrecise(position)}
              <em>{formatTime(duration)}</em>
            </span>

            {tuning ? (
              <>
                <div className="segmented segmented--rate" role="group" aria-label="Playback speed">
                  {RATES.map((option) => (
                    <button
                      key={option}
                      type="button"
                      className={rate === option ? 'is-active' : ''}
                      onClick={() => setRate(option)}
                    >
                      {option === 1 ? 'Full speed' : `${option}×`}
                    </button>
                  ))}
                </div>

                <button type="button" className="button" onClick={tapOne}>
                  Set the 1 here
                  <kbd>T</kbd>
                </button>
              </>
            ) : (
              <button
                type="button"
                className={`button${practice ? ' button--on' : ''}`}
                onClick={() => setPractice((current) => !current)}
              >
                {practice ? 'Stop practice' : 'Practice'}
              </button>
            )}
          </section>

          {tuning && (
            <section className="tune" id="tune">
              <div className="tune__row">
                <span className="tune__label">The 1</span>
                {anchorTimes.length === 0 ? (
                  <span className="tune__note">Nothing set — the count runs from the first detected beat</span>
                ) : (
                  <>
                    {anchorTimes.map((time) => (
                      <span className="chip chip--anchor" key={time}>
                        <span className="chip__time">{formatTimePrecise(time)}</span>
                        <button
                          type="button"
                          aria-label={`Remove the anchor at ${formatTimePrecise(time)}`}
                          onClick={() => removeAnchor(time)}
                        >
                          ×
                        </button>
                      </span>
                    ))}
                    <button type="button" className="button button--small" onClick={() => setAnchorTimes([])}>
                      Clear all
                    </button>
                  </>
                )}
              </div>

              <div className="tune__row">
                <span className="tune__label">Tempo</span>
                {regions.map((region, index) => (
                  <span className="chip chip--region" key={region.startTime}>
                    <span className="chip__time">{formatTime(region.startTime)}</span>
                    <span className="chip__value">{region.bpm.toFixed(1)}</span>
                    {index > 0 && (
                      <button
                        type="button"
                        aria-label={`Remove the tempo region at ${formatTime(region.startTime)}`}
                        onClick={() => removeRegion(region.startTime)}
                      >
                        ×
                      </button>
                    )}
                  </span>
                ))}
                <button
                  type="button"
                  className="button button--small"
                  disabled={!canRedetect}
                  onClick={() => void redetectFromHere()}
                  title={
                    canRedetect
                      ? `Analyse ${formatTime(position)} to ${formatTime(nextRegionStart)} on its own`
                      : `Needs at least ${MIN_REGION_SECONDS}s of track after the playhead`
                  }
                >
                  {redetecting ? 'Detecting…' : 'Re-detect from here'}
                </button>
                {currentRegion && (
                  <span className="tune__note">
                    detected {currentRegion.rawBpm.toFixed(1)} · {octaveNote(currentRegion.octaveShift)}
                  </span>
                )}
              </div>

              <div className="tune__row">
                <span className="tune__label">View</span>
                <div className="zoom">
                  <label htmlFor="zoom">Zoom</label>
                  <select id="zoom" value={pages} onChange={(e) => setPages(Number(e.target.value))}>
                    {ZOOM_LEVELS.map((level) => (
                      <option key={level} value={level}>
                        {level === 1
                          ? `Whole track · ${formatTime(duration)}`
                          : `${level} pages · ${formatTime(duration / level)} each`}
                      </option>
                    ))}
                  </select>
                  {pages > 1 && (
                    <span className="zoom__pager">
                      <button
                        type="button"
                        aria-label="Previous page"
                        disabled={currentPage === 0}
                        onClick={() => seekTo((currentPage - 1) * pageDuration + 1e-4)}
                      >
                        ‹
                      </button>
                      <span className="zoom__count">
                        {currentPage + 1}/{pages}
                      </span>
                      <button
                        type="button"
                        aria-label="Next page"
                        disabled={currentPage >= pages - 1}
                        onClick={() => seekTo((currentPage + 1) * pageDuration + 1e-4)}
                      >
                        ›
                      </button>
                    </span>
                  )}
                </div>

                <div className="segmented" role="group" aria-label="What a click on the waveform does">
                  <button
                    type="button"
                    className={clickMode === 'seek' ? 'is-active' : ''}
                    onClick={() => setClickMode('seek')}
                  >
                    Click seeks
                  </button>
                  <button
                    type="button"
                    className={clickMode === 'anchor' ? 'is-active' : ''}
                    onClick={() => setClickMode('anchor')}
                  >
                    Click sets the 1
                  </button>
                </div>

                <label className="toggle">
                  <input type="checkbox" checked={clickOn} onChange={(e) => setClickOn(e.target.checked)} />
                  <span>Click the 1</span>
                </label>
              </div>

              <div className="tune__row">
                <span className="tune__label">Track</span>
                <span className="tune__note tune__note--name" title={track.name}>
                  {track.name}
                </span>
                <span className="tune__note">
                  {formatTime(duration)} · {formatBytes(track.size)} ·{' '}
                  {track.buffer.sampleRate.toLocaleString()} Hz
                </span>
                <button
                  type="button"
                  className="replace"
                  disabled={busy}
                  onClick={() => replaceInputRef.current?.click()}
                >
                  {busy ? BUSY_LABEL[phase] : 'Load another track'}
                </button>
                <input
                  ref={replaceInputRef}
                  type="file"
                  accept={FILE_ACCEPT}
                  className="visually-hidden"
                  tabIndex={-1}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void handleFile(file);
                    e.target.value = '';
                  }}
                />
              </div>

              <p className="hint">
                Each 1 governs the count from its beat until the next one, so a pickup or a phrase reset needs one
                more press at the point it happens. Pressing within {ANCHOR_REPLACE_BEATS} beats of an existing one
                moves that one instead of adding another.{' '}
                {touch
                  ? 'Use the toggle above to switch what a tap on the waveform does.'
                  : 'Shift-click the waveform to do the opposite of the active click mode.'}
              </p>
            </section>
          )}
        </main>
      )}
    </div>
  );
}
