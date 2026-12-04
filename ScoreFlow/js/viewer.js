/* PDF rendering into a canvas, one page at a time.
 *
 * A single page keeps the playhead and annotation overlays simple: both are
 * absolutely positioned over the page shell, so their coordinates map 1:1 to
 * the rendered sheet music.
 */

const pdfjs = window.pdfjsLib;

if (pdfjs) {
  pdfjs.GlobalWorkerOptions.workerSrc =
    'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
}

const STAGE_PADDING = 28;

export class PdfViewer {
  constructor({ shell, canvas, stage, onPageChange, onRender }) {
    this.shell = shell;
    this.canvas = canvas;
    this.stage = stage;
    this.ctx = canvas.getContext('2d');
    this.onPageChange = onPageChange || (() => {});
    this.onRender = onRender || (() => {});

    this.doc = null;
    this.pageCount = 0;
    this.page = 1;
    this.zoom = 1;
    this.key = null;
    this.title = '';
    this.cssWidth = 0;
    this.cssHeight = 0;
    this._renderTask = null;
    this._token = 0;
  }

  get isLoaded() {
    return Boolean(this.doc);
  }

  async load(bytes, { key, title } = {}) {
    if (!pdfjs) {
      throw new Error('PDF.js failed to load — check your internet connection and reload.');
    }
    this.destroy();
    this.key = key || 'score';
    this.title = title || '';

    // PDF.js may detach the buffer, so hand it a copy.
    const data = bytes instanceof ArrayBuffer ? new Uint8Array(bytes.slice(0)) : bytes;
    const doc = await pdfjs.getDocument({ data, isEvalSupported: false }).promise;

    this.doc = doc;
    this.pageCount = doc.numPages;
    this.page = 1;
    this.zoom = 1;
    this.shell.classList.add('is-ready');
    await this.render();
    this.onPageChange(this.page, this.pageCount);
    return { pageCount: this.pageCount };
  }

  destroy() {
    this._renderTask?.cancel?.();
    this._renderTask = null;
    this.doc?.destroy?.();
    this.doc = null;
    this.pageCount = 0;
    this.page = 1;
    this.shell.classList.remove('is-ready');
  }

  _fitScale(baseViewport) {
    const availWidth = Math.max(240, this.stage.clientWidth - STAGE_PADDING * 2);
    const availHeight = Math.max(240, this.stage.clientHeight - STAGE_PADDING * 2);
    return Math.min(availWidth / baseViewport.width, availHeight / baseViewport.height);
  }

  async render() {
    if (!this.doc) return;
    const token = (this._token += 1);

    this._renderTask?.cancel?.();
    this._renderTask = null;

    const page = await this.doc.getPage(this.page);
    if (token !== this._token) return;

    const unit = page.getViewport({ scale: 1 });
    const scale = Math.max(0.1, this._fitScale(unit) * this.zoom);
    const viewport = page.getViewport({ scale });

    // Keep backing-store pixels reasonable on very large zoom levels.
    const dpr = Math.min(window.devicePixelRatio || 1, 2, 4200 / viewport.width);

    this.canvas.width = Math.floor(viewport.width * dpr);
    this.canvas.height = Math.floor(viewport.height * dpr);
    this.canvas.style.width = `${viewport.width}px`;
    this.canvas.style.height = `${viewport.height}px`;
    this.shell.style.width = `${viewport.width}px`;
    this.shell.style.height = `${viewport.height}px`;

    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.ctx.clearRect(0, 0, viewport.width, viewport.height);

    const task = page.render({ canvasContext: this.ctx, viewport });
    this._renderTask = task;

    try {
      await task.promise;
    } catch (error) {
      if (error?.name !== 'RenderingCancelledException') throw error;
      return;
    }
    if (token !== this._token) return;

    this.cssWidth = viewport.width;
    this.cssHeight = viewport.height;
    this.onRender({ page: this.page, width: viewport.width, height: viewport.height });
  }

  async goto(pageNumber) {
    if (!this.doc) return;
    const target = Math.min(this.pageCount, Math.max(1, Math.round(pageNumber)));
    if (target === this.page) return;
    this.page = target;
    await this.render();
    this.onPageChange(this.page, this.pageCount);
  }

  next() {
    return this.goto(this.page + 1);
  }

  prev() {
    return this.goto(this.page - 1);
  }

  zoomBy(factor) {
    this.zoom = Math.min(4, Math.max(0.5, this.zoom * factor));
    return this.render();
  }

  zoomTo(value) {
    this.zoom = Math.min(4, Math.max(0.5, value));
    return this.render();
  }

  fit() {
    this.zoom = 1;
    return this.render();
  }

  rerender() {
    return this.render();
  }
}
