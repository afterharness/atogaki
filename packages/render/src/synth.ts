import type { Layer, Sounds, Take, Voice } from "@atogaki/schema";
import { clamp, createRng, type Rng } from "@atogaki/stage";
import type { Hit } from "./cues.js";

/** Samples per second. */
export const RATE = 48000;

/** Two channels of samples, nominally from −1 to 1. */
export type Stereo = [Float32Array, Float32Array];

/** Recordings by the file name that takes use, as one channel of samples. */
export type Recordings = Map<string, Float32Array>;

/** Samples between two updates of a filter that moves. */
const BLOCK = 32;

/** A second-order filter whose frequency can change while it runs. */
class Filter {
  private b0 = 0; private b1 = 0; private b2 = 0; private a1 = 0; private a2 = 0;
  private x1 = 0; private x2 = 0; private y1 = 0; private y2 = 0;

  constructor(private readonly kind: "low" | "high" | "band", private readonly q: number) {}

  tune(hz: number): void {
    const w = (2 * Math.PI * clamp(hz, 20, RATE * 0.45)) / RATE;
    const [cos, alpha] = [Math.cos(w), Math.sin(w) / (2 * this.q)];
    const a0 = 1 + alpha;
    const [b0, b1, b2] = this.kind === "low" ? [(1 - cos) / 2, 1 - cos, (1 - cos) / 2] : this.kind === "high" ? [(1 + cos) / 2, -1 - cos, (1 + cos) / 2] : [alpha, 0, -alpha];
    [this.b0, this.b1, this.b2, this.a1, this.a2] = [b0 / a0, b1 / a0, b2 / a0, (-2 * cos) / a0, (1 - alpha) / a0];
  }

  next(x: number): number {
    const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1;
    this.x1 = x;
    this.y2 = this.y1;
    this.y1 = y;
    return y;
  }
}

/** The value of a wave at a phase from 0 to 1. */
function wave(kind: Layer["wave"], phase: number, rng: Rng): number {
  switch (kind) {
    case "sine": return Math.sin(phase * 2 * Math.PI);
    case "triangle": return 1 - 4 * Math.abs(phase - 0.5);
    case "square": return phase < 0.5 ? 0.7 : -0.7;
    case "saw": return 2 * phase - 1;
    case "noise": return rng() * 2 - 1;
  }
}

/** Plays one layer into a buffer. `bend` multiplies all of its frequencies. */
function playLayer(out: Float32Array, layer: Layer, hold: number, bend: number, rng: Rng): void {
  const from = Math.round(layer.at * RATE);
  const [attack, held, decay] = [layer.attack * RATE, hold * RATE, layer.decay * RATE];
  const length = Math.ceil(attack + held + decay);
  const filter = layer.filter && new Filter(layer.filter.kind, layer.filter.q);
  const glide = (start: number, end: number | undefined, k: number) => start * ((end ?? start) / start) ** k * bend;
  let phase = 0;
  for (let i = 0; i < length && from + i < out.length; i++) {
    const k = i / length;
    if (filter && layer.filter && i % BLOCK === 0) filter.tune(glide(layer.filter.hz, layer.filter.to, k));
    phase = (phase + glide(layer.hz, layer.to, k) / RATE) % 1;
    const gone = Math.max(0, i - attack - held) / decay;
    // Falls by 60 dB, and the last bit linearly, so that it ends without a click.
    const level = (i < attack ? i / attack : 1) * 0.001 ** gone * Math.min(1, (1 - gone) * 8);
    const wobble = layer.tremolo ? 1 - layer.tremolo.depth * (0.5 - 0.5 * Math.cos((2 * Math.PI * layer.tremolo.hz * i) / RATE)) : 1;
    const sample = wave(layer.wave, phase, rng);
    out[from + i] = (out[from + i] as number) + (filter ? filter.next(sample) : sample) * level * wobble * layer.gain;
  }
}

/** Loudest sample of a take, whatever the level it was recorded at. */
const TAKE_LEVEL = 0.6;

/** Cuts a take out of its recording, at another speed if need be, without clicks at the ends. */
function playTake(take: Take, recording: Float32Array, bend: number): Float32Array {
  const speed = take.speed * bend;
  const from = take.from * RATE;
  const out = new Float32Array(Math.ceil((take.seconds * RATE) / speed));
  const [rise, fall] = [0.0008 * RATE, Math.min(out.length * 0.4, 0.018 * RATE)];
  let peak = 1e-6;
  for (let i = 0; i < out.length; i++) {
    const at = from + i * speed;
    const [a, b] = [recording[Math.floor(at)] ?? 0, recording[Math.floor(at) + 1] ?? 0];
    const sample = (a + (b - a) * (at % 1)) * Math.min(1, i / rise, (out.length - i) / fall);
    out[i] = sample;
    peak = Math.max(peak, Math.abs(sample));
  }
  return out.map((sample) => (sample / peak) * TAKE_LEVEL);
}

/** Plays one hit of a voice. */
function playVoice(voice: Voice, shift: number, hold: number | undefined, rng: Rng, recordings: Recordings): Float32Array {
  const lasts = (layer: Layer) => layer.at + layer.attack + (hold ?? layer.hold) + layer.decay;
  const bend = 2 ** (shift / 12) * (1 + (voice.vary?.pitch ?? 0) * rng.between(-1, 1));
  const take = voice.takes.length > 0 ? rng.pick(voice.takes) : undefined;
  const recording = take && recordings.get(take.file);
  if (take && !recording) throw new Error(`the recording ${take.file} was not loaded`);
  const cut = take && recording ? playTake(take, recording, bend) : new Float32Array(0);
  const out = new Float32Array(Math.max(cut.length, Math.ceil(Math.max(0, ...voice.layers.map(lasts)) * RATE) + 1));
  out.set(cut);
  for (const layer of voice.layers) playLayer(out, layer, hold ?? layer.hold, bend, rng);
  return out;
}

/** A small, soft room: echoes at uneven distances, a little different for each ear. */
function reverb(input: Float32Array, spread: number): Float32Array {
  const out = new Float32Array(input.length);
  for (const base of [1557, 1617, 1491, 1422, 1277, 1356]) {
    const delay = new Float32Array(base + spread);
    let soft = 0;
    for (let i = 0, at = 0; i < input.length; i++, at = (at + 1) % delay.length) {
      const echo = delay[at] as number;
      soft = echo * 0.68 + soft * 0.32;
      delay[at] = (input[i] as number) + soft * 0.8;
      out[i] = (out[i] as number) + echo / 6;
    }
  }
  for (const base of [225, 556, 441]) {
    const delay = new Float32Array(base + spread);
    for (let i = 0, at = 0; i < out.length; i++, at = (at + 1) % delay.length) {
      const [echo, sample] = [delay[at] as number, out[i] as number];
      delay[at] = sample + echo * 0.5;
      out[i] = echo - sample * 0.5;
    }
  }
  return out;
}

/** Leaves quiet sound alone and rounds off what would be too loud. */
const limit = (x: number) => (Math.abs(x) <= 0.6 ? x : Math.sign(x) * (0.6 + 0.36 * Math.tanh((Math.abs(x) - 0.6) / 0.36)));

/**
 * Plays all hits into one soundtrack of the film's length. The same hits
 * always give the same samples.
 *
 * @param recordings every file that a take is cut from; see `loadRecordings`.
 * @param seconds length of the film. What still rings then fades out before it.
 */
export function mix(hits: Hit[], sounds: Sounds, seconds: number, recordings: Recordings = new Map()): Stereo {
  const length = Math.ceil(seconds * RATE);
  const [left, right, room] = [new Float32Array(length), new Float32Array(length), new Float32Array(length)];
  const bed: Hit[] = sounds.bed ? [{ at: 0, voice: sounds.bed.voice, gain: sounds.bed.gain, pan: 0, shift: 0, hold: seconds }] : [];
  for (const [index, hit] of [...bed, ...hits].entries()) {
    const voice = sounds.voices[hit.voice];
    if (!voice) continue;
    const rng = createRng(index, 4711);
    const gain = hit.gain * (1 - (voice.vary?.gain ?? 0) * rng());
    const sound = playVoice(voice, hit.shift, hit.hold, rng, recordings);
    // Equal power, so a sound is as loud at the side as in the middle.
    const angle = ((hit.pan + 1) * Math.PI) / 4;
    const [l, r] = [Math.cos(angle) * Math.SQRT2 * gain, Math.sin(angle) * Math.SQRT2 * gain];
    const start = Math.round(hit.at * RATE);
    for (let i = 0; i < sound.length && start + i < length; i++) {
      const sample = sound[i] as number;
      left[start + i] = (left[start + i] as number) + sample * l;
      right[start + i] = (right[start + i] as number) + sample * r;
      room[start + i] = (room[start + i] as number) + sample * gain * voice.room;
    }
  }
  const echoes = [reverb(room, 0), reverb(room, 23)] as const;
  const fade = 0.25 * RATE;
  for (const [side, channel] of [left, right].entries()) {
    for (let i = 0; i < length; i++) channel[i] = limit((channel[i] as number) + ((echoes[side] as Float32Array)[i] as number)) * Math.min(1, (length - i) / fade);
  }
  return [left, right];
}

/** Plays one soundtrack over another of the same length. */
export const over = (a: Stereo, b: Stereo): Stereo => a.map((channel, side) => channel.map((x, i) => limit(x + ((b[side] as Float32Array)[i] as number)))) as Stereo;

/** Writes sound as a WAV file with 16 bits per sample. */
export function wav([left, right]: Stereo): Buffer {
  const size = left.length * 4;
  const file = Buffer.alloc(44 + size);
  file.write("RIFF", 0);
  file.writeUInt32LE(36 + size, 4);
  file.write("WAVEfmt ", 8);
  file.writeUInt32LE(16, 16);
  file.writeUInt16LE(1, 20);
  file.writeUInt16LE(2, 22);
  file.writeUInt32LE(RATE, 24);
  file.writeUInt32LE(RATE * 4, 28);
  file.writeUInt16LE(4, 32);
  file.writeUInt16LE(16, 34);
  file.write("data", 36);
  file.writeUInt32LE(size, 40);
  for (let i = 0; i < left.length; i++) {
    file.writeInt16LE(Math.round(clamp(left[i] as number, -1, 1) * 32767), 44 + i * 4);
    file.writeInt16LE(Math.round(clamp(right[i] as number, -1, 1) * 32767), 46 + i * 4);
  }
  return file;
}
