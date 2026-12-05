import type { BeatLevel, ClickSettings } from '@jam-practice/core/clickSounds';
import { convertTempo, defaultSubAccents } from '@jam-practice/core/meterControls';
import { type Meter, inPool, pickMeter, randomMeterAccents, randomPool } from '@jam-practice/core/randomMeters';
import { EMPTY_STRUCTURE, type Structure, sectionAt } from '@jam-practice/core/structure';

import { startClickEngine, type ClickEngineHandle } from '@/lib/metronomeClickEngine';

/**
 * The native sibling of `apps/web/lib/metronomeEngine.ts` — a plain module holding the actual
 * running state (click scheduling, current beat/sub, structure advancement), deliberately
 * independent of any one screen's mount lifecycle. The Metronome screen is just a view over this:
 * push settings in whenever they change, read the live snapshot back out via `useSyncExternalStore`
 * — unmounting the screen (navigating away) doesn't stop a running metronome, matching the web
 * app's own behavior.
 */
export type MetronomeBaseSettings = {
  bpm: number;
  beatsPerBar: number;
  beatUnit: number;
  accents: BeatLevel[];
  subdivision: number;
  subAccents: BeatLevel[];
  volume: number;
  soundId: string;
  tempoNoteValue: number | null;
};

/** "Random meters" (FB-34): `pool` is the saved keys ("7/8"), `bars` how long each meter lasts. */
export type MetronomeRandomInput = {
  on: boolean;
  pool: readonly string[];
  bars: number;
};

export type MetronomeSnapshot = {
  running: boolean;
  currentBeat: number | null;
  currentSub: number;
  formIndex: number;
  barInSection: number;
  /** Random meters: the meter playing (or, stopped, the one it'll start in), the next one, and how
      many bars are left before it comes in (counting the bar playing). Null / 0 when it's off. */
  randomMeter: Meter | null;
  randomNext: Meter | null;
  randomBarsLeft: number;
};

let baseSettings: MetronomeBaseSettings = {
  bpm: 100,
  beatsPerBar: 4,
  beatUnit: 4,
  accents: [2, 1, 1, 1],
  subdivision: 1,
  subAccents: [],
  volume: 0.8,
  soundId: 'classic',
  tempoNoteValue: 4,
};

let structureState: { useStructure: boolean; structure: Structure } = {
  useStructure: false,
  structure: EMPTY_STRUCTURE,
};

let snapshot: MetronomeSnapshot = {
  running: false,
  currentBeat: null,
  currentSub: 0,
  formIndex: 0,
  barInSection: 0,
  randomMeter: null,
  randomNext: null,
  randomBarsLeft: 0,
};

let randomInput: MetronomeRandomInput = { on: false, pool: [], bars: 2 };
let randCurrent: Meter | null = null;
let randNext: Meter | null = null;
let randBarsInto = 0;
let randSeenFirst = false;

let structSeenFirst = false;
let engineHandle: ClickEngineHandle | null = null;
const listeners = new Set<() => void>();

function notify() {
  for (const listener of listeners) listener();
}

function setSnapshot(patch: Partial<MetronomeSnapshot>) {
  snapshot = { ...snapshot, ...patch };
  notify();
}

export function updateMetronomeSettings(settings: MetronomeBaseSettings) {
  baseSettings = settings;
}

export function updateMetronomeStructure(next: { useStructure: boolean; structure: Structure }) {
  structureState = next;
}

function randomBars(): number {
  return Math.max(1, Math.round(randomInput.bars) || 1);
}

/** The random-meter part of the snapshot, from the module's own state. */
function randomPatch(): Pick<MetronomeSnapshot, 'randomMeter' | 'randomNext' | 'randomBarsLeft'> {
  const on = randomInput.on;
  return {
    randomMeter: on ? randCurrent : null,
    randomNext: on ? randNext : null,
    randomBarsLeft: on ? Math.max(1, randomBars() - randBarsInto) : 0,
  };
}

/** Random meters (the web's `updateMetronomeRandom`): keeps the meter playing (or about to) and
    the next one inside the pool. Stopped, it picks what a run will start in, so the screen can show
    it before Start. Only touches the snapshot when something shown changed. */
export function updateMetronomeRandom(next: MetronomeRandomInput) {
  randomInput = next;
  if (next.on) {
    const pool = randomPool(next.pool);
    if (!snapshot.running && !inPool(pool, randCurrent)) randCurrent = pickMeter(pool);
    if (!inPool(pool, randNext) || (pool.length > 1 && randNext && randCurrent && randNext.join() === randCurrent.join())) {
      randNext = pickMeter(pool, randCurrent);
    }
  }
  const patch = randomPatch();
  if (
    patch.randomMeter !== snapshot.randomMeter ||
    patch.randomNext !== snapshot.randomNext ||
    patch.randomBarsLeft !== snapshot.randomBarsLeft
  ) {
    setSnapshot(patch);
  }
}

/** At each bar line while random meters run: after `bars` bars the next meter comes in and a new
    next one is picked. */
function advanceRandom() {
  if (!randSeenFirst) {
    randSeenFirst = true;
    return;
  }
  randBarsInto += 1;
  if (randBarsInto < randomBars()) return;
  const pool = randomPool(randomInput.pool);
  randCurrent = inPool(pool, randNext) ? randNext : pickMeter(pool, randCurrent);
  randNext = pickMeter(pool, randCurrent);
  randBarsInto = 0;
}

function effectiveBpm(bpm: number, tempoNoteValue: number | null, beatUnit: number): number {
  return tempoNoteValue === null ? bpm : convertTempo(bpm, tempoNoteValue, beatUnit);
}

/** Called by the click engine right before scheduling each tick — the one place a structure
    advances to its next bar/section, exactly on a bar line (`beat === 0 && sub === 0`), never
    affecting a tick already in flight. */
function getSettingsForTick(beat: number, sub: number): ClickSettings {
  // Random meters win over a structure (the screen never has both on).
  if (randomInput.on) {
    if (beat === 0 && sub === 0) {
      if (randCurrent) {
        advanceRandom();
      } else {
        // Switched to Random while running: the first random meter comes in at this bar line.
        const pool = randomPool(randomInput.pool);
        randCurrent = inPool(pool, randNext) ? randNext : pickMeter(pool);
        randNext = pickMeter(pool, randCurrent);
        randBarsInto = 0;
        randSeenFirst = true;
      }
      setSnapshot(randomPatch());
    }
  }
  if (randomInput.on && randCurrent) {
    const meter = randCurrent;
    return {
      bpm: effectiveBpm(baseSettings.bpm, baseSettings.tempoNoteValue, meter[1]),
      beatsPerBar: meter[0],
      accents: randomMeterAccents(meter),
      subdivision: baseSettings.subdivision,
      subAccents: defaultSubAccents(meter[0], baseSettings.subdivision, []),
      volume: baseSettings.volume,
      soundId: baseSettings.soundId,
    };
  }

  const { useStructure, structure } = structureState;
  if (!useStructure || structure.form.length === 0) {
    return {
      bpm: effectiveBpm(baseSettings.bpm, baseSettings.tempoNoteValue, baseSettings.beatUnit),
      beatsPerBar: baseSettings.beatsPerBar,
      accents: baseSettings.accents,
      subdivision: baseSettings.subdivision,
      subAccents: baseSettings.subAccents,
      volume: baseSettings.volume,
      soundId: baseSettings.soundId,
    };
  }

  if (beat === 0 && sub === 0) {
    if (!structSeenFirst) {
      structSeenFirst = true;
    } else {
      const activeSection = sectionAt(structure, snapshot.formIndex);
      const barInSection = snapshot.barInSection + 1;
      if (activeSection && barInSection >= activeSection.bars) {
        setSnapshot({ formIndex: snapshot.formIndex + 1, barInSection: 0 });
      } else {
        setSnapshot({ barInSection });
      }
    }
  }

  const section = sectionAt(structure, snapshot.formIndex);
  if (!section) {
    // Structure is on, but the form is empty — fall back to the plain meter rather than crash;
    // `canStart` on the screen already prevents actually starting in this state.
    return {
      bpm: effectiveBpm(baseSettings.bpm, baseSettings.tempoNoteValue, baseSettings.beatUnit),
      beatsPerBar: baseSettings.beatsPerBar,
      accents: baseSettings.accents,
      subdivision: baseSettings.subdivision,
      subAccents: baseSettings.subAccents,
      volume: baseSettings.volume,
      soundId: baseSettings.soundId,
    };
  }

  return {
    bpm: effectiveBpm(baseSettings.bpm, baseSettings.tempoNoteValue, section.beatUnit),
    beatsPerBar: section.beatsPerBar,
    accents: section.accents,
    subdivision: section.subdivision,
    subAccents: section.subAccents,
    volume: baseSettings.volume,
    soundId: baseSettings.soundId,
  };
}

function handleBeat(beat: number, sub: number) {
  setSnapshot({ currentBeat: beat, currentSub: sub });
}

export function startMetronome() {
  if (snapshot.running) return;
  structSeenFirst = false;
  randBarsInto = 0;
  randSeenFirst = false;
  if (randomInput.on) {
    const pool = randomPool(randomInput.pool);
    if (!inPool(pool, randCurrent)) randCurrent = pickMeter(pool);
    if (!inPool(pool, randNext)) randNext = pickMeter(pool, randCurrent);
  }
  setSnapshot({ running: true, currentBeat: null, currentSub: 0, formIndex: 0, barInSection: 0, ...randomPatch() });
  engineHandle = startClickEngine([{ getSettings: getSettingsForTick, onBeat: handleBeat }]);
}

export function stopMetronome() {
  engineHandle?.stop();
  engineHandle = null;
  // The next run starts in the meter that was coming next.
  if (randomInput.on && randNext) {
    const pool = randomPool(randomInput.pool);
    randCurrent = randNext;
    randNext = pickMeter(pool, randCurrent);
  }
  randBarsInto = 0;
  randSeenFirst = false;
  setSnapshot({ running: false, currentBeat: null, currentSub: 0, ...randomPatch() });
}

export function subscribeMetronome(callback: () => void): () => void {
  listeners.add(callback);
  return () => listeners.delete(callback);
}

export function getMetronomeSnapshot(): MetronomeSnapshot {
  return snapshot;
}
