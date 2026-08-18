/**
 * The trimmed view's first screen: one button, and the one thing worth saying
 * before someone presses it.
 *
 * The button is a ring because the next thing they will see is a ring — the
 * phrase wheel grows out of the shape they just pressed.
 */

interface StartGateProps {
  busy: boolean;
  busyLabel: string;
  onStart: () => void;
}

export function StartGate({ busy, busyLabel, onStart }: StartGateProps) {
  return (
    <section className="gate">
      <button type="button" className="gate__start" disabled={busy} onClick={onStart}>
        <span className="gate__pulse" aria-hidden="true" />
        <span className="gate__word">{busy ? '…' : 'Start'}</span>
      </button>

      <p className="gate__hint">
        <svg viewBox="0 0 24 24" className="gate__icon" aria-hidden="true">
          <path
            d="M4 14v-2a8 8 0 0 1 16 0v2"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
          />
          <rect x="2.5" y="13.5" width="4" height="7" rx="2" fill="currentColor" />
          <rect x="17.5" y="13.5" width="4" height="7" rx="2" fill="currentColor" />
        </svg>
        Sound on — headphones help
      </p>

      <p className="gate__status" role="status">
        {busy ? busyLabel : ''}
      </p>
    </section>
  );
}
