// Rhythm Section's band playing a chart from somewhere else (Jam Practice's backing track, FB-40):
// your saved Rhythm Section style, bass, chords, drums and mix, with the Computer on bass (your
// bass players need their transcriptions loaded, which only Rhythm Section does).

import { beatsInMeter, type PerformedBeat } from "@/lib/bassLine";
import { compReady, loadComp, setCompRoom, setCompVolume, type CompInstrument } from "@/lib/compSounds";
import { drumConfigOf, type DrumVoice } from "@/lib/drums";
import { ALL_VOICES, loadDrums, setDrumsRoom, setDrumsVolume } from "@/lib/drumSounds";
import { styleById, type ClaveChoice, type ClaveSide, type GrooveOptions, type HandChoice } from "@/lib/drumStyles";
import type { IRealSong } from "@/lib/iRealPro";
import { startRhythmSection, type RhythmSectionRun } from "@/lib/rhythmSectionEngine";
import type { BandSettings, GrooveSettings } from "@/lib/rhythmSectionSettings";
import { loadUprightBass, setUprightBassRoom, setUprightBassVolume } from "@/lib/uprightBass";
import { KIT_PARTS, PART_DEFAULT, partGain } from "@jam-practice/core/drumKit";

export type BackingTrackStart = {
  band: BandSettings;
  groove: GrooveSettings;
  song: IRealSong;
  bpm: number;
  /** Bars of count-in before the band comes in (0 = none). */
  countInBars: number;
  onBeat: (beat: number, info: PerformedBeat | null) => void;
  onEnd: () => void;
};

/** Loads the sounds the band needs, then starts it. Resolves to the run (to stop it), or throws if
    the sounds couldn't load. */
export async function startBackingTrack(o: BackingTrackStart): Promise<RhythmSectionRun> {
  const { band, groove, song } = o;
  const stored = groove.style === "swing-comping" ? "medium-swing" : groove.style;
  const style = styleById(stored || (beatsInMeter(song.timeSignature) === 3 ? "jazz-waltz" : "medium-swing"));
  const clave: ClaveSide = groove.claves[style.id] ?? style.clave?.written ?? "2-3";
  const crossStick: ClaveChoice = groove.crossSticks[style.id] ?? "style";
  const block: ClaveChoice = groove.blocks[style.id] ?? (groove.claveOnBlock && style.clave ? "style" : "off");
  const hand: HandChoice = groove.hands[style.id] ?? "style";
  const grooveOpts: GrooveOptions = { clave, crossStick, block, hand, fillEvery: groove.fillEvery, variation: groove.variation };
  const chords: "off" | CompInstrument = band.chords === "off" ? "off" : band.chords === "rhodes" ? "rhodes" : "piano";
  const drumsOn = band.drums !== "off";
  const voiceGains: Partial<Record<DrumVoice, number>> = {};
  for (const p of KIT_PARTS) for (const v of p.voices) voiceGains[v] = partGain(groove.parts[p.id] ?? PART_DEFAULT);

  await Promise.all([
    band.bass ? loadUprightBass() : Promise.resolve(),
    drumsOn ? loadDrums("sticks", undefined, ALL_VOICES) : Promise.resolve(),
    chords !== "off" ? loadComp(chords).catch(() => undefined) : Promise.resolve(),
  ]);
  const room = band.room ? band.roomAmount : 0;
  setUprightBassVolume(band.volume);
  setUprightBassRoom(room);
  setDrumsVolume(band.drumsVolume);
  setDrumsRoom(room);
  setCompVolume(band.chordVolume);
  setCompRoom(room);

  const seed = () => Math.floor(Math.random() * 2 ** 31);
  return startRhythmSection({
    song,
    bass: band.bass,
    line: { player: "computer", feel: band.feel, touch: band.touch, styleMode: "copy" },
    style: null,
    model: null,
    groove: style,
    grooveOpts,
    drums: drumsOn,
    drumsComping: band.drumsComping || groove.style === "swing-comping",
    drumConfig: drumConfigOf(band.drumConfig),
    humanize: groove.humanize,
    voiceGains,
    bpm: o.bpm,
    seed: seed(),
    grooveSeed: seed(),
    choruses: 0,
    countIn: o.countInBars > 0,
    countInBars: o.countInBars,
    click: false,
    clickVolume: band.clickVolume,
    swing: band.swing,
    comp: chords !== "off" && compReady(chords) ? { instrument: chords, style: band.chordStyle } : null,
    onBeat: o.onBeat,
    onEnd: o.onEnd,
  });
}
