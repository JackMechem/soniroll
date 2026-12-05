/**
 * Mono 16-bit WAV from samples as they arrive: Live BPM records the very samples it listens to, so a
 * take plays back (and is worked out again) exactly as it was heard. Kept as 16-bit as it goes, so
 * ten minutes at 48 kHz is about 58 MB in memory.
 */

export class WavWriter {
  private chunks: Int16Array[] = [];
  private frames = 0;

  constructor(readonly sampleRate: number) {}

  push(samples: Float32Array) {
    const out = new Int16Array(samples.length);
    for (let i = 0; i < samples.length; i++) {
      const s = Math.max(-1, Math.min(1, samples[i]));
      out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    this.chunks.push(out);
    this.frames += out.length;
  }

  get seconds(): number {
    return this.frames / this.sampleRate;
  }

  /** The take as a WAV file. */
  blob(): Blob {
    const header = new ArrayBuffer(44);
    const v = new DataView(header);
    const text = (at: number, s: string) => {
      for (let i = 0; i < s.length; i++) v.setUint8(at + i, s.charCodeAt(i));
    };
    const bytes = this.frames * 2;
    text(0, "RIFF");
    v.setUint32(4, 36 + bytes, true);
    text(8, "WAVE");
    text(12, "fmt ");
    v.setUint32(16, 16, true);
    v.setUint16(20, 1, true); // PCM
    v.setUint16(22, 1, true); // mono
    v.setUint32(24, this.sampleRate, true);
    v.setUint32(28, this.sampleRate * 2, true);
    v.setUint16(32, 2, true);
    v.setUint16(34, 16, true);
    text(36, "data");
    v.setUint32(40, bytes, true);
    return new Blob([header, ...this.chunks.map((c) => c.buffer as ArrayBuffer)], { type: "audio/wav" });
  }
}
