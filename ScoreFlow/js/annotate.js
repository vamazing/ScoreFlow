/* Ink layer over the score.
 *
 * Strokes are stored in normalised page coordinates (0–1) so they survive
 * zooming, resizing and window changes. Everything is persisted in
 * localStorage per score key + page number.
 */

const STORAGE_KEY = 'scoreflow.annotations';
const ERASER_RADIUS = 14; // css px

function readStore() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
  } catch {
    return {};
  }
}

function writeStore(data) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch {
    /* storage full or blocked — annotations stay in memory for this session */
  }
}

export class Annotator {
  constructor({ canvas, viewer, onChange }) {
    this.canvas = canvas;
    this.viewer = viewer;
    this.ctx = canvas.getContext('2d');
    this.onChange = onChange || (() => {});

    this.docKey = null;
    this.page = 1;
    this.tool = 'pen';
    this.color = '#2976a6';
    this.width = 3;
    this.strokes = [];
    this._current = null;
    this._pointers = new Set();

    this.canvas.addEventListener('pointerdown', (event) => this._onDown(event));
    this.canvas.addEventListener('pointermove', (event) => this._onMove(event));
    this.canvas.addEventListener('pointerup', (event) => this._onUp(event));
    this.canvas.addEventListener('pointercancel', (event) => this._onUp(event));
  }

  _storageKey() {
    return `${this.docKey || 'score'}|${this.page}`;
  }

  setDoc(key) {
    this.docKey = key || 'score';
    this.page = 1;
    this._loadPage();
  }

  setPage(page) {
    this.page = page;
    this._loadPage();
  }

  _loadPage() {
    const store = readStore();
    this.strokes = store[this._storageKey()] || [];
    this.resize();
  }

  _persist() {
    const store = readStore();
    if (this.strokes.length) store[this._storageKey()] = this.strokes;
    else delete store[this._storageKey()];
    writeStore(store);
    this.onChange(this.strokes.length);
  }

  setTool(tool) {
    this.tool = tool;
  }

  setColor(color) {
    this.color = color;
  }

  setWidth(px) {
    this.width = Number(px) || 3;
  }

  /** Match the canvas backing store to the rendered page size. */
  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = this.viewer.cssWidth || 0;
    const height = this.viewer.cssHeight || 0;
    if (!width || !height) return;

    this.canvas.width = Math.floor(width * dpr);
    this.canvas.height = Math.floor(height * dpr);
    this.canvas.style.width = `${width}px`;
    this.canvas.style.height = `${height}px`;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.redraw();
  }

  redraw() {
    const { ctx } = this;
    const width = this.viewer.cssWidth;
    const height = this.viewer.cssHeight;
    if (!width || !height) return;

    ctx.clearRect(0, 0, width, height);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    for (const stroke of this.strokes) this._paint(stroke);
    if (this._current) this._paint(this._current);
  }

  _paint(stroke) {
    const { ctx } = this;
    const width = this.viewer.cssWidth;
    const height = this.viewer.cssHeight;
    if (!stroke.points.length) return;

    ctx.save();
    ctx.beginPath();
    if (stroke.tool === 'highlighter') {
      ctx.globalAlpha = 0.32;
      ctx.globalCompositeOperation = 'multiply';
      ctx.lineCap = 'butt';
    } else {
      ctx.globalAlpha = 1;
    }
    ctx.strokeStyle = stroke.color;
    ctx.lineWidth = Math.max(0.6, stroke.width * width);

    const pts = stroke.points;
    ctx.moveTo(pts[0][0] * width, pts[0][1] * height);
    if (pts.length === 1) {
      ctx.lineTo(pts[0][0] * width + 0.1, pts[0][1] * height);
    } else {
      for (let i = 1; i < pts.length - 1; i += 1) {
        const [x1, y1] = pts[i];
        const [x2, y2] = pts[i + 1];
        const mx = ((x1 + x2) / 2) * width;
        const my = ((y1 + y2) / 2) * height;
        ctx.quadraticCurveTo(x1 * width, y1 * height, mx, my);
      }
      const last = pts[pts.length - 1];
      ctx.lineTo(last[0] * width, last[1] * height);
    }
    ctx.stroke();
    ctx.restore();
  }

  _point(event) {
    const rect = this.canvas.getBoundingClientRect();
    return [
      Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)),
      Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height)),
    ];
  }

  _onDown(event) {
    if (!this.viewer.isLoaded) return;
    event.preventDefault();
    try {
      this.canvas.setPointerCapture?.(event.pointerId);
    } catch {
      /* pointer already released or synthetic */
    }

    if (this.tool === 'eraser') {
      this._eraseAt(event);
      return;
    }

    const isHighlighter = this.tool === 'highlighter';
    this._current = {
      tool: this.tool,
      color: this.color,
      width: (isHighlighter ? this.width * 4.2 : this.width) / (this.viewer.cssWidth || 1),
      points: [this._point(event)],
    };
    this.redraw();
  }

  _onMove(event) {
    if (this._current) {
      event.preventDefault();
      const point = this._point(event);
      const points = this._current.points;
      const [px, py] = points[points.length - 1];
      // Thin out points that are within a pixel of each other.
      if (Math.hypot(point[0] - px, point[1] - py) * this.viewer.cssWidth < 1.2) return;
      points.push(point);
      this.redraw();
    } else if (this.tool === 'eraser' && event.buttons === 1) {
      this._eraseAt(event);
    }
  }

  _onUp(event) {
    if (!this._current) return;
    try {
      this.canvas.releasePointerCapture?.(event.pointerId);
    } catch {
      /* pointer already released or synthetic */
    }
    if (this._current.points.length) {
      this.strokes.push(this._current);
      this._persist();
    }
    this._current = null;
    this.redraw();
  }

  _eraseAt(event) {
    if (!this.strokes.length) return;
    const rect = this.canvas.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;

    const kept = this.strokes.filter((stroke) => {
      return !stroke.points.some(([nx, ny]) => {
        const dx = nx * rect.width - x;
        const dy = ny * rect.height - y;
        return Math.hypot(dx, dy) < ERASER_RADIUS;
      });
    });

    if (kept.length !== this.strokes.length) {
      this.strokes = kept;
      this.redraw();
      this._persist();
    }
  }

  clearPage() {
    this.strokes = [];
    this.redraw();
    this._persist();
  }

  clearDoc() {
    const store = readStore();
    const prefix = `${this.docKey || 'score'}|`;
    for (const key of Object.keys(store)) {
      if (key.startsWith(prefix)) delete store[key];
    }
    writeStore(store);
    this.strokes = [];
    this.redraw();
    this.onChange(0);
  }

  get count() {
    return this.strokes.length;
  }
}
