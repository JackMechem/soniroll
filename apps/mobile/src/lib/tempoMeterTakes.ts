import { LiveTempo } from '@jam-practice/core/liveTempo';
import { makeId } from '@jam-practice/core/types';
import { Directory, File, FileMode, Paths, type FileHandle } from 'expo-file-system';
import * as Sharing from 'expo-sharing';

import { createLocalStore } from '@/lib/localStore';
import type { TempoAnalysisOptions, TempoPoint } from '@/lib/tempoMeter';
import { pcm16Bytes, pcm16ToMono, readWavInfo, wavHeader } from '@/lib/wav';

/**
 * Tempo Meter's takes on the phone, like the website's (`apps/web/lib/tempoMeterTakes.ts`): kept on
 * this phone only — never uploaded, not part of the account, not counted in its storage. Each is a
 * mono 16-bit WAV of the very samples the meter heard, in the app's documents folder:
 *
 *   tempo-meter-takes/<id>.wav          the take
 *   tempo-meter-takes/<id>.track.json   its tempo once worked out, with the options it was worked
 *                                       out with (worked out again when they change)
 *
 * The list (name, when, length) is in AsyncStorage under the website's IndexedDB name. A take is
 * written to disk as it records (`TakeWriter`), so a long one doesn't sit in memory.
 */

export type TempoTakeEntry = { id: string; name: string; added: number; durationSec: number };

/** Bump when the analysis changes, so stored tracks are worked out again. */
export const TEMPO_TRACK_VERSION = 1;

/** A take's tempo, ten readings a second, and the options it was worked out with. */
export type TempoTrack = { version: number; key: string; points: TempoPoint[]; done: boolean };

export const analysisKey = (o: TempoAnalysisOptions) => JSON.stringify([TEMPO_TRACK_VERSION, o.silenceRms, o.sensitivity, o.tempo]);

const takesStore = createLocalStore<TempoTakeEntry[]>('jam-practice-tempo-meter-takes', [], (raw) =>
  Array.isArray(raw)
    ? raw.filter(
        (t): t is TempoTakeEntry => !!t && typeof t.id === 'string' && typeof t.name === 'string' && typeof t.added === 'number' && typeof t.durationSec === 'number',
      )
    : [],
);

/** The takes, newest first, and whether they've been read yet. */
export const useTempoTakes = takesStore.useStore;

function folder(): Directory {
  const dir = new Directory(Paths.document, 'tempo-meter-takes');
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
  return dir;
}

export function takeFile(id: string): File {
  return new File(folder(), `${id}.wav`);
}

function trackFile(id: string): File {
  return new File(folder(), `${id}.track.json`);
}

/** "Take 4": one more than the highest "Take N" so far. */
export function nextTakeName(takes: { name: string }[]): string {
  let n = 0;
  for (const t of takes) {
    const m = t.name.match(/^Take (\d+)$/);
    if (m) n = Math.max(n, Number(m[1]));
  }
  return `Take ${n + 1}`;
}

/**
 * A take being recorded, written to disk as it comes: a header with no length first, the samples
 * as 16-bit (in batches of about a second), then the real header once it ends. Throws if the phone
 * won't write (out of space).
 */
export class TakeWriter {
  readonly id = makeId();
  private readonly file: File;
  private handle: FileHandle | null;
  private pending: Uint8Array[] = [];
  private pendingBytes = 0;
  private frames = 0;

  constructor(readonly sampleRate: number) {
    this.file = takeFile(this.id);
    this.file.create({ overwrite: true });
    this.handle = this.file.open(FileMode.ReadWrite);
    this.handle.writeBytes(wavHeader(sampleRate, 0));
  }

  get seconds(): number {
    return this.frames / this.sampleRate;
  }

  push(samples: Float32Array) {
    if (!this.handle) return;
    const bytes = pcm16Bytes(samples);
    this.pending.push(bytes);
    this.pendingBytes += bytes.length;
    this.frames += samples.length;
    if (this.pendingBytes >= this.sampleRate * 2) this.flush();
  }

  private flush() {
    if (!this.handle || !this.pendingBytes) return;
    const all = new Uint8Array(this.pendingBytes);
    let at = 0;
    for (const p of this.pending) {
      all.set(p, at);
      at += p.length;
    }
    this.pending = [];
    this.pendingBytes = 0;
    this.handle.writeBytes(all);
  }

  /** Ends the take: the rest of the samples and the real header. Its length in seconds. */
  finish(): number {
    const handle = this.handle;
    if (!handle) return this.seconds;
    this.flush();
    try {
      handle.offset = 0;
      handle.writeBytes(wavHeader(this.sampleRate, this.frames));
    } catch {
      // The header still says no length: `readWavInfo` takes it from the file's size instead.
    }
    handle.close();
    this.handle = null;
    return this.seconds;
  }

  /** Throws the take away. */
  discard() {
    try {
      this.handle?.close();
    } catch {
      // already closed
    }
    this.handle = null;
    try {
      if (this.file.exists) this.file.delete();
    } catch {
      // already gone
    }
  }
}

/** Puts a finished take in the list (newest first) and returns it. */
export async function addTake(id: string, durationSec: number): Promise<TempoTakeEntry> {
  const entry: TempoTakeEntry = { id, name: 'Take', added: Date.now(), durationSec };
  await takesStore.update((takes) => {
    entry.name = nextTakeName(takes);
    return [entry, ...takes];
  });
  return entry;
}

export function renameTake(id: string, name: string) {
  return takesStore.update((takes) => takes.map((t) => (t.id === id ? { ...t, name } : t)));
}

export function deleteTake(id: string) {
  for (const f of [takeFile(id), trackFile(id)]) {
    try {
      if (f.exists) f.delete();
    } catch {
      // already gone
    }
  }
  return takesStore.update((takes) => takes.filter((t) => t.id !== id));
}

/** Sends a take through the share sheet (to save it elsewhere or open it in another app), named
    after the take. */
export async function shareTake(take: TempoTakeEntry) {
  if (!(await Sharing.isAvailableAsync())) throw new Error("This phone can't share files from here.");
  const source = takeFile(take.id);
  if (!source.exists) throw new Error("This take isn't on this phone anymore.");
  const dir = new Directory(Paths.cache, 'tempo-meter-share');
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
  const name = `${take.name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim() || 'Take'}.wav`;
  const copy = new File(dir, name);
  if (copy.exists) copy.delete();
  source.copy(copy);
  await Sharing.shareAsync(copy.uri, { mimeType: 'audio/wav', dialogTitle: 'Share or open in another app' });
}

/** The take's tempo as stored, if it was worked out with these options. */
export function storedTrack(id: string, key: string): TempoTrack | null {
  try {
    const f = trackFile(id);
    if (!f.exists) return null;
    const t = JSON.parse(f.textSync()) as TempoTrack;
    return t && t.done && t.version === TEMPO_TRACK_VERSION && t.key === key && Array.isArray(t.points) ? t : null;
  } catch {
    return null;
  }
}

export function storeTrack(id: string, track: TempoTrack) {
  try {
    trackFile(id).write(JSON.stringify(track));
  } catch {
    // Not kept: it's worked out again next time.
  }
}

/** Samples read from the file at a time (about a third of a second at 48 kHz). */
const READ_FRAMES = 16384;
/** What the detector is fed at a time, as the live meter is. */
const BLOCK = 1024;

/**
 * Works out a take's tempo with the live meter's own detector, reading the WAV from disk a piece
 * at a time and feeding it in as if it were heard. Done in slices so the screen stays smooth;
 * `onProgress` gets the track as it grows. Null if `cancelled` turns true; throws if the file
 * can't be read.
 */
export async function analyseTempoTake(
  id: string,
  options: TempoAnalysisOptions,
  onProgress: (track: TempoTrack) => void,
  cancelled: () => boolean,
): Promise<TempoTrack | null> {
  const file = takeFile(id);
  if (!file.exists) throw new Error("This take isn't on this phone anymore.");
  const size = file.size;
  const handle = file.open(FileMode.ReadOnly);
  try {
    const info = readWavInfo(handle.readBytes(Math.min(size, 4096)), size);
    if (!info) throw new Error("This take couldn't be read.");
    const frameBytes = 2 * info.channels;
    let left = info.dataBytes - (info.dataBytes % frameBytes);
    handle.offset = info.dataOffset;
    const engine = new LiveTempo(info.sampleRate, { onsets: { silenceRms: options.silenceRms, sensitivity: options.sensitivity }, tempo: options.tempo });
    const track: TempoTrack = { version: TEMPO_TRACK_VERSION, key: analysisKey(options), points: [], done: false };
    let lastPoint = -1;
    while (left > 0) {
      const sliceEnd = Date.now() + 25;
      while (left > 0 && Date.now() < sliceEnd) {
        const bytes = handle.readBytes(Math.min(left, READ_FRAMES * frameBytes));
        if (bytes.length < frameBytes) {
          left = 0;
          break;
        }
        left -= bytes.length;
        const mono = pcm16ToMono(bytes, info.channels);
        for (let i = 0; i < mono.length; i += BLOCK) {
          const { reading } = engine.process(mono.subarray(i, Math.min(mono.length, i + BLOCK)));
          const t = engine.detector.time;
          if (t - lastPoint >= 0.1) {
            lastPoint = t;
            track.points.push({ t, bpm: reading.bpm });
          }
        }
      }
      if (cancelled()) return null;
      onProgress({ ...track, points: track.points.slice() });
      await new Promise((r) => setTimeout(r, 0));
      if (cancelled()) return null;
    }
    track.done = true;
    return track;
  } finally {
    handle.close();
  }
}
