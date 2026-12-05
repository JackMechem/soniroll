import type { PerformedBeat } from '@jam-practice/core/bassLine';
import { keyPitchClass, transposeSong, type IRealSong } from '@jam-practice/core/iRealPro';
import { STANDARDS, standardToTune } from '@jam-practice/core/standards';
import { tuneChartIds } from '@jam-practice/core/tuneLibrary';
import type { Key, Tempo, Tune } from '@jam-practice/core/types';
import { router } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';

import type { BeatLevel } from '@jam-practice/core/clickSounds';

import { BeatIndicator } from '@/components/BeatIndicator';
import { BookIcon, ChordChartIcon, MetronomeIcon, PlusIcon, ShuffleIcon } from '@/components/icons';
import { RhythmChart } from '@/components/rhythmSection/RhythmChart';
import { SheetButton } from '@/components/tool/ear';
import { SwitchRow } from '@/components/SwitchRow';
import { TuneListManager } from '@/components/account/TuneListManager';
import { BigButton } from '@/components/tool/meter';
import { ChoiceCards, ListIcon, OptionLabel } from '@/components/tool/rhythm';
import { SettingChip, SettingsBar } from '@/components/tool/SettingChip';
import { ToolFrame } from '@/components/tool/ToolFrame';
import { Card, EmptyState } from '@/components/ui';
import { startBackingTrack } from '@/lib/backingTrack';
import type { RhythmSectionRun } from '@/lib/rhythmSectionEngine';
import { BAND_DEFAULTS, BAND_KEY, GROOVE_DEFAULTS, GROOVE_KEY } from '@/lib/rhythmSectionSettings';
import { useChordChartsLibrary } from '@/lib/useChordChartsLibrary';
import { onStoreModeChange } from '@/lib/accountScope';
import { type CountOff, parseBeatsPerBar, playCountOff } from '@/lib/jamPracticeCountOff';
import { useSyncedSettings } from '@/lib/useSyncedSettings';
import { useSyncedTunes } from '@/lib/useSyncedTunes';
import { useAppTheme } from '@/theme/ThemeProvider';
import { ScreenSpinner, withScreenLoader } from '@/components/ScreenLoader';
import { useToolActivity } from '@/lib/toolTime';
import { useKeepAwakeWhile } from '@/lib/useKeepAwake';

/**
 * Jam Practice — a random tune/tempo/key picker with a count-off metronome — laid out like the
 * website's (`apps/web/components/JamPractice.tsx`): the picked tune (name, key and time
 * signature, notes, the tempo big, the beat strip with what the click is doing), Pick a tune (and
 * Stop while it clicks), then the "Picking from" and Click chips. The "Picking from" sheet holds
 * the standards switch and the same `TuneListManager` the Library uses (`allowStandards`), so it
 * can't toggle a tune's individual tempos/keys the way the website's list can; `pickRandom` still
 * honours each tune's `enabled` tempos/keys.
 *
 * "Chart & backing" (FB-40, as on the website): Show the chart shows the picked tune's chord chart
 * (the chart linked to the tune, else a library chart with the same title) in the picked key, and
 * Play a backing track has Rhythm Section's band (its saved settings, the Computer on bass) count
 * in and play it until Stop. With the chart showing, the screen doesn't scroll: the tune, tempo and
 * beat sit in a compact header and the chart scrolls on its own below it, the playing bar lit.
 */
const SETTINGS_KEY = 'jam-practice-settings-v2';
const DEFAULT_SETTINGS = {
  countOffBars: 8,
  accentFirstBeat: true,
  keepGoingIndefinitely: true,
  pickFromStandards: false,
  // FB-40: show the tune's chord chart (in the picked key), and play it with Rhythm Section's band
  // after the count-off. Same fields as the website's.
  showChart: false,
  backingTrack: false,
};

const NO_CHART_NOTE = "This tune has no chord chart, so there's no backing track. Link one on its tune page, or add a chart with the same name.";

/** Where the backing track is: getting the sounds, counting in, or playing. */
type BackingPhase = 'loading' | 'count' | 'playing';
/** A sheet's fade-out, before the screen changes under it. */
const SHEET_CLOSE_MS = 280;

const BAR_OPTIONS = [1, 2, 4, 8, 16].map((n) => ({ value: n, label: String(n) }));

type PickResult = { tune: Tune; tempo: Tempo | null; key: Key | null };

/** The last tune picked, so leaving the screen and coming back still shows it (while the app stays
    open and the same account is signed in). The count-off itself stops when you leave. */
let lastPick: PickResult | null = null;
// Another account's (or the signed-out) tune list: forget it.
onStoreModeChange(() => {
  lastPick = null;
});

function JamPracticeScreen() {
  const { colors } = useAppTheme();
  const [tunes, setTunes, tunesReady] = useSyncedTunes();
  const [settings, updateSettings, settingsReady] = useSyncedSettings(SETTINGS_KEY, DEFAULT_SETTINGS);
  // Rhythm Section's band (style, bass, chords, drums, mix) plays the backing track.
  const [bandSettings, , bandReady] = useSyncedSettings(BAND_KEY, BAND_DEFAULTS);
  const [grooveSettings, , grooveReady] = useSyncedSettings(GROOVE_KEY, GROOVE_DEFAULTS);
  const { countOffBars, accentFirstBeat, keepGoingIndefinitely, pickFromStandards, showChart, backingTrack } = settings;
  // A backing track asked for by the last pick (`nonce` tells picks apart), its run and where it is.
  const [backingRequest, setBackingRequest] = useState<number | null>(null);
  const [backingPhase, setBackingPhase] = useState<BackingPhase | null>(null);
  const [backingNote, setBackingNote] = useState<string | null>(null);
  const [activeBar, setActiveBar] = useState<number | null>(null);
  const backingRunRef = useRef<RhythmSectionRun | null>(null);
  const requestNonceRef = useRef(0);
  const [backingOpen, setBackingOpen] = useState(false);

  const [pick, setPickState] = useState<PickResult | null>(() => lastPick);
  function setPick(next: PickResult | null) {
    lastPick = next;
    setPickState(next);
  }
  const [pickError, setPickError] = useState<string | null>(null);
  const [isCounting, setIsCounting] = useState(false);
  useToolActivity('/jam-practice', isCounting);
  useKeepAwakeWhile(isCounting);
  const [currentBeat, setCurrentBeat] = useState<number | null>(null);
  const [tunesOpen, setTunesOpen] = useState(false);

  const countOffRef = useRef<CountOff | null>(null);
  const countOffTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const nonce = requestNonceRef;
    return () => {
      countOffRef.current?.stop();
      if (countOffTimeoutRef.current) clearTimeout(countOffTimeoutRef.current);
      // A band still loading won't start once the screen's gone.
      nonce.current++;
      backingRunRef.current?.stop();
    };
  }, []);

  function stopCountOff() {
    countOffRef.current?.stop();
    countOffRef.current = null;
    const run = backingRunRef.current;
    backingRunRef.current = null;
    run?.stop();
    // A band still loading for the old pick won't start.
    requestNonceRef.current++;
    setBackingRequest(null);
    setBackingPhase(null);
    setActiveBar(null);
    if (countOffTimeoutRef.current) {
      clearTimeout(countOffTimeoutRef.current);
      countOffTimeoutRef.current = null;
    }
    setIsCounting(false);
    setCurrentBeat(null);
  }

  function pickRandom() {
    stopCountOff();

    if (!pickFromStandards && tunes.length === 0) {
      setPickError('Add at least one tune to get started, or turn on all jazz standards.');
      setPick(null);
      return;
    }
    let tune: Tune;
    if (pickFromStandards) {
      const standard = STANDARDS[Math.floor(Math.random() * STANDARDS.length)];
      tune = { ...standardToTune(standard), notes: standard.composer };
    } else {
      tune = tunes[Math.floor(Math.random() * tunes.length)];
    }
    const enabledTempos = tune.tempos.filter((t) => t.enabled);
    const enabledKeys = tune.keys.filter((k) => k.enabled);
    const tempo = enabledTempos.length > 0 ? enabledTempos[Math.floor(Math.random() * enabledTempos.length)] : null;
    const key = enabledKeys.length > 0 ? enabledKeys[Math.floor(Math.random() * enabledKeys.length)] : null;
    setPick({ tune, tempo, key });
    setPickError(null);
    setBackingNote(null);

    if (tempo && backingTrack) {
      // The chart is found (and the band started) by `TuneChart` below; with no chart it calls
      // back for the plain count-off.
      requestNonceRef.current++;
      setBackingRequest(requestNonceRef.current);
      setBackingPhase('loading');
      setIsCounting(true);
      return;
    }
    if (tempo) clickCountOff(tune, tempo);
  }

  /** The click count-off (and, with Keep metronome going, the click after it). */
  function clickCountOff(tune: Tune, tempo: Tempo) {
    const countOff = playCountOff(tempo.value, tune.timeSignature, countOffBars, accentFirstBeat, keepGoingIndefinitely, setCurrentBeat);
    countOffRef.current = countOff;
    setIsCounting(true);
    if (!keepGoingIndefinitely) {
      countOffTimeoutRef.current = setTimeout(() => {
        countOffRef.current = null;
        countOffTimeoutRef.current = null;
        setIsCounting(false);
      }, countOff.durationMs);
    }
  }

  /** `TuneChart` found the chart for this pick's backing track: the band counts in and plays. */
  async function startBand(nonce: number, song: IRealSong, bpm: number) {
    // Answered: a remounted `TuneChart` (the chart switched on or off) won't ask again.
    setBackingRequest(null);
    const current = pick;
    try {
      const run = await startBackingTrack({
        band: bandSettings,
        groove: grooveSettings,
        song,
        bpm,
        countInBars: countOffBars,
        onBeat: (beat: number, info: PerformedBeat | null) => {
          if (requestNonceRef.current !== nonce) return;
          const beatsPerBar = song.timeSignature.top;
          setCurrentBeat(beat < 0 ? ((beat % beatsPerBar) + beatsPerBar) % beatsPerBar : (info?.beatInBar ?? 0));
          setActiveBar(info ? info.bar : null);
          setBackingPhase(beat < 0 ? 'count' : 'playing');
        },
        onEnd: () => {
          if (requestNonceRef.current !== nonce) return;
          backingRunRef.current = null;
          setBackingPhase(null);
          setIsCounting(false);
        },
      });
      // Stopped, or another tune picked, while the sounds loaded.
      if (requestNonceRef.current !== nonce) {
        run.stop();
        return;
      }
      backingRunRef.current = run;
      setBackingPhase('count');
    } catch {
      if (requestNonceRef.current !== nonce) return;
      setBackingNote("The band's sounds couldn't load, so it's just the click.");
      setBackingPhase(null);
      if (current?.tempo) clickCountOff(current.tune, current.tempo);
    }
  }

  /** No chart for this pick: the plain click, and a line saying why there's no band. */
  function noChart(nonce: number) {
    if (requestNonceRef.current !== nonce || !pick?.tempo) return;
    setBackingRequest(null);
    setBackingPhase(null);
    setBackingNote(NO_CHART_NOTE);
    clickCountOff(pick.tune, pick.tempo);
  }

  // Saved settings not read yet — a spinner rather than defaults that then jump to the real values.
  if (!settingsReady || !tunesReady || !bandReady || !grooveReady) return <ScreenSpinner />;

  const nothingToPick = !pickFromStandards && tunes.length === 0;
  const muted = { color: colors.muted };
  // With the chart showing, a compact header and the chart scrolling under it.
  const chartMode = !!pick && showChart;
  const statusLine =
    backingPhase === 'loading'
      ? 'Getting the band ready…'
      : backingPhase === 'count'
        ? `Counting in ${countOffBars} bar${countOffBars === 1 ? '' : 's'}, then the band`
        : backingPhase === 'playing'
          ? 'Backing track playing'
          : !isCounting
            ? 'Click stopped'
            : keepGoingIndefinitely
              ? 'Metronome running'
              : `Counting in ${countOffBars} bar${countOffBars === 1 ? '' : 's'}`;
  const beats = pick?.tempo ? (
    // Stays in place (dimmed, still) after Stop, so the buttons below don't jump up.
    <View className="items-center gap-3" style={{ opacity: isCounting ? 1 : 0.5 }}>
      <BeatIndicator
        accents={Array.from({ length: parseBeatsPerBar(pick.tune.timeSignature) }, (_, i): BeatLevel => (accentFirstBeat && i === 0 ? 2 : 1))}
        currentBeat={isCounting ? currentBeat : null}
      />
      <Text className="font-ui text-sm" style={muted}>
        {statusLine}
      </Text>
    </View>
  ) : null;
  const tuneChart =
    pick && (showChart || backingRequest !== null) ? (
      <TuneChart
        pick={pick}
        show={showChart}
        missingText={backingNote === NO_CHART_NOTE ? NO_CHART_NOTE : null}
        request={backingRequest}
        activeBar={backingPhase === 'playing' ? activeBar : null}
        onSong={(nonce, song) => void startBand(nonce, song, pick.tempo?.value ?? 120)}
        onNoChart={noChart}
      />
    ) : null;

  return (
    <ToolFrame
      title="Jam Practice"
      scroll={!chartMode}
      action={
        <View className="flex-row gap-2">
          {isCounting ? (
            <View className="flex-1">
              <BigButton label="Stop" secondary onPress={stopCountOff} />
            </View>
          ) : null}
          <View className="flex-1">
            <BigButton label={pick ? 'Pick another' : 'Pick a tune'} disabled={nothingToPick} onPress={pickRandom} />
          </View>
        </View>
      }
      chips={
        <SettingsBar>
          <SettingChip
            Icon={ListIcon}
            label="Picking from"
            value={pickFromStandards ? `All ${STANDARDS.length} standards` : 'Tunes I Know'}
            open={tunesOpen}
            onOpenChange={setTunesOpen}
          >
            <SwitchRow
              label="Pick from all jazz standards"
              checked={pickFromStandards}
              onChange={(checked) => {
                updateSettings({ pickFromStandards: checked });
                setPickError(null);
              }}
              hint={`Draws from the ${STANDARDS.length} built-in jazz standards instead of your own tune list below.`}
            />
            <TuneListManager
              title="Tunes I Know"
              icon={BookIcon}
              tunes={tunes}
              setTunes={setTunes}
              searchPlaceholder="Search your tunes…"
              emptyMessage="No tunes yet — tap + to search jazz standards or create your own."
              allowStandards
            />
          </SettingChip>

          {/* Its value says what the number means ("8-bar count-in", not a bare "8 bars"); "keeps
              going" sits in the label, where it doesn't cut the value off on a phone. */}
          <SettingChip
            Icon={MetronomeIcon}
            label={keepGoingIndefinitely ? 'Click · keeps going' : 'Click'}
            title="Click"
            value={`${countOffBars}-bar count-in`}
          >
            <View className="gap-2.5">
              <OptionLabel
                title="Count-in bars"
                hint="How many bars click before the tune starts (or, with Keep metronome going on, before it hands off to the running metronome)."
              />
              <ChoiceCards label="Count-in bars" cardWidth="14%" options={BAR_OPTIONS} value={countOffBars} onChange={(n) => updateSettings({ countOffBars: n })} />
            </View>
            <SwitchRow
              label="Accent"
              checked={accentFirstBeat}
              onChange={(next) => updateSettings({ accentFirstBeat: next })}
              hint="Plays beat 1 of every bar louder and higher-pitched, so you can hear where the bar starts."
            />
            <SwitchRow
              label="Keep metronome going"
              checked={keepGoingIndefinitely}
              onChange={(next) => updateSettings({ keepGoingIndefinitely: next })}
              hint="Keeps clicking at the tune's tempo after the count-in, instead of stopping once it ends."
            />
          </SettingChip>

          <SettingChip
            Icon={ChordChartIcon}
            label="Chart & backing"
            value={backingTrack ? (showChart ? 'Chart, backing' : 'Backing track') : showChart ? 'Chart' : 'Off'}
            open={backingOpen}
            onOpenChange={setBackingOpen}
          >
            <SwitchRow
              label="Show the chart"
              checked={showChart}
              onChange={(v) => updateSettings({ showChart: v })}
              hint="Shows the tune's chord chart in the key that was picked: the chart linked to the tune, or a chart in your library with the same name."
            />
            <SwitchRow
              label="Play a backing track"
              checked={backingTrack}
              onChange={(v) => updateSettings({ backingTrack: v })}
              hint="After the count-in, Rhythm Section's band plays the tune's chart at the picked tempo and key, until you stop. It uses your Rhythm Section style, bass, chords, drums and mix. A tune with no chart gets just the click."
            />
            <SheetButton
              label="Change the band in Rhythm Section"
              onPress={() => {
                // Rhythm Section has its own band: this one stops rather than play on underneath.
                stopCountOff();
                setBackingOpen(false);
                setTimeout(() => router.push('/tool/rhythm-section'), SHEET_CLOSE_MS);
              }}
            />
          </SettingChip>
        </SettingsBar>
      }
    >
      {chartMode && pick ? (
        <View style={{ flex: 1 }} className="gap-3 pt-3">
          <View className="items-center gap-1 px-4">
            <Text numberOfLines={1} className="font-ui-semibold text-center text-2xl font-semibold tracking-tight" style={{ color: colors.foreground }}>
              {pick.tune.name}
            </Text>
            <Text className="font-ui text-center text-sm" style={muted}>
              {[pick.key?.value, pick.tune.timeSignature, pick.tempo ? `${pick.tempo.value} BPM` : null].filter(Boolean).join(' · ')}
            </Text>
          </View>
          {beats}
          {backingNote && backingNote !== NO_CHART_NOTE ? (
            <Text className="font-ui px-4 text-center text-sm" style={muted}>
              {backingNote}
            </Text>
          ) : null}
          {tuneChart}
        </View>
      ) : (
        <>
          <View className="w-full items-center gap-3">
            {pick ? (
              <>
                <Text className="font-ui text-sm" style={muted}>
                  Now practicing
                </Text>
                <Text className="font-ui-semibold text-center text-3xl font-semibold tracking-tight" style={{ color: colors.foreground }}>
                  {pick.tune.name}
                </Text>
                {/* Only what the tune has: a tune with no key just shows its time signature. */}
                <Text className="font-ui text-center text-base" style={muted}>
                  {[pick.key?.value, pick.tune.timeSignature].filter(Boolean).join(' · ')}
                </Text>
                {pick.tune.notes ? (
                  <Text className="font-ui max-w-xs text-center text-sm" style={muted}>
                    {pick.tune.notes}
                  </Text>
                ) : null}
              </>
            ) : nothingToPick ? (
              // Nothing to pick from yet: offer both ways in, right here.
              <View className="w-full">
                <EmptyState
                  Icon={BookIcon}
                  title="Your tune list is empty"
                  body={`Add the tunes you know, or pick from ${STANDARDS.length} jazz standards.`}
                  action={{ label: 'Add a tune', Icon: PlusIcon, onPress: () => setTunesOpen(true) }}
                  secondary={{
                    label: 'Pick from the standards',
                    onPress: () => {
                      updateSettings({ pickFromStandards: true });
                      setPickError(null);
                    },
                  }}
                />
              </View>
            ) : (
              <View className="w-full">
                <EmptyState
                  Icon={ShuffleIcon}
                  title="No tune picked yet"
                  body="Tap Pick a tune for a random one, with its key, tempo and a count-in."
                />
              </View>
            )}

            {/* The tempo shows once, big (the line above has the key and time signature). */}
            {pick?.tempo ? (
              <View className="mt-4 items-center">
                <Text className="font-ui-bold text-6xl font-bold tracking-tight" style={{ color: colors.foreground, fontVariant: ['tabular-nums'] }}>
                  {pick.tempo.value}
                </Text>
                <Text className="font-ui text-sm" style={muted}>
                  BPM
                </Text>
              </View>
            ) : null}
            {beats}
            {backingNote && pick ? (
              <Text className="font-ui max-w-xs text-center text-sm" style={muted}>
                {backingNote}
              </Text>
            ) : null}
            {/* Finds the chart for a backing track (shows nothing here). */}
            {tuneChart}
          </View>
          {pickError && nothingToPick ? (
            <Text className="font-ui text-center text-sm" style={{ color: colors.danger }}>
              {pickError}
            </Text>
          ) : null}
          <Text className="font-ui text-xs" style={muted}>
            Idea by Rob Moreno
          </Text>
        </>
      )}
    </ToolFrame>
  );
}

/** A title as charts and tunes are matched by: lower case, no "The", letters and digits only. */
const titleKey = (t: string) =>
  t
    .toLowerCase()
    .replace(/^the\s+/, '')
    .replace(/[^a-z0-9]/g, '');

/**
 * The picked tune's chord chart (FB-40, the website's `TuneChart`): the chart linked to the tune,
 * else one in your library with the same name, transposed to the picked key. Shows it (with the bar
 * playing lit) in a scrolling area of its own, and answers a backing-track request once it knows:
 * the chart (`onSong`) or that there isn't one (`onNoChart`). Mounted only when wanted, so Jam
 * Practice doesn't load the chart library otherwise.
 */
function TuneChart({
  pick,
  show,
  missingText,
  request,
  activeBar,
  onSong,
  onNoChart,
}: {
  pick: PickResult;
  show: boolean;
  /** What to say when there's no chart (default "No chord chart for this tune."). */
  missingText: string | null;
  request: number | null;
  activeBar: number | null;
  onSong: (nonce: number, song: IRealSong) => void;
  onNoChart: (nonce: number) => void;
}) {
  const { colors } = useAppTheme();
  const linked = tuneChartIds(pick.tune)[0] ?? null;
  // A chart found by name, carried into the next render's library call (the list it's found in
  // comes from that same call).
  const [byName, setByName] = useState<string | null>(null);
  const { allSongs, loading, selectedSong, selectedSongLoading } = useChordChartsLibrary(linked ?? byName);
  const wanted = titleKey(pick.tune.name);
  const found = linked ? null : (allSongs.find((s) => titleKey(s.title) === wanted)?.id ?? null);
  if (!linked && found !== byName) setByName(found);
  const chartId = linked ?? found;

  const song = useMemo(() => {
    if (!selectedSong) return null;
    const key = pick.key?.value;
    if (!key) return selectedSong;
    const semis = (keyPitchClass(key) - keyPitchClass(selectedSong.key) + 12) % 12;
    return semis ? transposeSong(selectedSong, semis) : selectedSong;
  }, [selectedSong, pick.key]);
  const missing = !loading && (!chartId || (!selectedSong && !selectedSongLoading));

  // Answer each request once.
  const answered = useRef<number | null>(null);
  const handlers = useRef({ onSong, onNoChart });
  useEffect(() => {
    handlers.current = { onSong, onNoChart };
  });
  useEffect(() => {
    if (request === null || answered.current === request) return;
    if (song) {
      answered.current = request;
      handlers.current.onSong(request, song);
    } else if (missing) {
      answered.current = request;
      handlers.current.onNoChart(request);
    }
  }, [request, song, missing]);

  if (!show) return null;
  if (song) {
    return (
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 12 }}>
        <Card>
          <RhythmChart song={song} activeBar={activeBar} />
        </Card>
      </ScrollView>
    );
  }
  return (
    <View style={{ flex: 1 }} className="items-center justify-center px-4">
      <Text className="font-ui max-w-xs text-center text-sm" style={{ color: colors.muted }}>
        {missing ? (missingText ?? 'No chord chart for this tune.') : 'Finding the chart…'}
      </Text>
    </View>
  );
}

export default withScreenLoader(JamPracticeScreen);
