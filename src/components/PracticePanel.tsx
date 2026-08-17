/**
 * What is left of practice once the wheel holds the score: the totals, and
 * something to tap.
 *
 * The grade, the accuracy, the streak and the average all live in the middle
 * of the dial — you are looking there anyway. Where each individual tap landed
 * is drawn on the waveform, against the beat it was judged against.
 */

import type { Stats } from '../lib/practice';

interface PracticePanelProps {
  stats: Stats;
  playing: boolean;
  clickOn: boolean;
  onTap: () => void;
  onReset: () => void;
}

export function PracticePanel({ stats, playing, clickOn, onTap, onReset }: PracticePanelProps) {
  return (
    <section className="practice">
      <div className="practice__line">
        <span>
          best <b>{stats.bestStreak}</b>
        </span>
        <span>
          perfect{' '}
          <b>
            {stats.perfect}/{stats.total}
          </b>
        </span>
        {clickOn && <span className="practice__easy">the click is on — you are following it, not the music</span>}
        <button type="button" className="practice__reset" onClick={onReset}>
          Reset score
        </button>
      </div>

      {/*
        pointerdown, not click: on touch, click fires only after the browser has
        ruled out a double tap, which would add tens of milliseconds to every
        tap and skew the whole score late.
      */}
      <button
        type="button"
        className="tappad"
        disabled={!playing}
        onPointerDown={(event) => {
          event.preventDefault();
          onTap();
        }}
        onKeyDown={(event) => {
          // Space is handled globally while practising; Enter is the button's own.
          if (event.key === 'Enter') onTap();
        }}
      >
        {playing ? 'Tap the beat' : 'Press play to start tapping'}
        <kbd>space</kbd>
      </button>
    </section>
  );
}
