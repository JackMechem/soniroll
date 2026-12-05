"use client";

import { useEffect, useSyncExternalStore } from "react";
import BeatIndicator from "@/components/BeatIndicator";
import {
  BIG_PRIMARY,
  BIG_SECONDARY,
  TempoHero,
  TempoNoteConversionHint,
  TempoNoteValuePicker,
} from "@/components/MeterFields";
import StructureEditor, { StructureEmptyHint } from "@/components/StructureEditor";
import {
  MeterQuickPicks,
  OptionGroup,
  SUB_LABELS,
  Segmented,
  SoundPicker,
  StepperPill,
  SubdivisionPicker,
  TimeSignatureControl,
} from "@/components/metronome/MetronomeOptions";
import { PoolPill } from "@/components/reward/Reward";
import Hint from "@/components/Hint";
import { SettingChip, SettingsBar } from "@/components/SettingsBar";
import { MeterIcon, NoteIcon, SpeakerIcon } from "@/components/tools";
import ToolLayout from "@/components/ToolLayout";
import KeyHint from "@/components/KeyHint";
import { BeatLevel, CLICK_SOUNDS, DEFAULT_CLICK_SOUND_ID } from "@/lib/clickEngine";
import { MAX_BEATS } from "@/lib/meters";
import {
  NEXT_LEVEL,
  clampBpm,
  defaultAccents,
  defaultSubAccents,
  nearestNoteValue,
  useTapTempo,
} from "@/lib/meterControls";
import {
  EMPTY_STRUCTURE,
  type Structure,
  cycleSectionAccent,
  cycleSectionSubAccent,
  sectionAt,
} from "@/lib/structure";
import {
  getMetronomeServerSnapshot,
  getMetronomeSnapshot,
  startMetronome,
  stopMetronome,
  subscribeMetronome,
  updateMetronomeSettings,
  updateMetronomeRandom,
  updateMetronomeStructure,
} from "@/lib/metronomeEngine";
import {
  DEFAULT_RANDOM_POOL,
  MAX_RANDOM_BARS,
  MIN_RANDOM_BARS,
  type Meter,
  RANDOM_METER_CHOICES,
  meterKey,
  randomMeterAccents,
  randomPool,
} from "@/lib/randomMeters";
import { useSyncedSettings } from "@/lib/useSyncedSettings";
import { useSpaceToggle } from "@/lib/useSpaceToggle";
import { useToolActivity } from "@/lib/toolTime";
import { toolPresets } from "@/lib/toolPresets";

const DEFAULT_BPM = 100;

const SETTINGS_KEY = "jam-practice-metronome";
const DEFAULT_SETTINGS = {
  bpm: DEFAULT_BPM,
  beatsPerBar: 4,
  beatUnit: 4,
  accents: [2, 1, 1, 1] as BeatLevel[],
  subdivision: 1,
  subAccents: [] as BeatLevel[],
  volume: 0.8,
  soundId: DEFAULT_CLICK_SOUND_ID,
  // A "structure" chains bars of *different* meters in a fixed, looping sequence (e.g. 2 bars of
  // 11/8, then a bar of 12/8, then a bar of 15/8) instead of one fixed meter for the whole run —
  // see lib/structure.ts. Off by default; every field above this point keeps behaving exactly as
  // it always has while it's off.
  useStructure: false,
  structure: EMPTY_STRUCTURE as Structure,
  // Defaults to the quarter note explicitly (rather than `null`, "match the beat unit") per a
  // direct request — most real metronomes read as "quarter note = 110" by default, not a generic
  // "beat unit" label, even though the two mean the same thing while the meter's own beat unit is
  // already a quarter note (the default `beatUnit` above). `null` still means "match the beat
  // unit" for anyone who explicitly picks it — the persisted override lets the tempo number
  // instead refer to a *different* note value than the beat unit, e.g. "quarter note = 275" while
  // the meter itself is in 4/8 (so the engine actually clicks eighth notes at 550). See
  // `convertTempo` in lib/meterControls.ts.
  tempoNoteValue: 4 as number | null,
  // "Random meters" (FB-34): every `randomBars` bars the meter changes to one picked at random from
  // `randomPool` ("7/8" keys; empty means all of them), showing the next one ahead. Its own flag
  // beside `useStructure` (the two are never on together) so older saved settings keep meaning
  // what they did.
  randomMeters: false,
  randomPool: DEFAULT_RANDOM_POOL as string[],
  randomBars: 2,
};

type MeterMode = "single" | "structure" | "random";

export default function Metronome() {
  const [settings, updateSettings] = useSyncedSettings(
    SETTINGS_KEY,
    DEFAULT_SETTINGS,
  );
  const bpm = clampBpm(settings.bpm);
  const beatsPerBar = Math.min(
    MAX_BEATS,
    Math.max(1, Math.round(settings.beatsPerBar)),
  );
  const beatUnit = nearestNoteValue(settings.beatUnit);
  const { subdivision, volume, soundId, structure, tempoNoteValue, randomMeters } = settings;
  const useStructure = settings.useStructure && !randomMeters;
  const meterMode: MeterMode = randomMeters ? "random" : useStructure ? "structure" : "single";
  const setMeterMode = (mode: MeterMode) => updateSettings({ useStructure: mode === "structure", randomMeters: mode === "random" });
  const randomBars = Math.min(MAX_RANDOM_BARS, Math.max(MIN_RANDOM_BARS, Math.round(settings.randomBars) || 2));
  const accents = defaultAccents(beatsPerBar, settings.accents);
  const subAccents = defaultSubAccents(beatsPerBar, subdivision, settings.subAccents);
  const setBpm = (value: number) => updateSettings({ bpm: clampBpm(value) });
  const setBeatUnit = (beatUnit: number) => updateSettings({ beatUnit });
  const setSubdivision = (subdivision: number) =>
    updateSettings({ subdivision });
  const setVolume = (volume: number) => updateSettings({ volume });
  const setSoundId = (soundId: string) => updateSettings({ soundId });
  const setStructure = (structure: Structure) => updateSettings({ structure });
  const setTempoNoteValue = (tempoNoteValue: number | null) => updateSettings({ tempoNoteValue });
  // The actual engine — click scheduling, running state, current beat/sub, and structure
  // advancement — lives in `lib/metronomeEngine.ts`, a plain module independent of this
  // component's own mount lifecycle (see that file's own doc comment for why). This component is
  // just a view over it: push settings in whenever they change, read the live snapshot back out.
  const engineState = useSyncExternalStore(
    subscribeMetronome,
    getMetronomeSnapshot,
    getMetronomeServerSnapshot,
  );
  const { running, currentBeat, currentSub } = engineState;
  // Counts as practice in the Shed Log while it runs.
  useToolActivity("/metronome", running);

  useEffect(() => {
    updateMetronomeSettings({
      bpm,
      beatsPerBar,
      beatUnit,
      accents,
      subdivision,
      subAccents,
      volume,
      soundId,
      tempoNoteValue,
    });
  }, [bpm, beatsPerBar, beatUnit, accents, subdivision, subAccents, volume, soundId, tempoNoteValue]);

  useEffect(() => {
    updateMetronomeStructure({ useStructure, structure });
  }, [useStructure, structure]);

  useEffect(() => {
    updateMetronomeRandom({ on: randomMeters, pool: settings.randomPool, bars: randomBars });
  }, [randomMeters, settings.randomPool, randomBars]);

  function toggleRandomMeter(meter: Meter) {
    // Starts from what's really in play (an empty pool plays all of them).
    const keys = randomPool(settings.randomPool).map(meterKey);
    const key = meterKey(meter);
    updateSettings({ randomPool: keys.includes(key) ? keys.filter((k) => k !== key) : [...keys, key] });
  }
  const savedPool = settings.randomPool.filter((k) => RANDOM_METER_CHOICES.some((m) => meterKey(m) === k));
  const randomMeter = engineState.randomMeter;
  const canStart = !useStructure || structure.form.length > 0;

  function start() {
    if (!canStart) return;
    startMetronome();
  }

  const stop = stopMetronome;

  useSpaceToggle(running ? stop : start);
  const tap = useTapTempo(setBpm);

  function changeBeats(n: number) {
    updateSettings({ beatsPerBar: n, accents: defaultAccents(n, accents) });
  }

  function cycleBeat(index: number) {
    updateSettings({
      accents: accents.map((level, i) =>
        i === index ? NEXT_LEVEL[level] : level,
      ),
    });
  }

  function cycleSub(beatIndex: number, subIndex: number) {
    const dotCount = Math.max(0, Math.round(subdivision) - 1);
    const flatIndex = beatIndex * dotCount + subIndex;
    updateSettings({
      subAccents: subAccents.map((level, i) =>
        i === flatIndex ? NEXT_LEVEL[level] : level,
      ),
    });
  }

  // While a structure is active and has at least one form entry, the main beat display/edit
  // controls below track whichever section is currently (or was last) playing instead of the
  // plain top-level meter — `?? 0` so there's always something to show/edit even before Start
  // has ever been pressed.
  const activeSection =
    useStructure && structure.form.length > 0
      ? sectionAt(structure, engineState.formIndex)
      : null;
  const displayAccents = randomMeters && randomMeter
    ? randomMeterAccents(randomMeter)
    : activeSection
      ? defaultAccents(activeSection.beatsPerBar, activeSection.accents)
      : accents;
  const displaySubdivision = activeSection ? activeSection.subdivision : subdivision;
  const displaySubAccents = randomMeters && randomMeter
    ? defaultSubAccents(randomMeter[0], subdivision, [])
    : activeSection
      ? defaultSubAccents(activeSection.beatsPerBar, activeSection.subdivision, activeSection.subAccents)
      : subAccents;
  // Which beat unit `tempoNoteValue` is currently being converted against — the active section's
  // own in structure mode (it can differ bar to bar), otherwise the plain meter's.
  const effectiveBeatUnit = (randomMeters ? randomMeter?.[1] : undefined) ?? activeSection?.beatUnit ?? beatUnit;

  function handleCycleBeat(index: number) {
    // Random meters set their own accents.
    if (randomMeters) return;
    if (activeSection) {
      setStructure(cycleSectionAccent(structure, activeSection.id, index));
      return;
    }
    cycleBeat(index);
  }

  function handleCycleSub(beatIndex: number, subIndex: number) {
    if (randomMeters) return;
    if (activeSection) {
      setStructure(cycleSectionSubAccent(structure, activeSection.id, beatIndex, subIndex));
      return;
    }
    cycleSub(beatIndex, subIndex);
  }

  return (
    <ToolLayout
      title="Metronome"
      options={null}
      presets={toolPresets("metronome", settings, updateSettings)}
    >
      <div className="flex w-full flex-col items-center gap-4">
        <TempoHero
          bpm={bpm}
          setBpm={setBpm}
          beatsPerBar={(randomMeters ? randomMeter?.[0] : undefined) ?? activeSection?.beatsPerBar ?? beatsPerBar}
          beatUnit={effectiveBeatUnit}
          onTap={tap}
          tempoNote={<TempoNoteValuePicker value={tempoNoteValue} onChange={setTempoNoteValue} />}
        />
        <TempoNoteConversionHint bpm={bpm} tempoNoteValue={tempoNoteValue} effectiveBeatUnit={effectiveBeatUnit} />
        {useStructure && activeSection && (
          <p className="text-sm font-medium text-muted">
            Section <span className="text-foreground">{activeSection.name}</span> · bar{" "}
            {engineState.barInSection + 1} of {activeSection.bars}
          </p>
        )}
        {randomMeters && randomMeter && engineState.randomNext && (
          <NextMeter
            current={randomMeter}
            next={engineState.randomNext}
            barsLeft={engineState.randomBarsLeft}
            running={running}
          />
        )}
        {useStructure && !activeSection ? (
          <StructureEmptyHint structure={structure} />
        ) : (
          <BeatIndicator
            accents={displayAccents}
            currentBeat={running ? currentBeat : null}
            onCycle={handleCycleBeat}
            subdivision={displaySubdivision}
            subAccents={displaySubAccents}
            currentSub={currentSub}
            onCycleSub={handleCycleSub}
            cycleHint={!randomMeters}
          />
        )}
      </div>


      <button
        type="button"
        onClick={running ? stop : start}
        disabled={!running && !canStart}
        title={!running && !canStart ? "Add sections and a form first" : undefined}
        className={running ? BIG_SECONDARY : BIG_PRIMARY}
      >
        {running ? "Stop" : "Start"}
      </button>
      <KeyHint>
        Press <KeyHint.Key>Space</KeyHint.Key> to start or stop
      </KeyHint>

      {/* Settings live below Start: the meter mode (it decides which chips there are), then
          chips that each open their own popover. */}
      <div className="flex flex-col items-center gap-3">
        <div>
          <Segmented
            onPage
            label="Meter"
            value={meterMode}
            onChange={setMeterMode}
            options={[
              { value: "single", label: "One meter" },
              { value: "structure", label: "Changing" },
              { value: "random", label: "Random" },
            ]}
          />
        </div>
        {useStructure && structure.sections.length > 0 && (
          <div className="w-[min(30rem,calc(100cqw-2rem))] rounded-lg bg-surface p-4 text-left">
            <StructureEditor
              show="form"
              structure={structure}
              onChange={setStructure}
              running={running}
              activeFormIndex={running ? engineState.formIndex : null}
              playingBeat={currentBeat}
              playingSub={currentSub}
            />
          </div>
        )}
        <SettingsBar>
          {randomMeters ? (
            <>
              <SettingChip
                icon={MeterIcon}
                label="Meters"
                title="Random meters"
                wide
                value={`${savedPool.length === 0 || savedPool.length === RANDOM_METER_CHOICES.length ? "Any" : savedPool.length === 1 ? savedPool[0] : `${savedPool.length} meters`} · ${randomBars} bar${randomBars === 1 ? "" : "s"} each`}
              >
                <OptionGroup title="Bars of each meter">
                  <StepperPill
                    label="Bars of each meter"
                    value={randomBars}
                    min={MIN_RANDOM_BARS}
                    max={MAX_RANDOM_BARS}
                    unit={["bar", "bars"]}
                    onChange={(n) => updateSettings({ randomBars: n })}
                  />
                </OptionGroup>
                <OptionGroup title="Meters in the mix" aside={<Hint>Which time signatures can come up. The same one never comes twice in a row.</Hint>}>
                  <div className="flex flex-wrap gap-2">
                    {RANDOM_METER_CHOICES.map((m) => (
                      <PoolPill
                        key={meterKey(m)}
                        on={savedPool.includes(meterKey(m))}
                        onClick={() => toggleRandomMeter(m)}
                        plainClassName="rounded-md px-3 py-1.5 text-sm font-medium tabular-nums"
                      >
                        {meterKey(m)}
                      </PoolPill>
                    ))}
                  </div>
                  {savedPool.length === 0 && <p className="text-xs text-muted">None picked, so any of them can come up.</p>}
                </OptionGroup>
              </SettingChip>
              <SettingChip icon={NoteIcon} label="Subdivision" value={SUB_LABELS[subdivision] ?? subdivision}>
                <SubdivisionPicker value={subdivision} onChange={setSubdivision} showTitle={false} />
              </SettingChip>
            </>
          ) : useStructure ? (
            <SettingChip
              icon={MeterIcon}
              label="Sections"
              title="Sections"
              wide
              value={structure.sections.length ? `${structure.sections.length} section${structure.sections.length === 1 ? "" : "s"}` : "Add sections"}
            >
              <StructureEditor
                show="sections"
                modern
                structure={structure}
                onChange={setStructure}
                running={running}
                activeFormIndex={running ? engineState.formIndex : null}
                playingBeat={currentBeat}
                playingSub={currentSub}
              />
            </SettingChip>
          ) : (
            <>
              <SettingChip icon={MeterIcon} label="Time" title="Time signature" value={`${beatsPerBar}/${beatUnit}`}>
                <TimeSignatureControl
                  beatsPerBar={beatsPerBar}
                  beatUnit={beatUnit}
                  onChangeBeats={(n) => changeBeats(Math.min(MAX_BEATS, Math.max(1, n)))}
                  onSetBeatUnit={setBeatUnit}
                />
                <MeterQuickPicks beatsPerBar={beatsPerBar} beatUnit={beatUnit} onPick={(b, u) => updateSettings({ beatUnit: u, beatsPerBar: b, accents: defaultAccents(b, accents) })} />
              </SettingChip>
              <SettingChip icon={NoteIcon} label="Subdivision" value={SUB_LABELS[subdivision] ?? subdivision}>
                <SubdivisionPicker value={subdivision} onChange={setSubdivision} showTitle={false} />
              </SettingChip>
            </>
          )}
          <SettingChip
            icon={SpeakerIcon}
            label="Sound"
            value={`${CLICK_SOUNDS.find((c) => c.id === soundId)?.label ?? "Click"} · ${Math.round(volume * 100)}%`}
          >
            <SoundPicker soundId={soundId} setSoundId={setSoundId} volume={volume} setVolume={setVolume} />
          </SettingChip>
        </SettingsBar>
      </div>
    </ToolLayout>
  );
}

/** Random meters: what's playing and what comes next, with the bars left before it. On the last
    bar it lights up, so the change never comes as a surprise. */
function NextMeter({ current, next, barsLeft, running }: { current: Meter; next: Meter; barsLeft: number; running: boolean }) {
  const soon = running && barsLeft === 1;
  return (
    <div className="flex items-center gap-3 text-sm font-medium" aria-live="polite">
      <span className="text-muted">
        {running ? "Now" : "Starts in"} <span className="text-foreground tabular-nums">{meterKey(current)}</span>
      </span>
      <span aria-hidden className="text-muted">→</span>
      <span
        className={`rounded-lg px-3 py-1.5 tabular-nums transition-colors ${soon ? "bg-accent text-accent-foreground" : "bg-foreground/[0.05] text-foreground"}`}
      >
        {soon ? "Next bar" : "Next"} <span className="text-base font-bold">{meterKey(next)}</span>
        {running && !soon && <span className="text-muted"> · in {barsLeft} bars</span>}
      </span>
    </div>
  );
}
