import { useState } from 'react';
import { View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Svg, { Line, Path, Text as SvgText } from 'react-native-svg';

import { GRAPH_LEFT, layoutTempoGraph, type TempoPoint } from '@/lib/tempoMeter';
import { useAppTheme, withAlpha } from '@/theme/ThemeProvider';

const FONT = 'Geist_400Regular';

/**
 * Tempo over time, the website's `components/tempometer/TempoGraph.tsx` for the phone: the
 * readings between `from` and `to` seconds, the scale fitted to them (at least 20 BPM tall), the
 * target dashed, and for a take the playhead (tap or drag to move it). It fills the space it's
 * given (`style`), measured as it lays out.
 */
export function TempoGraph({
  points,
  from,
  to,
  target,
  playhead,
  onSeek,
  label,
}: {
  points: TempoPoint[];
  from: number;
  to: number;
  /** A tempo to aim for, drawn dashed (0 = none). */
  target: number;
  playhead?: number;
  onSeek?: (t: number) => void;
  label: string;
}) {
  const { colors } = useAppTheme();
  const [box, setBox] = useState({ w: 0, h: 0 });
  const W = Math.max(200, box.w);
  const H = Math.max(80, box.h);
  const g = layoutTempoGraph(points, from, to, target, W, H);

  const seek = (x: number) => onSeek?.(g.timeAt(x));
  const pan = Gesture.Pan()
    .runOnJS(true)
    .enabled(!!onSeek)
    .minDistance(0)
    .onBegin((e) => seek(e.x))
    .onUpdate((e) => seek(e.x));

  return (
    <GestureDetector gesture={pan}>
      <View
        accessible
        accessibilityRole="image"
        accessibilityLabel={label}
        style={{ flex: 1 }}
        onLayout={(e) => setBox({ w: Math.round(e.nativeEvent.layout.width), h: Math.round(e.nativeEvent.layout.height) })}
      >
        {box.w > 0 && box.h > 0 ? (
          <Svg width={W} height={H}>
            {g.grid.map((v) => (
              <Line key={`l${v}`} x1={GRAPH_LEFT} x2={W} y1={g.y(v)} y2={g.y(v)} stroke={withAlpha(colors.foreground, 0.08)} strokeWidth={1} />
            ))}
            {g.grid.map((v) => (
              <SvgText key={`t${v}`} x={GRAPH_LEFT - 6} y={g.y(v) + 4} textAnchor="end" fontSize={11} fontFamily={FONT} fill={colors.muted}>
                {String(v)}
              </SvgText>
            ))}
            {target > 0 ? (
              <Line x1={GRAPH_LEFT} x2={W} y1={g.y(target)} y2={g.y(target)} stroke={colors.muted} strokeDasharray="5 5" strokeWidth={1.5} />
            ) : null}
            {g.paths.map((d, i) => (
              <Path key={i} d={d} fill="none" stroke={colors.accent} strokeWidth={2.5} strokeLinejoin="round" strokeLinecap="round" />
            ))}
            {playhead !== undefined && playhead >= from && playhead <= to ? (
              <Line x1={g.x(playhead)} x2={g.x(playhead)} y1={0} y2={H} stroke={colors.foreground} strokeWidth={1.5} />
            ) : null}
          </Svg>
        ) : null}
      </View>
    </GestureDetector>
  );
}
