/**
 * Tempo Meter's listening: the mic's samples (through `lib/padInput.ts`, the Time Test's sample-by-
 * sample input, which the desktop app swaps for its native one) go into `LiveTempo`, and the page
 * reads the tempo back. A plain module like the Tuner's engine, so listening (and a take being
 * recorded) carries on if you switch tabs or pages. A take is the very samples that were heard,
 * kept as a WAV (`lib/wav.ts`).
 */

import { startPadInput, type PadInput } from "@/lib/padInput";
import { LiveTempo, type TempoOptions, type TempoReading } from "@/lib/liveTempo";
import { micErrorMessage } from "@/lib/micError";
import { WavWriter } from "@/lib/wav";

/** One reading on the graph: seconds since listening started, and the tempo then (null = none). */
export type TempoPoint = { t: number; bpm: number | null };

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
  return () => listeners.delete(listener);
}
export const getTempoMeterSnapshot = () => snapshot;
export const getTempoMeterServerSnapshot = () => IDLE;

/** What the page's options set. */
export type TempoMeterConfig = {
  deviceId: string;
  /** Onset detector: quietest level that counts, and how readily a note's start is heard. */
  silenceRms: number;
  sensitivity: number;
  tempo: Partial<TempoOptions>;
};

const MAX_POINTS = 6000; // ten minutes at ten a second
/** The longest take (memory: about 6 MB a minute at 48 kHz). */
export const MAX_TAKE_SECONDS = 20 * 60;

let input: PadInput | null = null;
let engine: LiveTempo | null = null;
let wav: WavWriter | null = null;
let session = 0;
let lastPointAt = -1;
let config: TempoMeterConfig | null = null;
/** Seconds already on the graph when the current engine started (it counts from 0). */
let offset = 0;
/** The take reached its longest; `onTakeFull` ends it. */
let takeFull = false;
let onTakeFull: (() => void) | null = null;

function makeEngine(sampleRate: number, c: TempoMeterConfig) {
  return new LiveTempo(sampleRate, { onsets: { silenceRms: c.silenceRms, sensitivity: c.sensitivity }, tempo: c.tempo });
}

/** New options while listening: a fresh reading with them (the graph carries on). */
export function configureTempoMeter(c: TempoMeterConfig) {
  const changedTempo = JSON.stringify(c.tempo) !== JSON.stringify(config?.tempo) || c.silenceRms !== config?.silenceRms || c.sensitivity !== config?.sensitivity;
  config = c;
  if (input && engine && changedTempo) {
    engine = makeEngine(input.sampleRate, c);
    offset = snapshot.now;
  }
}

export async function startTempoMeter(c: TempoMeterConfig): Promise<boolean> {
  if (input || snapshot.starting) return !!input;
  config = c;
  const id = ++session;
  set({ starting: true, error: null });
  let opened: PadInput;
  try {
    opened = await startPadInput(c.deviceId, (chunk) => {
      if (id !== session || !engine) return;
      const { onsets, reading } = engine.process(chunk.samples);
      if (wav) {
        wav.push(chunk.samples);
        if (wav.seconds >= MAX_TAKE_SECONDS) takeFull = true;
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
    });
  } catch (e) {
    if (id === session) set({ starting: false, error: micErrorMessage(e, "Couldn't open the mic. Try again, or pick another input.") });
    return false;
  }
  if (id !== session) {
    opened.stop();
    return false;
  }
  input = opened;
  engine = makeEngine(opened.sampleRate, c);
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
  wav = null;
  takeFull = false;
  set({ listening: false, starting: false, recordingSince: null, reading: null });
}

/** Starts keeping what's heard as a take (listening must be on). `whenFull` is called once the
    take reaches `MAX_TAKE_SECONDS`. */
export function startTempoTake(whenFull: () => void) {
  if (!input || wav) return;
  wav = new WavWriter(input.sampleRate);
  takeFull = false;
  onTakeFull = () => {
    onTakeFull = null;
    whenFull();
  };
  set({ recordingSince: Date.now() });
}

/** Ends the take: the WAV and its length, or null if nothing was kept. */
export function stopTempoTake(): { blob: Blob; durationSec: number } | null {
  const w = wav;
  wav = null;
  takeFull = false;
  onTakeFull = null;
  set({ recordingSince: null });
  if (!w || w.seconds < 0.5) return null;
  return { blob: w.blob(), durationSec: w.seconds };
}

export function clearTempoMeterError() {
  set({ error: null });
}
