/**
 * Tempo Meter: hears someone play (any instrument) and says what tempo they're at.
 *
 * Two parts, both pure (no DOM, no audio APIs), fed raw mono samples in order:
 *
 * - `OnsetDetector` finds where notes start. Drums are easy (a jump in level), but a bass or sax
 *   played legato barely changes level from one note to the next, so this looks at the spectrum
 *   instead: a new note brings energy into frequencies that weren't sounding a moment ago
 *   ("spectral flux"). Peaks of that curve that stand out from its recent average are onsets.
 * - `TempoTracker` turns onset times into a tempo. It finds the fastest steady pulse in the last
 *   few seconds (how often onsets repeat), fits a grid to it, then decides whether that pulse is
 *   the beat or a subdivision of it (eighth notes read as the quarter-note tempo when the beats
 *   are louder or busier than the "ands"), and smooths the result so the number doesn't jitter.
 *
 * `LiveTempo` wires the two together: give it every block of samples, read back the tempo.
 */

// ---------------------------------------------------------------------------------------------
// Onsets
// ---------------------------------------------------------------------------------------------

export type LiveOnset = {
  /** Seconds since the first sample fed in: where the note started, to within a few ms (a soft
      attack reads a little late, which doesn't matter for tempo). Onsets are reported ~30 ms
      after this, once the detector has heard a little past them. */
  time: number;
  /** How much new sound the onset brought (spectral flux). Used for accents: unlike `level` it
      doesn't count the previous note still ringing, so a soft note on a loud one's tail stays
      soft. */
  strength: number;
  /** Peak RMS just after the onset (linear 0..1): how loud it is now, the previous note's
      ringing included. */
  level: number;
};

export type OnsetOptions = {
  /** Shortest gap between two onsets, in seconds. Stops one note's attack counting twice. */
  minGapSec: number;
  /** Frames quieter than this RMS count as silence and never start an onset. */
  silenceRms: number;
  /** 0..1; higher catches softer notes (and more noise). */
  sensitivity: number;
};

export const DEFAULT_ONSET_OPTIONS: OnsetOptions = { minGapSec: 0.07, silenceRms: 0.004, sensitivity: 0.5 };

/** In-place radix-2 FFT on separate real/imaginary arrays. */
class Fft {
  readonly n: number;
  private readonly rev: Uint32Array;
  private readonly cos: Float64Array;
  private readonly sin: Float64Array;

  constructor(n: number) {
    this.n = n;
    this.rev = new Uint32Array(n);
    const bits = Math.log2(n);
    for (let i = 0; i < n; i++) {
      let r = 0;
      for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
      this.rev[i] = r;
    }
    this.cos = new Float64Array(n / 2);
    this.sin = new Float64Array(n / 2);
    for (let i = 0; i < n / 2; i++) {
      this.cos[i] = Math.cos((2 * Math.PI * i) / n);
      this.sin[i] = -Math.sin((2 * Math.PI * i) / n);
    }
  }

  transform(re: Float64Array, im: Float64Array) {
    const n = this.n;
    for (let i = 0; i < n; i++) {
      const j = this.rev[i];
      if (j > i) {
        let t = re[i];
        re[i] = re[j];
        re[j] = t;
        t = im[i];
        im[i] = im[j];
        im[j] = t;
      }
    }
    for (let size = 2; size <= n; size <<= 1) {
      const half = size >> 1;
      const step = n / size;
      for (let start = 0; start < n; start += size) {
        for (let k = 0; k < half; k++) {
          const c = this.cos[k * step];
          const s = this.sin[k * step];
          const a = start + k;
          const b = a + half;
          const tr = re[b] * c - im[b] * s;
          const ti = re[b] * s + im[b] * c;
          re[b] = re[a] - tr;
          im[b] = im[a] - ti;
          re[a] += tr;
          im[a] += ti;
        }
      }
    }
  }
}

const WINDOW_SEC = 0.0213;
const HOP_DIV = 4;
const LAG_FRAMES = 2;

/** The loudest a bin's background can be (about -25 dBFS of hiss); anything louder is playing,
    which must never be taken off as "background" however long it's held. */
const NOISE_CAP = 2;

/** Flux values kept for the moving average and the look-ahead. */
const FLUX_RING = 64;

export class OnsetDetector {
  readonly sampleRate: number;
  private opts: OnsetOptions;
  /** Analysis window and hop (see the constructor). */
  private readonly size: number;
  private readonly hop: number;
  private readonly fft: Fft;
  private readonly window: Float64Array;
  private readonly re: Float64Array;
  private readonly im: Float64Array;
  /** The last `size` samples, as a ring. */
  private readonly input: Float32Array;
  private inputPos = 0;
  private sinceHop = 0;
  private filled = 0;
  private readonly lowBin: number;
  private readonly highBin: number;
  /** Log spectra of the last `lag + 1` frames (the flux compares against `lag` frames back). */
  private readonly spectra: Float64Array[];
  private readonly lag: number;
  /** Each bin's background level (fans, hum, hiss), taken off before the flux. */
  private readonly noise: Float64Array;
  private readonly noiseFall: number;
  private readonly noiseRise: number;
  private frameIndex = 0;
  private readonly flux = new Float64Array(FLUX_RING);
  private readonly rms = new Float64Array(FLUX_RING);
  /** A slowly falling peak of the flux, so the threshold scales with how loud the playing is. */
  private recentMax = 0;
  private readonly recentMaxFall: number;
  private lastOnsetFrame = -1e9;
  private readonly scratch: number[] = [];

  constructor(sampleRate: number, opts: Partial<OnsetOptions> = {}) {
    this.sampleRate = sampleRate;
    this.opts = { ...DEFAULT_ONSET_OPTIONS, ...opts };
    // WINDOW_SEC windows whatever the rate (long enough to tell a bass's low notes apart),
    // stepped every few ms so onsets are placed finely.
    this.size = 2 ** Math.round(Math.log2(sampleRate * WINDOW_SEC));
    this.hop = this.size / HOP_DIV;
    this.lag = LAG_FRAMES;
    this.fft = new Fft(this.size);
    this.window = new Float64Array(this.size);
    for (let i = 0; i < this.size; i++) this.window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / this.size);
    this.re = new Float64Array(this.size);
    this.im = new Float64Array(this.size);
    this.input = new Float32Array(this.size);
    const binHz = sampleRate / this.size;
    this.lowBin = Math.max(1, Math.floor(30 / binHz));
    this.highBin = Math.min(this.size / 2, Math.ceil(10000 / binHz));
    this.spectra = Array.from({ length: LAG_FRAMES + 1 }, () => new Float64Array(this.size / 2 + 1));
    this.noise = new Float64Array(this.size / 2 + 1);
    // Follows the bin's level within a second while it sounds like background (not far above
    // it), and only creeps up over many seconds when something louder is playing there.
    const hopSec = this.hop / sampleRate;
    this.noiseFall = 1 - Math.exp(-hopSec / 0.7);
    this.noiseRise = 1 - Math.exp(-hopSec / 15);
    this.recentMaxFall = Math.exp(-this.hop / sampleRate / 1.5);
  }

  setOptions(opts: Partial<OnsetOptions>) {
    this.opts = { ...this.opts, ...opts };
  }

  /** Seconds of audio fed so far. */
  get time(): number {
    return (this.frameIndex * this.hop + this.sinceHop) / this.sampleRate;
  }

  reset() {
    this.input.fill(0);
    this.inputPos = 0;
    this.sinceHop = 0;
    this.filled = 0;
    for (const s of this.spectra) s.fill(0);
    this.noise.fill(0);
    this.frameIndex = 0;
    this.flux.fill(0);
    this.rms.fill(0);
    this.recentMax = 0;
    this.lastOnsetFrame = -1e9;
  }

  /** Feeds the next block of mono samples (any length); any onsets found are pushed to `out`. */
  process(samples: Float32Array, out: LiveOnset[]) {
    for (let i = 0; i < samples.length; i++) {
      this.input[this.inputPos] = samples[i];
      this.inputPos = (this.inputPos + 1) % this.size;
      if (this.filled < this.size) this.filled++;
      if (++this.sinceHop === this.hop) {
        this.sinceHop = 0;
        this.analyseFrame(out);
      }
    }
  }

  private analyseFrame(out: LiveOnset[]) {
    const n = this.size;
    let sumSq = 0;
    for (let i = 0; i < n; i++) {
      const x = this.input[(this.inputPos + i) % n];
      sumSq += x * x;
      this.re[i] = x * this.window[i];
      this.im[i] = 0;
    }
    const rms = Math.sqrt(sumSq / n);
    this.fft.transform(this.re, this.im);

    // Log magnitudes above each bin's background, so a quiet note's attack counts nearly as much
    // as a loud one's while the room's hiss flickering doesn't count at all.
    const ring = this.lag + 1;
    const cur = this.spectra[this.frameIndex % ring];
    const prev = this.spectra[(this.frameIndex + 1) % ring]; // `lag` frames back
    const scale = 2000 / n;
    const warm = this.frameIndex < 8;
    for (let k = this.lowBin; k <= this.highBin; k++) {
      const mag = scale * Math.hypot(this.re[k], this.im[k]);
      const bg = this.noise[k];
      this.noise[k] = Math.min(NOISE_CAP, warm ? mag : bg + (mag - bg) * (mag < 3 * bg ? this.noiseFall : this.noiseRise));
      cur[k] = Math.log1p(Math.max(0, mag - 2 * bg));
    }
    // Rises compared with `lag` frames (~10 ms) back, against the louder neighbour bin there: a
    // note's own vibrato or a slide moving energy one bin over isn't a new note.
    let flux = 0;
    for (let k = this.lowBin; k <= this.highBin; k++) {
      const before = Math.max(prev[k - 1] ?? 0, prev[k], prev[k + 1] ?? 0);
      const d = cur[k] - before;
      if (d > 0) flux += d;
    }
    flux /= this.highBin - this.lowBin + 1;
    if (rms < this.opts.silenceRms || this.filled < n) flux = 0;

    const f = this.frameIndex;
    this.flux[f % FLUX_RING] = flux;
    this.rms[f % FLUX_RING] = rms;
    this.recentMax = Math.max(flux, this.recentMax * this.recentMaxFall);
    this.frameIndex++;
    this.pick(f, out);
  }

  /** Decides whether the frame `ahead` frames back was an onset, now that the frames after it
      are known. */
  private pick(latest: number, out: LiveOnset[]) {
    const ahead = Math.max(2, Math.round((0.016 * this.sampleRate) / this.hop)); // ~16 ms of look-ahead
    const before = ahead;
    const c = latest - ahead;
    if (c < FLUX_RING) return;
    const v = this.flux[c % FLUX_RING];
    if (v <= 0) return;
    for (let i = c - before; i <= latest; i++) {
      if (i !== c && this.flux[i % FLUX_RING] > v) return;
      // Plateaus: the first frame of a flat top wins.
      if (i < c && this.flux[i % FLUX_RING] === v) return;
    }
    // The recent background of the flux: its median and spread (MAD) over ~250 ms. In a noisy
    // room the flux flickers all the time, and only a peak well clear of that flicker counts.
    const span = Math.min(FLUX_RING - 1, Math.round((0.25 * this.sampleRate) / this.hop));
    const recent = this.scratch;
    recent.length = 0;
    for (let i = latest - span; i <= latest; i++) recent.push(this.flux[i % FLUX_RING]);
    recent.sort((x, y) => x - y);
    const median = recent[recent.length >> 1];
    for (let i = 0; i < recent.length; i++) recent[i] = Math.abs(recent[i] - median);
    recent.sort((x, y) => x - y);
    const spread = 1.4826 * recent[recent.length >> 1];
    const s = Math.min(1, Math.max(0, this.opts.sensitivity));
    // It must also stand out by an amount tied to how strong recent onsets were: a soft note
    // between loud ones still counts, a loud note's ringing doesn't.
    const delta = Math.max(0.004 * (1.6 - s), (0.14 - 0.12 * s) * this.recentMax, (7 - 4 * s) * spread);
    if (v < median + delta) return;
    const gapFrames = (this.opts.minGapSec * this.sampleRate) / this.hop;
    if (c - this.lastOnsetFrame < gapFrames) return;
    this.lastOnsetFrame = c;
    let level = 0;
    for (let i = c; i <= latest; i++) level = Math.max(level, this.rms[i % FLUX_RING]);
    // Frame c's window ends at sample (c + 1) * hop; a note's rise peaks there once its start
    // reaches the middle of the window.
    out.push({ time: ((c + 1) * this.hop - this.size / 2) / this.sampleRate, strength: v, level });
  }
}

// ---------------------------------------------------------------------------------------------
// Tempo
// ---------------------------------------------------------------------------------------------

export type TempoOptions = {
  /** The beat tempo is reported inside this range (folded by halving or doubling). */
  minBpm: number;
  maxBpm: number;
  /** When the beat could be read two ways (160 or 80), lean towards the one nearer this. */
  preferredBpm: number;
  /** How many seconds of onsets to look at. Longer is steadier but slower to follow changes. */
  windowSec: number;
  /** Seconds the shown tempo takes to settle on a new reading (0 = no smoothing). */
  smoothingSec: number;
  /** A different tempo must hold this long before the shown tempo jumps to it. */
  jumpHoldSec: number;
  /** No onsets for this long (or four beats, if that's longer) and the reading clears. */
  silenceSec: number;
  /** Onsets needed in the window before giving any reading. */
  minOnsets: number;
};

export const DEFAULT_TEMPO_OPTIONS: TempoOptions = {
  minBpm: 60,
  maxBpm: 200,
  preferredBpm: 110,
  windowSec: 8,
  smoothingSec: 1,
  jumpHoldSec: 1.2,
  silenceSec: 2.5,
  minOnsets: 5,
};

export type TempoReading = {
  /** The smoothed beat tempo, or null when there isn't enough to go on. */
  bpm: number | null;
  /** 0..1: how regular and well supported the reading is. */
  confidence: number;
  /** True once the reading has held steady for a couple of seconds. */
  stable: boolean;
  /** This update's unsmoothed beat estimate. */
  rawBpm: number | null;
  /** The fastest steady pulse heard (e.g. 160 for eighth notes at 80), or null. */
  pulseBpm: number | null;
  /** How many pulses make one beat (1, 2, 3, 4...). Below 1 when the onsets are further apart
      than the slowest beat allowed (0.5: half notes, folded up into the range). */
  pulsesPerBeat: number;
  /** Onsets in the window. */
  onsets: number;
};

/** How fast old readings stop counting for or against a waiting tempo (per reading). */
const PENDING_FADE = 0.8;

const EMPTY_READING: TempoReading = {
  bpm: null,
  confidence: 0,
  stable: false,
  rawBpm: null,
  pulseBpm: null,
  pulsesPerBeat: 1,
  onsets: 0,
};

/** Lag histogram resolution, in seconds. */
const LAG_STEP = 0.002;

type Estimate = { beat: number; pulse: number; perBeat: number; confidence: number; onsets: number };

export class TempoTracker {
  private opts: TempoOptions;
  private onsets: LiveOnset[] = [];
  private smoothed: number | null = null;
  private lastUpdate: number | null = null;
  /** Time of the newest onset at the last estimate. */
  private lastEstimated = -1;
  /** A different tempo the raw readings have started showing. `hits` and `seen` count the
      readings that agreed with it and all readings, both fading (recent ones count most). */
  private pending: { bpm: number; since: number; hits: number; seen: number; confidence: number } | null = null;
  /** Recent raw readings, for the steadiness check. */
  private history: { time: number; bpm: number }[] = [];
  private reading: TempoReading = EMPTY_READING;

  constructor(opts: Partial<TempoOptions> = {}) {
    this.opts = { ...DEFAULT_TEMPO_OPTIONS, ...opts };
  }

  setOptions(opts: Partial<TempoOptions>) {
    this.opts = { ...this.opts, ...opts };
  }

  reset() {
    this.onsets = [];
    this.smoothed = null;
    this.lastUpdate = null;
    this.lastEstimated = -1;
    this.pending = null;
    this.history = [];
    this.reading = EMPTY_READING;
  }

  /** Onsets must arrive in time order. */
  addOnset(onset: LiveOnset) {
    this.onsets.push(onset);
  }

  get current(): TempoReading {
    return this.reading;
  }

  /** Re-estimates at audio time `now` (seconds, same clock as the onsets). A few times a second
      is plenty. */
  update(now: number): TempoReading {
    const o = this.opts;
    const cutoff = now - o.windowSec;
    let drop = 0;
    while (drop < this.onsets.length && this.onsets[drop].time < cutoff) drop++;
    if (drop) this.onsets.splice(0, drop);
    this.history = this.history.filter((h) => h.time > now - 2.5);

    const last = this.onsets[this.onsets.length - 1];
    // A bar's rest (or a few missed notes) in a slow tune isn't the end of the playing.
    const silence = Math.max(o.silenceSec, this.smoothed ? (4 * 60) / this.smoothed : 0);
    const quiet = !last || now - last.time > silence;
    if (quiet || this.onsets.length < o.minOnsets) {
      this.pending = null;
      this.history = [];
      // Forget the old tempo after a real pause, so a new tune starts fresh.
      if (quiet) this.smoothed = null;
      this.reading = { ...EMPTY_READING, onsets: this.onsets.length };
      return this.reading;
    }

    // Only a new onset is new evidence. Re-reading the same onsets would count one odd moment
    // many times over.
    if (last.time === this.lastEstimated) return this.reading;
    this.lastEstimated = last.time;
    const dt = this.lastUpdate === null ? 0 : Math.max(0, now - this.lastUpdate);
    this.lastUpdate = now;

    const est = this.estimate(now);
    if (!est || est.confidence < 0.2) {
      // A muddled moment counts against a tempo that's waiting to be shown.
      if (this.pending) {
        this.pending.seen = this.pending.seen * PENDING_FADE + 1;
        this.pending.hits *= PENDING_FADE;
      }
      this.reading = {
        ...EMPTY_READING,
        bpm: this.smoothed,
        confidence: est?.confidence ?? 0,
        onsets: this.onsets.length,
      };
      return this.reading;
    }

    const raw = est.beat;
    this.history.push({ time: now, bpm: raw });
    // Readings within 3% of the shown tempo refine it; anything further off is a possible new
    // tempo and has to prove itself first.
    const near = (a: number, b: number, tolerance = 0.03) => Math.abs(a / b - 1) < tolerance;
    if (this.smoothed !== null && near(raw, this.smoothed)) {
      // Ease towards the median of the last few close readings (one odd reading can't pull it),
      // and less far when this reading is unsure.
      const s = this.smoothed;
      const close = this.history
        .slice(-3)
        .map((h) => h.bpm)
        .filter((x) => near(x, s))
        .sort((x, y) => x - y);
      const target = close[close.length >> 1] ?? raw;
      const a = o.smoothingSec > 0 ? 1 - Math.exp(-dt / o.smoothingSec) : 1;
      this.smoothed += a * Math.min(1, est.confidence / 0.8) * (target - s);
    }
    // A different tempo (or the first one) has to win most readings for a while before it's
    // shown, so one odd reading (a fill, a half-time bar) doesn't flash up.
    const p = this.pending;
    if (p) {
      p.seen = p.seen * PENDING_FADE + 1;
      p.hits *= PENDING_FADE;
      // A reading that agrees with the shown tempo counts against the newcomer.
      if (near(raw, p.bpm, 0.05) && !(this.smoothed !== null && near(raw, this.smoothed))) {
        p.hits += 1;
        p.bpm += 0.3 * (raw - p.bpm);
        p.confidence += 0.4 * (est.confidence - p.confidence);
      }
      // The first tempo can show quickly; replacing one needs a clear, confident run.
      const first = this.smoothed === null;
      const hold = first ? Math.min(0.4, o.jumpHoldSec) : o.jumpHoldSec;
      if (now - p.since >= hold && p.hits >= 0.7 * p.seen && p.confidence >= (first ? 0.35 : 0.55)) {
        this.smoothed = p.bpm;
        this.pending = null;
        this.history = [];
      } else if (p.seen > 3 && p.hits < 0.3 * p.seen) {
        this.pending = null;
      }
    }
    if (!this.pending && (this.smoothed === null || !near(raw, this.smoothed))) {
      this.pending = { bpm: raw, since: now, hits: 1, seen: 1, confidence: est.confidence };
    }

    let steady = false;
    if (this.history.length >= 3 && this.history[0].time <= now - 1.5) {
      const mean = this.history.reduce((s, h) => s + h.bpm, 0) / this.history.length;
      const sd = Math.sqrt(this.history.reduce((s, h) => s + (h.bpm - mean) ** 2, 0) / this.history.length);
      steady = sd / mean < 0.015;
    }
    this.reading = {
      bpm: this.smoothed,
      confidence: est.confidence,
      stable: steady && !this.pending && est.confidence >= 0.5,
      rawBpm: raw,
      pulseBpm: est.pulse,
      pulsesPerBeat: est.perBeat,
      onsets: est.onsets,
    };
    return this.reading;
  }

  private estimate(now: number): Estimate | null {
    const o = this.opts;
    const list = this.onsets;
    const count = list.length;

    // Weights: newer onsets count more (so a tempo change shows through quickly), and stronger
    // ones a little more (accents mark the beat).
    // An accent is a note that's both louder and brings more new sound: loudness alone counts
    // the previous note still ringing, flux alone jumps about with the size of a pitch change.
    const middle = (xs: number[]) => xs.slice().sort((a, b) => a - b)[count >> 1] || 1e-6;
    const midStrength = middle(list.map((x) => x.strength));
    const midLevel = middle(list.map((x) => x.level));
    const memory = o.windowSec / 2.5;
    const accent = list.map((x) => Math.min(4, Math.max(0.25, Math.sqrt((x.strength / midStrength) * (x.level / midLevel)))));
    const w = list.map((x, i) => Math.exp(-(now - x.time) / memory) * accent[i]);

    // 1. How often onsets repeat: a histogram of the time between every pair of onsets, each
    //    pair smeared by a small Gaussian (timing is never exact). Peaks are the pulse and its
    //    multiples.
    const minLag = 60 / 480;
    const maxLag = Math.min(2.5, 120 / o.minBpm, o.windowSec * 0.6);
    const bins = Math.ceil(maxLag / LAG_STEP) + 1;
    const hist = new Float64Array(bins);
    for (let i = 0; i < count; i++) {
      for (let j = i + 1; j < count; j++) {
        const d = list[j].time - list[i].time;
        if (d > maxLag + 0.05) break;
        if (d < minLag - 0.05) continue;
        const sigma = 0.008 + 0.012 * d;
        const ww = w[i] * w[j];
        const lo = Math.max(0, Math.floor((d - 2.5 * sigma) / LAG_STEP));
        const hi = Math.min(bins - 1, Math.ceil((d + 2.5 * sigma) / LAG_STEP));
        for (let b = lo; b <= hi; b++) {
          const z = (b * LAG_STEP - d) / sigma;
          hist[b] += ww * Math.exp(-0.5 * z * z);
        }
      }
    }
    // Long lags have fewer pairs in a finite window; even that out.
    for (let b = 0; b < bins; b++) hist[b] /= Math.max(0.3, 1 - (b * LAG_STEP) / o.windowSec);

    // 2. The pulse: the shortest lag with a peak nearly as tall as the tallest one. (Eighth
    //    notes peak at the eighth, the quarter, the dotted quarter...; the shortest is the pulse.)
    //    It must also divide the tallest peak evenly: in swung eighths the long-note lag (2/3 of
    //    a beat) peaks too, but the beat isn't a whole number of those.
    const first = Math.ceil(minLag / LAG_STEP);
    let top = 0;
    let topBin = -1;
    for (let b = first; b < bins; b++) {
      if (hist[b] > top) {
        top = hist[b];
        topBin = b;
      }
    }
    if (top <= 0 || topBin <= first || topBin >= bins - 1) return null;
    let pulseBin = topBin;
    for (let b = first + 1; b < topBin; b++) {
      if (hist[b] >= 0.45 * top && hist[b] >= hist[b - 1] && hist[b] > hist[b + 1]) {
        const ratio = topBin / b;
        if (ratio <= 8.5 && Math.abs(ratio - Math.round(ratio)) < 0.04 * Math.round(ratio)) {
          pulseBin = b;
          break;
        }
      }
    }
    // Parabolic peak for a finer lag.
    const y0 = hist[pulseBin - 1];
    const y1 = hist[pulseBin];
    const y2 = hist[pulseBin + 1];
    const den = y0 - 2 * y1 + y2;
    let period = (pulseBin + (den < 0 ? (0.5 * (y0 - y2)) / den : 0)) * LAG_STEP;

    // 3. Fit a grid to the onsets: least squares of time against grid index, first on the last
    //    few seconds, then on the whole window with the better period.
    let fit = fitGrid(list, w, period, now - 3);
    if (fit) period = fit.period;
    fit = fitGrid(list, w, period, -Infinity);
    if (!fit) return null;

    // 4. Is the pulse the beat, or a subdivision? Group pulses in 2s or 3s while the groups'
    //    first pulses are clearly louder or busier than the rest.
    const now60 = 60 / fit.endPeriod;
    const candidates: { bpm: number; perBeat: number; evidence: number }[] = [
      { bpm: now60, perBeat: 1, evidence: 0 },
    ];
    let idx = fit.index;
    let keep = fit.onGrid;
    let perBeat = 1;
    let evidence = 0;
    for (let level = 0; level < 3; level++) {
      let best: { m: number; ratio: number; residue: number } | null = null;
      let other = 1;
      for (const m of [2, 3]) {
        // Loudness only, not recency: with the newest notes weighted up, whichever position the
        // last loud note fell on would win, and an even loud-soft pattern could read as 3s.
        const g = groupEvidence(idx, accent, keep, m);
        if (g.ratio < 1.3) continue;
        if (!best || g.ratio > best.ratio) {
          if (best) other = best.ratio;
          best = { m, ...g };
        } else other = g.ratio;
      }
      // A real pattern in 2s looks even when grouped in 3s, and the other way round. If both
      // look accented, neither is clear yet: leave the pulse ungrouped.
      if (!best || (other > 1 && Math.log2(best.ratio) < 2 * Math.log2(other))) break;
      perBeat *= best.m;
      evidence += Math.log2(best.ratio);
      const { m, residue } = best;
      keep = keep.map((k, i) => k && ((idx[i] % m) + m) % m === residue);
      idx = idx.map((n) => Math.floor((n - residue) / m));
      candidates.push({ bpm: now60 / perBeat, perBeat, evidence });
    }

    // 5. Pick a beat in range: nearest the preferred tempo, nudged towards readings with strong
    //    grouping evidence and towards the tempo already showing (no flip-flopping).
    let pick: { bpm: number; perBeat: number } | null = null;
    let pickScore = -Infinity;
    for (const c of candidates) {
      if (c.bpm < o.minBpm * 0.97 || c.bpm > o.maxBpm * 1.03) continue;
      let score = -Math.abs(Math.log2(c.bpm / o.preferredBpm)) + 0.3 * c.evidence;
      if (this.smoothed !== null && Math.abs(c.bpm / this.smoothed - 1) < 0.06) score += 0.35;
      if (score > pickScore) {
        pickScore = score;
        pick = c;
      }
    }
    if (!pick) {
      // Nothing landed in range: fold the pulse by octaves. Halving a fast pulse is only safe
      // when it's played evenly (nearly every pulse sounds, as in straight eighths); a pulse
      // with gaps may be a triplet one (swing), and halving that gives a tempo that isn't there,
      // so wait for the grouping to show instead.
      if (now60 > o.maxBpm) {
        let lo = Infinity;
        let hi = -Infinity;
        for (let i = 0; i < count; i++) {
          if (!fit.onGrid[i]) continue;
          lo = Math.min(lo, fit.index[i]);
          hi = Math.max(hi, fit.index[i]);
        }
        if (fit.count / (hi - lo + 1) < 0.8) return null;
      }
      let bpm = now60;
      let mult = 1;
      while (bpm > o.maxBpm) {
        bpm /= 2;
        mult *= 2;
      }
      while (bpm < o.minBpm) {
        bpm *= 2;
        mult /= 2;
      }
      pick = { bpm, perBeat: mult };
    }

    const enough = Math.min(1, Math.max(0, (fit.count - 3) / 6));
    const confidence = fit.onGridShare * fit.regularity * enough;
    return { beat: pick.bpm, pulse: now60, perBeat: pick.perBeat, confidence, onsets: count };
  }
}

const SUBDIVISIONS = [1 / 4, 1 / 3, 1 / 2, 2 / 3, 3 / 4];
/** How far (in pulses) an onset can be from the grid and still be fitted. */
const GRID_TOLERANCE = 0.15;

type GridFit = {
  period: number;
  /** The period at the newest onset (differs from `period` when the tempo is drifting). */
  endPeriod: number;
  /** Grid index of every onset (relative to the newest on-grid onset). */
  index: number[];
  onGrid: boolean[];
  count: number;
  /** Weighted share of onsets that sit on the grid. */
  onGridShare: number;
  /** 1 for perfectly even playing, falling as timing spreads. */
  regularity: number;
};

/** One grid fit, anchored at onset `a`: walks back from it re-fitting as the span grows (so a
    slightly wrong starting period doesn't drift off the grid over many pulses), then places the
    onsets after it. */
function walkGrid(list: LiveOnset[], w: number[], period: number, from: number, a: number) {
  const n = list.length;
  const index = new Array<number>(n).fill(0);
  const onGrid = new Array<boolean>(n).fill(false);
  let anchor = list[a].time;
  let p = period;
  let sw = 0;
  let sx = 0;
  let sy = 0;
  let sxx = 0;
  let sxy = 0;
  let count = 0;
  const place = (i: number, refit: boolean) => {
    const t = list[i].time;
    const k = Math.round((t - anchor) / p);
    index[i] = k;
    if (Math.abs(t - anchor - k * p) > GRID_TOLERANCE * p) return;
    onGrid[i] = true;
    const wi = w[i];
    sw += wi;
    sx += wi * k;
    sy += wi * t;
    sxx += wi * k * k;
    sxy += wi * k * t;
    count++;
    const varX = sxx * sw - sx * sx;
    if (refit && count >= 3 && varX > 1e-9) {
      const slope = (sxy * sw - sx * sy) / varX;
      // Only trust the refit within 8% of where it started: a few onsets can't move it far.
      if (Math.abs(slope / period - 1) < 0.08) {
        p = slope;
        anchor = (sy - slope * sx) / sw;
      }
    }
  };
  for (let i = a; i >= 0 && list[i].time >= from; i--) place(i, true);
  for (let i = a + 1; i < n; i++) place(i, i === n - 1);
  if (count < 3) return null;
  return { index, onGrid, count, period: p, anchor, weight: sw };
}

/** Least-squares grid through the onsets since `from`, starting from `period`. Onsets more than
    `GRID_TOLERANCE` of a pulse off the grid (fills, ghost notes, a different tempo) are left
    out. */
function fitGrid(list: LiveOnset[], w: number[], period: number, from: number): GridFit | null {
  // Anchor on one of the newest onsets (whichever puts the most on the grid: the very newest
  // might be a stray one) and walk backwards from it.
  let best: ReturnType<typeof walkGrid> = null;
  for (let a = list.length - 1; a >= Math.max(0, list.length - 4); a--) {
    if (list[a].time < from) break;
    const fit = walkGrid(list, w, period, from, a);
    if (fit && (!best || fit.weight > best.weight)) best = fit;
  }
  if (!best) return null;
  const { index, onGrid, count } = best;
  const p = best.period;
  const anchor = best.anchor;
  const n = list.length;

  let total = 0;
  let kept = 0;
  let resSq = 0;
  let resW = 0;
  for (let i = 0; i < n; i++) {
    if (list[i].time < from) continue;
    total += w[i];
    if (!onGrid[i]) {
      // Off the grid but on a plain subdivision of it (the "and", a triplet, a sixteenth):
      // still steady playing, so it shouldn't lower the confidence.
      const pos = (list[i].time - anchor) / p;
      const frac = pos - Math.floor(pos);
      if (SUBDIVISIONS.some((d) => Math.abs(frac - d) < 0.05)) kept += 0.9 * w[i];
      continue;
    }
    kept += w[i];
    const r = list[i].time - anchor - index[i] * p;
    resSq += w[i] * r * r;
    resW += w[i];
  }
  const spread = Math.sqrt(resSq / Math.max(1e-12, resW)) / p;
  return {
    period: p,
    endPeriod: endPeriod(list, w, index, onGrid, from, p),
    index,
    onGrid,
    count,
    onGridShare: total > 0 ? kept / total : 0,
    regularity: Math.exp(-((spread / 0.1) ** 2)),
  };
}

/** The pulse's length at the newest onset, for players speeding up or slowing down: a curve
    (time against grid index, quadratic) through the on-grid onsets, its slope taken at the
    newest end. A straight line would give the average over the window, seconds behind. Only
    trusted with enough onsets, and only within 4% of the average. */
function endPeriod(list: LiveOnset[], w: number[], index: number[], onGrid: boolean[], from: number, p: number): number {
  // Weighted sums of k^0..k^4 and t·k^0..2.
  let s0 = 0, s1 = 0, s2 = 0, s3 = 0, s4 = 0, t0 = 0, t1 = 0, t2 = 0;
  let count = 0;
  let minK = Infinity;
  let maxK = -Infinity;
  for (let i = 0; i < list.length; i++) {
    if (!onGrid[i] || list[i].time < from) continue;
    const k = index[i];
    maxK = Math.max(maxK, k);
    const t = list[i].time;
    const wi = w[i];
    const k2 = k * k;
    s0 += wi;
    s1 += wi * k;
    s2 += wi * k2;
    s3 += wi * k2 * k;
    s4 += wi * k2 * k2;
    t0 += wi * t;
    t1 += wi * t * k;
    t2 += wi * t * k2;
    count++;
    minK = Math.min(minK, k);
  }
  if (count < 8 || maxK - minK < 8) return p;
  // Cramer's rule on the 3x3 normal equations.
  const det = s0 * (s2 * s4 - s3 * s3) - s1 * (s1 * s4 - s3 * s2) + s2 * (s1 * s3 - s2 * s2);
  if (Math.abs(det) < 1e-12) return p;
  const a = (t0 * (s2 * s4 - s3 * s3) - s1 * (t1 * s4 - s3 * t2) + s2 * (t1 * s3 - s2 * t2)) / det;
  const b = (s0 * (t1 * s4 - s3 * t2) - t0 * (s1 * s4 - s3 * s2) + s2 * (s1 * t2 - t1 * s2)) / det;
  const c = (s0 * (s2 * t2 - t1 * s3) - s1 * (s1 * t2 - t1 * s2) + t0 * (s1 * s3 - s2 * s2)) / det;
  // The slope at the newest on-grid onset.
  const slope = b + 2 * c * maxK;
  if (!(slope > 0)) return p;
  // Uneven playing makes that slope wobble, so only follow it as far as it clearly differs
  // from the average: shrink the difference by how noisy the slope is.
  let res = 0;
  let w2 = 0;
  for (let i = 0; i < list.length; i++) {
    if (!onGrid[i] || list[i].time < from) continue;
    const k = index[i];
    const r = list[i].time - (a + b * k + c * k * k);
    res += w[i] * r * r;
    w2 += w[i] * w[i];
  }
  const noiseVar = (res / s0) * (count / Math.max(1, count - 3));
  // Variance of b + 2c·K from the inverse of the normal matrix.
  const inv11 = (s0 * s4 - s2 * s2) / det;
  const inv12 = -(s0 * s3 - s1 * s2) / det;
  const inv22 = (s0 * s2 - s1 * s1) / det;
  const g = 2 * maxK;
  const slopeVar = noiseVar * (inv11 + 2 * g * inv12 + g * g * inv22) * (w2 / s0);
  const d = slope - p;
  const keep = (d * d) / (d * d + 4 * slopeVar);
  return Math.min(p * 1.04, Math.max(p * 0.96, p + keep * d));
}

/** For pulses grouped in `m`s: how much more weight lands on the strongest position of the group
    than on the others (count and loudness together). */
function groupEvidence(index: number[], w: number[], keep: boolean[], m: number): { ratio: number; residue: number } {
  const sums = new Array<number>(m).fill(0);
  let seen = 0;
  for (let i = 0; i < index.length; i++) {
    if (!keep[i]) continue;
    sums[((index[i] % m) + m) % m] += w[i];
    seen++;
  }
  // At least three whole groups before trusting a pattern.
  if (seen < 3 * m) return { ratio: 0, residue: 0 };
  let residue = 0;
  for (let r = 1; r < m; r++) if (sums[r] > sums[residue]) residue = r;
  let rest = 0;
  for (let r = 0; r < m; r++) if (r !== residue) rest += sums[r];
  rest /= m - 1;
  return { ratio: sums[residue] / Math.max(rest, 1e-9 + 0.02 * sums[residue]), residue };
}

// ---------------------------------------------------------------------------------------------
// Both together
// ---------------------------------------------------------------------------------------------

export type LiveTempoOptions = {
  onsets?: Partial<OnsetOptions>;
  tempo?: Partial<TempoOptions>;
  /** Seconds of audio between tempo re-estimates. */
  updateEverySec?: number;
};

export class LiveTempo {
  readonly detector: OnsetDetector;
  readonly tracker: TempoTracker;
  private readonly every: number;
  private nextUpdate = 0;
  private readonly found: LiveOnset[] = [];

  constructor(sampleRate: number, opts: LiveTempoOptions = {}) {
    this.detector = new OnsetDetector(sampleRate, opts.onsets);
    this.tracker = new TempoTracker(opts.tempo);
    this.every = opts.updateEverySec ?? 0.1;
  }

  /** Feeds the next block of mono samples (contiguous with the last one). Returns the onsets
      found in this block (e.g. to flash a light) and the current reading. */
  process(samples: Float32Array): { onsets: LiveOnset[]; reading: TempoReading } {
    this.found.length = 0;
    this.detector.process(samples, this.found);
    for (const o of this.found) this.tracker.addOnset(o);
    const now = this.detector.time;
    if (now >= this.nextUpdate) {
      this.nextUpdate = now + this.every;
      this.tracker.update(now);
    }
    return { onsets: this.found.slice(), reading: this.tracker.current };
  }

  reset() {
    this.detector.reset();
    this.tracker.reset();
    this.nextUpdate = 0;
  }
}
