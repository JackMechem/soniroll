"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import CollapsiblePanel from "@/components/CollapsiblePanel";
import Hint from "@/components/Hint";
import KeyHint from "@/components/KeyHint";
import NumberField from "@/components/NumberField";
import PanelsToggle from "@/components/PanelsToggle";
import Select from "@/components/Select";
import ToolLayout from "@/components/ToolLayout";
import TempoGraph from "@/components/tempometer/TempoGraph";
import { useTempoTake } from "@/components/tempometer/useTempoTake";
import TakesChip from "@/components/tuner/TakesChip";
import { MetronomeIcon, MicIcon, PauseIcon, PlayIcon, RecordIcon, SlidersIcon, StopIcon, CloseIcon } from "@/components/tools";
import { startButtonClass } from "@/components/learning/quizUi";
import { type InputDevice, listAudioInputs } from "@/lib/audioInput";
import { formatDuration } from "@/lib/recordings";
import { extensionFor, nameOfFile, nextTakeName } from "@/lib/takeStore";
import {
  clearTempoMeterError,
  configureTempoMeter,
  getTempoMeterServerSnapshot,
  getTempoMeterSnapshot,
  startTempoMeter,
  startTempoTake,
  stopTempoMeter,
  stopTempoTake,
  subscribeTempoMeter,
  type TempoMeterConfig,
} from "@/lib/tempoMeterEngine";
import { tempoAt, tempoSummary, tempoTakes, type TempoAnalysisOptions, type TempoTake } from "@/lib/tempoMeterTakes";
import { toolPresets } from "@/lib/toolPresets";
import { useToolActivity } from "@/lib/toolTime";
import { useSpaceToggle } from "@/lib/useSpaceToggle";
import { useSyncedSettings } from "@/lib/useSyncedSettings";

const SETTINGS_KEY = "jam-practice-tempo-meter";
const DEFAULT_SETTINGS = {
  inputDeviceId: "",
  sensitivity: "normal",
  /** Where the beat is read: a tune at 90 with eighth notes reads 90, not 180. */
  range: "medium",
  /** How fast the reading follows a change. */
  response: "steady",
  /** A tempo to aim for (0 = none): shown on the graph, with how far off you are. */
  target: 0,
  /** Seconds of the live graph. */
  graphSeconds: 30,
};
const PANEL_IDS = ["tempo-meter-input", "tempo-meter-reading", "tempo-meter-target"];

const RANGES: Record<string, { label: string; minBpm: number; maxBpm: number; preferredBpm: number }> = {
  slow: { label: "Slow (40–120)", minBpm: 40, maxBpm: 120, preferredBpm: 72 },
  medium: { label: "Medium (60–200)", minBpm: 60, maxBpm: 200, preferredBpm: 110 },
  fast: { label: "Fast (100–300)", minBpm: 100, maxBpm: 300, preferredBpm: 180 },
};
const RESPONSES: Record<string, { label: string; windowSec: number; smoothingSec: number; jumpHoldSec: number }> = {
  quick: { label: "Quick", windowSec: 5, smoothingSec: 0.5, jumpHoldSec: 0.6 },
  steady: { label: "Steady", windowSec: 8, smoothingSec: 1.2, jumpHoldSec: 1.2 },
};
/** Quietest level that counts as playing, and how readily a soft note's start is heard. */
const SENSITIVITIES: Record<string, { label: string; silenceRms: number; sensitivity: number }> = {
  low: { label: "Low (noisy room)", silenceRms: 0.02, sensitivity: 0.35 },
  normal: { label: "Normal", silenceRms: 0.006, sensitivity: 0.5 },
  high: { label: "High (quiet input)", silenceRms: 0.002, sensitivity: 0.7 },
};
const GRAPH_SPANS = [15, 30, 60, 120];

/** "+3 fast" / "−2 slow" / "On tempo" against the target. */
function againstTarget(bpm: number, target: number): { text: string; on: boolean } {
  const diff = Math.round(bpm - target);
  if (Math.abs(bpm - target) < 1.5) return { text: "On tempo", on: true };
  return { text: diff > 0 ? `${diff} fast` : `${-diff} slow`, on: false };
}

export default function TempoMeter() {
  const [settings, updateSettings] = useSyncedSettings(SETTINGS_KEY, DEFAULT_SETTINGS);
  const range = RANGES[settings.range] ?? RANGES.medium;
  const response = RESPONSES[settings.response] ?? RESPONSES.steady;
  const sens = SENSITIVITIES[settings.sensitivity] ?? SENSITIVITIES.normal;
  const target = settings.target > 0 ? settings.target : 0;

  const analysis: TempoAnalysisOptions = useMemo(
    () => ({
      silenceRms: sens.silenceRms,
      sensitivity: sens.sensitivity,
      tempo: { minBpm: range.minBpm, maxBpm: range.maxBpm, preferredBpm: range.preferredBpm, windowSec: response.windowSec, smoothingSec: response.smoothingSec, jumpHoldSec: response.jumpHoldSec },
    }),
    [sens, range, response],
  );

  const snap = useSyncExternalStore(subscribeTempoMeter, getTempoMeterSnapshot, getTempoMeterServerSnapshot);
  const { listening, recordingSince } = snap;
  const recording = recordingSince !== null;
  useToolActivity("/tempo-meter", listening);

  const takes = tempoTakes.useTakes();
  const playback = useTempoTake(analysis);
  const openTake = playback.open;
  const [takeError, setTakeError] = useState<string | null>(null);
  /** ½ or ×2: when the reading is double or half the tempo you feel (eighth notes read as the
      beat), everything shown is scaled. Back to 1 on each start and each take. */
  const [factor, setFactor] = useState(1);

  // The inputs (named once the mic's been allowed).
  const [inputs, setInputs] = useState<InputDevice[]>([]);
  useEffect(() => {
    let cancelled = false;
    const refresh = () => {
      void listAudioInputs()
        .then((devices) => {
          if (!cancelled) setInputs(devices);
        })
        .catch(() => {});
    };
    refresh();
    navigator.mediaDevices?.addEventListener?.("devicechange", refresh);
    return () => {
      cancelled = true;
      navigator.mediaDevices?.removeEventListener?.("devicechange", refresh);
    };
  }, []);
  const inputDeviceId = inputs.some((d) => d.id === settings.inputDeviceId) ? settings.inputDeviceId : "";

  const config: TempoMeterConfig = useMemo(() => ({ deviceId: inputDeviceId, ...analysis }), [inputDeviceId, analysis]);
  useEffect(() => configureTempoMeter(config), [config]);

  async function startListening() {
    setTakeError(null);
    setFactor(1);
    playback.close();
    const ok = await startTempoMeter(config);
    if (ok) void listAudioInputs().then(setInputs);
    return ok;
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
    const take = stopTempoTake();
    if (listenedForTake.current) {
      listenedForTake.current = false;
      stopTempoMeter();
    }
    if (!take) return;
    const id = await tempoTakes.save(take.blob, nextTakeName(await tempoTakes.list()), { source: "take", durationSec: take.durationSec, ext: "wav" });
    if (!id) {
      setTakeError("This browser wouldn't keep the take. It may be out of space.");
      return;
    }
    const saved = (await tempoTakes.list()).find((t) => t.id === id);
    if (saved) showTake(saved);
  }

  function stopListening() {
    if (getTempoMeterSnapshot().recordingSince !== null) {
      void stopRecording();
      return;
    }
    listenedForTake.current = false;
    stopTempoMeter();
  }

  function showTake(take: TempoTake) {
    setTakeError(null);
    setFactor(1);
    if (getTempoMeterSnapshot().listening && getTempoMeterSnapshot().recordingSince === null) stopTempoMeter();
    void playback.openTake(take);
  }

  async function openFile(file: File) {
    const id = await tempoTakes.save(file, nameOfFile(file.name), { source: "file", durationSec: 0, ext: extensionFor(file.type, file.name) });
    if (!id) {
      setTakeError("This browser wouldn't keep the file. It may be out of space.");
      return;
    }
    const saved = (await tempoTakes.list()).find((t) => t.id === id);
    if (saved) showTake(saved);
  }

  useSpaceToggle(openTake ? playback.toggle : recording ? () => void stopRecording() : listening ? stopListening : () => void startListening());

  // What's shown: the take at the playhead, or what the mic hears.
  const track = openTake?.track ?? null;
  const reading = snap.reading;
  const heard = openTake ? (track ? tempoAt(track.points, playback.pos) : null) : (reading?.bpm ?? null);
  const bpm = heard === null ? null : heard * factor;
  const shownBpm = bpm === null ? null : Math.round(bpm);
  const graphFrom = openTake ? 0 : Math.max(0, snap.now - settings.graphSeconds);
  const graphTo = openTake ? (openTake.duration ?? 1) : Math.max(settings.graphSeconds, snap.now);
  const rawPoints = openTake ? (track?.points ?? null) : snap.points;
  const graphPoints = useMemo(
    () => (rawPoints ?? []).map((p) => (factor === 1 || p.bpm === null ? p : { t: p.t, bpm: p.bpm * factor })),
    [rawPoints, factor],
  );
  const summary = useMemo(() => tempoSummary(graphPoints), [graphPoints]);
  const status = openTake
    ? openTake.error
      ? openTake.error
      : openTake.duration === null
        ? "Opening the take…"
        : !track?.done
          ? "Working out the tempo…"
          : playback.playing
            ? shownBpm === null
              ? "No steady beat here"
              : "Playing the take"
            : "Press Play to hear the take"
    : !listening
      ? snap.starting
        ? "Opening the mic…"
        : "Press Start, then play"
      : !reading || reading.onsets < 3
        ? "Listening… play something"
        : reading.bpm === null
          ? "Finding the beat…"
          : reading.stable
            ? "Steady"
            : "Settling…";
  const notesPerBeat = !openTake && reading?.bpm != null && reading.pulsesPerBeat > 1 ? reading.pulsesPerBeat : null;
  const versus = shownBpm !== null && target > 0 ? againstTarget(bpm!, target) : null;
  const shownError = snap.error ?? takeError;

  return (
    <ToolLayout
      title="Tempo Meter"
      presets={toolPresets("tempo-meter", settings, updateSettings, ["inputDeviceId", "graphSeconds"])}
      sidePanel={
        <TakesChip
          takes={takes}
          openId={openTake?.take.id ?? null}
          onOpen={showTake}
          onOpenFile={(file) => void openFile(file)}
          onDeleted={(id) => {
            if (openTake?.take.id === id) playback.close();
          }}
          actions={tempoTakes.actions}
          chipId="tempo-meter-takes"
          toolName="Tempo Meter"
          hint="Takes are kept in this browser, on this device only. They aren't uploaded or saved to your account, and clearing the browser's data deletes them. Play one to see its tempo from start to end."
        />
      }
      options={
        <>
          <PanelsToggle ids={PANEL_IDS} />
          <CollapsiblePanel id="tempo-meter-input" title="Microphone" icon={MicIcon} summary={inputs.find((d) => d.id === inputDeviceId)?.label ?? "Default mic"}>
            <label className="flex flex-col gap-1 text-sm">
              <span className="font-medium text-muted">Audio input</span>
              <Select
                value={inputDeviceId}
                onChange={(id) => updateSettings({ inputDeviceId: id })}
                disabled={listening}
                options={[{ value: "", label: "Default mic" }, ...inputs.map((d) => ({ value: d.id, label: d.label }))]}
              />
            </label>
            <Hint>Which microphone or audio interface to listen through.</Hint>
            <label className="flex flex-col gap-1 text-sm">
              <span className="font-medium text-muted">Sensitivity</span>
              <Select
                value={settings.sensitivity in SENSITIVITIES ? settings.sensitivity : "normal"}
                onChange={(value) => updateSettings({ sensitivity: value })}
                options={Object.entries(SENSITIVITIES).map(([value, { label }]) => ({ value, label }))}
              />
            </label>
            <Hint>How quiet a note can be and still count. Lower it in a noisy room; raise it for a soft instrument or a quiet input.</Hint>
          </CollapsiblePanel>

          <CollapsiblePanel id="tempo-meter-reading" title="Reading" icon={SlidersIcon} summary={`${range.label.replace(/ \(.*/, "")} · ${response.label}`}>
            <label className="flex flex-col gap-1 text-sm">
              <span className="font-medium text-muted">Tempo range</span>
              <Select
                value={settings.range in RANGES ? settings.range : "medium"}
                onChange={(value) => updateSettings({ range: value })}
                options={Object.entries(RANGES).map(([value, { label }]) => ({ value, label }))}
              />
            </label>
            <Hint>
              Where the beat is read. Eighth notes at 90 could be 90 or 180: the reading stays in this range. If it shows double or half what you
              feel, pick the range your tempo is in.
            </Hint>
            <label className="flex flex-col gap-1 text-sm">
              <span className="font-medium text-muted">Follows changes</span>
              <Select
                value={settings.response in RESPONSES ? settings.response : "steady"}
                onChange={(value) => updateSettings({ response: value })}
                options={Object.entries(RESPONSES).map(([value, { label }]) => ({ value, label }))}
              />
            </label>
            <Hint>Quick follows a speed-up or slow-down sooner but wobbles more; Steady listens longer before it changes.</Hint>
            <label className="flex flex-col gap-1 text-sm">
              <span className="font-medium text-muted">Graph shows</span>
              <Select
                value={String(settings.graphSeconds)}
                onChange={(value) => updateSettings({ graphSeconds: Number(value) })}
                options={GRAPH_SPANS.map((s) => ({ value: String(s), label: s < 60 ? `${s} seconds` : `${s / 60} minute${s === 60 ? "" : "s"}` }))}
              />
            </label>
            <Hint>How much of the last stretch the live graph shows. A take shows all of itself.</Hint>
          </CollapsiblePanel>

          <CollapsiblePanel id="tempo-meter-target" title="Target" icon={MetronomeIcon} summary={target > 0 ? `${target} BPM` : "None"}>
            <div className="flex items-center gap-2 text-sm">
              <span className="font-medium text-muted">Aim for</span>
              <NumberField value={target} min={0} max={400} label="Target tempo (0 for none)" onChange={(v) => updateSettings({ target: v })} />
              <span className="text-muted">BPM</span>
            </div>
            <Hint>A tempo to aim for: it&apos;s drawn on the graph, and the reading says how many BPM fast or slow you are. 0 for none.</Hint>
          </CollapsiblePanel>
        </>
      }
    >
      <div className="flex w-full flex-col items-center gap-1" aria-live="polite">
        <div className="flex h-4 items-center justify-center">
          {/* A light on every note heard. */}
          {listening && !openTake && snap.hits > 0 && <span key={snap.hits} className="stroke-flash inline-block h-3 w-3 rounded-full bg-accent" aria-hidden />}
        </div>
        <div className="flex items-center gap-4">
          <FactorButton label="½" title="Half: the reading is double your tempo" on={factor === 0.5} onClick={() => setFactor((f) => (f === 0.5 ? 1 : 0.5))} />
          <div className={`min-w-[3ch] text-7xl font-extrabold leading-none tabular-nums sm:text-8xl ${shownBpm === null ? "text-muted/50" : ""}`}>{shownBpm ?? "–"}</div>
          <FactorButton label="×2" title="Double: the reading is half your tempo" on={factor === 2} onClick={() => setFactor((f) => (f === 2 ? 1 : 2))} />
        </div>
        <div className="text-sm font-medium text-muted">BPM</div>
        <p className="mt-2 min-h-5 text-sm text-muted">
          {versus ? <span className={`font-semibold ${versus.on ? "text-accent" : "text-foreground"}`}>{versus.text}</span> : null}
          {versus ? " · " : null}
          {status}
          {notesPerBeat ? ` · ${notesPerBeat} notes a beat` : null}
        </p>
      </div>

      {openTake && (
        <div className="flex w-full items-center gap-3 rounded-xl bg-foreground/[0.04] px-3 py-2 xl:w-[40rem]">
          <button
            type="button"
            onClick={playback.toggle}
            disabled={openTake.duration === null}
            aria-label={playback.playing ? "Pause" : "Play"}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-accent text-accent-foreground transition-colors hover:bg-accent-hover disabled:opacity-50"
          >
            {playback.playing ? <PauseIcon className="h-4 w-4" /> : <PlayIcon className="ml-0.5 h-4 w-4" />}
          </button>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold">{takes?.find((t) => t.id === openTake.take.id)?.name ?? openTake.take.name}</p>
            <p className="text-xs tabular-nums text-muted">
              {formatDuration(playback.pos)} / {formatDuration(openTake.duration ?? openTake.take.meta.durationSec)}
            </p>
          </div>
          <button
            type="button"
            onClick={playback.close}
            aria-label="Close the take"
            title="Close the take"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted transition-colors hover:bg-surface-hover hover:text-foreground"
          >
            <CloseIcon className="h-4 w-4" />
          </button>
        </div>
      )}

      <div className="w-full rounded-xl bg-foreground/[0.04] p-3 text-left text-foreground xl:w-[40rem]">
        <TempoGraph
          points={graphPoints}
          from={graphFrom}
          to={graphTo}
          target={target}
          playhead={openTake ? playback.pos : undefined}
          onSeek={openTake ? playback.seek : undefined}
          label={openTake ? "The take's tempo from start to end. Click to move the playhead." : "Your tempo over the last stretch"}
        />
        <div className="mt-1 flex flex-wrap justify-between gap-x-4 gap-y-1 px-1 text-xs tabular-nums text-muted">
          <span>{openTake ? "Whole take" : listening ? `Last ${settings.graphSeconds < 60 ? `${settings.graphSeconds} s` : `${settings.graphSeconds / 60} min`}` : "Tempo over time"}</span>
          {summary && (
            <span>
              Average <span className="font-semibold text-foreground">{summary.average}</span> · Range {summary.low}–{summary.high}
            </span>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-center gap-3">
        {!recording && (
          <button type="button" onClick={listening ? stopListening : () => void startListening()} disabled={snap.starting} className={startButtonClass(listening)}>
            {listening ? "Stop" : "Start listening"}
          </button>
        )}
        <button
          type="button"
          onClick={recording ? () => void stopRecording() : () => void startRecording()}
          disabled={snap.starting}
          aria-label={recording ? "Stop recording" : "Record a take"}
          className="inline-flex h-12 items-center justify-center gap-2 rounded-full bg-foreground/[0.05] px-6 text-base font-semibold transition-colors hover:bg-surface-hover disabled:opacity-60"
        >
          {recording ? (
            <>
              <StopIcon className="h-4 w-4 text-danger" />
              Stop recording
              <RecordClock startedAt={recordingSince} />
            </>
          ) : (
            <>
              <RecordIcon className="h-4 w-4 text-danger" />
              Record
            </>
          )}
        </button>
      </div>
      {shownError ? (
        <p role="alert" className="-mt-3 text-center text-sm text-danger">
          {shownError}{" "}
          {snap.error && (
            <button type="button" onClick={clearTempoMeterError} className="font-medium underline">
              OK
            </button>
          )}
        </p>
      ) : (
        <KeyHint>
          Press <KeyHint.Key>Space</KeyHint.Key> to {openTake ? "play or pause the take" : recording ? "stop recording" : "start or stop listening"}
        </KeyHint>
      )}
    </ToolLayout>
  );
}

/** How long the take has been recording, ticking. */
function RecordClock({ startedAt }: { startedAt: number }) {
  const [now, setNow] = useState(startedAt);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, []);
  return <span className="tabular-nums text-muted">{formatDuration((now - startedAt) / 1000)}</span>;
}

/** ½ / ×2 beside the reading. */
function FactorButton({ label, title, on, onClick }: { label: string; title: string; on: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      aria-label={title}
      title={title}
      className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-sm font-semibold transition-colors ${
        on ? "bg-accent text-accent-foreground hover:bg-accent-hover" : "bg-foreground/[0.05] text-muted hover:bg-surface-hover hover:text-foreground"
      }`}
    >
      {label}
    </button>
  );
}
