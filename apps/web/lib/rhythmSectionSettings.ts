// Rhythm Section's saved settings: what they hold and their defaults, shared by the tool and by
// anything else that plays its band (Jam Practice's backing track).

import type { BassFeel, BassTouch } from "@/lib/bassLine";
import type { BassSwing } from "@/lib/rhythmSectionEngine";
import type { CompInstrument } from "@/lib/compSounds";
import type { CompStyle } from "@/lib/comping";
import { DEFAULT_DRUM_CONFIG, type DrumConfig } from "@/lib/drums";
import type { ClaveChoice, ClaveSide, HandChoice } from "@/lib/drumStyles";

// Settings live under the two old tools' keys, so nobody's saved settings are lost: the tune, bass,
// chords, swing drummer and mix under Bass Genius's, the groove (style, tempo per style, clave,
// fills, kit faders) under the Drum Generator's.

export type BandSettings = {
  /** Play along, or manage bass players and their transcriptions. */
  tab: "play" | "players";
  /** No chart (the drums on their own), one of your charts, or a progression typed in. "" = never
      picked: "A chart", or "No chart" for someone with no charts. */
  source: "" | "none" | "chart" | "typed";
  chartId: string;
  /** The typed progression — chord names or roman numerals, "|" between bars. */
  typedText: string;
  /** Key the typed numerals are in (a `KEY_NAMES` entry). */
  typedKey: string;
  typedMeter: "4/4" | "3/4";
  /** Whether the bass plays. */
  bass: boolean;
  /** "computer", or the id of one of your bass players (who plays from their transcriptions). */
  player: string;
  /** For one of your players: copy phrases from their transcriptions, or write new lines in
      their style. */
  playerMode: "copy" | "learn";
  feel: BassFeel;
  touch: BassTouch;
  /** Bass Genius's tempo (0 = never set). Tempos are kept per style now (`GrooveSettings.tempos`);
      this is only read as the swing styles' tempo until one is set there. */
  bpm: number;
  /** 0 = keep going until stopped. */
  choruses: number;
  countIn: boolean;
  click: boolean;
  /** Off-beat eighths pushed late; "auto" follows the tempo. */
  swing: BassSwing;
  volume: number;
  room: boolean;
  /** Chords under the bass: off, or a piano / Rhodes comping the changes. */
  chords: "off" | CompInstrument;
  chordStyle: CompStyle;
  chordVolume: number;
  /** "off" or the drums on ("sticks"; an old saved "brushes" counts as on). Only with a chart —
      with none, the drums always play. */
  drums: string;
  drumsVolume: number;
  /** The swing drummer comping (snare chatter, accents marking sections) or just keeping time. */
  drumsComping: boolean;
  /** The drum settings dialog's values (the swing drummer). */
  drumConfig: DrumConfig;
  /** Hi-hat click level, 0–1. */
  clickVolume: number;
  /** How much room sound (reverb), 0–1, when Room is on. */
  roomAmount: number;
  /** "" = the chart's own key. */
  transposeKey: string;
  /** Desktop: the chord chart beside the bass line (or hidden). */
  showChart: boolean;
};

/** Bass Genius's settings key (Rhythm Section's tune, bass, chords and mix). */
export const BAND_KEY = "jam-practice-bass-genius";
export const BAND_DEFAULTS: BandSettings = {
  tab: "play",
  source: "",
  chartId: "",
  typedText: "ii7 | V7 | Imaj7 | %",
  typedKey: "C",
  typedMeter: "4/4",
  bass: true,
  player: "computer",
  playerMode: "copy",
  feel: "walking",
  touch: "medium",
  bpm: 0,
  choruses: 0,
  countIn: true,
  click: false,
  swing: "auto",
  volume: 0.85,
  room: true,
  chords: "off",
  chordStyle: "comp",
  chordVolume: 0.6,
  clickVolume: 0.6,
  drums: "sticks",
  drumsVolume: 0.7,
  drumsComping: false,
  drumConfig: DEFAULT_DRUM_CONFIG,
  roomAmount: 0.5,
  transposeKey: "",
  showChart: true,
};

export type GrooveSettings = {
  /** The drum style ("" = never picked: swing with a chart, bossa nova without). The old "Swing
      with comping" style reads as Medium swing with comping. */
  style: string;
  /** Tempo per style (each style keeps its own). */
  tempos: Record<string, number>;
  /** Clave direction per style (styles in clave). */
  claves: Record<string, ClaveSide>;
  /** Old single switch (clave on the woodblock); read as `blocks` "style" when that's unset. */
  claveOnBlock: boolean;
  /** Per style: what the cross-stick plays, what the woodblock plays, the timekeeping instrument. */
  crossSticks: Record<string, ClaveChoice>;
  blocks: Record<string, ClaveChoice>;
  hands: Record<string, HandChoice>;
  /** A fill every this many bars; 0 = none. */
  fillEvery: number;
  /** 0–1: how often the drummer moves off the basic pattern. */
  variation: number;
  /** 0–1: timing looseness and level variation. */
  humanize: number;
  countIn: boolean;
  /** Each kit part's fader, 0–1 (0.5 = as recorded, 1 = +6 dB, 0 = off); missing = 0.5. */
  parts: Record<string, number>;
};

/** The Drum Generator's settings key (Rhythm Section's groove). */
export const GROOVE_KEY = "jam-practice-drum-generator";
export const GROOVE_DEFAULTS: GrooveSettings = {
  style: "",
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

