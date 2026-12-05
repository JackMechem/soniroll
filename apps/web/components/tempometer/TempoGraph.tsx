"use client";

import { useEffect, useRef, useState } from "react";
import type { TempoPoint } from "@/lib/tempoMeterEngine";

const H = 160;
const LEFT = 34;
const PAD_Y = 10;

/**
 * Tempo over time: a line of the readings between `from` and `to` seconds, the scale fitted to
 * them (at least 20 BPM tall), the target tempo dashed, and for a take the playhead (click or drag
 * to move it).
 */
export default function TempoGraph({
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
  const ref = useRef<SVGSVGElement>(null);
  // Drawn at its real width, so the scale's numbers stay a readable size.
  const [W, setW] = useState(600);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setW(Math.max(200, Math.round(entry.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const shown = points.filter((p) => p.t >= from && p.t <= to);
  const values = shown.flatMap((p) => (p.bpm === null ? [] : [p.bpm]));
  if (target > 0) values.push(target);
  let lo = values.length ? Math.min(...values) : 100;
  let hi = values.length ? Math.max(...values) : 120;
  const mid = (lo + hi) / 2;
  const span = Math.max(20, hi - lo + 8);
  lo = mid - span / 2;
  hi = mid + span / 2;
  const step = span > 80 ? 20 : span > 40 ? 10 : 5;
  const x = (t: number) => LEFT + ((t - from) / Math.max(0.001, to - from)) * (W - LEFT);
  const y = (bpm: number) => PAD_Y + (1 - (bpm - lo) / (hi - lo)) * (H - 2 * PAD_Y);

  // The line, broken where there was no reading.
  const paths: string[] = [];
  let d = "";
  for (const p of shown) {
    if (p.bpm === null) {
      if (d) paths.push(d);
      d = "";
      continue;
    }
    d += `${d ? "L" : "M"}${x(p.t).toFixed(1)} ${y(p.bpm).toFixed(1)}`;
  }
  if (d) paths.push(d);

  const grid: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) grid.push(v);

  function seekAt(clientX: number) {
    const svg = ref.current;
    if (!svg || !onSeek) return;
    const box = svg.getBoundingClientRect();
    const px = ((clientX - box.left) / box.width) * W;
    onSeek(Math.max(from, Math.min(to, from + ((px - LEFT) / (W - LEFT)) * (to - from))));
  }

  return (
    <svg
      ref={ref}
      viewBox={`0 0 ${W} ${H}`}
      height={H}
      className={`block w-full select-none ${onSeek ? "cursor-pointer touch-none" : ""}`}
      role="img"
      aria-label={label}
      onPointerDown={(e) => {
        if (!onSeek) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        seekAt(e.clientX);
      }}
      onPointerMove={(e) => {
        if (onSeek && e.buttons) seekAt(e.clientX);
      }}
    >
      {grid.map((v) => (
        <g key={v}>
          <line x1={LEFT} x2={W} y1={y(v)} y2={y(v)} stroke="currentColor" strokeOpacity={0.08} />
          <text x={LEFT - 6} y={y(v) + 4} textAnchor="end" fontSize={11} fill="var(--muted)" className="tabular-nums">
            {v}
          </text>
        </g>
      ))}
      {target > 0 && <line x1={LEFT} x2={W} y1={y(target)} y2={y(target)} stroke="var(--muted)" strokeDasharray="5 5" strokeWidth={1.5} />}
      {paths.map((p, i) => (
        <path key={i} d={p} fill="none" stroke="var(--accent)" strokeWidth={2.5} strokeLinejoin="round" strokeLinecap="round" />
      ))}
      {playhead !== undefined && playhead >= from && playhead <= to && (
        <line x1={x(playhead)} x2={x(playhead)} y1={0} y2={H} stroke="var(--foreground)" strokeWidth={1.5} />
      )}
    </svg>
  );
}
