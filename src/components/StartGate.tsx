/**
 * The whole of the trimmed view's first screen: a track, and a button that
 * starts it. Pressing it loads the bundled clip, plays it, and drops straight
 * into a practice run.
 */

interface StartGateProps {
  /** Track name, for the one line of context above the button. */
  name: string;
  credit: string | null;
  busy: boolean;
  busyLabel: string;
  onStart: () => void;
}

export function StartGate({ name, credit, busy, busyLabel, onStart }: StartGateProps) {
  return (
    <section className="gate">
      <p className="gate__eyebrow">{name}</p>
      <h2 className="gate__headline">Find the 1</h2>
      <p className="gate__sub">
        Eight counts go round the ring. Tap every beat and see how close you land.
      </p>

      <button type="button" className="gate__start" disabled={busy} onClick={onStart}>
        {busy ? busyLabel : 'Start'}
      </button>

      {credit && <p className="gate__credit">{credit}</p>}
    </section>
  );
}
