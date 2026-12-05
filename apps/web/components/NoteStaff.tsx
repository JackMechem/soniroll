"use client";

import { useEffect, useRef } from "react";
import { Accidental, Formatter, Renderer, Stave, StaveNote, Voice } from "vexflow";
import { useMusicFontVersion } from "@/lib/musicFont";

/**
 * One note on a staff (Note Trainer's "Show: Staff", FB-37): a clef and a whole note, drawn with
 * VexFlow in the theme's colour and fitted to the box it's in (ledger lines and all).
 */

export type StaffClef = "treble" | "bass" | "alto";

/** A spelled note ("C#4", "Bb2") as VexFlow wants it, plus its accidental. `octaveUp` writes it an
    octave above where it sounds (guitar and bass parts). */
function vexKey(note: string, octaveUp: boolean): { key: string; accidental: string | null } | null {
  const m = /^([A-G])(#|b)?(-?\d+)$/.exec(note);
  if (!m) return null;
  const [, letter, acc, octave] = m;
  return { key: `${letter.toLowerCase()}${acc ?? ""}/${Number(octave) + (octaveUp ? 1 : 0)}`, accidental: acc ?? null };
}

export default function NoteStaff({
  note,
  clef,
  octaveUp = false,
  label,
  color,
  className = "",
}: {
  /** One spelling with its octave, e.g. "C#4" or "Db4". */
  note: string;
  clef: StaffClef;
  /** Written an octave above where it sounds, with the 8vb mark under the clef. */
  octaveUp?: boolean;
  /** Read out instead of the picture. */
  label: string;
  /** Defaults to the text colour. */
  color?: string;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const fontVersion = useMusicFontVersion();

  useEffect(() => {
    const el = ref.current;
    if (!el || !fontVersion) return;
    el.innerHTML = "";
    const spelled = vexKey(note, octaveUp);
    if (!spelled) return;

    const width = 96;
    const renderer = new Renderer(el, Renderer.Backends.SVG);
    renderer.resize(width, 240);
    const context = renderer.getContext();
    const stave = new Stave(0, 80, width);
    stave.addClef(clef, "default", octaveUp ? "8vb" : undefined);
    stave.setContext(context).draw();

    const staveNote = new StaveNote({ keys: [spelled.key], duration: "w", clef });
    if (spelled.accidental) staveNote.addModifier(new Accidental(spelled.accidental), 0);
    const voice = new Voice({ numBeats: 4, beatValue: 4 });
    voice.setStrict(false);
    voice.addTickables([staveNote]);
    new Formatter().joinVoices([voice]).format([voice], width - stave.getNoteStartX() - 20);
    voice.draw(context, stave);

    const svg = el.querySelector("svg");
    if (!svg) return;
    // Framed around the staff's middle line, so the staff stays put from note to note: room for
    // the clef (and the 8vb under it) and a couple of ledger lines either way, more when the note
    // goes further (the picture shrinks to fit). Measured from the notehead's place, not the
    // glyphs' boxes (a font glyph's box is its whole line height).
    const space = stave.getSpacingBetweenLines();
    const middle = stave.getYForLine(2);
    const noteY = staveNote.getYs()[0] ?? middle;
    const reach = Math.max(Math.abs(noteY - middle) + space * 1.5, space * 4.5);
    svg.setAttribute("viewBox", `-2 ${middle - reach} ${width + 4} ${reach * 2}`);
    svg.removeAttribute("width");
    svg.removeAttribute("height");
    svg.style.width = "100%";
    svg.style.height = "100%";
    svg.style.display = "block";
    // VexFlow sets black on the root; the theme's colour comes through `currentColor`.
    svg.setAttribute("fill", "currentColor");
    svg.setAttribute("stroke", "currentColor");
  }, [note, clef, octaveUp, fontVersion]);

  return <div ref={ref} role="img" aria-label={label} className={className} style={color ? { color } : undefined} />;
}

/** Note Trainer's clef choice: "auto" follows the instrument (and, on keyboards, the note). */
export type ClefChoice = "auto" | StaffClef;

export const CLEF_CHOICES: { value: ClefChoice; label: string }[] = [
  { value: "auto", label: "For the instrument" },
  { value: "treble", label: "Treble" },
  { value: "bass", label: "Bass" },
  { value: "alto", label: "Alto" },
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
