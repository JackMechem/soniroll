import { DEFAULT_CLICK_SOUND_ID, type BeatLevel } from '@jam-practice/core/clickSounds';
import {
  COMMON_METERS,
  NEXT_LEVEL,
  SUB_LABELS,
  clampBpm,
  defaultAccents,
  defaultSubAccents,
  nearestNoteValue,
  useTapTempo,
} from '@jam-practice/core/meterControls';
import { MAX_BEATS } from '@jam-practice/core/meters';
import {
  DEFAULT_RANDOM_POOL,
  MAX_RANDOM_BARS,
  MIN_RANDOM_BARS,
  type Meter,
  RANDOM_METER_CHOICES,
  meterKey,
  randomMeterAccents,
  randomPool,
} from '@jam-practice/core/randomMeters';
import { EMPTY_STRUCTURE, type Structure, cycleSectionAccent, cycleSectionSubAccent, sectionAt } from '@jam-practice/core/structure';
import { useEffect, useSyncExternalStore } from 'react';
import { Text, View } from 'react-native';

import { BeatIndicator } from '@/components/BeatIndicator';
import { MeterIcon, SectionsIcon, SpeakerIcon, SubdivisionChipIcon } from '@/components/icons';
import { StructureEditor } from '@/components/StructureEditor';
import {
  BigButton,
  MeterQuickPicks,
  SoundPicker,
  SubdivisionPicker,
  TempoHero,
  TempoNoteConversionHint,
  TempoNoteValuePicker,
  TimeSignatureControl,
  soundSummary,
} from '@/components/tool/meter';
import { Segmented } from '@/components/tool/reward';
import { CountField, OptionLabel, PoolPills } from '@/components/tool/rhythm';
import { SettingChip, SettingsBar } from '@/components/tool/SettingChip';
import { ToolFrame } from '@/components/tool/ToolFrame';
import { useSyncedSettings } from '@/lib/useSyncedSettings';
import {
  getMetronomeSnapshot,
  startMetronome,
  stopMetronome,
  subscribeMetronome,
  updateMetronomeRandom,
  updateMetronomeSettings,
  updateMetronomeStructure,
} from '@/lib/metronomeEngine';
import { useAppTheme } from '@/theme/ThemeProvider';
import { ScreenSpinner, withScreenLoader } from '@/components/ScreenLoader';
import { useToolActivity } from '@/lib/toolTime';
import { useKeepAwakeWhile } from '@/lib/useKeepAwake';

const SETTINGS_KEY = 'jam-practice-metronome';
const DEFAULT_SETTINGS = {
  bpm: 100,
  beatsPerBar: 4,
  beatUnit: 4,
  accents: [2, 1, 1, 1] as BeatLevel[],
  subdivision: 1,
  subAccents: [] as BeatLevel[],
  volume: 0.8,
  soundId: DEFAULT_CLICK_SOUND_ID,
  useStructure: false,
  structure: EMPTY_STRUCTURE as Structure,
  tempoNoteValue: 4 as number | null,
  // "Random meters" (FB-34), the website's fields: every `randomBars` bars the meter changes to one
  // picked at random from `randomPool` ("7/8" keys; empty means all of them). Its own flag beside
  // `useStructure` (never both on), so older saved settings keep meaning what they did.
  randomMeters: false,
  randomPool: DEFAULT_RANDOM_POOL as string[],
  randomBars: 2,
};

type MeterMode = 'single' | 'structure' | 'random';

/**
 * The Metronome, laid out like every tool (`ToolFrame`): One meter / Changing / Random at the top,
 * the tempo (− / number / +, the note value it counts, a slider, −10 −5 Tap tempo +5 +10) and the
 * beat strip (tap a beat to change its accent) in the middle, then the footer: Start and the
 * setting chips — Time, Subdivision (or Sections, or Meters) and Sound — each opening a sheet. In
 * Random, the line under the beats shows what's playing and the meter coming next.
 *
 * Settings sync to the signed-in account via `useSyncedSettings` (falling back to this device's
 * own `AsyncStorage` cache when the account isn't reachable).
 */
function MetronomeScreen() {
  const { colors } = useAppTheme();
  const [settings, updateSettings, settingsReady] = useSyncedSettings(SETTINGS_KEY, DEFAULT_SETTINGS);

  const bpm = clampBpm(settings.bpm);
  const beatsPerBar = Math.min(MAX_BEATS, Math.max(1, Math.round(settings.beatsPerBar)));
  const beatUnit = nearestNoteValue(settings.beatUnit);
  const { subdivision, volume, soundId, structure, tempoNoteValue, randomMeters } = settings;
  const useStructure = settings.useStructure && !randomMeters;
  const meterMode: MeterMode = randomMeters ? 'random' : useStructure ? 'structure' : 'single';
  const randomBars = Math.min(MAX_RANDOM_BARS, Math.max(MIN_RANDOM_BARS, Math.round(settings.randomBars) || 2));
  const accents = defaultAccents(beatsPerBar, settings.accents);
  const subAccents = defaultSubAccents(beatsPerBar, subdivision, settings.subAccents);

  const engineState = useSyncExternalStore(subscribeMetronome, getMetronomeSnapshot);
  const { running, currentBeat, currentSub } = engineState;
  useToolActivity('/metronome', running);
  useKeepAwakeWhile(running);

  useEffect(() => {
    updateMetronomeSettings({ bpm, beatsPerBar, beatUnit, accents, subdivision, subAccents, volume, soundId, tempoNoteValue });
  }, [bpm, beatsPerBar, beatUnit, accents, subdivision, subAccents, volume, soundId, tempoNoteValue]);

  useEffect(() => {
    updateMetronomeStructure({ useStructure, structure });
  }, [useStructure, structure]);

  useEffect(() => {
    updateMetronomeRandom({ on: randomMeters, pool: settings.randomPool, bars: randomBars });
  }, [randomMeters, settings.randomPool, randomBars]);

  function toggleRandomMeter(key: string) {
    // Starts from what's really in play (an empty pool plays all of them).
    const keys = randomPool(settings.randomPool).map(meterKey);
    updateSettings({ randomPool: keys.includes(key) ? keys.filter((k) => k !== key) : [...keys, key] });
  }
  const savedPool = settings.randomPool.filter((k) => RANDOM_METER_CHOICES.some((m) => meterKey(m) === k));
  const randomMeter = randomMeters ? engineState.randomMeter : null;

  const canStart = !useStructure || structure.form.length > 0;

  function start() {
    if (!canStart) return;
    startMetronome();
  }

  const tap = useTapTempo((next) => updateSettings({ bpm: clampBpm(next) }));

  function changeBeats(n: number) {
    updateSettings({ beatsPerBar: n, accents: defaultAccents(n, accents) });
  }

  function cycleBeat(index: number) {
    updateSettings({ accents: accents.map((level, i) => (i === index ? NEXT_LEVEL[level] : level)) });
  }

  function cycleSub(beatIndex: number, subIndex: number) {
    const dotCount = Math.max(0, Math.round(subdivision) - 1);
    const flatIndex = beatIndex * dotCount + subIndex;
    updateSettings({
      subAccents: subAccents.map((level, i) => (i === flatIndex ? NEXT_LEVEL[level] : level)),
    });
  }

  const activeSection =
    useStructure && structure.form.length > 0 ? sectionAt(structure, engineState.formIndex) : null;
  const displayAccents = randomMeter
    ? randomMeterAccents(randomMeter)
    : activeSection
      ? defaultAccents(activeSection.beatsPerBar, activeSection.accents)
      : accents;
  const displaySubdivision = activeSection ? activeSection.subdivision : subdivision;
  const displaySubAccents = randomMeter
    ? defaultSubAccents(randomMeter[0], subdivision, [])
    : activeSection
      ? defaultSubAccents(activeSection.beatsPerBar, activeSection.subdivision, activeSection.subAccents)
      : subAccents;
  const effectiveBeatUnit = randomMeter?.[1] ?? activeSection?.beatUnit ?? beatUnit;

  function handleCycleBeat(index: number) {
    // Random meters set their own accents.
    if (randomMeters) return;
    if (activeSection) {
      updateSettings({ structure: cycleSectionAccent(structure, activeSection.id, index) });
      return;
    }
    cycleBeat(index);
  }

  function handleCycleSub(beatIndex: number, subIndex: number) {
    if (randomMeters) return;
    if (activeSection) {
      updateSettings({ structure: cycleSectionSubAccent(structure, activeSection.id, beatIndex, subIndex) });
      return;
    }
    cycleSub(beatIndex, subIndex);
  }

  // Saved settings not read yet — a spinner rather than defaults that then jump to the real values.
  if (!settingsReady) return <ScreenSpinner />;

  return (
    <ToolFrame
      title="Metronome"
      // The meter mode first: it decides what the display and the chips are.
      mode={
        <Segmented
          onPage
          label="Meter"
          value={meterMode}
          onChange={(v) => {
            // Changing meters with nothing in the form can't play: don't leave it clicking under
            // "Add sections…" (the One meter click would carry on with no meter shown).
            if (running && v === 'structure' && structure.form.length === 0) stopMetronome();
            updateSettings({ useStructure: v === 'structure', randomMeters: v === 'random' });
          }}
          // "Changing", not "Changing meters", so the three fit a phone (as on the website).
          options={[
            { value: 'single', label: 'One meter' },
            { value: 'structure', label: 'Changing' },
            { value: 'random', label: 'Random' },
          ]}
        />
      }
      action={<BigButton label={running ? 'Stop' : 'Start'} secondary={running} disabled={!running && !canStart} onPress={running ? stopMetronome : start} />}
      chips={
        <SettingsBar>
          {randomMeters ? (
            <>
              <SettingChip
                Icon={MeterIcon}
                label="Meters"
                title="Random meters"
                value={`${savedPool.length === 0 || savedPool.length === RANDOM_METER_CHOICES.length ? 'Any' : savedPool.length === 1 ? savedPool[0] : `${savedPool.length} meters`} · ${randomBars} bar${randomBars === 1 ? '' : 's'} each`}
              >
                <CountField
                  title="Bars of each meter"
                  value={randomBars}
                  min={MIN_RANDOM_BARS}
                  max={MAX_RANDOM_BARS}
                  unit={['bar', 'bars']}
                  onChange={(n) => updateSettings({ randomBars: n })}
                />
                <View className="gap-2.5">
                  <OptionLabel title="Meters in the mix" hint="Which time signatures can come up. The same one never comes twice in a row." />
                  <PoolPills
                    label="Meters in the mix"
                    options={RANDOM_METER_CHOICES.map((m) => ({ value: meterKey(m), label: meterKey(m) }))}
                    selected={savedPool}
                    onToggle={toggleRandomMeter}
                  />
                  {savedPool.length === 0 ? (
                    <Text className="font-ui text-xs" style={{ color: colors.muted }}>
                      None picked, so any of them can come up.
                    </Text>
                  ) : null}
                </View>
              </SettingChip>
              <SettingChip Icon={SubdivisionChipIcon} label="Subdivision" value={SUB_LABELS[subdivision] ?? String(subdivision)}>
                <SubdivisionPicker value={subdivision} onChange={(next) => updateSettings({ subdivision: next })} />
              </SettingChip>
            </>
          ) : useStructure ? (
            <SettingChip
              Icon={SectionsIcon}
              label="Sections"
              value={structure.sections.length ? `${structure.sections.length} section${structure.sections.length === 1 ? '' : 's'}` : 'Add sections'}
            >
              <StructureEditor
                structure={structure}
                onChange={(next) => updateSettings({ structure: next })}
                activeFormIndex={running ? engineState.formIndex : null}
              />
            </SettingChip>
          ) : (
            <>
              <SettingChip Icon={MeterIcon} label="Time" title="Time signature" value={`${beatsPerBar}/${beatUnit}`}>
                <TimeSignatureControl
                  beatsPerBar={beatsPerBar}
                  beatUnit={beatUnit}
                  onChangeBeats={(n) => changeBeats(Math.min(MAX_BEATS, Math.max(1, n)))}
                  onSetBeatUnit={(unit) => updateSettings({ beatUnit: unit })}
                />
                <MeterQuickPicks
                  meters={COMMON_METERS}
                  beatsPerBar={beatsPerBar}
                  beatUnit={beatUnit}
                  onPick={(b, u) => updateSettings({ beatUnit: u, beatsPerBar: b, accents: defaultAccents(b, accents) })}
                />
              </SettingChip>
              <SettingChip Icon={SubdivisionChipIcon} label="Subdivision" value={SUB_LABELS[subdivision] ?? String(subdivision)}>
                <SubdivisionPicker value={subdivision} onChange={(next) => updateSettings({ subdivision: next })} />
              </SettingChip>
            </>
          )}
          <SettingChip Icon={SpeakerIcon} label="Sound" value={soundSummary(soundId, volume)}>
            <SoundPicker
              soundId={soundId}
              setSoundId={(id) => updateSettings({ soundId: id })}
              volume={volume}
              setVolume={(next) => updateSettings({ volume: next })}
            />
          </SettingChip>
        </SettingsBar>
      }
    >
      <TempoHero
        bpm={bpm}
        setBpm={(next) => updateSettings({ bpm: clampBpm(next) })}
        // No meter to show in Changing meters until the form has a section.
        // In Random, the meter playing (or the one a run starts in).
        beatsPerBar={randomMeters ? randomMeter?.[0] : useStructure && !activeSection ? undefined : (activeSection?.beatsPerBar ?? beatsPerBar)}
        beatUnit={randomMeters ? randomMeter?.[1] : useStructure && !activeSection ? undefined : (activeSection?.beatUnit ?? beatUnit)}
        onTap={tap}
        tempoNote={<TempoNoteValuePicker value={tempoNoteValue} onChange={(next) => updateSettings({ tempoNoteValue: next })} />}
      />
      {/* Changing meters with nothing in the form yet: no beat unit to convert to, so no line. */}
      {useStructure && structure.form.length === 0 ? null : (
        <TempoNoteConversionHint bpm={bpm} tempoNoteValue={tempoNoteValue} effectiveBeatUnit={effectiveBeatUnit} />
      )}
      {useStructure && activeSection ? (
        <Text className="font-ui-semibold text-sm font-semibold" style={{ color: colors.muted }}>
          Section <Text style={{ color: colors.foreground }}>{activeSection.name}</Text> · bar {engineState.barInSection + 1} of {activeSection.bars}
        </Text>
      ) : null}
      {randomMeter && engineState.randomNext ? (
        <NextMeter current={randomMeter} next={engineState.randomNext} barsLeft={engineState.randomBarsLeft} running={running} />
      ) : null}
      {useStructure && !activeSection ? (
        <Text className="font-ui px-6 text-center text-sm" style={{ color: colors.muted }}>
          Add sections and put them in the form to start.
        </Text>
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
    </ToolFrame>
  );
}

/** Random meters: what's playing and what comes next, with the bars left before it (the web's
    `NextMeter`). On the last bar it lights up in the accent, so the change never comes as a surprise. */
function NextMeter({ current, next, barsLeft, running }: { current: Meter; next: Meter; barsLeft: number; running: boolean }) {
  const { colors, derived } = useAppTheme();
  const soon = running && barsLeft === 1;
  const ink = soon ? colors['accent-foreground'] : colors.foreground;
  return (
    <View className="flex-row items-center gap-3" accessibilityLiveRegion="polite">
      <Text className="font-ui-semibold text-sm font-semibold" style={{ color: colors.muted }}>
        {running ? 'Now' : 'Starts in'} <Text className="font-ui-semibold font-semibold" style={{ color: colors.foreground, fontVariant: ['tabular-nums'] }}>{meterKey(current)}</Text>
      </Text>
      <Text className="font-ui text-sm" style={{ color: colors.muted }} accessible={false}>
        →
      </Text>
      <View className="rounded-lg px-3 py-1.5" style={{ backgroundColor: soon ? colors.accent : derived.fill }}>
        <Text className="font-ui-semibold text-sm font-semibold" style={{ color: ink, fontVariant: ['tabular-nums'] }}>
          {soon ? 'Next bar' : 'Next'}{' '}
          <Text className="font-ui-bold text-base font-bold" style={{ color: ink }}>
            {meterKey(next)}
          </Text>
          {running && !soon ? <Text className="font-ui-semibold font-semibold" style={{ color: colors.muted }}> · in {barsLeft} bars</Text> : null}
        </Text>
      </View>
    </View>
  );
}

export default withScreenLoader(MetronomeScreen);
