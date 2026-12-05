# Tempo Meter (`/tempo-meter`, 2026-12-05)

Jack asked for a tool "like Live BPM": it listens while you play any instrument (drums, bass,
piano, sax...) and keeps telling you the tempo, with takes you can record like the Tuner's and the
Time Test's. Named **Tempo Meter**, not Live BPM, since that's another app's name (Jack can rename
it). Category Time & rhythm, icon a pulse line (`TempoMeterIcon`).

## How it hears the tempo (`packages/core/liveTempo.ts`)

Pure TypeScript (no DOM), fed raw mono samples in order, any block size. Written by a sub-agent
and tested only on synthetic signals (scratchpad `livetempo-test.mjs`, 24 checks: kicks, grooves,
legato and repeated-note bass, accented and even eighths, swing, sax with vibrato and reverb,
pedalled piano, tempo changes, ±15 ms jitter, hiss, hum, silence).
- `OnsetDetector`: spectral flux (its own FFT, ~21 ms windows every ~5 ms, compared with two frames
  back and with neighbouring bins so vibrato doesn't count), a per-bin noise floor, an adaptive
  threshold (median + max of floor / share of recent peaks / MAD), a 70 ms minimum gap, an RMS
  gate. Soft attacks are reported ~25 ms late, which doesn't matter for tempo.
- `TempoTracker`: a histogram of the gaps between every pair of onsets in the last 8 s (newer and
  louder weigh more), the pulse as the shortest strong peak that divides the tallest, a
  least-squares grid fit, then grouping pulses in 2s or 3s by accent to find the beat inside
  `minBpm`–`maxBpm` (leaning to `preferredBpm`). The shown value only moves on new onsets, is
  smoothed, and a new tempo must hold for `jumpHoldSec` before it jumps. Null with too few notes or
  after silence.
- **Weak spot:** evenly played eighths at 80 can't be told from quarters at 160. The Tempo range
  option and the ½ / ×2 buttons beside the number cover it (the buttons scale what's shown, not the
  detector, and go back to 1 on each start and each take).

## The page (`components/TempoMeter.tsx`, `components/tempometer/`)

- Listening is a module (`lib/tempoMeterEngine.ts`, like the Tuner's engine) so it carries on across
  tabs and pages. Samples come through `lib/padInput.ts` (the Time Test's AudioWorklet input; the
  desktop app swaps in its native one). Readings ten a second, kept for ten minutes, for the graph.
- The big number with ½ / ×2, a light on each note heard (`stroke-flash`), a status line ("Finding
  the beat…", "Settling…", "Steady", "2 notes a beat"), and with a target "3 slow" / "On tempo".
- `TempoGraph`: the tempo over the last 15 s – 2 min (option), the scale fitted to the readings,
  the target dashed. Drawn at its real pixel width (ResizeObserver) so the numbers stay 11 px. The
  graph card is 40rem wide from `xl` (the tool column is 24rem), like the Tuner's take panel.
- Options: Microphone (input, sensitivity: `silenceRms` + detector sensitivity), Reading (tempo
  range Slow/Medium/Fast, Follows changes Quick/Steady, graph length), Target. Presets on.
- **Takes**: Record keeps the very samples the meter hears as a 16-bit mono WAV (`lib/wav.ts`), so a
  take reads exactly as it was heard; up to 20 minutes. Kept on this device (IndexedDB
  `jam-practice-tempo-meter-takes`). The Tuner's store and Takes chip were made generic for this:
  `lib/takeStore.ts` (`createTakeStore`), `TakesChip` takes `actions`, `chipId`, `toolName`, `hint`
  (Tuner defaults). Opening a take decodes it, works out its tempo offline with the same detector in
  slices (`analyseTempoTake`), stores the track with the options it was worked out with (worked out
  again when they change), and plays it on `TimelinePlayer` with the playhead on the graph
  (click/drag to seek). Open a file works too.
- Privacy page: listed with the mic tools, and its takes with the Tuner's.

## Verified

Headless Chromium with a fake mic looping a synthetic 104 BPM bass line (accented downbeats,
softer "ands", soft attacks): live reading 104 after ~7 s and holding; Record → Stop saved a take,
which opened, played and drew its graph and summary; 1440 and 390, light and dark, no overflow or
console errors; the options sheet at 390. Before a follow-up fix the tracker showed 70 (2/3 of 104)
for the first ~3 s of that file: the 2s-or-3s grouping weighed the newest notes most, so with few
notes heard the last loud one decided. Now grouping weighs notes only by accent (flux × level against
their medians), needs three whole groups, and refuses when 2s and 3s both look accented; a pulse
above `maxBpm` is only halved when it's played evenly. It reads 104 from 2.5 s, never 70. The cost:
patterns read through accents (eighths as the beat, triplets) show ~2 s later.

Not verified: a real mic, real instruments or rooms, anything by ear, Safari/Firefox, the desktop
app's native input with it, long takes (memory), signed in (nothing is synced but the settings).

## On the phone (2026-12-05)

A native screen, `apps/mobile/src/app/tool/tempo-meter.tsx` (it no longer opens the `[slug]`
placeholder), icon MaterialCommunityIcons `pulse`, registered in `components/icons.tsx`,
`app/_layout.tsx`, `ToolIntro.tsx` (the header's ?) and `introNotes.ts`.

- **Listening** is a module, `lib/tempoMeterEngine.ts`, like the website's: the Time Test's raw mic
  input (`lib/timeTestPadInput.ts`, unprocessed, every sample) feeds the shared
  `@jam-practice/core/liveTempo`; the detector is made on the first chunk (that's when the real
  sample rate is known) and made again when the options change (the graph carries on). Readings
  ten a second for ten minutes, a hit count for the light. Leaving the screen stops it, as the
  Tuner and the Time Test do; a take being recorded then is kept.
- **The screen** (`ToolFrame`, doesn't scroll): Takes chip above; the light, the big number with
  ½ / ×2 (scale what's shown, back to 1 on each start and take), "BPM", the website's status line
  word for word; an open take's player bar; the graph card (fills the space, 120–260 tall) with
  "Last 30 s" and Average / Range; Start listening / Stop and Record (Stop recording with a clock
  while recording). Chips: Mic (sensitivity Low/Normal/High, the website's `silenceRms` and
  `sensitivity`), Reading (tempo range, follows changes, graph length), Target (a number, 0 =
  none, with No target). Same synced key and fields as the website (`jam-practice-tempo-meter`);
  the phone leaves `inputDeviceId` alone. Tool time through `useToolActivity('/tempo-meter',
  listening)`, and the screen stays awake while listening.
- **Graph** (`components/tempoMeter/TempoGraph.tsx`, react-native-svg): the website's scaling,
  moved into pure `lib/tempoMeter.ts` (`layoutTempoGraph`, with the options tables, `tempoAt`,
  `tempoSummary`, `againstTarget`). Drawn at its measured size; on a take, tap or drag to seek
  (a gesture-handler Pan).
- **Takes**: the phone's Tuner has no takes, and nothing else on the phone kept on-device takes
  this way, so they're new here (`lib/tempoMeterTakes.ts`): a mono 16-bit WAV per take in the
  app's documents folder (`tempo-meter-takes/<id>.wav`), **written to disk as it records**
  (`TakeWriter`: a header with no length, the samples in ~1 s batches through a `FileHandle`, then
  the real header at offset 0 — if that rewrite fails, `readWavInfo` takes the length from the
  file size). The list is in AsyncStorage under the website's IndexedDB name
  (`jam-practice-tempo-meter-takes`); names "Take N". Up to 20 minutes, as on the website. Opening
  one plays it on `expo-audio` (100 ms status updates, so the playhead moves in small steps) and
  works out its tempo by reading the WAV in pieces (`analyseTempoTake`, time-sliced, the graph
  growing as it goes), stored beside it as `<id>.track.json` with the options' key (worked out
  again when they change). The Takes sheet lists them with rename, share (a copy named after the
  take, through the share sheet) and delete. Pure WAV code: `lib/wav.ts`.

**Differences from the website:** no "Open a file" in Takes, no input picker (the phone's own
mic), no presets, no keyboard shortcut, Share instead of Download, takes aren't in the website's
browser storage (each device keeps its own).

**Verified:** `tsc --noEmit` and eslint in `apps/mobile`; a Node script (scratchpad) on the pure
parts: WAV header/samples round trip, a 0-length header, stereo with an extra chunk, the graph
layout (null gaps, 20 BPM minimum, grid steps, target in scale, seek mapping), `tempoAt`,
`tempoSummary`, `againstTarget`, the options; and a synthetic 104 BPM bass line written to WAV
bytes, read back in pieces and fed in 1024-sample blocks as `analyseTempoTake` does: reads 104
(20 s in ~0.24 s under Node).

**Not verified:** none of it has run on a device or the emulator — the screen, the mic, the
light, writing and rewriting the WAV through `FileHandle` (offset seeking), playback, sharing,
how fast `LiveTempo` runs on Hermes live and offline (a long take may take a while to work out),
iOS at all.
