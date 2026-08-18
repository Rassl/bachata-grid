# bachatagrid

Drop a bachata track, see its beat grid, tap where the "1" is, and watch the
8-count run for the rest of the song.

Everything happens in the browser. There is no server, no storage, and the
audio file never leaves the tab. The two typefaces (Bricolage Grotesque for the
count, Inter Tight for everything else) are installed from npm and bundled, so
there is no font CDN request either.

```bash
npm install
npm run dev            # desktop
npm run dev -- --host  # also serves on your LAN, for testing on a phone
```

## Deploying

`npm run build` writes a `dist/` folder of static files — no server, so any
static host will do. Vercel detects the Vite setup with no config: build
command `npm run build`, output directory `dist`.

```bash
npx vercel          # first deploy, from this directory
npx vercel --prod   # promote to the production URL
```

Connecting the repo on vercel.com instead gets you a deploy per push, which is
the better arrangement once the thing is live.

## The trimmed view

`src/lib/mode.ts` exports one flag, `SIMPLE`, currently on. With it on the app
is a single clip and a single button: **Start** loads the bundled track, plays
it, and drops straight into a practice run. The screen carries no copy beyond
one line asking for headphones — there is nothing to read, only something to
press. The drop zone, the tuning screen,
the tempo controls and the rest are still compiled and still work — they are
just not rendered, because handing a first-time user a dozen controls is how
you get them to put it down.

Set `SIMPLE` to `false` to get the whole app back. Nothing else changes.

## The demo track

`src/lib/demo.ts` holds one bundled track whose grid is stored rather than
detected — its tempo regions and its 1s are literals in that file, so loading
it never calls `guess()` and it opens on a grid that is already right. It is
the answer to a cold start: you can hear a correct grid before tuning one. The
audio is fetched only when the offer is clicked, never on page load.

The bundled one is `public/demo.mp3`: 2:30, one region at 128 BPM, one anchor.

To fit one:

1. Put the audio in `public/` (mp3 keeps the download small).
2. Load it normally in the app and tune it — set the 1, re-detect tempo where
   the band drifts.
3. Copy the values off the tuning screen into `DEMO` in `src/lib/demo.ts` and
   swap it in for the `null`.

`DEMO` is typed as nullable and everything that reads it checks, so with no
track bundled the app is complete and the offer simply does not appear.

Only bundle audio you have the right to redistribute — a public deployment
serves the file to everyone who visits.

## How it works

1. The file is read as an `ArrayBuffer` and decoded with
   `AudioContext.decodeAudioData`.
2. `web-audio-beat-detector`'s `guess()` returns a `{ bpm, offset }` pulse.
3. The bpm is folded into the 100–150 BPM bachata range by halving or doubling.
   Both the raw and corrected values are shown.
4. The detector finds the pulse but not the downbeat, so you supply it: press
   **T** while playing, or click the waveform in "Click sets the 1" mode. The
   time snaps to the nearest beat, and the 8-count re-derives from there.

## The grid model

A song is not always one tempo and one phrase, so the grid is a list of
segments rather than a single formula. Two independent lists describe it.

**Tempo regions** decide where the beats fall. Each owns a tempo and a phase
and runs until the next one starts; one region covering the whole track is the
ordinary case. Park the playhead where the tempo changes and press **Tune → Tempo →
Re-detect from here** — `guess(buffer, offset, duration)` analyses only that
stretch, so a track that speeds up gets a grid that follows it.

**Anchors** decide where the 8-count starts. Each governs the count from its
beat until the next anchor, so a pickup bar or a phrase reset needs one more
tap at the point it happens, and everything before it is left alone. Tapping
within 8 beats of an existing anchor moves that one instead of adding another,
since correcting a mistap is far more common than a phrase change that close.

The two are separate because a phrase shift is not a tempo change. A pickup
moves the count without moving a single beat; a band drifting faster moves the
beats without resetting the count. Anchors are stored as times rather than beat
indices, because adding a region renumbers every beat after it.

## Two screens

**Playing** is the default and holds three things: the phrase wheel, the
waveform, and play. Nothing else is worth reading while you are dancing.

The wheel is eight arcs around a ring, each with its number on the rim, the 1
at the top. A phrase is a loop — beat 8 is followed by beat 1 of the next one,
forever — so it is drawn as one, and "where am I in the phrase" is answered by a
clock face you already know how to read. The whole wheel is faint until a 1 is
set, because until then the count is a guess.

Keeping the count on the rim leaves the middle free to be a readout: the tempo
while you are listening, the score while you are practising.

**Tuning** is the other screen, reached from the top right. It is where the
grid gets corrected: the 1s, the tempo regions, zoom, what a click on the
waveform does, the click track, loading another track. The waveform doubles in
height there, since that is the only time you are reading the grid rather than
following it. Entering it stops a practice run, because the tuning screen needs
`Space` back for play/pause.

It also has **playback speed** — full, 0.75× or half — which only exists on
this screen. A beat is about 470 ms at 128 BPM, and hearing which one is the 1
inside that is the hard part; at half speed you have twice as long to decide,
and `T` lands where you meant it. It is tape speed, so the pitch drops with it,
and it resets to full when you leave, because a slowed track on the playing
screen would just be quietly wrong.

## Only the 1

The app has an opinion about exactly one beat. The 1 is ember on the wheel,
ember on the waveform, and the only beat the click track plays. Every other
beat is drawn the same as its neighbours.

The 5 used to get its own colour and its own click, on the grounds that the
8-count has two mirrored halves. It went: two accents is a legend to learn, and
the question a dancer is actually asking is where the phrase starts.

## Controls

| Action | |
| --- | --- |
| Play / pause | `Space` |
| Mark this beat as the "1" | `T`, or click the waveform in anchor mode |
| Seek | click the waveform in seek mode |
| Invert the active click mode | hold `Shift` while clicking |

`T` works from either screen. **Set the 1 here** sits under the wheel until the
first one exists, then lives on the tuning screen with the other corrections.

Turn on **Click the 1** (Tune → View) to hear the grid. If the click lands with
the music, the grid is right.

## Practice mode

Press **Practice** and tap every beat with **Space** (or the tap pad) to find
out whether you are actually on it.

The score goes in the middle of the dial, where you are looking anyway. The
grade of the last tap is the big one, because it is what changes every beat;
the accuracy, streak and average sit under it and move slowly.

Every tap also throws a vignette in the grade's colour across the screen. It is
a frame rather than a fill on purpose: at 128 BPM this fires twice a second,
and a full-screen flash at that rate is unpleasant at best and not something to
hand a photosensitive person. Beats that pass untapped do not flash at all —
otherwise putting the phone down would strobe it red. Outside it there is only a line of totals and the tap pad. Where each
individual tap landed is drawn on the waveform, next to the beat it was judged
against.

Each tap is judged against the nearest beat, and the windows are a
fraction of a beat rather than fixed milliseconds, so they feel equally strict
at any tempo:

| Grade | Window | At 128 BPM |
| --- | --- | --- |
| Perfect | 7% of a beat | ±33 ms |
| Good | 17% | ±80 ms |
| Off | 34% | ±159 ms |
| Miss | beyond that, or no tap at all | — |

A beat can only be scored once, so a second tap on the same beat is a miss, and
a beat the playhead passes untapped is a miss too — otherwise tapping three
times a song would read as 100%.

Taps are judged against `audiblePosition`, which subtracts the AudioContext's
output latency from the clock. Without it every tap would read as late by the
length of the output buffer. Whatever bias remains shows up as the **avg**
figure in the dial: if it sits steadily off to one side, that is latency or
anticipation and you can correct for it; if it hovers near zero while the
accuracy stays low, you are not hearing the beat yet.

Leaving the click on turns it into easy mode — you end up following the click
rather than the music, which the totals line points out.

## On a phone

The tap pad becomes a fixed bar at the bottom of the screen, so tapping never
requires scrolling, and it fires on `pointerdown` rather than `click` — on
touch, `click` only arrives once the browser has ruled out a double tap, which
would push every tap tens of milliseconds late and skew the whole score.

Two other touch-specific details: the AudioContext is created and resumed
inside the gesture that picks the file, because iOS only unlocks audio from a
synchronous handler and everything after the first `await` no longer counts;
and a track opens at a zoom level that keeps the 8-count legible, since a whole
song across a phone screen puts beats about three pixels apart.

Keyboard shortcuts are hidden on touch devices, and every action they cover has
a button.

## Reading the display

The waveform is drawn per pixel column from the min and max sample in that
column's slice, recomputed only when the view or the canvas size changes.

Over it, two tick weights, both relative to the 1 governing that stretch:

- every beat — short tick
- every 8th beat — full-height ember line, labelled with the phrase number

A 1 you set yourself gets a solid ember triangle on its line. A tempo region
boundary is a dashed violet line labelled with that region's BPM.

Until you set a "1", the count strip is dimmed and the phrase lines are dashed:
the grid is showing you a guess, not an answer.

**Zoom** splits the track into equal pages so the 8-count stays readable on a
long song. The page always follows the playhead, and peaks are only
recalculated when the page changes.

## A note on octave correction

The bachata window (100–150 BPM) spans a factor of 1.5, which is narrower than
an octave, so some tempos have no octave inside it — 99 BPM doubles to 198 and
halves back to 99 forever. Rather than loop, the app picks the octave closest
to the middle of the range and tells you the value is outside it. Check the
grid against the track before trusting it.
