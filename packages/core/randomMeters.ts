/**
 * The Metronome's "Random meters" mode (FB-34): every few bars the meter changes to one picked at
 * random from a pool of time signatures, and the next one is known (and shown) a bar ahead.
 * Pure helpers shared by the website and the phone app; each app's `lib/metronomeEngine.ts` keeps
 * the running state.
 */

import type { BeatLevel } from "./clickSounds";

/** A time signature as [beats per bar, beat unit]. */
export type Meter = [number, number];

/** The time signatures offered in the pool, in the order they're shown. */
export const RANDOM_METER_CHOICES: Meter[] = [
  [2, 4],
  [3, 4],
  [4, 4],
  [5, 4],
  [6, 4],
  [7, 4],
  [3, 8],
  [5, 8],
  [6, 8],
  [7, 8],
  [9, 8],
  [11, 8],
  [12, 8],
];

export const DEFAULT_RANDOM_POOL = ["3/4", "4/4", "5/4", "7/8"];
export const MIN_RANDOM_BARS = 1;
export const MAX_RANDOM_BARS = 16;

export const meterKey = ([b, u]: Meter) => `${b}/${u}`;

/** The pool from saved keys ("7/8"); an empty (or unreadable) pool means every choice. */
export function randomPool(keys: readonly string[] | undefined): Meter[] {
  const wanted = new Set(keys ?? []);
  const pool = RANDOM_METER_CHOICES.filter((m) => wanted.has(meterKey(m)));
  return pool.length ? pool : RANDOM_METER_CHOICES;
}

export function inPool(pool: Meter[], meter: Meter | null): meter is Meter {
  return !!meter && pool.some((m) => m[0] === meter[0] && m[1] === meter[1]);
}

/** A meter from the pool, not `avoid` when there's anything else to pick. */
export function pickMeter(pool: Meter[], avoid: Meter | null = null, random = Math.random): Meter {
  const choices = pool.length > 1 && avoid ? pool.filter((m) => m[0] !== avoid[0] || m[1] !== avoid[1]) : pool;
  return choices[Math.floor(random() * choices.length)] ?? pool[0];
}

/** Accents for a random meter: the downbeat accented; in 6/8, 9/8 and 12/8 the start of each group
    of three is a normal click and the rest soft, so the dotted-quarter pulse comes through. */
export function randomMeterAccents([b, u]: Meter): BeatLevel[] {
  const compound = u === 8 && b > 3 && b % 3 === 0;
  return Array.from({ length: b }, (_, i): BeatLevel => (i === 0 ? 2 : compound && i % 3 !== 0 ? 3 : 1));
}
