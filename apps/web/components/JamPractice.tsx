"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import ChordChart from "@/components/ChordChart";
import BeatIndicator from "@/components/BeatIndicator";
import Hint from "@/components/Hint";
import ToolLayout from "@/components/ToolLayout";
import { toolPresets } from "@/lib/toolPresets";
import KeyHint from "@/components/KeyHint";
import { BIG_PRIMARY, BIG_SECONDARY } from "@/components/MeterFields";
import PanelsToggle from "@/components/PanelsToggle";
import CollapsiblePanel from "@/components/CollapsiblePanel";
import Select from "@/components/Select";
import SwitchRow from "@/components/SwitchRow";
import TunesPanel from "@/components/TunesPanel";
import { ChordChartIcon, MetronomeIcon, PlusIcon } from "@/components/tools";
import { STANDARDS, standardToTune } from "@/lib/standards";
import { CountOff, parseBeatsPerBar, playCountOff } from "@/lib/metronome";
import type { BeatLevel } from "@/lib/clickEngine";
import { usePersistedSettings } from "@/lib/usePersistedSettings";
import { useSpaceToggle } from "@/lib/useSpaceToggle";
import { useSyncedTunes } from "@/lib/useSyncedTunes";
import { useLibraryTunes } from "@/lib/useTuneLists";
import { useTunesToLearn } from "@/lib/useTunesToLearn";
import { Key, Tempo, Tune } from "@/lib/types";
import { useToolActivity } from "@/lib/toolTime";
import { tuneHref } from "@/lib/useTuneLists";
import { prettyKey } from "@/components/library/ui";
import { tuneChartIds } from "@jam-practice/core/tuneLibrary";
import { keyPitchClass, transposeSong, type IRealSong } from "@/lib/iRealPro";
import { useChordChartsLibrary } from "@/lib/useChordChartsLibrary";
import { useSyncedSettings } from "@/lib/useSyncedSettings";
import { BAND_DEFAULTS, BAND_KEY, GROOVE_DEFAULTS, GROOVE_KEY } from "@/lib/rhythmSectionSettings";
import { startBackingTrack } from "@/lib/backingTrack";
import type { RhythmSectionRun } from "@/lib/rhythmSectionEngine";

type PickResult = {
  tune: Tune;
  tempo: Tempo | null;
  key: Key | null;
};

const BAR_OPTIONS = [1, 2, 4, 8, 16].map((n) => ({ value: n, label: String(n) }));
const PANEL_IDS = ["jam-tunes", "jam-countoff", "jam-backing"];
const SETTINGS_KEY = "jam-practice-settings-v2";
const DEFAULT_SETTINGS = {
  countOffBars: 8,
  accentFirstBeat: true,
  keepGoingIndefinitely: true,
  pickFromStandards: false,
  // FB-40: show the tune's chord chart (in the picked key), and play it with Rhythm Section's band
  // after the count-off.
  showChart: false,
  backingTrack: false,
};

const NO_CHART_NOTE = "This tune has no chord chart, so there's no backing track. Link one on its tune page, or add a chart with the same name.";

/** Where the backing track is: getting the sounds, counting in, or playing. */
type BackingPhase = "loading" | "count" | "playing";

export default function JamPractice() {
  const [tunes, setTunes] = useSyncedTunes();
  // Tunes in the Library's other lists, for the empty message (this picks from Tunes I Know only).
  const [libraryTunes] = useLibraryTunes();
  const [learnTunes] = useTunesToLearn();
  const otherTunes = libraryTunes.length + learnTunes.length;
  const [pick, setPick] = useState<PickResult | null>(null);
  const [pickError, setPickError] = useState<string | null>(null);
  // The tune search, opened from the Picking from chip or the empty state below.
  const [adding, setAdding] = useState(false);
  const [isCounting, setIsCounting] = useState(false);
  const [currentBeat, setCurrentBeat] = useState<number | null>(null);
  // Counts as practice while the click plays (and the tab's in view). Stop / Esc, or the count-off
  // ending, stop the count: a tune left on screen with nothing playing isn't practice time.
  useToolActivity("/jam-practice", isCounting, { visibleOnly: true });
  const [settings, updateSettings] = usePersistedSettings(SETTINGS_KEY, DEFAULT_SETTINGS);
  // Rhythm Section's band (style, bass, chords, drums, mix) plays the backing track.
  const [bandSettings] = useSyncedSettings(BAND_KEY, BAND_DEFAULTS);
  const [grooveSettings] = useSyncedSettings(GROOVE_KEY, GROOVE_DEFAULTS);
  const { countOffBars, accentFirstBeat, keepGoingIndefinitely, pickFromStandards, showChart, backingTrack } = settings;
  // A backing track asked for by the last pick (`nonce` tells picks apart), its run and where it is.
  const [backingRequest, setBackingRequest] = useState<number | null>(null);
  const [backingPhase, setBackingPhase] = useState<BackingPhase | null>(null);
  const [backingNote, setBackingNote] = useState<string | null>(null);
  const [activeBar, setActiveBar] = useState<number | null>(null);
  const backingRunRef = useRef<RhythmSectionRun | null>(null);
  const requestNonceRef = useRef(0);
  const setCountOffBars = (countOffBars: number) => updateSettings({ countOffBars });
  const setAccentFirstBeat = (accentFirstBeat: boolean) => updateSettings({ accentFirstBeat });
  const setKeepGoingIndefinitely = (keepGoingIndefinitely: boolean) =>
    updateSettings({ keepGoingIndefinitely });

  const countOffRef = useRef<CountOff | null>(null);
  const countOffTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      countOffRef.current?.stop();
      if (countOffTimeoutRef.current) clearTimeout(countOffTimeoutRef.current);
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
      setPickError("Add a tune or use the jazz standards first.");
      setPick(null);
      return;
    }
    let tune: Tune;
    if (pickFromStandards) {
      // Any of the built-in standards, whether or not they're in your list.
      const standard = STANDARDS[Math.floor(Math.random() * STANDARDS.length)];
      tune = { ...standardToTune(standard), notes: standard.composer };
    } else {
      tune = tunes[Math.floor(Math.random() * tunes.length)];
    }
    const enabledTempos = tune.tempos.filter((t) => t.enabled);
    const enabledKeys = tune.keys.filter((k) => k.enabled);
    const tempo =
      enabledTempos.length > 0
        ? enabledTempos[Math.floor(Math.random() * enabledTempos.length)]
        : null;
    const key =
      enabledKeys.length > 0 ? enabledKeys[Math.floor(Math.random() * enabledKeys.length)] : null;
    setPick({ tune, tempo, key });
    setPickError(null);
    setBackingNote(null);

    if (tempo && backingTrack) {
      // The chart is found (and the band started) by `TuneChart` below; with no chart it calls
      // back for the plain count-off.
      requestNonceRef.current++;
      setBackingRequest(requestNonceRef.current);
      setBackingPhase("loading");
      setIsCounting(true);
      return;
    }
    if (tempo) clickCountOff(tune, tempo);
  }

  /** The click count-off (and, with Keep metronome going, the click after it). */
  function clickCountOff(tune: Tune, tempo: Tempo) {
    const countOff = playCountOff(
      tempo.value,
      tune.timeSignature,
      countOffBars,
      accentFirstBeat,
      keepGoingIndefinitely,
      setCurrentBeat,
    );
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
    try {
      const run = await startBackingTrack({
        band: bandSettings,
        groove: grooveSettings,
        song,
        bpm,
        countInBars: countOffBars,
        onBeat: (beat, info) => {
          if (requestNonceRef.current !== nonce) return;
          const beatsPerBar = song.timeSignature.top;
          setCurrentBeat(beat < 0 ? (((beat % beatsPerBar) + beatsPerBar) % beatsPerBar) : (info?.beatInBar ?? 0));
          setActiveBar(info ? info.bar : null);
          setBackingPhase(beat < 0 ? "count" : "playing");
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
      setBackingPhase("count");
    } catch {
      if (requestNonceRef.current !== nonce) return;
      setBackingNote("The band's sounds couldn't load, so it's just the click.");
      setBackingPhase(null);
      if (pick?.tempo) clickCountOff(pick.tune, pick.tempo);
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

  function handleDeleteTune(id: string) {
    setTunes((prev) => prev.filter((t) => t.id !== id));
    if (pick?.tune.id === id) {
      setPick(null);
      stopCountOff();
    }
  }

  useSpaceToggle(pickRandom);

  const stopRef = useRef(stopCountOff);
  useEffect(() => {
    stopRef.current = stopCountOff;
  });
  useEffect(() => {
    if (!isCounting) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      // Dialogs and open menus use Escape to close themselves first.
      if (
        document.querySelector(
          "[role='dialog'], [role='alertdialog'], [role='combobox'][aria-expanded='true']",
        )
      ) {
        return;
      }
      stopRef.current();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isCounting]);

  function handleClearTunes() {
    setTunes([]);
    setPick(null);
    stopCountOff();
  }

  return (
    <ToolLayout
      title="Jam Practice"
      presets={toolPresets("jam-practice", settings, updateSettings)}
      credit="Idea by Rob Moreno"
      options={
        <>
          <PanelsToggle ids={PANEL_IDS} />
          <TunesPanel
            onDeleteTune={handleDeleteTune}
            onClearAll={handleClearTunes}
            pickFromStandards={pickFromStandards}
            onPickFromStandardsChange={(checked) => updateSettings({ pickFromStandards: checked })}
            addOpen={adding}
            onAddOpenChange={setAdding}
          />

          {/* The click: how long it counts you in, and whether it keeps going. Its value says what the
              number means ("8-bar count-off", not a bare "8 bars" that could be the tune's length). */}
          <CollapsiblePanel
            id="jam-countoff"
            title="Click"
            icon={MetronomeIcon}
            summary={`${countOffBars}-bar count-off${keepGoingIndefinitely ? ", keeps going" : ""}`}
          >
            <label className="flex items-center justify-between gap-3 text-sm">
              <span className="text-muted">Count-off bars</span>
              <Select
                value={countOffBars}
                onChange={setCountOffBars}
                options={BAR_OPTIONS}
                className="min-w-20"
              />
            </label>
            <Hint>
              How many bars click before the tune starts (or, with Keep metronome going on,
              before it hands off to the running metronome).
            </Hint>
            <SwitchRow
              label="Accent"
              checked={accentFirstBeat}
              onChange={setAccentFirstBeat}
              hint="Plays beat 1 of every bar louder and higher-pitched, so you can hear where the bar starts."
            />
            <SwitchRow
              label="Keep metronome going"
              checked={keepGoingIndefinitely}
              onChange={setKeepGoingIndefinitely}
              hint="Keeps clicking at the tune's tempo after the count-off, instead of stopping once it ends."
            />
          </CollapsiblePanel>

          <CollapsiblePanel
            id="jam-backing"
            title="Chart & backing"
            icon={ChordChartIcon}
            summary={backingTrack ? (showChart ? "Chart, backing track" : "Backing track") : showChart ? "Chart" : "Off"}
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
              hint="After the count-off, Rhythm Section's band plays the tune's chart at the picked tempo and key, until you stop. It uses your Rhythm Section style, bass, chords, drums and mix. A tune with no chart gets just the click."
            />
            <Link href="/rhythm-section" className="self-start text-sm font-medium text-accent hover:underline">
              Change the band in Rhythm Section
            </Link>
          </CollapsiblePanel>
        </>
      }
    >
      <div className="flex flex-col items-center gap-3">
        {pick ? (
          <>
            <p className="text-sm text-muted">Now practicing</p>
            <h1 className="break-words text-3xl font-semibold tracking-tight sm:text-4xl">{pick.tune.name}</h1>
          </>
        ) : tunes.length === 0 && !pickFromStandards ? (
          // Nothing to pick from yet: offer both ways in, right here.
          <div className="flex w-[min(24rem,calc(100cqw-2rem))] flex-col items-center gap-4 rounded-lg border border-dashed border-foreground/15 p-5 text-sm text-muted">
            {otherTunes > 0 ? (
              <p>
                None of your tunes are in Tunes I Know yet. Move some there from your{" "}
                <Link href="/tunes" className="font-medium text-foreground underline underline-offset-2 hover:text-accent">
                  Library
                </Link>
                , or pick from {STANDARDS.length} jazz standards.
              </p>
            ) : (
              <p>Your tune list is empty. Add the tunes you know, or pick from {STANDARDS.length} jazz standards.</p>
            )}
            <div className="flex flex-wrap justify-center gap-2">
              <button
                type="button"
                onClick={() => setAdding(true)}
                className="flex h-10 items-center gap-1.5 rounded-md bg-foreground/[0.05] px-3 font-medium text-foreground transition-colors hover:bg-surface-hover"
              >
                <PlusIcon className="h-4 w-4" /> Add a tune
              </button>
              <button
                type="button"
                onClick={() => {
                  updateSettings({ pickFromStandards: true });
                  setPickError(null);
                }}
                className="flex h-10 items-center rounded-md bg-foreground/[0.05] px-3 font-medium text-foreground transition-colors hover:bg-surface-hover"
              >
                Use the jazz standards
              </button>
            </div>
          </div>
        ) : (
          <div className="w-[min(24rem,calc(100cqw-2rem))] rounded-lg border border-dashed border-foreground/15 p-6 text-sm text-muted">
            No tune picked yet.
          </div>
        )}
        {/* Only what the tune has: a tune with no tempo or key just shows its time signature. */}
        {pick && (
          <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-base text-muted sm:gap-x-6 sm:text-lg">
            {pick.key && <span>Key of {prettyKey(pick.key.value)}</span>}
            <span>{pick.tune.timeSignature}</span>
          </div>
        )}
        {pick?.tune.notes && (
          <p className="max-w-md whitespace-pre-wrap text-sm text-muted">{pick.tune.notes}</p>
        )}
        {/* The tempo shows once, big (the line above has the key and time signature). */}
        {pick?.tempo && (
          <div className="mt-4 flex flex-col items-center">
            <span className="text-6xl font-bold tracking-tight tabular-nums sm:text-7xl">
              {pick.tempo.value}
            </span>
            <span className="text-sm text-muted">BPM</span>
          </div>
        )}
        {/* No tempo, no count-off: say so rather than look like it's broken. */}
        {pick && !pick.tempo && (
          <p className="max-w-sm text-sm text-muted">
            This tune has no tempo saved, so there&apos;s no count-off.{" "}
            <Link href={tuneHref("tunes", pick.tune.id)} className="whitespace-nowrap font-medium text-accent hover:underline">
              Add a tempo
            </Link>
          </p>
        )}
        {/* Stays in place (dimmed, still) after Stop, so the buttons below don't jump up. */}
        {pick?.tempo && (
          <div className={`flex flex-col items-center gap-3 transition-opacity ${isCounting ? "" : "opacity-50"}`}>
            <BeatIndicator
              accents={Array.from(
                { length: parseBeatsPerBar(pick.tune.timeSignature) },
                (_, i): BeatLevel => (accentFirstBeat && i === 0 ? 2 : 1),
              )}
              currentBeat={isCounting ? currentBeat : null}
            />
            <span className="text-sm text-muted">
              {backingPhase === "loading"
                ? "Getting the band ready…"
                : backingPhase === "count"
                  ? `Counting off ${countOffBars} bar${countOffBars === 1 ? "" : "s"}, then the band`
                  : backingPhase === "playing"
                    ? "Backing track playing"
                    : !isCounting
                ? "Click stopped"
                : keepGoingIndefinitely
                  ? "Metronome running"
                  : `Counting off ${countOffBars} bar${countOffBars === 1 ? "" : "s"}`}
            </span>
          </div>
        )}
      </div>

      {backingNote && pick && <p className="max-w-sm text-center text-sm text-muted">{backingNote}</p>}
      {pick && (showChart || backingRequest !== null) && (
        <TuneChart
          pick={pick}
          show={showChart && backingNote !== NO_CHART_NOTE}
          request={backingRequest}
          activeBar={backingPhase === "playing" ? activeBar : null}
          onSong={(nonce, song) => void startBand(nonce, song, pick.tempo?.value ?? 120)}
          onNoChart={noChart}
        />
      )}

      {pickError && tunes.length === 0 && !pickFromStandards && <p className="text-sm text-danger">{pickError}</p>}

      {(pickFromStandards || tunes.length > 0) && (
        <p className="-mb-3 text-sm text-muted">
          {pickFromStandards
            ? `Random picks come from all ${STANDARDS.length} built-in standards, not just your list.`
            : "Random picks come from the tunes in your list."}
        </p>
      )}

      {/* Nothing to pick from (no tunes, standards off): disabled; the empty state above has the
          two ways in. */}
      <div className="flex flex-wrap items-center justify-center gap-3">
        {isCounting && (
          <button type="button" onClick={stopCountOff} className={BIG_SECONDARY}>
            Stop
          </button>
        )}
        <button
          type="button"
          onClick={pickRandom}
          disabled={!pickFromStandards && tunes.length === 0}
          title={!pickFromStandards && tunes.length === 0 ? "Add a tune or use the jazz standards first" : undefined}
          className={BIG_PRIMARY}
        >
          {pick ? "Pick another" : "Pick a tune"}
        </button>
      </div>
      <KeyHint>
        Press <KeyHint.Key>Space</KeyHint.Key> to pick a tune · <KeyHint.Key>Esc</KeyHint.Key> to
        stop
      </KeyHint>
    </ToolLayout>
  );
}

/** A title as charts and tunes are matched by: lower case, no "The", letters and digits only. */
const titleKey = (t: string) => t.toLowerCase().replace(/^the\s+/, "").replace(/[^a-z0-9]/g, "");

/**
 * The picked tune's chord chart (FB-40): the chart linked to the tune, else one in your library with
 * the same name, transposed to the picked key. Shows it (with the bar playing lit), and answers a
 * backing-track request once it knows: the chart (`onSong`) or that there isn't one (`onNoChart`).
 * Mounted only when wanted, so Jam Practice doesn't load the chart library otherwise.
 */
function TuneChart({
  pick,
  show,
  request,
  activeBar,
  onSong,
  onNoChart,
}: {
  pick: PickResult;
  show: boolean;
  request: number | null;
  activeBar: number | null;
  onSong: (nonce: number, song: IRealSong) => void;
  onNoChart: (nonce: number) => void;
}) {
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
      <div className="w-full max-w-3xl">
        <ChordChart song={song} hideHeader activeBar={activeBar} />
      </div>
    );
  }
  return <p className="text-sm text-muted">{missing ? "No chord chart for this tune." : "Finding the chart…"}</p>;
}
