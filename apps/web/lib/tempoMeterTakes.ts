/**
 * Tempo Meter's takes: recordings made in it and audio files opened in it, kept on this device
 * only (IndexedDB `jam-practice-tempo-meter-takes`, like the Tuner's takes). Each keeps its tempo
 * track once it's been worked out, so opening it again is instant.
 */

import { LiveTempo, type TempoOptions } from "@/lib/liveTempo";
import { createTakeStore, type StoredTake } from "@/lib/takeStore";
import type { TempoPoint } from "@/lib/tempoMeterEngine";

/** Bump when the analysis changes, so stored tracks are worked out again. */
export const TEMPO_TRACK_VERSION = 1;

/** A take's tempo, ten readings a second, and when each note started (seconds). The options it
    was worked out with, so changing them works it out again. */
export type TempoTrack = { version: number; key: string; points: TempoPoint[]; onsets: number[]; done: boolean };

export type TempoTakeMeta = {
  durationSec: number;
  source: "take" | "file";
  ext: string;
  track?: TempoTrack;
};

export type TempoTake = StoredTake<TempoTakeMeta>;

export const tempoTakes = createTakeStore<TempoTakeMeta>("jam-practice-tempo-meter-takes");

export type TempoAnalysisOptions = { silenceRms: number; sensitivity: number; tempo: Partial<TempoOptions> };

export const analysisKey = (o: TempoAnalysisOptions) => JSON.stringify([TEMPO_TRACK_VERSION, o.silenceRms, o.sensitivity, o.tempo]);

export function isCurrentTrack(track: TempoTrack | undefined, key: string): track is TempoTrack {
  return !!track && track.done && track.version === TEMPO_TRACK_VERSION && track.key === key;
}

/**
 * Works out a take's tempo with the live meter's own detector, fed the take in blocks as if it
 * were heard. Done in slices so the page stays smooth; `onProgress` gets the track as it grows.
 * Returns null if `cancelled` turns true.
 */
export async function analyseTempoTake(
  buffer: AudioBuffer,
  options: TempoAnalysisOptions,
  onProgress: (track: TempoTrack) => void,
  cancelled: () => boolean,
): Promise<TempoTrack | null> {
  // Mono.
  const n = buffer.length;
  const mono = new Float32Array(n);
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const data = buffer.getChannelData(c);
    for (let i = 0; i < n; i++) mono[i] += data[i] / buffer.numberOfChannels;
  }
  const engine = new LiveTempo(buffer.sampleRate, { onsets: { silenceRms: options.silenceRms, sensitivity: options.sensitivity }, tempo: options.tempo });
  const track: TempoTrack = { version: TEMPO_TRACK_VERSION, key: analysisKey(options), points: [], onsets: [], done: false };
  const BLOCK = 1024;
  let lastPoint = -1;
  let i = 0;
  while (i < n) {
    const sliceEnd = performance.now() + 25;
    while (i < n && performance.now() < sliceEnd) {
      const { onsets, reading } = engine.process(mono.subarray(i, Math.min(n, i + BLOCK)));
      i += BLOCK;
      for (const o of onsets) track.onsets.push(o.time);
      const t = engine.detector.time;
      if (t - lastPoint >= 0.1) {
        lastPoint = t;
        track.points.push({ t, bpm: reading.bpm });
      }
    }
    if (cancelled()) return null;
    onProgress({ ...track, points: track.points.slice(), onsets: track.onsets.slice() });
    await new Promise((r) => setTimeout(r, 0));
    if (cancelled()) return null;
  }
  track.done = true;
  return track;
}

/** The tempo at `t` seconds into a take (the last reading at or before it). */
export function tempoAt(points: TempoPoint[], t: number): number | null {
  let lo = 0;
  let hi = points.length - 1;
  if (hi < 0 || points[0].t > t) return null;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (points[mid].t <= t) lo = mid;
    else hi = mid - 1;
  }
  return points[lo].bpm;
}

/** Average, lowest and highest tempo over readings (rounded), or null with none. */
export function tempoSummary(points: TempoPoint[]): { average: number; low: number; high: number } | null {
  let sum = 0;
  let count = 0;
  let low = Infinity;
  let high = -Infinity;
  for (const p of points) {
    if (p.bpm === null) continue;
    sum += p.bpm;
    count++;
    low = Math.min(low, p.bpm);
    high = Math.max(high, p.bpm);
  }
  if (!count) return null;
  return { average: Math.round(sum / count), low: Math.round(low), high: Math.round(high) };
}
