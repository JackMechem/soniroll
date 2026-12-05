import { LiveTempo, type TempoReading } from '@jam-practice/core/liveTempo';

import type { TempoAnalysisOptions, TempoPoint } from '@/lib/tempoMeter';
import { TakeWriter, addTake, type TempoTakeEntry } from '@/lib/tempoMeterTakes';
import { micErrorMessage, startPadInput, type PadInput } from '@/lib/timeTestPadInput';

/**
 * Tempo Meter's listening on the phone, the website's `lib/tempoMeterEngine.ts`: the mic's raw
 * samples (through the Time Test's `lib/timeTestPadInput.ts`) go into `LiveTempo`, and the screen
 * reads the tempo back with `useSyncExternalStore`. A plain module like the Tuner's engine, so a
 * re-render never restarts it; the screen stops it when it closes, as the Tuner and the Time Test
 * do. A take is the very samples that were heard, written to the phone as a WAV as they come
 * (`TakeWriter`).
 */

export type TempoMeterSnapshot = {
  listening: boolean;
  starting: boolean;
  /** Recording a take: `Date.now()` when it started. */
  recordingSince: number | null;
  reading: TempoReading | null;
  /** Seconds since listening started (the graph's clock). */
  now: number;
  /** Readings, ten a second, for the last ten minutes. */
  points: TempoPoint[];
  /** Bumped on every note heard, to flash the light. */
  hits: number;
  error: string | null;
};

const IDLE: TempoMeterSnapshot = {
  listening: false,
  starting: false,
  recordingSince: null,
  reading: null,
  now: 0,
  points: [],
  hits: 0,
  error: null,
};

let snapshot = IDLE;
const listeners = new Set<() => void>();
function set(patch: Partial<TempoMeterSnapshot>) {
  snapshot = { ...snapshot, ...patch };
  for (const l of listeners) l();
}

export function subscribeTempoMeter(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export const getTempoMeterSnapshot = () => snapshot;

const MAX_POINTS = 6000; // ten minutes at ten a second
/** The longest take, as on the website (about 6 MB a minute at 48 kHz, on the phone's storage). */
export const MAX_TAKE_SECONDS = 20 * 60;

let input: PadInput | null = null;
let engine: LiveTempo | null = null;
let writer: TakeWriter | null = null;
let session = 0;
let lastPointAt = -1;
let config: TempoAnalysisOptions | null = null;
/** Seconds already on the graph when the current engine started (it counts from 0). */
let offset = 0;
/** The take reached its longest; `onTakeFull` ends it. */
let takeFull = false;
let onTakeFull: (() => void) | null = null;

/** New options while listening: a fresh reading with them (the graph carries on). */
export function configureTempoMeter(c: TempoAnalysisOptions) {
  const changed = JSON.stringify(c) !== JSON.stringify(config);
  config = c;
  if (input && engine && changed) {
    // Made again with the new options on the next chunk.
    engine = null;
    offset = snapshot.now;
  }
}

function dropTake() {
  writer?.discard();
  writer = null;
  takeFull = false;
  onTakeFull = null;
}

function onChunk(id: number, samples: Float32Array) {
  if (id !== session || !input || !config) return;
  if (!engine) {
    engine = new LiveTempo(input.sampleRate, { onsets: { silenceRms: config.silenceRms, sensitivity: config.sensitivity }, tempo: config.tempo });
  }
  const { onsets, reading } = engine.process(samples);
  if (writer) {
    try {
      writer.push(samples);
      if (writer.seconds >= MAX_TAKE_SECONDS) takeFull = true;
    } catch {
      dropTake();
      set({ recordingSince: null, error: "Couldn't keep the take. The phone may be out of space." });
    }
  }
  const now = offset + engine.detector.time;
  const patch: Partial<TempoMeterSnapshot> = {};
  if (onsets.length) patch.hits = snapshot.hits + onsets.length;
  if (now - lastPointAt >= 0.1) {
    lastPointAt = now;
    const points = snapshot.points.length >= MAX_POINTS ? snapshot.points.slice(-MAX_POINTS + 600) : snapshot.points.slice();
    points.push({ t: now, bpm: reading.bpm });
    patch.points = points;
    patch.reading = reading;
    patch.now = now;
  }
  if (patch.hits !== undefined || patch.points) set(patch);
  if (takeFull) onTakeFull?.();
}

export async function startTempoMeter(c: TempoAnalysisOptions): Promise<boolean> {
  if (input || snapshot.starting) return !!input;
  config = c;
  const id = ++session;
  set({ starting: true, error: null });
  let opened: PadInput;
  try {
    opened = await startPadInput((chunk) => onChunk(id, chunk.samples));
  } catch (e) {
    if (id === session) set({ starting: false, error: micErrorMessage(e) });
    return false;
  }
  if (id !== session) {
    opened.stop();
    return false;
  }
  input = opened;
  engine = null;
  offset = 0;
  lastPointAt = -1;
  set({ listening: true, starting: false, reading: null, now: 0, points: [], hits: 0 });
  return true;
}

export function stopTempoMeter() {
  session++;
  input?.stop();
  input = null;
  engine = null;
  dropTake();
  if (snapshot.listening || snapshot.starting || snapshot.recordingSince !== null) {
    set({ listening: false, starting: false, recordingSince: null, reading: null });
  }
}

/** Starts keeping what's heard as a take (listening must be on). `whenFull` is called once the
    take reaches `MAX_TAKE_SECONDS`. */
export function startTempoTake(whenFull: () => void) {
  if (!input || writer) return;
  try {
    writer = new TakeWriter(input.sampleRate);
  } catch {
    set({ error: "Couldn't start a take. The phone may be out of space." });
    return;
  }
  takeFull = false;
  onTakeFull = () => {
    onTakeFull = null;
    whenFull();
  };
  set({ recordingSince: Date.now() });
}

/** Ends the take and puts it in the list: the saved take, or null if nothing was kept (under half
    a second, or the phone wouldn't write it). Stops recording straight away; saving follows. */
export async function stopTempoTake(): Promise<TempoTakeEntry | null> {
  const w = writer;
  writer = null;
  takeFull = false;
  onTakeFull = null;
  if (snapshot.recordingSince !== null) set({ recordingSince: null });
  if (!w) return null;
  if (w.seconds < 0.5) {
    w.discard();
    return null;
  }
  let seconds: number;
  try {
    seconds = w.finish();
  } catch {
    w.discard();
    set({ error: "Couldn't keep the take. The phone may be out of space." });
    return null;
  }
  return addTake(w.id, seconds);
}

export function clearTempoMeterError() {
  set({ error: null });
}
