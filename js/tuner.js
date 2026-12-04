/* Microphone tuner.
 *
 * Pitch detection is a normalised autocorrelation (a lightweight YIN-style
 * estimate) restricted to the lags that correspond to 60–1600 Hz, which keeps
 * it cheap enough to run at ~22 Hz on a tablet.
 */

const NOTE_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const MIN_FREQ = 60;
const MAX_FREQ = 1600;

function detectPitch(buffer, sampleRate) {
  const size = buffer.length;
  let rms = 0;
  for (let i = 0; i < size; i += 1) rms += buffer[i] * buffer[i];
  rms = Math.sqrt(rms / size);

  if (rms < 0.006) return { freq: -1, clarity: 0, rms };

  const minLag = Math.max(2, Math.floor(sampleRate / MAX_FREQ));
  const maxLag = Math.min(size - 2, Math.floor(sampleRate / MIN_FREQ));
  if (maxLag <= minLag) return { freq: -1, clarity: 0, rms };

  // Normalised autocorrelation over the useful lag range.
  const corr = new Float32Array(maxLag + 2);
  let bestLag = -1;
  let bestValue = 0;

  for (let lag = minLag; lag <= maxLag; lag += 1) {
    let sum = 0;
    let energyA = 0;
    let energyB = 0;
    const limit = size - lag;
    for (let i = 0; i < limit; i += 1) {
      const a = buffer[i];
      const b = buffer[i + lag];
      sum += a * b;
      energyA += a * a;
      energyB += b * b;
    }
    const norm = Math.sqrt(energyA * energyB) || 1e-9;
    corr[lag] = sum / norm;
    if (corr[lag] > bestValue) {
      bestValue = corr[lag];
      bestLag = lag;
    }
  }

  if (bestLag < 0 || bestValue < 0.42) return { freq: -1, clarity: bestValue, rms };

  // Parabolic interpolation around the peak for sub-sample precision.
  const x1 = corr[bestLag - 1] ?? 0;
  const x2 = corr[bestLag];
  const x3 = corr[bestLag + 1] ?? 0;
  const denom = x1 + x3 - 2 * x2;
  const shift = denom !== 0 ? (x3 - x1) / (2 * denom) : 0;
  const period = bestLag + Math.max(-0.5, Math.min(0.5, shift));
  const freq = sampleRate / period;

  if (!Number.isFinite(freq) || freq < MIN_FREQ || freq > MAX_FREQ) {
    return { freq: -1, clarity: bestValue, rms };
  }
  return { freq, clarity: bestValue, rms };
}

export function noteFromFrequency(freq, reference = 440) {
  const midiFloat = 69 + 12 * Math.log2(freq / reference);
  const midi = Math.round(midiFloat);
  const cents = (midiFloat - midi) * 100;
  const name = NOTE_NAMES[((midi % 12) + 12) % 12];
  const octave = Math.floor(midi / 12) - 1;
  return { name, octave, cents, midi };
}

export class Tuner {
  constructor({ onUpdate, onStatus } = {}) {
    this.onUpdate = onUpdate || (() => {});
    this.onStatus = onStatus || (() => {});
    this.reference = 440;
    this.running = false;
    this.stream = null;
    this.ctx = null;
    this.analyser = null;
    this.buffer = null;
    this._timer = null;
    this._history = [];
    this._lastStable = null;
  }

  setReference(hz) {
    this.reference = Number(hz) || 440;
  }

  async start() {
    if (this.running) return true;
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('This browser does not expose a microphone API');
    }

    this.onStatus({ state: 'starting', message: 'Waiting for microphone permission…' });

    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
    });

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    this.ctx = new AudioCtx();
    const source = this.ctx.createMediaStreamSource(this.stream);
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 2048;
    this.analyser.smoothingTimeConstant = 0;
    source.connect(this.analyser);
    this.buffer = new Float32Array(this.analyser.fftSize);

    this.running = true;
    this._history = [];
    this.onStatus({ state: 'listening', message: 'Play a sustained note…' });
    this._loop();
    return true;
  }

  async stop() {
    this.running = false;
    clearTimeout(this._timer);
    this._timer = null;
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
    if (this.ctx && this.ctx.state !== 'closed') await this.ctx.close().catch(() => {});
    this.ctx = null;
    this.analyser = null;
    this.onStatus({ state: 'idle', message: 'Microphone idle' });
    this.onUpdate({ freq: 0, note: null, cents: 0, level: 0 });
  }

  _loop() {
    if (!this.running) return;
    this.analyser.getFloatTimeDomainData(this.buffer);

    const result = detectPitch(this.buffer, this.ctx.sampleRate);
    const level = Math.min(1, result.rms * 14);

    if (result.freq > 0) {
      this._history.push(result.freq);
      if (this._history.length > 5) this._history.shift();
      const sorted = [...this._history].sort((a, b) => a - b);
      const median = sorted[Math.floor(sorted.length / 2)];
      const note = noteFromFrequency(median, this.reference);
      this._lastStable = { freq: median, ...note };
      this.onUpdate({
        freq: median,
        note: note.name,
        octave: note.octave,
        cents: note.cents,
        level,
        clarity: result.clarity,
      });
    } else {
      this._history = [];
      this.onUpdate({ freq: 0, note: null, octave: null, cents: 0, level, clarity: result.clarity });
    }

    this._timer = setTimeout(() => this._loop(), 45);
  }

  get lastStable() {
    return this._lastStable;
  }
}
