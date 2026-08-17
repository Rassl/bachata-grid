/**
 * File intake and decoding. Everything stays in the tab — the file is read as
 * an ArrayBuffer and handed straight to the AudioContext.
 */

export const ACCEPTED_EXTENSIONS = ['mp3', 'wav', 'm4a', 'flac'] as const;
export const LARGE_FILE_BYTES = 50 * 1024 * 1024;

/**
 * `audio/*` comes first so iOS and Android file pickers do not grey out files
 * they cannot match by extension. Anything unsupported that slips through is
 * caught by checkFileType with a readable message.
 */
export const FILE_ACCEPT = ['audio/*', ...ACCEPTED_EXTENSIONS.map((e) => `.${e}`)].join(',');

/** Thrown for conditions the UI should explain inline rather than log. */
export class AudioError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AudioError';
  }
}

let context: AudioContext | null = null;

export function getAudioContext(): AudioContext {
  if (context === null) {
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) {
      throw new AudioError('This browser has no Web Audio support. Try a recent Chrome, Firefox, or Safari.');
    }
    context = new Ctor();
  }
  return context;
}

/**
 * Create and resume the context while still inside the user gesture that
 * picked the file. iOS only unlocks audio from a synchronous gesture handler,
 * and everything after the first `await` no longer counts as one.
 */
export function primeAudio(): void {
  try {
    const ctx = getAudioContext();
    if (ctx.state === 'suspended') void ctx.resume();
  } catch {
    // A missing AudioContext is reported properly when decoding is attempted.
  }
}

export function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot === -1 ? '' : name.slice(dot + 1).toLowerCase();
}

export function checkFileType(file: File): void {
  const ext = extensionOf(file.name);
  if ((ACCEPTED_EXTENSIONS as readonly string[]).includes(ext)) return;

  const label = ext ? `.${ext} files` : 'Files without an extension';
  throw new AudioError(`${label} aren't supported. Use mp3, wav, m4a, or flac.`);
}

export function isLargeFile(file: File): boolean {
  return file.size > LARGE_FILE_BYTES;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** `describe` names the source in any error, e.g. "this .mp3 file". */
export async function decodeBytes(bytes: ArrayBuffer, describe: string): Promise<AudioBuffer> {
  const ctx = getAudioContext();

  if (bytes.byteLength === 0) {
    throw new AudioError(`${describe} is empty.`);
  }

  let buffer: AudioBuffer;
  try {
    buffer = await ctx.decodeAudioData(bytes);
  } catch {
    throw new AudioError(
      `Decoding ${describe} failed. It may be corrupt, or this browser may not support its codec — ` +
        'Chrome and Safari differ on flac and m4a. Re-export as wav or mp3 and try again.',
    );
  }

  if (buffer.length === 0 || buffer.duration === 0) {
    throw new AudioError(`${describe} decoded to zero samples of audio.`);
  }

  return buffer;
}

export async function decodeFile(file: File): Promise<AudioBuffer> {
  let bytes: ArrayBuffer;
  try {
    bytes = await file.arrayBuffer();
  } catch {
    throw new AudioError('Reading the file failed. It may have moved or been deleted since you dropped it.');
  }

  const ext = extensionOf(file.name);
  return decodeBytes(bytes, ext ? `this .${ext} file` : 'this file');
}

/** The bundled demo, fetched from the same origin rather than picked. */
export async function fetchAudio(url: string): Promise<{ buffer: AudioBuffer; size: number }> {
  let response: Response;
  try {
    response = await fetch(url);
  } catch {
    throw new AudioError('The demo track could not be fetched. Check your connection and reload.');
  }

  if (!response.ok) {
    throw new AudioError(`The demo track is missing from the server (${response.status}).`);
  }

  const bytes = await response.arrayBuffer();
  return { buffer: await decodeBytes(bytes, 'the demo track'), size: bytes.byteLength };
}

/**
 * Channel 0 as a plain Float32Array. Used for both peaks and nothing else —
 * playback reads the AudioBuffer directly.
 */
export function firstChannel(buffer: AudioBuffer): Float32Array {
  return buffer.getChannelData(0);
}
