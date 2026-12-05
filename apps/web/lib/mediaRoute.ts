/**
 * Plays a media element through a Web Audio graph that stays open between plays (FB-38).
 *
 * Firefox opens a new audio output each time a media element starts playing. Until that output is
 * ready (around half a second on some Windows machines) the element's clock runs on the system
 * clock with no sound, so the playhead moves but nothing is heard. An element captured into an
 * AudioContext plays through the context's output instead, which is already open, so play starts
 * at once. Only Firefox gets this: other browsers start promptly, and the desktop app's Web Audio
 * bridge can't take a media element (it throws, and we fall back to the element on its own).
 */

export type MediaRoute = {
  /** Sets the volume (0–1). Captured, it goes through a gain node; otherwise on the element. */
  setVolume(volume: number): void;
  /** Call from a click or key press before `play()`: makes the route (once) and wakes it. */
  wake(): void;
  /** Lets the output sleep (no file open, or the page is going away). */
  sleep(): void;
};

type Graph = { ctx: AudioContext; gain: GainNode };

/** An element can be captured only once, ever, so its graph is kept with it (a remount of the same
    element, as React's dev mode does, finds it again). A suspended context holds no output. */
const graphs = new WeakMap<HTMLMediaElement, Graph | "failed">();

function wantsRoute(): boolean {
  return typeof navigator !== "undefined" && /Firefox\//.test(navigator.userAgent);
}

function graphFor(el: HTMLMediaElement, volume: number): Graph | null {
  const known = graphs.get(el);
  if (known) return known === "failed" ? null : known;
  if (!wantsRoute()) return null;
  let ctx: AudioContext | null = null;
  try {
    ctx = new AudioContext();
    const source = ctx.createMediaElementSource(el);
    const gain = ctx.createGain();
    gain.gain.value = volume;
    source.connect(gain).connect(ctx.destination);
    el.volume = 1;
    const graph = { ctx, gain };
    graphs.set(el, graph);
    return graph;
  } catch {
    void ctx?.close().catch(() => {});
    graphs.set(el, "failed");
    return null;
  }
}

export function createMediaRoute(getElement: () => HTMLMediaElement | null): MediaRoute {
  let volume = 1;
  const existing = () => {
    const el = getElement();
    const g = el ? graphs.get(el) : undefined;
    return g && g !== "failed" ? g : null;
  };

  return {
    setVolume(v) {
      volume = v;
      const el = getElement();
      if (!el) return;
      const g = existing();
      if (g) {
        g.gain.gain.value = v;
        el.volume = 1;
      } else {
        el.volume = v;
      }
    },
    wake() {
      const el = getElement();
      if (!el) return;
      const g = graphFor(el, volume);
      if (g && g.ctx.state !== "running") void g.ctx.resume().catch(() => {});
    },
    sleep() {
      const g = existing();
      if (g && g.ctx.state === "running") void g.ctx.suspend().catch(() => {});
    },
  };
}
