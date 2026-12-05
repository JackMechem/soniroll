import {
  CHORD_CATEGORIES,
  CHORD_QUALITIES,
  DEFAULT_ENABLED_CHORD_IDS,
  chordInputMatchesRound,
  chordQualityById,
  chordRoundForRootAndQuality,
  chordRoundParts,
  drillQueueForPool,
  formatChordParts,
  parseChordInput,
  pcLabel,
  randomChordRound,
  type ChordQuality,
  type ChordRound,
} from '@jam-practice/core/chords';
import { pitchName, singBackFrame, spelledChordAnswer } from '@jam-practice/core/chordSingBack';
import { prettyQuality } from '@jam-practice/core/iRealPro';
import { scoreOf, type Grade } from '@jam-practice/core/noteGrade';
import { ACCIDENTAL_STYLES, type AccidentalStyle } from '@jam-practice/core/noteSpelling';
import { bumpGradeCounts, rankWeak, type GradeCounts } from '@jam-practice/core/struggleStats';
import { shuffled } from '@jam-practice/core/trainerUtils';
import { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';

import { ChordAnswerKeyboard } from '@/components/ChordAnswerKeyboard';
import { LearningPath } from '@/components/learning/LearningPath';
import { LevelComplete } from '@/components/learning/LevelComplete';
import { cumulativeItems, levelQueue } from '@jam-practice/core/learningPath';
import { useLearnSession } from '@/lib/useLearnSession';
import { CountdownLabel, ElapsedTimer } from '@/components/CountdownLabel';
import { ChordIcon, MicrophoneIcon, PlayIcon, StopwatchIcon } from '@/components/icons';
import { ScreenSpinner, withScreenLoader } from '@/components/ScreenLoader';
import { SwitchRow } from '@/components/SwitchRow';
import {
  FeedbackLine,
  Field,
  GroupLabel,
  HistoryChip,
  IDLE_RING,
  IdleHint,
  IdleStatus,
  toneLabel,
  LevelLabel,
  MutedText,
  Pill,
  PillChoice,
  PoolHeader,
  QuizRing,
  ResultsPanel,
  SheetButton,
  SheetDivider,
  SliderField,
  StrugglesChip,
  TextButton,
  AnswerKeyboardSlot,
  ToolScreen,
  noteGlyphs,
  useGradeColors,
} from '@/components/tool/ear';
import { BigButton } from '@/components/tool/meter';
import { Segmented } from '@/components/tool/reward';
import { SettingChip, SettingsBar } from '@/components/tool/SettingChip';
import { Button } from '@/components/ui';
import { RegisterIcon, ToneIcon } from '@/components/tool/toolIcons';
import { SENSITIVITY, startAudioInput, type AudioInput } from '@/lib/audioInput';
import { DEFAULT_EAR_TRAINING_TONE_ID, EAR_TRAINING_TONES, asToneId, playNote, playNotesTogether } from '@/lib/sampledTones';
import { startTone } from '@/lib/toneGenerator';
import { useSyncedSettings } from '@/lib/useSyncedSettings';
import { useAppTheme, withAlpha } from '@/theme/ThemeProvider';
import { useToolActivity } from '@/lib/toolTime';
import { useStopOnBlur } from '@/lib/useStopOnBlur';
import { useKeepAwakeWhile } from '@/lib/useKeepAwake';

/**
 * Native port of `apps/web/components/GuessTheChord.tsx` — same features, same synced settings key:
 * a chord plays (the **same recorded piano/Rhodes samples** as the site, block or rolled), and you
 * type its symbol — root, quality, optional /bass — graded by the same parser (`parseChordInput`,
 * enharmonics don't matter; `m7`/`maj7`/`dim`/`sus4`… all accepted). "Give the root" pre-fills the
 * root, "Chance of a slash chord" adds any bass note, and running out of time grades whatever's
 * typed and reveals the answer. Same session machinery as Guess the Interval: rounds or "Drill
 * every chord", Struggles + "Shed weak chords", History for identical settings.
 *
 * The mobile difference: instead of a text field (whose system keyboard would cover the round)
 * plus web's symbol keypad, answers are typed on `ChordAnswerKeyboard`, fixed to the bottom of the
 * screen, with the typed symbol previewed live in the ring. Otherwise laid out like the website's
 * (`components/tool/ear.tsx`): History / Struggles chips, the ring, Start, Practice / Learn and
 * the option chips.
 *
 * "Sing it" (Answer chip, FB-39, as on the website): the chord plays, then you sing its notes back
 * from the bottom up (a slash chord's bass first). A slot per note fills with its name as the mic
 * hears it (any octave, within the tolerance, held for the hold time); once all are sung the
 * round is graded (half credit if a wrong note was held on the way). The matching is shared with
 * the website (`@jam-practice/core/chordSingBack`). No answer timer while singing. Left out from
 * the website, as in the Note Trainer and Find the Root: the input picker, the mic test and the
 * level bar (the phone has one mic and its input is gain-normalised).
 */
const MIN_ROUND_SECONDS = 5;
const MAX_ROUND_SECONDS = 45;
const DEFAULT_ROUND_SECONDS = 15;

const CHORD_NOTE_DURATION_SECONDS = 1.8;
const ARPEGGIO_GAP_MS = 90;

const MIN_ROUND_COUNT = 5;
const MAX_ROUND_COUNT = 50;
const DEFAULT_ROUND_COUNT = 12;

const MIN_ADVANCE_DELAY_MS = 0;
const MAX_ADVANCE_DELAY_MS = 8000;
const DEFAULT_ADVANCE_DELAY_MS = 2000;

const DEFAULT_SLASH_CHANCE = 35;

/** Sing it: the mic waits until the chord has finished (plus this) unless "Listen while it plays"
    is on, so it doesn't hear the piano. */
type AnswerBy = 'name' | 'sing';
const AFTER_CHORD_MS = 250;
/** How often a pitch reading arrives on the phone (`lib/audioInput.ts`'s analysis interval, not the
    website's 30 ms), so the hold time means the same thing. */
const FRAME_MS = 50;
/** Clock reads, only from handlers and the mic callback (never during render). */
const nowMs = () => Date.now();

type PlaybackStyle = 'block' | 'arpeggio';
const PLAYBACK_STYLES: { value: PlaybackStyle; label: string }[] = [
  { value: 'block', label: 'Block (all notes at once)' },
  { value: 'arpeggio', label: 'Arpeggio (quick roll)' },
];

type Register = { id: string; label: string; lowMidi: number; highMidi: number };
const REGISTERS: Register[] = [
  { id: 'low', label: 'Low', lowMidi: 36, highMidi: 47 },
  { id: 'mid', label: 'Mid', lowMidi: 48, highMidi: 59 },
  { id: 'high', label: 'High', lowMidi: 60, highMidi: 71 },
  { id: 'wide', label: 'Wide (low to high)', lowMidi: 36, highMidi: 71 },
];
const DEFAULT_REGISTER_ID = 'mid';

type Session = {
  total: number;
  index: number;
  round: ChordRound | null;
  best: Grade | null;
  results: Grade[];
  rounds: ChordRound[];
  answers: string[];
  queue: ChordRound[];
  /** Sing it (`SingBackState`): notes sung so far, whether a wrong one was held, the pitch class
      just sung, the mic's steadiness count. Frames before `listenFrom` are ignored (the chord is
      still sounding). */
  sung: number;
  wrong: boolean;
  lastHitPc: number | null;
  listenFrom: number;
  stable: number;
  last: number | null;
};

type Summary = { results: Grade[]; rounds: ChordRound[]; answers: string[] };

type HistoryConfig = {
  registerId: string;
  drillMode: boolean;
  roundCount: number;
  chordIdsKey: string;
  slashChance: number;
  roundSeconds: number;
  advanceDelayMs: number;
  playbackStyle: PlaybackStyle;
};

function sameConfig(a: HistoryConfig, b: HistoryConfig): boolean {
  return (Object.keys(a) as (keyof HistoryConfig)[]).every((key) => a[key] === b[key]);
}

type HistoryEntry = { at: number; elapsedMs: number; score: number; total: number; config: HistoryConfig };

// Same key and shape as the website's, so both read and write the same synced settings.
const SETTINGS_KEY = 'jam-practice-guess-the-chord';
const DEFAULT_SETTINGS = {
  learnMode: false,
  registerId: DEFAULT_REGISTER_ID,
  roundSeconds: DEFAULT_ROUND_SECONDS,
  advanceDelayMs: DEFAULT_ADVANCE_DELAY_MS,
  soundFeedback: false,
  roundCount: DEFAULT_ROUND_COUNT,
  drillMode: false,
  slashChance: DEFAULT_SLASH_CHANCE,
  giveRoot: true,
  chordIds: DEFAULT_ENABLED_CHORD_IDS as string[],
  chordStats: {} as Record<string, GradeCounts>,
  toneId: DEFAULT_EAR_TRAINING_TONE_ID as string,
  playbackStyle: 'block' as PlaybackStyle,
  revealNotes: true,
  accidentalStyle: 'sharp' as AccidentalStyle,
  history: [] as HistoryEntry[],
  answerBy: 'name' as AnswerBy,
  listenWhilePlaying: false,
  toleranceCents: 50,
  holdMs: 210,
  sensitivity: 'normal',
};

function playClick() {
  startTone(1000, 'sine', 0.5, 0.05);
}

type WeakChord = { key: string; quality: ChordQuality; counts: GradeCounts };

function weakChordEntries(stats: Record<string, GradeCounts>): WeakChord[] {
  return rankWeak(stats)
    .map((entry) => {
      const quality = chordQualityById(entry.key);
      return quality && { key: entry.key, quality, counts: entry.counts };
    })
    .filter((e): e is WeakChord => !!e);
}

function GuessTheChordScreen() {
  const { colors } = useAppTheme();
  const GRADE_COLOR = useGradeColors();
  const [settings, updateSettings, settingsReady] = useSyncedSettings(SETTINGS_KEY, DEFAULT_SETTINGS);
  const learnMode = settings.learnMode;
  const learn = useLearnSession('chord');

  const { roundSeconds, advanceDelayMs, soundFeedback, drillMode, slashChance, giveRoot, playbackStyle, revealNotes } = settings;
  const history = settings.history.filter((h): h is HistoryEntry => !!h && typeof h.config === 'object' && h.config !== null);
  const accidentalStyle = ACCIDENTAL_STYLES.some((s) => s.value === settings.accidentalStyle) ? settings.accidentalStyle : 'sharp';
  const toneId = asToneId(settings.toneId);
  const roundCount = Math.min(MAX_ROUND_COUNT, Math.max(MIN_ROUND_COUNT, Math.round(settings.roundCount)));
  const register = REGISTERS.find((r) => r.id === settings.registerId) ?? REGISTERS.find((r) => r.id === DEFAULT_REGISTER_ID)!;
  const pool = CHORD_QUALITIES.filter((q) => settings.chordIds.includes(q.id));
  const answerBy: AnswerBy = settings.answerBy === 'sing' ? 'sing' : 'name';
  const singing = answerBy === 'sing';
  const { listenWhilePlaying, toleranceCents, holdMs } = settings;
  const sensitivity = settings.sensitivity in SENSITIVITY ? settings.sensitivity : 'normal';

  const [round, setRound] = useState<ChordRound | null>(null);
  const [running, setRunning] = useState(false);
  useToolActivity('/guess-the-chord', running);
  // Leaving the screen stops the session (it would keep timing out questions as misses).
  useStopOnBlur(running, endSession);
  useKeepAwakeWhile(running);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<Grade | null>(null);
  // Whether the open round was graded because its time ran out (not Submit / I don't know).
  const [timedOut, setTimedOut] = useState(false);
  const [typed, setTyped] = useState('');
  const [progress, setProgress] = useState<{ index: number; total: number } | null>(null);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [lastElapsedMs, setLastElapsedMs] = useState<number | null>(null);
  const [isNewBest, setIsNewBest] = useState(false);
  const [roundSeed, setRoundSeed] = useState(0);
  const [lastMode, setLastMode] = useState<'normal' | 'weak'>('normal');
  const [noteTimer, setNoteTimer] = useState({ startedAt: 0, durationMs: 1000 });
  const [sessionStartedAt, setSessionStartedAt] = useState<number | null>(null);
  // The learning-path level being played (0-based), while a learn-mode session runs.
  const [activeLevel, setActiveLevel] = useState<number | null>(null);
  // Sing it: notes sung so far this round, what the mic last settled on, and whether the chord is
  // still sounding (the mic waits).
  const [sungCount, setSungCount] = useState(0);
  const [heard, setHeard] = useState<{ text: string; wrong: boolean } | null>(null);
  const [chordSounding, setChordSounding] = useState(false);
  const [micFailed, setMicFailed] = useState(false);

  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const roundSeedRef = useRef(0);
  const sessionStartRef = useRef<number | null>(null);
  const toneIdRef = useRef(toneId);
  const playbackStyleRef = useRef(playbackStyle);
  const sessionRef = useRef<Session | null>(null);
  const cfgRef = useRef({
    advanceDelayMs,
    soundFeedback,
    listenWhilePlaying,
    toleranceCents,
    holdFrames: Math.max(1, Math.round(holdMs / FRAME_MS)),
    silenceRms: SENSITIVITY[sensitivity].rms,
  });
  const inputRef = useRef<AudioInput | null>(null);
  /** Whether the running session is Sing it (set at Start; the chips hide while it runs). */
  const singingRef = useRef(false);
  const mountedRef = useRef(true);
  const soundingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // What's typed, readable from the session timer's closure (created once per session).
  const typedRef = useRef('');
  const skipRef = useRef<(() => void) | null>(null);
  const skipTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const playbackTimeouts = useRef<ReturnType<typeof setTimeout>[]>([]);
  const countdownClickTimeouts = useRef<ReturnType<typeof setTimeout>[]>([]);
  const chordStatsRef = useRef(settings.chordStats);

  useEffect(() => {
    toneIdRef.current = toneId;
    playbackStyleRef.current = playbackStyle;
    cfgRef.current = {
      advanceDelayMs,
      soundFeedback,
      listenWhilePlaying,
      toleranceCents,
      holdFrames: Math.max(1, Math.round(holdMs / FRAME_MS)),
      silenceRms: SENSITIVITY[sensitivity].rms,
    };
  }, [toneId, playbackStyle, advanceDelayMs, soundFeedback, listenWhilePlaying, toleranceCents, holdMs, sensitivity]);

  useEffect(() => {
    chordStatsRef.current = settings.chordStats;
  }, [settings.chordStats]);

  useEffect(() => {
    const playback = playbackTimeouts.current;
    const clicks = countdownClickTimeouts.current;
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (intervalRef.current) clearInterval(intervalRef.current);
      if (skipTimeoutRef.current) clearTimeout(skipTimeoutRef.current);
      if (soundingTimeoutRef.current) clearTimeout(soundingTimeoutRef.current);
      playback.forEach(clearTimeout);
      clicks.forEach(clearTimeout);
      inputRef.current?.stop();
    };
  }, []);

  function setTypedValue(value: string) {
    setTyped(value);
    typedRef.current = value;
  }

  function bumpChordStat(qualityId: string, grade: Grade) {
    chordStatsRef.current = bumpGradeCounts(chordStatsRef.current, qualityId, grade);
    updateSettings({ chordStats: chordStatsRef.current });
  }

  function clearPlayback() {
    playbackTimeouts.current.forEach(clearTimeout);
    playbackTimeouts.current = [];
  }

  function clearCountdownClicks() {
    countdownClickTimeouts.current.forEach(clearTimeout);
    countdownClickTimeouts.current = [];
  }

  function scheduleCountdownClicks(durationMs: number) {
    clearCountdownClicks();
    if (!cfgRef.current.soundFeedback) return;
    for (let s = 1; s <= Math.floor(durationMs / 1000); s++) countdownClickTimeouts.current.push(setTimeout(playClick, s * 1000));
  }

  function playChordSound(notes: string[]) {
    clearPlayback();
    const session = sessionRef.current;
    // Sing it: the mic waits for the chord to finish (it would hear the piano's notes).
    const gate = !!session && session.round?.notes === notes && singingRef.current && !cfgRef.current.listenWhilePlaying;
    if (gate && session) session.listenFrom = Infinity;
    if (soundingTimeoutRef.current) clearTimeout(soundingTimeoutRef.current);
    setChordSounding(gate);
    let started: Promise<unknown>;
    let lengthMs = CHORD_NOTE_DURATION_SECONDS * 1000;
    if (playbackStyleRef.current === 'arpeggio') {
      notes.forEach((n, i) => {
        playbackTimeouts.current.push(setTimeout(() => playNote(n, CHORD_NOTE_DURATION_SECONDS, toneIdRef.current), i * ARPEGGIO_GAP_MS));
      });
      lengthMs += (notes.length - 1) * ARPEGGIO_GAP_MS;
      started = Promise.resolve();
    } else {
      started = playNotesTogether(notes, CHORD_NOTE_DURATION_SECONDS, toneIdRef.current);
    }
    if (!gate || !session) return;
    void started.then(() => {
      if (sessionRef.current !== session || session.round?.notes !== notes) return;
      const waitMs = lengthMs + AFTER_CHORD_MS;
      session.listenFrom = nowMs() + waitMs;
      soundingTimeoutRef.current = setTimeout(() => {
        soundingTimeoutRef.current = null;
        if (mountedRef.current) setChordSounding(false);
      }, waitMs);
    });
  }

  function endSession() {
    if (skipTimeoutRef.current) clearTimeout(skipTimeoutRef.current);
    skipTimeoutRef.current = null;
    skipRef.current = null;
    if (intervalRef.current) {
      clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
    clearPlayback();
    clearCountdownClicks();
    if (soundingTimeoutRef.current) clearTimeout(soundingTimeoutRef.current);
    soundingTimeoutRef.current = null;
    inputRef.current?.stop();
    inputRef.current = null;
    setChordSounding(false);
    setHeard(null);
    sessionRef.current = null;
    setRunning(false);
    setStatus(null);
    setProgress(null);
    setActiveLevel(null);
  }

  function scheduleAdvance(index: number) {
    if (skipTimeoutRef.current) return;
    skipTimeoutRef.current = setTimeout(() => {
      skipTimeoutRef.current = null;
      if (sessionRef.current?.index === index) skipRef.current?.();
    }, cfgRef.current.advanceDelayMs);
  }

  function lockInRound(grade: Grade) {
    const session = sessionRef.current;
    if (!session || !session.round) return;
    session.best = grade;
    setStatus(grade);
    const pauseMs = cfgRef.current.advanceDelayMs;
    // eslint-disable-next-line react-hooks/purity -- only reached from key presses / the timer, never during render (same as web)
    setNoteTimer({ startedAt: Date.now(), durationMs: pauseMs });
    if (cfgRef.current.soundFeedback) {
      playClick();
      scheduleCountdownClicks(pauseMs);
    }
    scheduleAdvance(session.index);
  }

  /** Grades whatever's typed and reveals the answer — from Submit, "I don't know" (graded as
      typed, usually wrong), or the max-time timer running out. */
  function gradeAndReveal() {
    const session = sessionRef.current;
    if (!session || !session.round || session.best !== null) return;
    const parsed = parseChordInput(typedRef.current);
    const grade: Grade = parsed && chordInputMatchesRound(parsed, session.round) ? 'correct' : 'incorrect';
    session.answers.push(typedRef.current.trim());
    lockInRound(grade);
  }

  function giveUp() {
    setTypedValue('');
    gradeAndReveal();
  }

  /** Sing it: "I give up" — the round counts as missed and the chord is revealed. */
  function giveUpSinging() {
    const session = sessionRef.current;
    if (!session || !session.round || session.best !== null) return;
    session.answers.push('');
    lockInRound('incorrect');
  }

  /** Sing it: each mic reading (about 20 a second). A pitch has to hold for the hold time before it
      counts; the right note (any octave) moves on to the next one, and once every note is sung the
      round's graded: right, or half credit if a wrong note was held on the way. */
  function handleFrame(freq: number | null) {
    const session = sessionRef.current;
    const r = session?.round;
    if (!session || !r || session.best !== null) return;
    if (nowMs() < session.listenFrom) return;
    const event = singBackFrame(session, freq, r.notes, cfgRef.current);
    if (event.kind === 'silence') setHeard(null);
    if (event.kind !== 'hit' && event.kind !== 'wrong') return;
    const { cents } = event;
    const text = `${noteGlyphs(pitchName(event.note))} (${cents > 0 ? '+' : ''}${cents}¢)`;
    if (event.kind === 'wrong') {
      setHeard({ text, wrong: true });
      return;
    }
    setSungCount(session.sung);
    setHeard({ text, wrong: false });
    if (event.grade) {
      session.answers.push('');
      lockInRound(event.grade);
    }
  }

  /** `'learn'` plays a learning-path level (`levelIndex`, else the selected one): a fixed set of
      rounds over the chords unlocked so far (no slash bass), scored at the end to pass the level. */
  async function start(mode: 'normal' | 'weak' | 'learn' = 'normal', levelIndex?: number) {
    const weak = mode === 'weak';
    const learnLevel = mode === 'learn' ? (levelIndex ?? learn.selected) : null;
    if (mode !== 'learn') setLastMode(mode);
    learn.clearResult();
    const weakList = weak ? weakChordEntries(chordStatsRef.current) : [];
    if (weak && weakList.length === 0) {
      setError('No struggling chords yet — a wrong or missed answer builds this list up.');
      return;
    }
    if (learnLevel === null && !weak && pool.length === 0) {
      setError('Select at least one chord quality to practice.');
      return;
    }
    setError(null);
    setMicFailed(false);
    setSummary(null);
    if (intervalRef.current) clearInterval(intervalRef.current);
    clearPlayback();
    inputRef.current?.stop();
    inputRef.current = null;
    singingRef.current = singing;

    if (singing) {
      try {
        const input = await startAudioInput((frame) => handleFrame(frame.freq), () => cfgRef.current.silenceRms);
        if (!mountedRef.current) {
          input.stop();
          return;
        }
        inputRef.current = input;
      } catch {
        setError("Couldn't open the mic. Check that microphone access is allowed, or switch to Name it.");
        setMicFailed(true);
        return;
      }
    }

    const slashProbability = slashChance / 100;
    const drilling = weak || learnLevel !== null ? true : drillMode;
    const queue = learnLevel !== null
      ? levelQueue('chord', learnLevel).map((id) => randomChordRound(register.lowMidi, register.highMidi, [chordQualityById(id)!], 0))
      : weak
      ? shuffled(weakList.map((e) => randomChordRound(register.lowMidi, register.highMidi, [e.quality], slashProbability)))
      : drilling
        ? shuffled(drillQueueForPool(register.lowMidi, register.highMidi, pool, slashProbability))
        : [];

    sessionRef.current = {
      total: drilling ? queue.length : roundCount,
      index: 0,
      round: null,
      best: null,
      results: [],
      rounds: [],
      answers: [],
      queue,
      sung: 0,
      wrong: false,
      lastHitPc: null,
      listenFrom: 0,
      stable: 0,
      last: null,
    };
    // eslint-disable-next-line react-hooks/purity -- only reached from a button press, never during render (same as web)
    sessionStartRef.current = Date.now();
    setSessionStartedAt(sessionStartRef.current);

    const seconds = Math.max(MIN_ROUND_SECONDS, roundSeconds);
    const advance = () => {
      if (skipTimeoutRef.current) {
        clearTimeout(skipTimeoutRef.current);
        skipTimeoutRef.current = null;
      }
      clearPlayback();
      clearCountdownClicks();
      const session = sessionRef.current;
      if (session) {
        const finishedGrade = session.best ?? 'incorrect';
        if (session.round) {
          session.results.push(finishedGrade);
          session.rounds.push(session.round);
          bumpChordStat(session.round.quality.id, finishedGrade);
          if (drilling && learnLevel === null && finishedGrade === 'incorrect') {
            const requeued = chordRoundForRootAndQuality(register.lowMidi, register.highMidi, session.round.quality, session.round.rootPc, session.round.bassPc);
            if (requeued) session.queue.push(requeued);
          }
        }
        const done = drilling ? session.queue.length === 0 : session.index >= session.total;
        if (done && learnLevel !== null) {
          sessionStartRef.current = null;
          learn.finish(learnLevel, session.results);
          setRound(null);
          endSession();
          return;
        }
        if (done) {
          const elapsedMs = sessionStartRef.current ? Date.now() - sessionStartRef.current : 0;
          sessionStartRef.current = null;
          if (weak) {
            setLastElapsedMs(null);
            setIsNewBest(false);
          } else {
            const config: HistoryConfig = {
              registerId: register.id,
              drillMode,
              roundCount,
              chordIdsKey: pool.map((q) => q.id).sort().join(','),
              slashChance,
              roundSeconds,
              advanceDelayMs,
              playbackStyle,
            };
            const previousBest = history.filter((h) => sameConfig(h.config, config)).reduce((min, h) => Math.min(min, h.elapsedMs), Infinity);
            const entry: HistoryEntry = { at: Date.now(), elapsedMs, score: scoreOf(session.results), total: session.results.length, config };
            updateSettings({ history: [...history, entry].slice(-50) });
            setLastElapsedMs(elapsedMs);
            setIsNewBest(elapsedMs < previousBest);
          }
          setSummary({ results: session.results, rounds: session.rounds, answers: session.answers });
          setRound(null);
          endSession();
          return;
        }
        session.index++;
        session.best = null;
        setStatus(null);
        setProgress(drilling && learnLevel === null ? { index: session.index, total: session.index + session.queue.length } : { index: session.index, total: session.total });
      }
      const next = drilling && session ? session.queue.shift()! : randomChordRound(register.lowMidi, register.highMidi, pool, slashProbability);
      if (session) {
        session.round = next;
        session.sung = 0;
        session.wrong = false;
        session.lastHitPc = null;
        session.listenFrom = 0;
        session.stable = 0;
        session.last = null;
      }
      setSungCount(0);
      setHeard(null);
      roundSeedRef.current++;
      setRoundSeed(roundSeedRef.current);
      setNoteTimer({ startedAt: Date.now(), durationMs: seconds * 1000 });
      setRound(next);
      setTimedOut(false);
      setTypedValue(giveRoot && !singing ? pcLabel(next.rootPc, accidentalStyle, roundSeedRef.current) : '');
      playChordSound(next.notes);
    };

    const onTimeUp = () => {
      if (sessionRef.current?.round && sessionRef.current.best === null) setTimedOut(true);
      gradeAndReveal();
    };
    skipRef.current = () => {
      advance();
      // Sing it has no time limit: singing takes as long as it takes.
      if (sessionRef.current && !singing) {
        if (intervalRef.current) clearInterval(intervalRef.current);
        intervalRef.current = setInterval(onTimeUp, seconds * 1000);
      }
    };

    advance();
    setRunning(true);
    setActiveLevel(learnLevel);
    if (!singing) intervalRef.current = setInterval(onTimeUp, seconds * 1000);
  }

  const score = summary ? scoreOf(summary.results) : 0;
  const tally = (grade: Grade) => summary?.results.filter((g) => g === grade).length ?? 0;
  const currentConfig: HistoryConfig = {
    registerId: register.id,
    drillMode,
    roundCount,
    chordIdsKey: pool.map((q) => q.id).sort().join(','),
    slashChance,
    roundSeconds,
    advanceDelayMs,
    playbackStyle,
  };
  const matchingHistory = history.filter((h) => sameConfig(h.config, currentConfig));
  const bestMs = matchingHistory.length ? Math.min(...matchingHistory.map((h) => h.elapsedMs)) : null;
  const weakEntries = weakChordEntries(settings.chordStats);

  // Roots and basses with ♯ / ♭, like everywhere else ("C♯sus", not "C#sus").
  function revealedLabel(r: ChordRound, seq: number) {
    const parts = chordRoundParts(r, accidentalStyle, seq);
    return `${noteGlyphs(parts.root)}${parts.quality}${parts.bass ? `/${noteGlyphs(parts.bass)}` : ''}`;
  }

  const revealedText = round && status ? revealedLabel(round, roundSeed) : null;
  const typedParsed = round && !status ? parseChordInput(typed) : null;
  const typedParts = typedParsed ? formatChordParts(typedParsed) : null;
  const typedPreview = typedParts ? `${noteGlyphs(typedParts.root)}${typedParts.quality}${typedParts.bass ? `/${noteGlyphs(typedParts.bass)}` : ''}` : null;
  const mainLabel = !round ? '?' : singing ? (revealedText ?? '?') : (revealedText ?? typedPreview ?? (typed ? typed : '?'));
  // Sing it: the chord's notes spelled from its root, bottom to top (the slots, then the reveal).
  const spelledNotes = singing && round ? spelledChordAnswer(round, accidentalStyle, roundSeed).notes : null;
  const glow = running && status === 'correct' ? GRADE_COLOR.correct : null;
  const answering = running && !!round && !status;
  const showingSummary = summary !== null && !running;

  // Time ran out with nothing typed past the root we gave you: say so, not "You typed C♯".
  const givenRoot = giveRoot && round ? pcLabel(round.rootPc, accidentalStyle, roundSeed) : '';
  const untouched = !typed.trim() || typed.trim() === givenRoot;
  const missLine =
    status === 'incorrect' ? (timedOut && untouched ? "Time's up" : typed.trim() ? `You typed ${typedPreviewOf(typed)}` : 'No answer') : null;

  if (!settingsReady) return <ScreenSpinner />;

  const showSide = !running && (history.length > 0 || weakEntries.length > 0);

  // The mode switch first, then History and Struggles (hidden until there's something in them, and
  // while a session runs). While answering, the keyboard is pinned at the bottom (`footer`) with a
  // quiet Stop above it; results bring their own Try again. The chips hide while a session runs.
  const chipList = (
    <>
      <SettingChip Icon={singing ? MicrophoneIcon : ChordIcon} label="Answer" value={singing ? 'Sing it' : 'Name it'}>
        <Field
          label="Answer"
          hint="Name it: type the chord's symbol. Sing it: sing its notes back from the bottom up, and the mic checks each one (any octave). No time limit when singing."
        >
          <Segmented
            label="Answer"
            value={answerBy}
            onChange={(v) => updateSettings({ answerBy: v })}
            options={[
              { value: 'name', label: 'Name it' },
              { value: 'sing', label: 'Sing it' },
            ]}
          />
        </Field>
        {singing ? (
          <>
            <SwitchRow
              label="Listen while it plays"
              checked={listenWhilePlaying}
              onChange={(v) => updateSettings({ listenWhilePlaying: v })}
              hint="Lets you sing along while the chord is still sounding. Use headphones, or the mic hears the piano. Off, the mic waits until the chord has finished."
            />
            <SheetDivider title="Advanced" />
            <SliderField
              label="Tuning tolerance"
              value={toleranceCents}
              unit="¢"
              min={10}
              max={100}
              step={5}
              onChange={(v) => updateSettings({ toleranceCents: v })}
              hint="How far off pitch still counts as the right note."
            />
            <SliderField
              label="Note hold time"
              value={holdMs}
              unit=" ms"
              min={60}
              max={600}
              step={30}
              onChange={(v) => updateSettings({ holdMs: v })}
              hint="How long a pitch has to stay steady before it counts, so sliding into a note isn't graded on the way."
            />
            <Field label="Input sensitivity" hint="How quiet a sound can be before it's treated as silence. Lower it in a noisy room.">
              <PillChoice
                label="Input sensitivity"
                value={sensitivity}
                options={Object.entries(SENSITIVITY).map(([value, { label }]) => ({ value, label }))}
                onChange={(v) => updateSettings({ sensitivity: v })}
              />
            </Field>
            <SheetButton
              label="Reset advanced settings"
              onPress={() =>
                updateSettings({
                  toleranceCents: DEFAULT_SETTINGS.toleranceCents,
                  holdMs: DEFAULT_SETTINGS.holdMs,
                  sensitivity: DEFAULT_SETTINGS.sensitivity,
                })
              }
            />
          </>
        ) : null}
      </SettingChip>

      {!learnMode ? (
        <SettingChip Icon={ChordIcon} label="Chords" value={`${pool.length} of ${CHORD_QUALITIES.length}`}>
          <PoolHeader
            count={pool.length}
            total={CHORD_QUALITIES.length}
            onAll={() => updateSettings({ chordIds: CHORD_QUALITIES.map((q) => q.id) })}
            onNone={() => updateSettings({ chordIds: [] })}
            hint="Which chord qualities can be picked for a round. At least one must stay selected."
          />
          {CHORD_CATEGORIES.map((category) => (
            <View key={category} className="gap-1.5">
              <GroupLabel>{category}</GroupLabel>
              <View className="flex-row flex-wrap gap-1.5">
                {CHORD_QUALITIES.filter((q) => q.category === category).map((quality) => {
                  const selected = settings.chordIds.includes(quality.id);
                  return (
                    <Pill
                      key={quality.id}
                      on={selected}
                      label={`C${prettyQuality(quality.suffix)}`}
                      accessibilityLabel={quality.name}
                      onPress={() =>
                        updateSettings({ chordIds: selected ? settings.chordIds.filter((x) => x !== quality.id) : [...settings.chordIds, quality.id] })
                      }
                    />
                  );
                })}
              </View>
            </View>
          ))}
          <SliderField
            label="Chance of a slash (bass note) chord"
            value={slashChance}
            unit="%"
            min={0}
            max={100}
            step={5}
            onChange={(v) => updateSettings({ slashChance: v })}
            hint="How often a round adds a bass note that isn't the root — anywhere from a normal inversion to a genuinely weird, unrelated bass note."
          />
          {!singing ? (
            <SwitchRow
              label="Give the root"
              checked={giveRoot}
              onChange={(v) => updateSettings({ giveRoot: v })}
              hint="Pre-fills the answer with the chord's root, so it's about the quality and slash bass. Off makes the whole chord — root included — something you have to work out."
            />
          ) : null}
          <SwitchRow
            label="Drill every chord"
            checked={drillMode}
            onChange={(v) => updateSettings({ drillMode: v })}
            hint="Plays every selected chord quality, starting on all 12 keys, each in a random octave (with an independent chance of a slash bass each time)."
          />
        </SettingChip>
      ) : null}

      <SettingChip Icon={RegisterIcon} label="Register" value={register.label}>
        <Field label="Register" hint="Which octave range the chord's root is drawn from — just where it sits for listening.">
          <PillChoice label="Register" value={register.id} options={REGISTERS.map((r) => ({ value: r.id, label: r.label }))} onChange={(v) => updateSettings({ registerId: v })} />
        </Field>
      </SettingChip>

      <SettingChip Icon={StopwatchIcon} label="Timing" value={`${roundSeconds} s`}>
        <SliderField
          label="Max time to answer"
          value={roundSeconds}
          unit=" s"
          min={MIN_ROUND_SECONDS}
          max={MAX_ROUND_SECONDS}
          step={1}
          onChange={(v) => updateSettings({ roundSeconds: v })}
          hint="How long you have to enter and submit an answer before it's graded as typed."
        />
        <SliderField
          label="Time between rounds"
          value={advanceDelayMs / 1000}
          unit=" s"
          min={MIN_ADVANCE_DELAY_MS / 1000}
          max={MAX_ADVANCE_DELAY_MS / 1000}
          step={0.25}
          onChange={(v) => updateSettings({ advanceDelayMs: Math.round(v * 1000) })}
          hint="How long the revealed answer (with its countdown ring) stays on screen before the next chord plays."
        />
        {!drillMode && !learnMode ? (
          <SliderField
            label="Number of rounds"
            value={roundCount}
            min={MIN_ROUND_COUNT}
            max={MAX_ROUND_COUNT}
            step={1}
            onChange={(v) => updateSettings({ roundCount: v })}
            hint="How many chords make up one session."
          />
        ) : null}
      </SettingChip>

      <SettingChip
        Icon={ToneIcon}
        label="Sound"
        title="Sound & display"
        value={`${toneLabel(toneId)} · ${PLAYBACK_STYLES.find((p) => p.value === playbackStyle)?.label.split(' (')[0] ?? ''}`}
      >
        <Field label="Playback style" hint="Whether the chord's notes play all at once or as a quick rolled arpeggio.">
          <PillChoice label="Playback style" value={playbackStyle} options={PLAYBACK_STYLES} onChange={(v) => updateSettings({ playbackStyle: v })} />
        </Field>
        <Field label="Tone" hint="Which sound plays the chord.">
          <PillChoice label="Tone" value={toneId} options={EAR_TRAINING_TONES.map((t) => ({ value: t.id, label: t.label }))} onChange={(v) => updateSettings({ toneId: v })} />
        </Field>
        <SwitchRow
          label="Sound feedback"
          checked={soundFeedback}
          onChange={(v) => updateSettings({ soundFeedback: v })}
          hint="A click each second of the countdown, plus a click the instant a round is graded."
        />
        <SwitchRow
          label="Reveal notes after answering"
          checked={revealNotes}
          onChange={(v) => updateSettings({ revealNotes: v })}
          hint="Shows the actual notes that were played once a round is graded."
        />
        <Field label="Accidentals" hint="How sharps and flats are spelled in the revealed answer, e.g. C# vs Db.">
          <PillChoice label="Accidentals" value={accidentalStyle} options={ACCIDENTAL_STYLES} onChange={(v) => updateSettings({ accidentalStyle: v })} />
        </Field>
      </SettingChip>
    </>
  );

  return (
    <ToolScreen
      title="Guess the Chord"
      // The Learn path scrolls by itself in the space it's given.
      scroll={!(learnMode && !running)}
      mode={
        !running ? (
          <Segmented
            onPage
            label="Mode"
            value={learnMode ? 'learn' : 'practice'}
            onChange={(v) => updateSettings({ learnMode: v === 'learn' })}
            options={[
              { value: 'practice', label: 'Practice' },
              { value: 'learn', label: 'Learn' },
            ]}
          />
        ) : null
      }
      side={
        showSide ? (
          <SettingsBar>
            <HistoryChip
              entries={matchingHistory}
              bestMs={bestMs}
              onClear={() => updateSettings({ history: history.filter((h) => !sameConfig(h.config, currentConfig)) })}
            />
            <StrugglesChip
              entries={weakEntries.map((e) => ({ key: e.key, label: e.quality.name, counts: e.counts }))}
              shedLabel="Shed weak chords"
              emptyText="No struggles tracked yet — a wrong answer adds it here."
              running={running}
              onShed={() => void start('weak')}
              onClear={() => {
                chordStatsRef.current = {};
                updateSettings({ chordStats: {} });
              }}
            />
          </SettingsBar>
        ) : null
      }
      footer={
        running && round && singing ? (
          <View className="flex-row flex-wrap justify-center gap-2 px-4 pt-2">
            <Button label="Replay" kind="secondary" Icon={PlayIcon} onPress={() => playChordSound(round.notes)} />
            {status ? (
              <Button label="Next" onPress={() => skipRef.current?.()} />
            ) : (
              <Button label="I give up" kind="secondary" onPress={giveUpSinging} />
            )}
          </View>
        ) : running && round ? (
          <AnswerKeyboardSlot active={answering}>
            {/* How to type a symbol, beside the keyboard, in the first round only. */}
            {progress?.index === 1 ? (
              <Text className="font-ui px-4 pb-2 text-center text-xs leading-4" style={{ color: colors.muted }}>
                {giveRoot ? 'The root is filled in: add the quality, then an optional /bass (Δ7, -7/D).' : 'Root, quality, then an optional /bass: F♯Δ7, A♭-7/D.'}
              </Text>
            ) : null}
            <ChordAnswerKeyboard
              onInsert={(t) => setTypedValue(typedRef.current + t)}
              onBackspace={() => setTypedValue(typedRef.current.slice(0, -1))}
              onClear={() => setTypedValue('')}
              onGiveUp={giveUp}
              onSubmit={gradeAndReveal}
            />
          </AnswerKeyboardSlot>
        ) : null
      }
      action={
        !(running && round) && (!showingSummary || learnMode) ? (
          <BigButton
            label={running ? 'Stop' : learnMode ? `Start level ${learn.selected + 1}` : 'Start'}
            secondary={running}
            onPress={running ? endSession : () => void start(learnMode ? 'learn' : 'normal')}
          />
        ) : null
      }
      chips={!running ? chipList : null}
    >


      {learnMode && !running ? (
        <LearningPath track="chord" progress={learn.progress} selected={learn.selected} onSelect={learn.select} onStart={() => void start('learn')} />
      ) : showingSummary && summary ? (
        <ResultsPanel
          score={score}
          total={summary.results.length}
          elapsed={lastElapsedMs}
          bestMs={bestMs}
          isNewBest={isNewBest}
          // Half credit only comes from singing (a wrong note held on the way).
          grades={(tally('partial') ? (['correct', 'partial', 'incorrect'] as const) : (['correct', 'incorrect'] as const)).map((g) => ({ grade: g, count: tally(g) }))}
          tags={summary.rounds.map((r, i) => ({
            label:
              summary.results[i] === 'incorrect' && summary.answers[i] ? `${revealedLabel(r, i)} · you: ${summary.answers[i]}` : revealedLabel(r, i),
            grade: summary.results[i],
          }))}
          onAgain={() => void start(lastMode)}
          onClose={() => setSummary(null)}
        />
      ) : (
        <View className="w-full items-center gap-3">
          {activeLevel !== null && running ? (
            <LevelLabel>
              Level {activeLevel + 1} · {learn.levels[activeLevel].title} · {cumulativeItems('chord', activeLevel).length} chords in play
            </LevelLabel>
          ) : null}
          {/* Singing has no answer timer, so the ring only counts down the pause after a round. */}
          <QuizRing size={running ? 144 : IDLE_RING} running={running} timer={singing && !status ? null : noteTimer}>
            {running ? (
              <Text
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.4}
                className="font-ui-bold text-center text-4xl font-bold"
                style={{ color: glow ?? (answering && typedPreview ? colors.accent : colors.foreground) }}
              >
                {mainLabel}
              </Text>
            ) : (
              <IdleStatus history={history} />
            )}
          </QuizRing>
          {!running && !history.length ? (
            <IdleHint>{singing ? "You'll hear a chord, then sing its notes from the bottom up." : "You'll hear a chord, then type its symbol."}</IdleHint>
          ) : null}

          {running && round && singing && spelledNotes ? (
            <SingBack
              notes={spelledNotes.map((n) => noteGlyphs(pitchName(n)))}
              sung={sungCount}
              done={!!status}
              waiting={chordSounding}
              heard={heard}
              revealed={revealNotes ? spelledNotes.map(noteGlyphs).join(' · ') : null}
              timer={noteTimer}
            />
          ) : running && round ? (
            <>
              <View className="items-center">
                <FeedbackLine>
                  {missLine ? (
                    <Text numberOfLines={1} className="font-ui-semibold text-sm font-semibold" style={{ color: GRADE_COLOR.incorrect }}>
                      {missLine}
                    </Text>
                  ) : answering && giveRoot && untouched ? (
                    <MutedText>Root given · type the rest</MutedText>
                  ) : null}
                </FeedbackLine>
                <FeedbackLine>
                  {revealNotes && status ? <MutedText className="tabular-nums">{noteGlyphs(round.notes.join(' · '))}</MutedText> : null}
                </FeedbackLine>
              </View>
              <Button label="Replay" kind="secondary" Icon={PlayIcon} onPress={() => playChordSound(round.notes)} />
              <View className="min-h-6 items-center justify-center">
                {status ? (
                  <View className="flex-row items-center">
                    <MutedText>Next chord in </MutedText>
                    <CountdownLabel active={running} startedAt={noteTimer.startedAt} durationMs={noteTimer.durationMs} />
                  </View>
                ) : null}
              </View>
            </>
          ) : null}

          {running && progress ? (
            <View className="flex-row items-center">
              <MutedText className="tabular-nums">
                Chord {progress.index} of {progress.total} ·{' '}
              </MutedText>
              <ElapsedTimer active={running} startedAt={sessionStartedAt} />
            </View>
          ) : null}
          {/* While a round runs, the keyboard's at the bottom: a quiet Stop that never moves. */}
          {running && round ? <TextButton label="Stop" onPress={endSession} /> : null}
        </View>
      )}

      {error ? (
        <View className="items-center gap-2">
          <Text className="font-ui text-center text-sm" style={{ color: colors.danger }}>
            {error}
          </Text>
          {micFailed && singing && !running ? (
            <Button
              label="Use Name it instead"
              kind="secondary"
              onPress={() => {
                updateSettings({ answerBy: 'name' });
                setError(null);
                setMicFailed(false);
              }}
            />
          ) : null}
        </View>
      ) : null}



      {learn.result ? (
        <LevelComplete
          result={learn.result}
          instrument={toneId}
          onNext={() => void start('learn', learn.result!.levelNumber)}
          onRetry={() => void start('learn', learn.result!.levelNumber - 1)}
          onClose={learn.clearResult}
        />
      ) : null}
    </ToolScreen>
  );
}

/** Sing it: a slot per note of the chord, bottom to top. Each fills with its name once it's sung;
    the one to sing next is outlined. Above them what to do (or the notes, once revealed), under
    them what the mic hears, or the countdown to the next chord. */
function SingBack({
  notes,
  sung,
  done,
  waiting,
  heard,
  revealed,
  timer,
}: {
  notes: string[];
  sung: number;
  done: boolean;
  waiting: boolean;
  heard: { text: string; wrong: boolean } | null;
  revealed: string | null;
  timer: { startedAt: number; durationMs: number };
}) {
  const { colors } = useAppTheme();
  const GRADE_COLOR = useGradeColors();
  return (
    <View className="w-full items-center gap-3">
      <FeedbackLine>
        <MutedText className="tabular-nums">
          {done ? (revealed ?? '') : waiting ? 'Listening after the chord…' : `Sing note ${Math.min(sung + 1, notes.length)} of ${notes.length}, from the bottom up`}
        </MutedText>
      </FeedbackLine>
      <View accessibilityLabel="The chord's notes, bottom to top" className="flex-row flex-wrap justify-center gap-2">
        {notes.map((name, i) => {
          const hit = i < sung;
          const current = !done && i === sung;
          return (
            <View
              key={i}
              accessibilityLabel={hit ? `Note ${i + 1}: ${name}, sung` : current ? `Note ${i + 1}: sing it next` : `Note ${i + 1}`}
              className="h-12 min-w-12 items-center justify-center rounded-lg px-2"
              style={{
                backgroundColor: hit ? withAlpha(GRADE_COLOR.correct, 0.15) : withAlpha(colors.foreground, 0.06),
                borderWidth: 2,
                borderColor: current ? colors.accent : 'transparent',
              }}
            >
              <Text className="font-ui-semibold text-lg font-semibold tabular-nums" style={{ color: hit ? GRADE_COLOR.correct : colors.muted }}>
                {hit || done ? name : current ? '?' : '·'}
              </Text>
            </View>
          );
        })}
      </View>
      <View className="h-6 flex-row items-center justify-center">
        {done ? (
          <>
            <MutedText>Next chord in </MutedText>
            <CountdownLabel active startedAt={timer.startedAt} durationMs={timer.durationMs} />
          </>
        ) : (
          <Text
            numberOfLines={1}
            className="font-ui text-center text-sm tabular-nums"
            style={{ color: heard?.wrong && !waiting ? GRADE_COLOR.incorrect : colors.muted }}
          >
            {waiting ? ' ' : heard ? (heard.wrong ? `Heard ${heard.text}, not it` : `Heard ${heard.text}`) : 'Listening…'}
          </Text>
        )}
      </View>
    </View>
  );
}

/** What was typed, formatted like a chord symbol when it reads as one ("you typed F♯Δ7"). */
function typedPreviewOf(text: string): string {
  const parsed = parseChordInput(text);
  const parts = parsed ? formatChordParts(parsed) : null;
  return parts ? `${noteGlyphs(parts.root)}${parts.quality}${parts.bass ? `/${noteGlyphs(parts.bass)}` : ''}` : text.trim();
}

export default withScreenLoader(GuessTheChordScreen);
