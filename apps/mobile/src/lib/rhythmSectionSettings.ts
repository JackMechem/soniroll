import type { BassFeel, BassTouch } from '@jam-practice/core/bassLine';
import type { CompStyle } from '@jam-practice/core/comping';
import { DEFAULT_DRUM_CONFIG, type DrumConfig } from '@jam-practice/core/drums';
import type { ClaveChoice, ClaveSide, HandChoice } from '@jam-practice/core/drumStyles';

import type { CompInstrument } from '@/lib/compSounds';
import type { BassSwing } from '@/lib/rhythmSectionEngine';

// Rhythm Section's saved settings, shared by its screen and Jam Practice's backing track (as on the
// website, `apps/web/lib/rhythmSectionSettings.ts`). The website's two settings keys and defaults,
// so settings follow you between the two: the tune, bass, chords, swing drummer and mix under Bass
// Genius's key, the groove (style, tempo per style, clave, fills, kit faders) under the Drum
// Generator's. Fields only the website uses (the tab, the bass players) are kept as they are.

export type BandSettings = {
  tab: 'play' | 'players';
  /** No chart (the drums on their own), one of your charts, or a typed progression. "" = never
      picked: "A chart", or "No chart" for someone with no charts. */
  source: '' | 'none' | 'chart' | 'typed';
  chartId: string;
  typedText: string;
  typedKey: string;
  typedMeter: '4/4' | '3/4';
  bass: boolean;
  /** "computer", or the id of a bass player (who plays from their transcriptions). */
  player: string;
  playerMode: 'copy' | 'learn';
  feel: BassFeel;
  touch: BassTouch;
  /** Bass Genius's tempo (0 = never set): the swing styles' tempo until one is set per style. */
  bpm: number;
  /** 0 = keep going until stopped. */
  choruses: number;
  countIn: boolean;
  click: boolean;
  swing: BassSwing;
  volume: number;
  room: boolean;
  /** Chords under the bass: off, or a piano / Rhodes comping the changes. */
  chords: 'off' | CompInstrument;
  chordStyle: CompStyle;
  chordVolume: number;
  /** "off" or on ("sticks"; an old "brushes" counts as on). With no chart the drums always play. */
  drums: string;
  drumsVolume: number;
  drumsComping: boolean;
  drumConfig: DrumConfig;
  clickVolume: number;
  roomAmount: number;
  /** "" = the chart's own key. */
  transposeKey: string;
  showChart: boolean;
};

export const BAND_KEY = 'jam-practice-bass-genius';
export const BAND_DEFAULTS: BandSettings = {
  tab: 'play',
  source: '',
  chartId: '',
  typedText: 'ii7 | V7 | Imaj7 | %',
  typedKey: 'C',
  typedMeter: '4/4',
  bass: true,
  player: 'computer',
  playerMode: 'copy',
  feel: 'walking',
  touch: 'medium',
  bpm: 0,
  choruses: 0,
  countIn: true,
  click: false,
  swing: 'auto',
  volume: 0.85,
  room: true,
  chords: 'off',
  chordStyle: 'comp',
  chordVolume: 0.6,
  clickVolume: 0.6,
  drums: 'sticks',
  drumsVolume: 0.7,
  drumsComping: false,
  drumConfig: DEFAULT_DRUM_CONFIG,
  roomAmount: 0.5,
  transposeKey: '',
  showChart: true,
};

export type GrooveSettings = {
  /** "" = never picked: swing with a chart, bossa nova without. Old "swing-comping" reads as
      Medium swing with comping. */
  style: string;
  tempos: Record<string, number>;
  claves: Record<string, ClaveSide>;
  claveOnBlock: boolean;
  crossSticks: Record<string, ClaveChoice>;
  blocks: Record<string, ClaveChoice>;
  hands: Record<string, HandChoice>;
  fillEvery: number;
  variation: number;
  humanize: number;
  countIn: boolean;
  /** Each kit part's fader, 0–1 (0.5 = as recorded); missing = 0.5. */
  parts: Record<string, number>;
};

export const GROOVE_KEY = 'jam-practice-drum-generator';
export const GROOVE_DEFAULTS: GrooveSettings = {
  style: '',
  tempos: {},
  claves: {},
  claveOnBlock: false,
  crossSticks: {},
  blocks: {},
  hands: {},
  fillEvery: 8,
  variation: 0.5,
  humanize: 0.5,
  countIn: true,
  parts: {},
};
