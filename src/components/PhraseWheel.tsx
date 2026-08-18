/**
 * The count you are on, drawn as a ring.
 *
 * A phrase is a loop, not a line: beat 8 is followed by beat 1 of the next
 * phrase, forever. A ring says that; a row of dots says the music runs out at
 * the right-hand edge. The 1 sits at the top, so "where am I in the phrase" is
 * answered by a clock face you already know how to read.
 *
 * The count lives on the rim, which leaves the middle free to be the readout:
 * the tempo while you are listening, the score while you are practising.
 *
 * Only the 1 is coloured. Every other beat is a beat.
 */

import { GRADE_COLOR, GRADE_LABEL, type Grade, type Stats } from '../lib/practice';

const BEATS = [1, 2, 3, 4, 5, 6, 7, 8];

const CENTER = 120;
/** The arcs. */
const RING = 86;
/** The numerals, outside the arcs. */
const RIM = 107;
/** Degrees of the 45° slice the arc actually fills; the rest is the gap. */
const ARC = 33;

/** The average, short enough to fit inside the ring. */
function shortOffset(seconds: number): string {
  const ms = Math.round(seconds * 1000);
  if (ms === 0) return 'dead on';
  return `avg ${ms > 0 ? '+' : ''}${ms}ms`;
}

function pointAt(degrees: number, radius: number): [number, number] {
  const radians = (degrees * Math.PI) / 180;
  return [CENTER + radius * Math.sin(radians), CENTER - radius * Math.cos(radians)];
}

/** One beat's arc, clockwise from the top. */
function arcFor(beat: number): string {
  const middle = (beat - 1) * 45;
  const [x0, y0] = pointAt(middle - ARC / 2, RING);
  const [x1, y1] = pointAt(middle + ARC / 2, RING);
  return `M ${x0.toFixed(2)} ${y0.toFixed(2)} A ${RING} ${RING} 0 0 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
}

interface PhraseWheelProps {
  /** The count under the playhead, or null before the first beat. */
  count: number | null;
  /** False while the count is still a guess from the first detected beat. */
  anchored: boolean;
  bpm: number | null;
  /** Score for the middle of the dial. Null when not practising. */
  stats: Stats | null;
  lastGrade: Grade | null;
  onSetOne: () => void;
}

export function PhraseWheel({ count, anchored, bpm, stats, lastGrade, onSetOne }: PhraseWheelProps) {
  return (
    <section className={`wheel${anchored ? '' : ' wheel--loose'}${count === 1 ? ' wheel--one' : ''}`}>
      <div className="wheel__dial">
        <svg viewBox="0 0 240 240" className="wheel__svg" aria-hidden="true">
          {BEATS.map((beat) => {
            const [x, y] = pointAt((beat - 1) * 45, RIM);
            const on = beat === count;
            return (
              <g key={beat} className={`beat${beat === 1 ? ' beat--one' : ''}${on ? ' is-on' : ''}`}>
                <path className="beat__arc" d={arcFor(beat)} />
                <text className="beat__digit" x={x.toFixed(2)} y={y.toFixed(2)}>
                  {beat}
                </text>
              </g>
            );
          })}
        </svg>

        <div className="readout">
          {stats === null ? (
            <>
              <span className="readout__value">{bpm === null ? '—' : bpm.toFixed(1)}</span>
              <span className="readout__label">bpm</span>
            </>
          ) : (
            <>
              {/* The grade is what changes every beat, so it is the big one.
                  Accuracy moves slowly and can sit underneath it. */}
              <span
                className={`readout__grade${lastGrade ? '' : ' readout__grade--waiting'}`}
                style={lastGrade ? { color: GRADE_COLOR[lastGrade] } : undefined}
                aria-live="polite"
              >
                {lastGrade ? GRADE_LABEL[lastGrade] : 'tap every beat'}
              </span>
              <span className="readout__line">
                {Math.round(stats.accuracy * 100)}% · {stats.streak} streak
              </span>
              {stats.meanOffset !== null && (
                <span className="readout__line">{shortOffset(stats.meanOffset)}</span>
              )}
            </>
          )}
        </div>
      </div>

      {!anchored && (
        <p className="wheel__guess">
          The 1 is a guess
          {/*
            Finding it is the whole point, so while nothing is set the action
            stays on this screen. Once it is set it lives on the tuning screen
            with the rest of the corrections.
          */}
          <button type="button" className="button button--ember button--small" onClick={onSetOne}>
            Set it here
            <kbd>T</kbd>
          </button>
        </p>
      )}
    </section>
  );
}
