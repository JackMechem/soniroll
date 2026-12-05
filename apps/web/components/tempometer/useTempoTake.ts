"use client";

import { useEffect, useRef, useState } from "react";
import { getAudioContext } from "@/lib/metronome";
import { TimelinePlayer } from "@/lib/recordingPlayback";
import { analyseTempoTake, analysisKey, isCurrentTrack, tempoTakes, type TempoAnalysisOptions, type TempoTake, type TempoTrack } from "@/lib/tempoMeterTakes";

/** The take open in Tempo Meter. `track` grows while its tempo is being worked out. */
export type OpenTempoTake = {
  take: TempoTake;
  duration: number | null;
  track: TempoTrack | null;
  error: string | null;
};

/** Playing a take in Tempo Meter: decode it, play it on a `TimelinePlayer`, and work out its tempo
    (or use the one stored with it, if it was worked out with the same options). */
export function useTempoTake(options: TempoAnalysisOptions) {
  const [open, setOpen] = useState<OpenTempoTake | null>(null);
  const [pos, setPos] = useState(0);
  const [playing, setPlaying] = useState(false);
  const player = useRef<TimelinePlayer | null>(null);
  const buffer = useRef<AudioBuffer | null>(null);
  const job = useRef(0);
  const duration = open?.duration ?? 0;
  const key = analysisKey(options);

  useEffect(
    () => () => {
      job.current++;
      player.current?.dispose();
    },
    [],
  );

  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const tick = () => {
      const p = player.current;
      if (!p) return;
      const at = p.position();
      if (!p.playing || at >= duration) {
        if (at >= duration) {
          p.pause();
          p.seek(duration);
          setPos(duration);
        } else setPos(at);
        setPlaying(false);
        return;
      }
      setPos(at);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, duration]);

  /** Works out the open take's tempo (again, when the options change). */
  async function analyse(take: TempoTake, buf: AudioBuffer, id: number, opts: TempoAnalysisOptions) {
    const track = await analyseTempoTake(
      buf,
      opts,
      (t) => {
        if (job.current === id) setOpen((o) => (o ? { ...o, track: t } : o));
      },
      () => job.current !== id,
    );
    if (!track || job.current !== id) return;
    setOpen((o) => (o ? { ...o, track } : o));
    void tempoTakes.setMeta(take, { durationSec: buf.duration, track });
  }

  async function openTake(take: TempoTake) {
    const id = ++job.current;
    player.current?.dispose();
    player.current = null;
    buffer.current = null;
    setPlaying(false);
    setPos(0);
    setOpen({ take, duration: null, track: null, error: null });
    const fail = (error: string) => {
      if (job.current === id) setOpen((o) => (o ? { ...o, error } : o));
    };
    const blob = await tempoTakes.getBlob(take.id);
    if (job.current !== id) return;
    if (!blob) return fail("This take isn't on this device anymore.");
    let buf: AudioBuffer;
    try {
      buf = await getAudioContext().decodeAudioData(await blob.arrayBuffer());
    } catch {
      return fail("This file couldn't be read as audio.");
    }
    if (job.current !== id) return;
    buffer.current = buf;
    player.current = new TimelinePlayer([{ buffer: buf, start: 0 }]);
    const stored = take.meta.track;
    if (isCurrentTrack(stored, key)) {
      setOpen((o) => (o ? { ...o, duration: buf.duration, track: stored } : o));
      return;
    }
    setOpen((o) => (o ? { ...o, duration: buf.duration } : o));
    await analyse(take, buf, id, options);
  }

  // New options with a take open: work its tempo out again with them.
  const openId = open?.take.id ?? null;
  const trackKey = open?.track?.key ?? null;
  const trackDone = open?.track?.done ?? false;
  const optionsRef = useRef(options);
  useEffect(() => {
    optionsRef.current = options;
  });
  useEffect(() => {
    if (!openId || !buffer.current || !trackDone || trackKey === key) return;
    const id = ++job.current;
    const take = open?.take;
    if (!take) return;
    void analyse(take, buffer.current, id, optionsRef.current);
    // Only when the options' key changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  function close() {
    job.current++;
    player.current?.dispose();
    player.current = null;
    buffer.current = null;
    setPlaying(false);
    setPos(0);
    setOpen(null);
  }

  function toggle() {
    const p = player.current;
    if (!p) return;
    if (playing) {
      p.pause();
      setPos(p.position());
      setPlaying(false);
      return;
    }
    p.play(pos >= duration - 0.05 ? 0 : pos);
    setPlaying(true);
  }

  function seek(to: number) {
    const t = Math.min(Math.max(0, to), duration);
    setPos(t);
    player.current?.seek(t);
  }

  return { open, pos, playing, openTake, close, toggle, seek };
}
