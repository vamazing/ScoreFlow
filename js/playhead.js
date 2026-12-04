/* Follow-along transport.
 *
 * Timing model: a page holds N measures at the given meter and tempo, so
 *   quarter notes per bar = numerator × 4 / denominator
 *   seconds per page      = quarter notes per bar × measures × 60 / bpm
 * The speed multiplier stretches that (0.5× = half speed, twice as long).
 */

import { fmtTime } from './ui.js';

export class Transport {
  constructor({ viewer, els, metronome, onStateChange }) {
    this.viewer = viewer;
    this.els = els;
    this.metronome = metronome;
    this.onStateChange = onStateChange || (() => {});

    this.playing = false;
    this.elapsed = 0;
    this.bpm = 96;
    this.speed = 1;
    this.measuresPerPage = 12;
    this.meter = '4/4';
    this.autoTurn = true;
    this.syncClick = true;

    this._lastNow = 0;
    this._raf = null;
    this._clickOurs = false;
    this._pageLoadPending = false;
  }

  /* ---------------------------- Timing maths ---------------------------- */

  get quarterNotesPerBar() {
    const [num, den] = this.meter.split('/').map(Number);
    return (num * 4) / (den || 4);
  }

  get barSeconds() {
    return (this.quarterNotesPerBar * 60) / Math.max(20, this.bpm);
  }

  get pageSeconds() {
    return this.barSeconds * this.measuresPerPage;
  }

  get totalSeconds() {
    return this.viewer.pageCount ? this.pageSeconds * this.viewer.pageCount : 0;
  }

  get effectiveBpm() {
    return this.bpm * this.speed;
  }

  /* ------------------------------ Settings ------------------------------ */

  setBpm(value) {
    this.bpm = Math.min(240, Math.max(40, Math.round(Number(value) || 96)));
    // Only drive the click while it is following the playhead; otherwise the
    // metronome keeps the tempo the player set in its own panel.
    if (this.playing && this.syncClick) this.metronome?.setBpm(Math.round(this.effectiveBpm));
    this._emit();
    this._paint();
  }

  setSpeed(value) {
    this.speed = Math.min(1.1, Math.max(0.4, Number(value) || 1));
    if (this.playing && this.syncClick) this.metronome?.setBpm(Math.round(this.effectiveBpm));
    this._emit();
    this._paint();
  }

  setMeasures(value) {
    this.measuresPerPage = Math.min(40, Math.max(1, Math.round(Number(value) || 12)));
    this._emit();
    this._paint();
  }

  setMeter(meter) {
    this.meter = meter;
    this.metronome?.setMeter(meter);
    this._emit();
    this._paint();
  }

  setAutoTurn(value) {
    this.autoTurn = Boolean(value);
  }

  setSyncClick(value) {
    this.syncClick = Boolean(value);
    if (!this.syncClick && this._clickOurs) {
      this.metronome?.stop();
      this._clickOurs = false;
    }
    if (this.syncClick && this.playing) {
      this.metronome?.setBpm(Math.round(this.effectiveBpm));
      this.metronome?.start();
      this._clickOurs = true;
    }
  }

  /* ------------------------------ Transport ------------------------------ */

  play() {
    if (this.playing || !this.viewer.isLoaded) return;
    if (this.elapsed >= this.totalSeconds) this.elapsed = 0;

    this.playing = true;
    this._lastNow = 0;

    if (this.syncClick) {
      this.metronome?.setBpm(Math.round(this.effectiveBpm));
      this.metronome?.setMeter(this.meter);
      this.metronome?.start();
      this._clickOurs = true;
    }

    this._raf = requestAnimationFrame(this._tick);
    this._emit();
    this._paint();
  }

  pause() {
    this.playing = false;
    cancelAnimationFrame(this._raf);
    this._raf = null;
    this._lastNow = 0;

    if (this._clickOurs) {
      this.metronome?.stop();
      this._clickOurs = false;
    }
    this._emit();
    this._paint();
  }

  toggle() {
    if (this.playing) this.pause();
    else this.play();
  }

  reset() {
    this.pause();
    this.elapsed = 0;
    this.viewer.goto(1);
    this._paint();
  }

  seekTo(fraction) {
    const total = this.totalSeconds;
    if (!total) return;
    this.elapsed = Math.min(total, Math.max(0, fraction * total));
    this._syncPage();
    this._paint();
  }

  _tick = (now) => {
    if (!this.playing) return;
    if (!this._lastNow) this._lastNow = now;
    const dt = Math.min(0.25, (now - this._lastNow) / 1000);
    this._lastNow = now;

    const pageIndex = Math.floor(this.elapsed / this.pageSeconds);
    const pageEnd = Math.min(this.totalSeconds, this.pageEndFor(pageIndex));
    const next = this.elapsed + dt * this.speed;

    // Without auto page turn the transport halts at the foot of each page.
    if (!this.autoTurn && next >= pageEnd && pageEnd < this.totalSeconds) {
      this.elapsed = pageEnd;
      this._syncPage();
      this._paint();
      this.pause();
      return;
    }

    this.elapsed = Math.min(this.totalSeconds, next);
    this._syncPage();
    this._paint();

    if (this.elapsed >= this.totalSeconds - 0.001) {
      this.pause();
      return;
    }
    this._raf = requestAnimationFrame(this._tick);
  };

  pageEndFor(index) {
    return (index + 1) * this.pageSeconds;
  }

  _syncPage() {
    if (!this.viewer.isLoaded) return;
    const index = Math.min(
      this.viewer.pageCount - 1,
      Math.max(0, Math.floor(this.elapsed / this.pageSeconds)),
    );
    const target = index + 1;
    if (target !== this.viewer.page && !this._pageLoadPending) {
      this._pageLoadPending = true;
      this.viewer.goto(target).finally(() => {
        this._pageLoadPending = false;
      });
    }
  }

  /* ------------------------------- Painting ------------------------------- */

  _paint() {
    const { playhead, phFill, phLine, progressFill, timeLabel, timeProgress, playBtn, playGlyph } = this.els;
    const total = this.totalSeconds;
    const pageSeconds = this.pageSeconds;
    const index = total ? Math.min(Math.floor(this.elapsed / pageSeconds), Math.max(0, this.viewer.pageCount - 1)) : 0;
    const pageFraction = total
      ? Math.min(1, (this.elapsed - index * pageSeconds) / pageSeconds)
      : 0;

    if (phFill) phFill.style.height = `${(pageFraction * 100).toFixed(3)}%`;
    if (phLine) phLine.style.top = `${(pageFraction * 100).toFixed(3)}%`;
    if (playhead) playhead.classList.toggle('is-visible', this.playing || this.elapsed > 0.01);

    const overall = total ? Math.min(100, (this.elapsed / total) * 100) : 0;
    if (progressFill) progressFill.style.width = `${overall.toFixed(3)}%`;
    if (timeLabel) timeLabel.textContent = `${fmtTime(this.elapsed)} / ${fmtTime(total)}`;
    if (timeProgress) timeProgress.setAttribute('aria-valuenow', String(Math.round(overall)));

    if (playBtn) {
      playBtn.classList.toggle('is-playing', this.playing);
      playBtn.setAttribute('aria-label', this.playing ? 'Pause' : 'Play');
    }
    if (playGlyph) playGlyph.textContent = this.playing ? '❚❚' : '▶';
  }

  _emit() {
    this.onStateChange({
      playing: this.playing,
      elapsed: this.elapsed,
      total: this.totalSeconds,
      bpm: this.bpm,
      speed: this.speed,
      effectiveBpm: this.effectiveBpm,
    });
  }

  renderPageMarks() {
    const host = this.els.pageMarks;
    if (!host) return;
    host.replaceChildren();
    const pages = this.viewer.pageCount;
    if (pages < 2) return;
    for (let i = 1; i < pages; i += 1) {
      const mark = document.createElement('i');
      mark.style.left = `${(i / pages) * 100}%`;
      host.append(mark);
    }
  }

  refresh() {
    this._emit();
    this._paint();
    this.renderPageMarks();
  }
}
