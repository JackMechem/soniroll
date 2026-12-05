import { type StaffClef, vexStaffKey } from '@jam-practice/core/noteStaff';
import { Accidental, Formatter, Stave, StaveNote, Voice } from 'vexflow/core';

import { createNativeContext, flattenTree, installVexFlowNative, type DrawItem } from './vexflowNative';

/**
 * One note on a staff (Note Trainer's "Show the note as: Staff", FB-37): a clef and a whole note,
 * laid out with the same VexFlow calls as the website's `apps/web/components/NoteStaff.tsx`, drawn
 * by `components/NoteStaff.tsx`.
 *
 * The picture is framed around the staff's middle line, from the notehead's place (VexFlow's glyph
 * boxes are a font's whole line height, so bounding boxes can't be used): room for the clef (and the
 * 8vb under it) and a couple of ledger lines either way, more when the note goes further, so the
 * staff holds still from note to note and only shrinks for notes far off it.
 */

const WIDTH = 96;

export type NoteStaffDrawing = {
  items: DrawItem[];
  /** The frame, in VexFlow's units: `x y width height` for the `<Svg>`'s viewBox. */
  viewBox: string;
};

export function renderNoteStaff(note: string, clef: StaffClef, octaveUp: boolean): NoteStaffDrawing | null {
  const spelled = vexStaffKey(note, octaveUp);
  if (!spelled) return null;
  installVexFlowNative(); // before the note is made: it measures its glyphs
  const { context, root } = createNativeContext();
  context.resize(WIDTH, 240);
  const stave = new Stave(0, 80, WIDTH);
  stave.addClef(clef, 'default', octaveUp ? '8vb' : undefined);
  stave.setContext(context).draw();

  const staveNote = new StaveNote({ keys: [spelled.key], duration: 'w', clef });
  if (spelled.accidental) staveNote.addModifier(new Accidental(spelled.accidental), 0);
  const voice = new Voice({ numBeats: 4, beatValue: 4 });
  voice.setStrict(false);
  voice.addTickables([staveNote]);
  new Formatter().joinVoices([voice]).format([voice], WIDTH - stave.getNoteStartX() - 20);
  voice.draw(context, stave);

  const space = stave.getSpacingBetweenLines();
  const middle = stave.getYForLine(2);
  const noteY = staveNote.getYs()[0] ?? middle;
  const reach = Math.max(Math.abs(noteY - middle) + space * 1.5, space * 4.5);
  return { items: flattenTree(root), viewBox: `-2 ${middle - reach} ${WIDTH + 4} ${reach * 2}` };
}
