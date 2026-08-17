import { useRef, useState, type DragEvent } from 'react';
import { FILE_ACCEPT } from '../lib/audio';
import { TOUCH_QUERY, useMediaQuery } from '../lib/useMediaQuery';

interface DropZoneProps {
  onFile: (file: File) => void;
  /** Null when no demo track is bundled, which hides the offer entirely. */
  onDemo: (() => void) | null;
  demoCredit: string | null;
  busy: boolean;
  busyLabel: string;
}

export function DropZone({ onFile, onDemo, demoCredit, busy, busyLabel }: DropZoneProps) {
  const touch = useMediaQuery(TOUCH_QUERY);
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    // App also listens on window to stop the browser navigating to dropped
    // files; this one wins so the file is not handled twice.
    event.stopPropagation();
    setDragging(false);
    const file = event.dataTransfer.files?.[0];
    if (file) onFile(file);
  };

  return (
    <div
      className={`dropzone${dragging ? ' dropzone--over' : ''}${busy ? ' dropzone--busy' : ''}`}
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      // Moving between children fires dragleave; only clear on a real exit.
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={handleDrop}
    >
      <input
        ref={inputRef}
        type="file"
        accept={FILE_ACCEPT}
        className="dropzone__input"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) onFile(file);
          e.target.value = '';
        }}
      />

      {busy ? (
        <p className="dropzone__status" role="status">
          <span className="dropzone__spinner" aria-hidden="true" />
          {busyLabel}
        </p>
      ) : (
        <>
          <p className="dropzone__headline">{touch ? 'Pick a bachata track' : 'Drop a bachata track'}</p>
          <p className="dropzone__sub">mp3, wav, m4a or flac — it never leaves this tab</p>
          <button type="button" className="button button--ember" onClick={() => inputRef.current?.click()}>
            {touch ? 'Choose a track' : 'Choose a file'}
          </button>

          {/* The demo opens on a grid that is already right, so the app can be
              understood before you have tuned anything. */}
          {onDemo && (
            <p className="dropzone__demo">
              <button type="button" className="dropzone__demo-button" onClick={onDemo}>
                or hear the demo track
              </button>
              {demoCredit && <span className="dropzone__credit">{demoCredit}</span>}
            </p>
          )}
        </>
      )}
    </div>
  );
}
