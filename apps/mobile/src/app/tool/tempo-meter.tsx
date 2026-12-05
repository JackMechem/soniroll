import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Animated, Pressable, Text, View } from 'react-native';

import { CloseIcon, MetronomeIcon, MicrophoneIcon, PauseIcon, PlayIcon, RecordIcon, SlidersIcon, StopIcon } from '@/components/icons';
import { ScreenSpinner, withScreenLoader } from '@/components/ScreenLoader';
import { TakesChip } from '@/components/tempoMeter/TakesChip';
import { TempoGraph } from '@/components/tempoMeter/TempoGraph';
import { useTempoTake } from '@/components/tempoMeter/useTempoTake';
import { Field, PillChoice, SheetButton } from '@/components/tool/ear';
import { BigButton } from '@/components/tool/meter';
import { CountField } from '@/components/tool/rhythm';
import { SettingChip, SettingsBar } from '@/components/tool/SettingChip';
import { ToolFrame } from '@/components/tool/ToolFrame';
import { formatDuration } from '@/lib/recordings';
import {
  GRAPH_SPANS,
  RANGES,
  RESPONSES,
  SENSITIVITIES,
  TEMPO_METER_DEFAULTS,
  TEMPO_METER_SETTINGS_KEY,
  againstTarget,
  analysisOptions,
  graphSpanLabel,
  tempoAt,
  tempoSummary,
} from '@/lib/tempoMeter';
import {
  clearTempoMeterError,
  configureTempoMeter,
  getTempoMeterSnapshot,
  startTempoMeter,
  startTempoTake,
  stopTempoMeter,
  stopTempoTake,
  subscribeTempoMeter,
} from '@/lib/tempoMeterEngine';
import { useTempoTakes, type TempoTakeEntry } from '@/lib/tempoMeterTakes';
import { useToolActivity } from '@/lib/toolTime';
import { useKeepAwakeWhile } from '@/lib/useKeepAwake';
import { useSyncedSettings } from '@/lib/useSyncedSettings';
import { useAppTheme, withAlpha } from '@/theme/ThemeProvider';

/**
 * Tempo Meter on the phone, the website's `components/TempoMeter.tsx`: it listens while you play
 * and shows your tempo as it changes. On `ToolFrame`: the Takes chip above; the big number with
 * ½ / ×2 either side (they scale what's shown, back to 1 on each start and each take), a light on
 * each note heard, the status line, an open take's player, and the graph with the average and
 * range under it; Start listening / Record and the Mic, Reading and Target chips in the footer.
 *
 * Same settings key and fields as the website (`jam-practice-tempo-meter`; its input picker is
 * website-only). Listening is a module (`lib/tempoMeterEngine.ts`) fed the Time Test's raw mic
 * samples; leaving the screen stops it (a take being recorded is kept). Takes are WAVs on this
 * phone (`lib/tempoMeterTakes.ts`), played on `expo-audio` with their tempo graph and a playhead.
 */
function TempoMeterScreen() {
  const { colors, derived } = useAppTheme();
  const [settings, update, settingsReady] = useSyncedSettings(TEMPO_METER_SETTINGS_KEY, TEMPO_METER_DEFAULTS);
  const { sensitivity, range, response, graphSeconds } = settings;
  const target = settings.target > 0 ? settings.target : 0;
  const analysis = useMemo(() => analysisOptions({ sensitivity, range, response }), [sensitivity, range, response]);

  const snap = useSyncExternalStore(subscribeTempoMeter, getTempoMeterSnapshot);
  const { listening, recordingSince } = snap;
  const recording = recordingSince !== null;
  useToolActivity('/tempo-meter', listening);
  useKeepAwakeWhile(listening);

  const { value: takes } = useTempoTakes();
  const playback = useTempoTake(analysis);
  const openTake = playback.open;
  const [takeError, setTakeError] = useState<string | null>(null);
  /** ½ or ×2: when the reading is double or half the tempo you feel (eighth notes read as the
      beat), everything shown is scaled. Back to 1 on each start and each take. */
  const [factor, setFactor] = useState(1);

  useEffect(() => configureTempoMeter(analysis), [analysis]);

  // Leaving the screen closes the mic, as the Tuner and the Time Test do; a take being recorded is
  // kept (it shows in Takes next time).
  useEffect(
    () => () => {
      void stopTempoTake();
      stopTempoMeter();
    },
    [],
  );

  async function startListening() {
    setTakeError(null);
    setFactor(1);
    playback.close();
    return startTempoMeter(analysis);
  }

  /** Whether Record started the listening (so stopping the take stops it too). */
  const listenedForTake = useRef(false);

  async function startRecording() {
    setTakeError(null);
    playback.close();
    if (!getTempoMeterSnapshot().listening) {
      listenedForTake.current = await startListening();
      if (!listenedForTake.current) return;
    }
    startTempoTake(() => void stopRecording());
  }

  async function stopRecording() {
    const saving = stopTempoTake();
    if (listenedForTake.current) {
      listenedForTake.current = false;
      stopTempoMeter();
    }
    try {
      const take = await saving;
      if (take) showTake(take);
    } catch {
      setTakeError("Couldn't keep the take. The phone may be out of space.");
    }
  }

  function stopListening() {
    if (getTempoMeterSnapshot().recordingSince !== null) {
      void stopRecording();
      return;
    }
    listenedForTake.current = false;
    stopTempoMeter();
  }

  function showTake(take: TempoTakeEntry) {
    setTakeError(null);
    setFactor(1);
    const now = getTempoMeterSnapshot();
    if (now.listening && now.recordingSince === null) stopTempoMeter();
    playback.openTake(take);
  }

  // What's shown: the take at the playhead, or what the mic hears.
  const track = openTake?.track ?? null;
  const reading = snap.reading;
  const heard = openTake ? (track ? tempoAt(track.points, playback.pos) : null) : (reading?.bpm ?? null);
  const bpm = heard === null ? null : heard * factor;
  const shownBpm = bpm === null ? null : Math.round(bpm);
  const takeLength = openTake ? Math.max(0.001, openTake.take.durationSec) : 0;
  const graphFrom = openTake ? 0 : Math.max(0, snap.now - graphSeconds);
  const graphTo = openTake ? takeLength : Math.max(graphSeconds, snap.now);
  const rawPoints = openTake ? (track?.points ?? null) : snap.points;
  const graphPoints = useMemo(
    () => (rawPoints ?? []).map((p) => (factor === 1 || p.bpm === null ? p : { t: p.t, bpm: p.bpm * factor })),
    [rawPoints, factor],
  );
  const summary = useMemo(() => tempoSummary(graphPoints), [graphPoints]);
  const status = openTake
    ? openTake.error
      ? openTake.error
      : !track?.done
        ? 'Working out the tempo…'
        : playback.playing
          ? shownBpm === null
            ? 'No steady beat here'
            : 'Playing the take'
          : 'Press Play to hear the take'
    : !listening
      ? snap.starting
        ? 'Opening the mic…'
        : 'Press Start, then play'
      : !reading || reading.onsets < 3
        ? 'Listening… play something'
        : reading.bpm === null
          ? 'Finding the beat…'
          : reading.stable
            ? 'Steady'
            : 'Settling…';
  const notesPerBeat = !openTake && reading?.bpm != null && reading.pulsesPerBeat > 1 ? reading.pulsesPerBeat : null;
  const versus = shownBpm !== null && bpm !== null && target > 0 ? againstTarget(bpm, target) : null;
  const shownError = snap.error ?? takeError;

  // Saved settings not read yet — a spinner rather than defaults that then jump to the real values.
  if (!settingsReady) return <ScreenSpinner />;

  const rangeKey = range in RANGES ? range : 'medium';
  const responseKey = response in RESPONSES ? response : 'steady';
  const sensitivityKey = sensitivity in SENSITIVITIES ? sensitivity : 'normal';

  return (
    <ToolFrame
      title="Tempo Meter"
      scroll={false}
      side={
        <SettingsBar>
          <TakesChip
            takes={takes}
            openId={openTake?.take.id ?? null}
            onOpen={showTake}
            onDeleted={(id) => {
              if (openTake?.take.id === id) playback.close();
            }}
          />
        </SettingsBar>
      }
      action={
        recording ? (
          <BigButton
            label="Stop recording"
            onPress={() => void stopRecording()}
            icon={<StopIcon color={colors['accent-foreground']} size={18} />}
          />
        ) : (
          <View className="flex-row gap-2">
            <View className="flex-1">
              <BigButton
                label={listening ? 'Stop' : 'Start listening'}
                secondary={listening}
                disabled={snap.starting}
                onPress={listening ? stopListening : () => void startListening()}
              />
            </View>
            <View className="flex-1">
              <BigButton
                label="Record"
                secondary
                disabled={snap.starting}
                onPress={() => void startRecording()}
                icon={<RecordIcon color={colors.danger} size={18} />}
              />
            </View>
          </View>
        )
      }
      chips={
        <SettingsBar>
          <SettingChip Icon={MicrophoneIcon} label="Mic" title="Microphone" value={SENSITIVITIES[sensitivityKey].label.split(' (')[0]}>
            <Field
              label="Sensitivity"
              hint="How quiet a note can be and still count. Lower it in a noisy room; raise it for a soft instrument or a quiet input."
            >
              <PillChoice
                label="Sensitivity"
                value={sensitivityKey}
                options={Object.entries(SENSITIVITIES).map(([value, { label }]) => ({ value, label }))}
                onChange={(value) => update({ sensitivity: value })}
              />
            </Field>
          </SettingChip>

          <SettingChip Icon={SlidersIcon} label="Reading" value={`${RANGES[rangeKey].label.replace(/ \(.*/, '')} · ${RESPONSES[responseKey].label}`}>
            <Field
              label="Tempo range"
              hint="Where the beat is read. Eighth notes at 90 could be 90 or 180: the reading stays in this range. If it shows double or half what you feel, pick the range your tempo is in."
            >
              <PillChoice
                label="Tempo range"
                value={rangeKey}
                options={Object.entries(RANGES).map(([value, { label }]) => ({ value, label }))}
                onChange={(value) => update({ range: value })}
              />
            </Field>
            <Field label="Follows changes" hint="Quick follows a speed-up or slow-down sooner but wobbles more; Steady listens longer before it changes.">
              <PillChoice
                label="Follows changes"
                value={responseKey}
                options={Object.entries(RESPONSES).map(([value, { label }]) => ({ value, label }))}
                onChange={(value) => update({ response: value })}
              />
            </Field>
            <Field label="Graph shows" hint="How much of the last stretch the live graph shows. A take shows all of itself.">
              <PillChoice
                label="Graph shows"
                value={graphSeconds}
                options={GRAPH_SPANS.map((s) => ({ value: s, label: graphSpanLabel(s) }))}
                onChange={(value) => update({ graphSeconds: value })}
              />
            </Field>
          </SettingChip>

          <SettingChip Icon={MetronomeIcon} label="Target" value={target > 0 ? `${target} BPM` : 'None'}>
            <CountField
              title="Aim for"
              hint="A tempo to aim for: it's drawn on the graph, and the reading says how many BPM fast or slow you are. 0 for none."
              value={target}
              min={0}
              max={400}
              unit={['BPM', 'BPM']}
              onChange={(n) => update({ target: n })}
            />
            {target > 0 ? <SheetButton label="No target" onPress={() => update({ target: 0 })} /> : null}
          </SettingChip>
        </SettingsBar>
      }
    >
      <View className="flex-1 gap-3 px-4 pb-2 pt-3">
        <View className="items-center">
          <NoteLight hits={snap.hits} active={listening && !openTake} />
          <View className="flex-row items-center gap-4">
            <FactorButton label="½" title="Half: the reading is double your tempo" on={factor === 0.5} onPress={() => setFactor((f) => (f === 0.5 ? 1 : 0.5))} />
            <Text
              className="font-ui-extrabold text-center font-extrabold"
              style={{
                color: shownBpm === null ? withAlpha(colors.muted, 0.5) : colors.foreground,
                fontSize: 84,
                lineHeight: 92,
                minWidth: 150,
                fontVariant: ['tabular-nums'],
              }}
            >
              {shownBpm ?? '–'}
            </Text>
            <FactorButton label="×2" title="Double: the reading is half your tempo" on={factor === 2} onPress={() => setFactor((f) => (f === 2 ? 1 : 2))} />
          </View>
          <Text className="font-ui-semibold text-sm font-semibold" style={{ color: colors.muted }}>
            BPM
          </Text>
          <Text numberOfLines={2} className="font-ui mt-2 min-h-5 text-center text-sm" style={{ color: colors.muted }}>
            {versus ? (
              <Text className="font-ui-semibold text-sm font-semibold" style={{ color: versus.on ? colors.accent : colors.foreground }}>
                {versus.text}
              </Text>
            ) : null}
            {versus ? ' · ' : null}
            {status}
            {notesPerBeat ? ` · ${notesPerBeat} notes a beat` : null}
          </Text>
        </View>

        {openTake ? (
          <View className="flex-row items-center gap-3 rounded-xl px-3 py-2" style={{ backgroundColor: derived.fill }}>
            <View className="overflow-hidden rounded-full">
              <Pressable
                onPress={playback.toggle}
                disabled={!!openTake.error}
                accessibilityRole="button"
                accessibilityLabel={playback.playing ? 'Pause' : 'Play'}
                android_ripple={{ color: colors['accent-hover'] }}
                className="h-10 w-10 items-center justify-center"
                style={{ backgroundColor: colors.accent, opacity: openTake.error ? 0.5 : 1 }}
              >
                {playback.playing ? <PauseIcon color={colors['accent-foreground']} size={20} /> : <PlayIcon color={colors['accent-foreground']} size={20} />}
              </Pressable>
            </View>
            <View className="min-w-0 flex-1">
              <Text numberOfLines={1} className="font-ui-semibold text-sm font-semibold" style={{ color: colors.foreground }}>
                {takes.find((t) => t.id === openTake.take.id)?.name ?? openTake.take.name}
              </Text>
              <Text className="font-ui text-xs" style={{ color: colors.muted, fontVariant: ['tabular-nums'] }}>
                {formatDuration(playback.pos)} / {formatDuration(openTake.take.durationSec)}
              </Text>
            </View>
            <View className="overflow-hidden rounded-full">
              <Pressable
                onPress={playback.close}
                accessibilityRole="button"
                accessibilityLabel="Close the take"
                android_ripple={{ color: colors['surface-hover'] }}
                hitSlop={6}
                className="h-9 w-9 items-center justify-center"
              >
                <CloseIcon color={colors.muted} size={20} />
              </Pressable>
            </View>
          </View>
        ) : null}

        <View className="rounded-xl p-3" style={{ backgroundColor: derived.fill, flex: 1, minHeight: 120, maxHeight: 260 }}>
          <TempoGraph
            points={graphPoints}
            from={graphFrom}
            to={graphTo}
            target={target}
            playhead={openTake ? playback.pos : undefined}
            onSeek={openTake && !openTake.error ? playback.seek : undefined}
            label={openTake ? "The take's tempo from start to end. Tap or drag to move the playhead." : 'Your tempo over the last stretch'}
          />
          <View className="mt-1 flex-row flex-wrap justify-between gap-x-4 px-1">
            <Text className="font-ui text-xs" style={{ color: colors.muted }}>
              {openTake ? 'Whole take' : listening ? `Last ${graphSeconds < 60 ? `${graphSeconds} s` : `${graphSeconds / 60} min`}` : 'Tempo over time'}
            </Text>
            {summary ? (
              <Text className="font-ui text-xs" style={{ color: colors.muted, fontVariant: ['tabular-nums'] }}>
                Average{' '}
                <Text className="font-ui-semibold text-xs font-semibold" style={{ color: colors.foreground }}>
                  {summary.average}
                </Text>{' '}
                · Range {summary.low}–{summary.high}
              </Text>
            ) : null}
          </View>
        </View>

        {recording ? (
          <View className="flex-row items-center justify-center gap-2">
            <View className="h-2 w-2 rounded-full" style={{ backgroundColor: colors.danger }} />
            <RecordClock startedAt={recordingSince} />
          </View>
        ) : shownError ? (
          <Pressable onPress={snap.error ? clearTempoMeterError : () => setTakeError(null)} accessibilityRole="button" accessibilityLabel={`${shownError} Tap to dismiss.`}>
            <Text numberOfLines={3} className="font-ui text-center text-sm" style={{ color: colors.danger }}>
              {shownError}
            </Text>
          </Pressable>
        ) : null}
      </View>
    </ToolFrame>
  );
}

export default withScreenLoader(TempoMeterScreen);

/** How long the take has been recording, ticking. */
function RecordClock({ startedAt }: { startedAt: number }) {
  const { colors } = useAppTheme();
  const [now, setNow] = useState(startedAt);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, []);
  return (
    <Text className="font-ui text-sm" style={{ color: colors.muted, fontVariant: ['tabular-nums'] }}>
      Recording {formatDuration((now - startedAt) / 1000)}
    </Text>
  );
}

/** A light that flashes on every note heard (`hits` goes up). */
function NoteLight({ hits, active }: { hits: number; active: boolean }) {
  const { colors } = useAppTheme();
  const [opacity] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (!active || hits === 0) {
      opacity.setValue(0);
      return;
    }
    opacity.setValue(1);
    Animated.timing(opacity, { toValue: 0, duration: 350, useNativeDriver: true }).start();
  }, [hits, active, opacity]);
  return (
    <View className="h-4 items-center justify-center" importantForAccessibility="no-hide-descendants">
      <Animated.View className="h-3 w-3 rounded-full" style={{ backgroundColor: colors.accent, opacity }} />
    </View>
  );
}

/** ½ / ×2 beside the reading. */
function FactorButton({ label, title, on, onPress }: { label: string; title: string; on: boolean; onPress: () => void }) {
  const { colors, derived } = useAppTheme();
  return (
    <View className="overflow-hidden rounded-full">
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={title}
        accessibilityState={{ selected: on }}
        android_ripple={{ color: on ? colors['accent-hover'] : colors['surface-hover'] }}
        className="h-11 w-11 items-center justify-center"
        style={{ backgroundColor: on ? colors.accent : derived.fill }}
      >
        <Text className="font-ui-semibold text-sm font-semibold" style={{ color: on ? colors['accent-foreground'] : colors.muted }}>
          {label}
        </Text>
      </Pressable>
    </View>
  );
}
