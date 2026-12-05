"use client";

import { useEffect, useRef } from "react";
import { Accidental, Formatter, Renderer, Stave, StaveNote, Voice } from "vexflow";
import { type StaffClef, vexStaffKey } from "@jam-practice/core/noteStaff";
import { useMusicFontVersion } from "@/lib/musicFont";

/**
 * One note on a staff (Note Trainer's "Show: Staff", FB-37): a clef and a whole note, drawn with
 * VexFlow in the theme's colour and fitted to the box it's in (ledger lines and all).
 */

// The clef logic is shared with the phone app (`@jam-practice/core/noteStaff`).
export { CLEF_CHOICES, staffFor, type ClefChoice, type StaffClef } from "@jam-practice/core/noteStaff";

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
    const spelled = vexStaffKey(note, octaveUp);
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
