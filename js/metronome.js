/* Metronome built on the Web Audio API.
 *
 * Clicks are not fired from setInterval (which jitters under load). Instead a
 * 25 ms timer schedules audio events ~120 ms ahead on the AudioContext clock,
 * so the pulse stays steady while PDF pages render and scroll.
 */

const LOOKAHEAD_MS = 25;
const SCHEDULE_AHEAD = 0.12;

const METER_GROUPS = {
  '6/8': 3,
  '9/8': 3,
  '12/8': 3,
};

export class Metronome {
  constructor({ onBeat } = {}) {
    this.onBeat = onBeat || (() => {});
    this.bpm = 96;
    this.meter = '4/4';
    this.volume = 0.7;
    this.playing = false;
    this.ctx = null;
    this._timer = null;
    this._nextTime = 0;
    this._beat = 0;
  }

  get beatsPerBar() {
    return Number(this.meter.split('/')[0]) || 4;
  }

  /** Compound meters pulse in groups of three eighths. */
  get groupSize() {
    return METER_GROUPS[this.meter] || 0;
  }

  setBpm(value) {
    this.bpm = Math.min(240, Math.max(40, Number(value) || 96));
    return this.bpm;
  }

  setMeter(meter) {
    this.meter = meter;
    this._beat = 0;
    return this.meter;
  }

  setVolume(value) {
    this.volume = Math.min(1, Math.max(0, Number(value)));
    return this.volume;
  }

  _ensureContext() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
    return this.ctx;
  }

  start() {
    if (this.playing) return;
    const ctx = this._ensureContext();
    this.playing = true;
    this._beat = 0;
    this._nextTime = ctx.currentTime + 0.06;
    this._timer = setInterval(() => this._scheduler(), LOOKAHEAD_MS);
    this._scheduler();
  }

  stop() {
    this.playing = false;
    clearInterval(this._timer);
    this._timer = null;
    this._beat = 0;
    this.onBeat({ beat: -1, beatsPerBar: this.beatsPerBar, accent: false, running: false });
  }

  toggle() {
    if (this.playing) this.stop();
    else this.start();
    return this.playing;
  }

  _scheduler() {
    const ctx = this.ctx;
    if (!ctx || !this.playing) return;

    // A suspended context (no user gesture yet) has a frozen clock; don't
    // queue a burst of clicks at time zero.
    if (ctx.state !== 'running') {
      ctx.resume().catch(() => {});
      this._nextTime = ctx.currentTime + 0.06;
      return;
    }

    while (this._nextTime < ctx.currentTime + SCHEDULE_AHEAD) {
      const beat = this._beat;
      const barBeats = this.beatsPerBar;
      const group = this.groupSize;
      const inGroup = group ? beat % group : 0;
      const accent = beat % barBeats === 0;
      const secondary = !accent && group > 0 && inGroup === 0;

      this._click(this._nextTime, accent, secondary);
      this._flashAt(this._nextTime, beat, accent);

      const beatSeconds = 60 / this.bpm;
      // Compound meters tick the eighth note; simple meters tick the beat unit.
      this._nextTime += beatSeconds;
      this._beat = (beat + 1) % barBeats;
    }
  }

  _click(when, accent, secondary) {
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const peak = this.volume * (accent ? 0.55 : secondary ? 0.34 : 0.24);

    osc.type = 'sine';
    osc.frequency.setValueAtTime(accent ? 1660 : secondary ? 1180 : 920, when);

    gain.gain.setValueAtTime(0.0001, when);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), when + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.0001, when + 0.055);

    osc.connect(gain).connect(ctx.destination);
    osc.start(when);
    osc.stop(when + 0.07);
  }

  /** Fire the visual indicator in sync with the scheduled click. */
  _flashAt(when, beat, accent) {
    const delay = Math.max(0, (when - this.ctx.currentTime) * 1000);
    setTimeout(() => {
      if (!this.playing) return;
      this.onBeat({ beat, beatsPerBar: this.beatsPerBar, accent, running: true });
    }, delay);
  }
}
