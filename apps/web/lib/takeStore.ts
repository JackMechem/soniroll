/**
 * A tool's takes kept on this device: audio in this browser's IndexedDB, with a `meta` object per
 * take (its length, where it came from, and whatever the tool worked out from it). Never uploaded,
 * not part of the account, not counted in its storage. The Tuner (`lib/tunerTakes.ts`) and Live
 * BPM (`lib/liveBpmTakes.ts`) each have one.
 */

import { useEffect, useState } from "react";
import { createLibrary, type LibraryEntry } from "@/lib/fileLibrary";

/** What every take's meta has. */
export type BaseTakeMeta = {
  durationSec: number;
  /** File extension for downloads ("webm", "wav", …). */
  ext: string;
};

export type StoredTake<M extends BaseTakeMeta> = LibraryEntry<M> & { meta: M };

/** The calls the Takes chip needs (`components/tuner/TakesChip.tsx`). */
export type TakeActions<M extends BaseTakeMeta> = {
  rename: (id: string, name: string) => Promise<void>;
  remove: (id: string) => Promise<void>;
  download: (take: StoredTake<M>) => Promise<void>;
};

function newId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

const EXT_BY_TYPE: [RegExp, string][] = [
  [/mpeg|mp3/, "mp3"],
  [/mp4|m4a|aac/, "m4a"],
  [/webm/, "webm"],
  [/ogg|opus/, "ogg"],
  [/wav/, "wav"],
  [/flac/, "flac"],
];

/** A file extension for a take: from the file's own name when it has one, else from its type. */
export function extensionFor(type: string, fileName?: string): string {
  const own = fileName?.match(/\.([a-z0-9]{1,5})$/i)?.[1];
  if (own) return own.toLowerCase();
  return EXT_BY_TYPE.find(([re]) => re.test(type))?.[1] ?? "audio";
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

/** The name a file shows with: its own name without the extension. */
export function nameOfFile(fileName: string): string {
  return fileName.replace(/\.[a-z0-9]{1,5}$/i, "") || "Audio file";
}

export function createTakeStore<M extends BaseTakeMeta>(dbName: string) {
  const library = createLibrary<M>(dbName, Number.POSITIVE_INFINITY);
  const listeners = new Set<() => void>();
  const changed = () => {
    for (const listener of listeners) listener();
  };

  async function list(): Promise<StoredTake<M>[]> {
    const all = await library.list();
    return all.filter((t): t is StoredTake<M> => !!t.meta);
  }

  async function getBlob(id: string): Promise<Blob | null> {
    return library.get(id);
  }

  /** Stores a take and returns its id, or null when the browser wouldn't store it. */
  async function save(blob: Blob, name: string, meta: M): Promise<string | null> {
    const id = newId();
    const ok = await library.save(id, name, blob, meta);
    changed();
    return ok ? id : null;
  }

  async function rename(id: string, name: string) {
    await library.rename(id, name);
    changed();
  }

  async function remove(id: string) {
    await library.remove(id);
    changed();
  }

  /** Keeps what was worked out from a take (and its exact length) with it. */
  async function setMeta(take: StoredTake<M>, patch: Partial<M>) {
    await library.setMeta(take.id, { ...take.meta, ...patch });
    changed();
  }

  /** Saves a take under its name (`<name>.<ext>`). */
  async function download(take: StoredTake<M>) {
    const blob = await getBlob(take.id);
    if (!blob) return;
    const href = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = href;
    a.download = `${take.name}.${take.meta.ext}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(href), 10_000);
  }

  /** The takes, newest first; null until they've been read (only ever read in the browser). */
  function useTakes(): StoredTake<M>[] | null {
    const [takes, setTakes] = useState<StoredTake<M>[] | null>(null);
    useEffect(() => {
      let live = true;
      const load = () => {
        void list().then((t) => {
          if (live) setTakes(t);
        });
      };
      load();
      listeners.add(load);
      return () => {
        live = false;
        listeners.delete(load);
      };
    }, []);
    return takes;
  }

  const actions: TakeActions<M> = { rename, remove, download };
  return { list, getBlob, save, rename, remove, setMeta, download, useTakes, actions };
}
