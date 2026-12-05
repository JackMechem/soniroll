import type { TempoOptions } from '@jam-practice/core/liveTempo';

/**
 * Tempo Meter's options and the sums its screen and graph do, the same as the website's
 * (`apps/web/components/TempoMeter.tsx`, `components/tempometer/TempoGraph.tsx`,
 * `lib/tempoMeterTakes.ts`). Pure, so it can be checked outside the app.
 */

/** One reading on the graph: seconds since listening (or the take) started, and the tempo then
    (null = none). */
export type TempoPoint = { t: number; bpm: number | null };

/** The website's key and fields (its `inputDeviceId` is left alone: the phone uses its own mic). */
export const TEMPO_METER_SETTINGS_KEY = 'jam-practice-tempo-meter';
export const TEMPO_METER_DEFAULTS = {
  sensitivity: 'normal',
  /** Where the beat is read: a tune at 90 with eighth notes reads 90, not 180. */
  range: 'medium',
  /** How fast the reading follows a change. */
  response: 'steady',
  /** A tempo to aim for (0 = none): shown on the graph, with how far off you are. */
  target: 0,
  /** Seconds of the live graph. */
  graphSeconds: 30,
};

export const RANGES: Record<string, { label: string; minBpm: number; maxBpm: number; preferredBpm: number }> = {
  slow: { label: 'Slow (40–120)', minBpm: 40, maxBpm: 120, preferredBpm: 72 },
  medium: { label: 'Medium (60–200)', minBpm: 60, maxBpm: 200, preferredBpm: 110 },
  fast: { label: 'Fast (100–300)', minBpm: 100, maxBpm: 300, preferredBpm: 180 },
};
export const RESPONSES: Record<string, { label: string; windowSec: number; smoothingSec: number; jumpHoldSec: number }> = {
  quick: { label: 'Quick', windowSec: 5, smoothingSec: 0.5, jumpHoldSec: 0.6 },
  steady: { label: 'Steady', windowSec: 8, smoothingSec: 1.2, jumpHoldSec: 1.2 },
};
/** Quietest level that counts as playing, and how readily a soft note's start is heard. */
export const SENSITIVITIES: Record<string, { label: string; silenceRms: number; sensitivity: number }> = {
  low: { label: 'Low (noisy room)', silenceRms: 0.02, sensitivity: 0.35 },
  normal: { label: 'Normal', silenceRms: 0.006, sensitivity: 0.5 },
  high: { label: 'High (quiet input)', silenceRms: 0.002, sensitivity: 0.7 },
};
export const GRAPH_SPANS = [15, 30, 60, 120];

export function graphSpanLabel(s: number): string {
  return s < 60 ? `${s} seconds` : `${s / 60} minute${s === 60 ? '' : 's'}`;
}

/** What the detector is set up with: the same for listening and for working out a take. */
export type TempoAnalysisOptions = { silenceRms: number; sensitivity: number; tempo: Partial<TempoOptions> };

export function analysisOptions(settings: { sensitivity: string; range: string; response: string }): TempoAnalysisOptions {
  const sens = SENSITIVITIES[settings.sensitivity] ?? SENSITIVITIES.normal;
  const range = RANGES[settings.range] ?? RANGES.medium;
  const response = RESPONSES[settings.response] ?? RESPONSES.steady;
  return {
    silenceRms: sens.silenceRms,
    sensitivity: sens.sensitivity,
    tempo: {
      minBpm: range.minBpm,
      maxBpm: range.maxBpm,
      preferredBpm: range.preferredBpm,
      windowSec: response.windowSec,
      smoothingSec: response.smoothingSec,
      jumpHoldSec: response.jumpHoldSec,
    },
  };
}

/** "3 fast" / "2 slow" / "On tempo" against the target. */
export function againstTarget(bpm: number, target: number): { text: string; on: boolean } {
  const diff = Math.round(bpm - target);
  if (Math.abs(bpm - target) < 1.5) return { text: 'On tempo', on: true };
  return { text: diff > 0 ? `${diff} fast` : `${-diff} slow`, on: false };
}

/** The tempo at `t` seconds into a take (the last reading at or before it). */
export function tempoAt(points: TempoPoint[], t: number): number | null {
  let lo = 0;
  let hi = points.length - 1;
  if (hi < 0 || points[0].t > t) return null;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (points[mid].t <= t) lo = mid;
    else hi = mid - 1;
  }
  return points[lo].bpm;
}

/** Average, lowest and highest tempo over readings (rounded), or null with none. */
export function tempoSummary(points: TempoPoint[]): { average: number; low: number; high: number } | null {
  let sum = 0;
  let count = 0;
  let low = Infinity;
  let high = -Infinity;
  for (const p of points) {
    if (p.bpm === null) continue;
    sum += p.bpm;
    count++;
    low = Math.min(low, p.bpm);
    high = Math.max(high, p.bpm);
  }
  if (!count) return null;
  return { average: Math.round(sum / count), low: Math.round(low), high: Math.round(high) };
}

/** The graph's left margin (the scale's numbers) and its padding above and below. */
export const GRAPH_LEFT = 34;
export const GRAPH_PAD_Y = 10;

/**
 * The graph laid out `width` × `height`: the readings between `from` and `to` seconds as lines
 * (broken where there was no reading), the scale fitted to them and the target (at least 20 BPM
 * tall), its grid lines every 5, 10 or 20, and `x`/`y` to place anything else. As the website's
 * `TempoGraph`.
 */
export function layoutTempoGraph(points: TempoPoint[], from: number, to: number, target: number, width: number, height: number) {
  const shown = points.filter((p) => p.t >= from && p.t <= to);
  const values: number[] = [];
  for (const p of shown) if (p.bpm !== null) values.push(p.bpm);
  if (target > 0) values.push(target);
  let lo = 100;
  let hi = 120;
  if (values.length) {
    lo = Infinity;
    hi = -Infinity;
    for (const v of values) {
      lo = Math.min(lo, v);
      hi = Math.max(hi, v);
    }
  }
  const mid = (lo + hi) / 2;
  const span = Math.max(20, hi - lo + 8);
  lo = mid - span / 2;
  hi = mid + span / 2;
  const step = span > 80 ? 20 : span > 40 ? 10 : 5;
  const x = (t: number) => GRAPH_LEFT + ((t - from) / Math.max(0.001, to - from)) * (width - GRAPH_LEFT);
  const y = (bpm: number) => GRAPH_PAD_Y + (1 - (bpm - lo) / (hi - lo)) * (height - 2 * GRAPH_PAD_Y);

  const paths: string[] = [];
  let d = '';
  for (const p of shown) {
    if (p.bpm === null) {
      if (d) paths.push(d);
      d = '';
      continue;
    }
    d += `${d ? 'L' : 'M'}${x(p.t).toFixed(1)} ${y(p.bpm).toFixed(1)}`;
  }
  if (d) paths.push(d);

  const grid: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) grid.push(v);

  /** Seconds at a point `px` across the graph (for seeking), kept between `from` and `to`. */
  const timeAt = (px: number) => Math.max(from, Math.min(to, from + ((px - GRAPH_LEFT) / Math.max(1, width - GRAPH_LEFT)) * (to - from)));

  return { lo, hi, step, grid, paths, x, y, timeAt };
}
