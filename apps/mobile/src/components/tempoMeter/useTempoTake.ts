import { errorMessage } from '@jam-practice/core/errorMessage';
import { useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import { useEffect, useRef, useState } from 'react';

import type { TempoAnalysisOptions } from '@/lib/tempoMeter';
import { analyseTempoTake, analysisKey, storeTrack, storedTrack, takeFile, type TempoTakeEntry, type TempoTrack } from '@/lib/tempoMeterTakes';

/** The take open in Tempo Meter. `track` grows while its tempo is being worked out. */
export type OpenTempoTake = { take: TempoTakeEntry; track: TempoTrack | null; error: string | null };

/**
 * Playing a take in Tempo Meter (the website's `components/tempometer/useTempoTake.ts`): it plays
 * on an `expo-audio` player straight from its file, and its tempo is worked out from the file with
 * the live meter's detector (or read back, when it was worked out with the same options before).
 */
export function useTempoTake(options: TempoAnalysisOptions) {
  const player = useAudioPlayer(null, { updateInterval: 100 });
  const status = useAudioPlayerStatus(player);
  const [open, setOpen] = useState<OpenTempoTake | null>(null);
  /** Where the playhead was put while not playing (null: wherever the player says). */
  const [held, setHeld] = useState<number | null>(0);
  const job = useRef(0);
  const key = analysisKey(options);
  const duration = open?.take.durationSec ?? 0;

  useEffect(
    () => () => {
      job.current++;
    },
    [],
  );

  async function analyse(take: TempoTakeEntry, id: number, opts: TempoAnalysisOptions) {
    try {
      const track = await analyseTempoTake(
        take.id,
        opts,
        (t) => {
          if (job.current === id) setOpen((o) => (o ? { ...o, track: t } : o));
        },
        () => job.current !== id,
      );
      if (!track || job.current !== id) return;
      setOpen((o) => (o ? { ...o, track } : o));
      storeTrack(take.id, track);
    } catch (e) {
      if (job.current === id) setOpen((o) => (o ? { ...o, error: errorMessage(e, "This take couldn't be read.") } : o));
    }
  }

  function openTake(take: TempoTakeEntry) {
    const id = ++job.current;
    player.pause();
    setHeld(0);
    const file = takeFile(take.id);
    if (!file.exists) {
      setOpen({ take, track: null, error: "This take isn't on this phone anymore." });
      return;
    }
    player.replace({ uri: file.uri });
    const stored = storedTrack(take.id, key);
    setOpen({ take, track: stored, error: null });
    if (!stored) void analyse(take, id, options);
  }

  // New options with a take open: work its tempo out again with them.
  const openId = open?.take.id ?? null;
  const trackKey = open?.track?.key ?? null;
  const trackDone = open?.track?.done ?? false;
  const latest = useRef({ options, open });
  useEffect(() => {
    latest.current = { options, open };
  });
  useEffect(() => {
    const take = latest.current.open?.take;
    if (!openId || !take || !trackDone || trackKey === key) return;
    const id = ++job.current;
    const stored = storedTrack(take.id, key);
    if (stored) {
      setOpen((o) => (o ? { ...o, track: stored } : o));
      return;
    }
    void analyse(take, id, latest.current.options);
    // Only when the options' key changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  function close() {
    job.current++;
    player.pause();
    setHeld(0);
    setOpen(null);
  }

  const playing = !!open && status.playing;
  const pos = Math.min(duration, playing || held === null ? status.currentTime : held);

  function toggle() {
    if (!open || open.error) return;
    if (status.playing) {
      player.pause();
      setHeld(null);
      return;
    }
    const from = pos >= duration - 0.05 ? 0 : pos;
    setHeld(null);
    void (async () => {
      if (Math.abs(status.currentTime - from) > 0.05) await player.seekTo(from);
      player.play();
    })();
  }

  function seek(to: number) {
    const t = Math.min(Math.max(0, to), duration);
    if (!status.playing) setHeld(t);
    void player.seekTo(t);
  }

  return { open, pos, playing, openTake, close, toggle, seek };
}
