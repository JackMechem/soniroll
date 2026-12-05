/**
 * Note Trainer's notes on a staff (FB-37): which clef a note is shown in, and the note as VexFlow
 * wants it. Pure; the website draws it in `apps/web/components/NoteStaff.tsx`, the phone in
 * `apps/mobile/src/lib/notation/noteStaffNotation.ts`.
 */

export type StaffClef = "treble" | "bass" | "alto";

/** Note Trainer's clef choice: "auto" follows the instrument (and, on keyboards, the note). */
export type ClefChoice = "auto" | StaffClef;

export const CLEF_CHOICES: { value: ClefChoice; label: string }[] = [
  { value: "auto", label: "For the instrument" },
  { value: "treble", label: "Treble" },
  { value: "bass", label: "Bass" },
  { value: "alto", label: "Alto" },
];

/** How Note Trainer shows each note (`noteDisplay`): its name, on a staff, or both. */
export type NoteDisplay = "name" | "staff" | "both";

export const NOTE_DISPLAYS: { value: NoteDisplay; label: string }[] = [
  { value: "name", label: "Name" },
  { value: "staff", label: "Staff" },
  { value: "both", label: "Both" },
];

const BASS_CLEF_INSTRUMENTS = new Set(["bass4", "bass5", "cello", "trombone"]);
/** Parts written an octave above where they sound. */
const OCTAVE_UP_INSTRUMENTS = new Set(["bass4", "bass5", "guitar"]);
const TREBLE_INSTRUMENTS = new Set(["guitar", "ukulele", "violin", "trumpet", "altosax", "tenorsax", "flute", "clarinet"]);

/** The clef a note is shown in, and whether it's written an octave up. Keyboards (and a custom
    range) use bass clef below middle C and treble from there up, like a grand staff. */
export function staffFor(choice: ClefChoice, instrumentId: string, note: string): { clef: StaffClef; octaveUp: boolean } {
  const octaveUp = OCTAVE_UP_INSTRUMENTS.has(instrumentId);
  if (choice !== "auto") return { clef: choice, octaveUp };
  if (BASS_CLEF_INSTRUMENTS.has(instrumentId)) return { clef: "bass", octaveUp };
  if (instrumentId === "viola") return { clef: "alto", octaveUp };
  if (TREBLE_INSTRUMENTS.has(instrumentId)) return { clef: "treble", octaveUp };
  const octave = Number(/(-?\d+)$/.exec(note)?.[1] ?? 4);
  return { clef: octave < 4 ? "bass" : "treble", octaveUp };
}

/** A spelled note ("C#4", "Bb2") as VexFlow wants it ("c#/4"), plus its accidental. `octaveUp`
    writes it an octave above where it sounds (guitar and bass parts). */
export function vexStaffKey(note: string, octaveUp: boolean): { key: string; accidental: string | null } | null {
  const m = /^([A-G])(#|b)?(-?\d+)$/.exec(note);
  if (!m) return null;
  const [, letter, acc, octave] = m;
  return { key: `${letter.toLowerCase()}${acc ?? ""}/${Number(octave) + (octaveUp ? 1 : 0)}`, accidental: acc ?? null };
}
