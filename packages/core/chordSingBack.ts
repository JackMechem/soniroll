/**
 * Guess the Chord's shared pieces (website and phone): spelling a round's chord from its root
 * (the revealed answer and the notes it played), and "Sing it" (FB-39) — you sing the chord's
 * notes back from the bottom up and the mic checks each one (any octave). Pure functions, so they
 * can be checked with a plain Node script.
 */
import { chordRoundParts, type ChordRound } from "./chords";
import { describePitch, frequencyToMidi, gradePitch, type Grade } from "./noteGrade";
import { parseNote } from "./noteRange";
import type { AccidentalStyle } from "./noteSpelling";
import { spellAbove } from "./rootlessVoicings";

/** How many letter names above the root each of a chord's intervals sits (a minor 3rd is 2
    letters up, a ♯9 is 1, a ♯11 is 3), so its notes are spelled from the root: G-7 is G B♭ D F,
    never G A♯ D F. A diminished 7th's 6th semitone is a double-flat 7th (6 letters up). */
const TONE_STEPS: Record<number, number> = {
  0: 0, 1: 1, 2: 1, 3: 2, 4: 2, 5: 3, 6: 4, 7: 4, 8: 4, 9: 5, 10: 6, 11: 6,
  13: 1, 14: 1, 15: 1, 17: 3, 18: 3, 21: 5,
};

/** A spelled note name with the octave of `midi` ("Bb" at MIDI 58 → "Bb3"; "Cb" at 59 → "Cb4"). */
function withOctave(name: string, midi: number): string {
  const acc = name[1] === "#" ? 1 : name[1] === "b" ? -1 : 0;
  return `${name}${Math.floor((midi - acc) / 12) - 1}`;
}

const ENHARMONIC_ROOT: Record<string, string> = {
  "C#": "Db", "D#": "Eb", "F#": "Gb", "G#": "Ab", "A#": "Bb",
  Db: "C#", Eb: "D#", Gb: "F#", Ab: "G#", Bb: "A#",
};

function chordTones(r: ChordRound, root: string) {
  return r.quality.intervals.map((iv) =>
    spellAbove(root, iv, r.quality.id === "dim7" && iv === 9 ? 6 : (TONE_STEPS[iv] ?? 0)),
  );
}
const spellingCost = (r: ChordRound, root: string) =>
  chordTones(r, root).reduce((sum, t) => sum + t.cost, 0);

/** A round's revealed answer and the notes it played, spelled from its root and quality. The
    root follows the accidental style ("C#", or "C#/Db" with Both), except where that spelling
    would need double sharps or flats in the chord and the other one doesn't (A♯ major is shown
    as B♭: B♭ D F, not A♯ C𝄪 E♯). */
export function spelledChordAnswer(r: ChordRound, style: AccidentalStyle, seq: number) {
  const parts = chordRoundParts(r, style, seq);
  const labels = parts.root.split("/");
  let root = labels[0];
  if (labels.length > 1) {
    if (spellingCost(r, labels[1]) < spellingCost(r, root)) root = labels[1];
  } else {
    const other = ENHARMONIC_ROOT[root];
    if (other && spellingCost(r, root) >= 2 && spellingCost(r, other) < spellingCost(r, root)) {
      root = other;
      parts.root = other;
    }
  }
  const notes = chordTones(r, root).map((t, i) => withOctave(t.name, r.rootMidi + r.quality.intervals[i]));
  if (r.bassPc !== null && parts.bass) {
    const bassMidi = parseNote(r.notes[0]) ?? r.rootMidi - 12;
    notes.unshift(withOctave(parts.bass.split("/")[0], bassMidi));
  }
  return { parts, notes };
}

/** A note name without its octave ("Bb3" → "Bb"). */
export const pitchName = (note: string) => note.replace(/-?\d+$/, "");

// ── Sing it ──────────────────────────────────────────────────────────────────────────────────

/** One round's progress: how many of its notes have been sung, whether a wrong one was held on
    the way, the pitch class just sung (holding it on isn't a wrong note), and the mic's steadiness
    count (`stable` frames in a row on the nearest note `last`). */
export type SingBackState = {
  sung: number;
  wrong: boolean;
  lastHitPc: number | null;
  stable: number;
  last: number | null;
};

export function newSingBack(): SingBackState {
  return { sung: 0, wrong: false, lastHitPc: null, stable: 0, last: null };
}

export type SingBackOptions = {
  /** How many readings in a row a pitch has to hold before it counts. */
  holdFrames: number;
  /** How far off pitch still counts as the right note. */
  toleranceCents: number;
};

/** What a mic reading did: nothing yet (still settling, or holding the note just sung), silence,
    the next note sung (`done` with the round's grade once every note is), or a wrong note held. */
export type SingBackEvent =
  | { kind: "none" }
  | { kind: "silence" }
  | { kind: "hit"; note: string; cents: number; done: boolean; grade: Grade | null }
  | { kind: "wrong"; note: string; cents: number };

/** Feeds one mic reading (`freq`, null for silence) into the round's state (changed in place).
    `targets` are the notes played, bass first (`ChordRound.notes`); each is matched in any octave.
    Once all are sung the round is right, or half credit if a wrong note was held on the way. A
    wrong note is reported once, when it has held for the hold time. */
export function singBackFrame(
  state: SingBackState,
  freq: number | null,
  targets: string[],
  opts: SingBackOptions,
): SingBackEvent {
  if (freq === null) {
    state.stable = 0;
    state.last = null;
    return { kind: "silence" };
  }
  const nearest = Math.round(frequencyToMidi(freq));
  const pc = ((nearest % 12) + 12) % 12;
  if (nearest === state.last) state.stable++;
  else {
    state.last = nearest;
    state.stable = 1;
  }
  if (state.stable < opts.holdFrames) return { kind: "none" };
  const target = targets[state.sung];
  if (!target) return { kind: "none" };
  const right = gradePitch(freq, target, { ignoreOctave: true, toleranceCents: opts.toleranceCents }) === "correct";
  const { note, cents } = describePitch(freq);
  if (right) {
    state.sung++;
    state.lastHitPc = pc;
    state.stable = 0;
    state.last = null;
    const done = state.sung >= targets.length;
    return { kind: "hit", note, cents, done, grade: done ? (state.wrong ? "partial" : "correct") : null };
  }
  // Still holding the note just sung, on the way to the next: not a wrong note.
  if (pc === state.lastHitPc) return { kind: "none" };
  if (state.stable === opts.holdFrames) {
    state.wrong = true;
    return { kind: "wrong", note, cents };
  }
  return { kind: "none" };
}
