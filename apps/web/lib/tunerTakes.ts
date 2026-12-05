/**
 * The Tuner's takes: recordings made in the Tuner, audio files opened in it, and copies of account
 * recordings sent to it ("Open in Tuner" on a recording's page). They're kept **on this device
 * only**, in this browser's IndexedDB (`jam-practice-tuner-takes`), signed in or not: never
 * uploaded, not part of the account, and not counted against its storage. Each one keeps its
 * pitch track once it's been worked out, so opening it again is instant.
 */

import { createTakeStore, extensionFor, type StoredTake } from "@/lib/takeStore";
import type { PitchTrack } from "@/lib/pitchTrack";

export { extensionFor, nameOfFile, nextTakeName } from "@/lib/takeStore";

export type TakeSource = "take" | "file" | "recording";

export type TakeMeta = {
  durationSec: number;
  source: TakeSource;
  /** A copy of an account recording: that recording's id (opening it again reuses the copy). */
  sourceId?: string;
  /** File extension for downloads ("webm", "mp3", …). */
  ext: string;
  track?: PitchTrack;
};

export type TunerTake = StoredTake<TakeMeta>;

const store = createTakeStore<TakeMeta>("jam-practice-tuner-takes");

export const listTakes = store.list;
export const getTakeBlob = store.getBlob;
/** Stores a take and returns its id, or null when the browser wouldn't store it. */
export const saveTake = store.save;
export const renameTake = store.rename;
export const deleteTake = store.remove;
/** Keeps a take's worked-out pitch track (and its exact length) with it. */
export const updateTakeMeta = store.setMeta;
/** Saves a take under its name (`<name>.<ext>`). */
export const downloadTake = store.download;
/** The takes, newest first; null until they've been read (only ever read in the browser). */
export const useTunerTakes = store.useTakes;
export const tunerTakeActions = store.actions;

/** A copy of an account recording, kept with the Tuner's takes (one copy per recording). */
/** `source`: "file" for one of your other stored files (Files' "Open in Tuner"). */
export async function copyRecordingToTuner(recording: { id: string; name: string; url: string; durationSec: number; source?: "recording" | "file" }): Promise<string> {
  const source = recording.source ?? "recording";
  const existing = (await listTakes()).find((t) => t.meta.source === source && t.meta.sourceId === recording.id);
  if (existing) return existing.id;
  const res = await fetch(recording.url);
  if (!res.ok) throw new Error(`Couldn't download the recording (${res.status}).`);
  const blob = await res.blob();
  const id = await saveTake(blob, recording.name, {
    durationSec: recording.durationSec,
    source,
    sourceId: recording.id,
    ext: extensionFor(blob.type),
  });
  if (!id) throw new Error("This browser wouldn't store the recording. It may be out of space.");
  return id;
}
