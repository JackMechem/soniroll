import type { StaffClef } from '@jam-practice/core/noteStaff';
import { useMemo } from 'react';
import { View } from 'react-native';
import Svg from 'react-native-svg';

import { NotationItems } from '@/components/notation/NotationItems';
import { renderNoteStaff } from '@/lib/notation/noteStaffNotation';
import { useAppTheme } from '@/theme/ThemeProvider';

/**
 * One note on a staff (Note Trainer's "Show the note as: Staff", FB-37) — the phone's version of
 * the website's `components/NoteStaff.tsx`: a clef and a whole note (VexFlow, through
 * `lib/notation/noteStaffNotation.ts`) in the theme's text colour, or `color` (the grade colour
 * once a note is graded), fitted into a `size` square.
 */
export function NoteStaff({
  note,
  clef,
  octaveUp = false,
  label,
  color,
  size,
}: {
  /** One spelling with its octave, e.g. "C#4" or "Db4". */
  note: string;
  clef: StaffClef;
  /** Written an octave above where it sounds, with the 8vb mark under the clef. */
  octaveUp?: boolean;
  /** Read out instead of the picture. */
  label: string;
  color?: string;
  size: number;
}) {
  const { colors } = useAppTheme();
  const drawing = useMemo(() => renderNoteStaff(note, clef, octaveUp), [note, clef, octaveUp]);
  const ink = color ?? colors.foreground;
  return (
    <View accessible accessibilityRole="image" accessibilityLabel={label} style={{ width: size, height: size }}>
      {drawing ? (
        <Svg width={size} height={size} viewBox={drawing.viewBox}>
          <NotationItems items={drawing.items} ink={ink} muted={colors.muted} />
        </Svg>
      ) : null}
    </View>
  );
}
