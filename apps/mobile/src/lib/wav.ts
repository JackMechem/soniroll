/**
 * Mono 16-bit WAV, the phone's side of the website's `lib/wav.ts`: Tempo Meter records the very
 * samples it listens to, so a take plays back (and is worked out again) exactly as it was heard.
 * Pure (no files): `lib/tempoMeterTakes.ts` streams the bytes to disk as they come, then puts the
 * real header in front once the length is known.
 */

/** The canonical header's length: the data starts right after it. */
export const WAV_HEADER_BYTES = 44;

/** Samples (−1…1) as 16-bit little-endian PCM bytes. */
export function pcm16Bytes(samples: Float32Array): Uint8Array {
  const out = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  // Int16Array is little-endian on every phone this runs on (ARM and x86 both are).
  return new Uint8Array(out.buffer);
}

/** The 44-byte header of a mono 16-bit WAV holding `frames` samples. */
export function wavHeader(sampleRate: number, frames: number): Uint8Array {
  const header = new Uint8Array(WAV_HEADER_BYTES);
  const v = new DataView(header.buffer);
  const text = (at: number, s: string) => {
    for (let i = 0; i < s.length; i++) v.setUint8(at + i, s.charCodeAt(i));
  };
  const bytes = frames * 2;
  text(0, 'RIFF');
  v.setUint32(4, 36 + bytes, true);
  text(8, 'WAVE');
  text(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, 1, true); // mono
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  text(36, 'data');
  v.setUint32(40, bytes, true);
  return header;
}

export type WavInfo = { sampleRate: number; channels: number; bitsPerSample: number; dataOffset: number; dataBytes: number };

/** Reads a WAV's format and where its samples are from the start of the file (the first few KB),
    or null if it isn't 16-bit PCM WAV. `fileBytes` caps a data length the header gets wrong (a
    take cut short before its header was written). */
export function readWavInfo(head: Uint8Array, fileBytes = Infinity): WavInfo | null {
  if (head.length < 12) return null;
  const v = new DataView(head.buffer, head.byteOffset, head.byteLength);
  const tag = (at: number) => String.fromCharCode(head[at], head[at + 1], head[at + 2], head[at + 3]);
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return null;
  let at = 12;
  let fmt: { channels: number; sampleRate: number; bits: number; format: number } | null = null;
  while (at + 8 <= head.length) {
    const id = tag(at);
    const size = v.getUint32(at + 4, true);
    const body = at + 8;
    if (id === 'fmt ' && body + 16 <= head.length) {
      fmt = { format: v.getUint16(body, true), channels: v.getUint16(body + 2, true), sampleRate: v.getUint32(body + 4, true), bits: v.getUint16(body + 14, true) };
    } else if (id === 'data') {
      if (!fmt || fmt.format !== 1 || fmt.bits !== 16 || fmt.channels < 1 || fmt.sampleRate <= 0) return null;
      const room = Math.max(0, fileBytes - body);
      const dataBytes = size === 0 || size > room ? room : size;
      return { sampleRate: fmt.sampleRate, channels: fmt.channels, bitsPerSample: 16, dataOffset: body, dataBytes: Number.isFinite(dataBytes) ? dataBytes : size };
    }
    at = body + size + (size % 2);
  }
  return null;
}

/** 16-bit PCM bytes (whole frames) as mono samples, the channels averaged. */
export function pcm16ToMono(bytes: Uint8Array, channels: number): Float32Array {
  const frames = Math.floor(bytes.length / (2 * channels));
  const v = new DataView(bytes.buffer, bytes.byteOffset, frames * 2 * channels);
  const out = new Float32Array(frames);
  for (let f = 0; f < frames; f++) {
    let sum = 0;
    for (let c = 0; c < channels; c++) sum += v.getInt16((f * channels + c) * 2, true) / 0x8000;
    out[f] = sum / channels;
  }
  return out;
}
