/* ScoreFlow application controller.
 *
 * Views: the library (search + setlists) and practice mode (score + tools +
 * transport). Everything is plain DOM; the modules underneath own their own
 * state, this file wires them together.
 */

import {
  $, $$, el, toast, openModal, initModal, promptText,
  splitWorkTitle, imslpWorkUrl, imslpFileUrl, highlight,
} from './ui.js';
import { searchWorks, loadWork, fetchScoreById } from './api.js';
import { PdfViewer } from './viewer.js';
import { Annotator } from './annotate.js';
import { Transport } from './playhead.js';
import { Metronome } from './metronome.js';
import { Tuner } from './tuner.js';
import * as store from './setlist.js';

/* ------------------------------- Constants ------------------------------- */

const DEMO = {
  path: 'demo/demo-score.pdf',
  key: 'demo:symphony-no-5',
  title: 'Symphony No. 5 in C minor, Op. 67 — I. Allegro con brio',
  composer: 'Ludwig van Beethoven · demo excerpt',
  source: { type: 'demo' },
};

const state = {
  view: 'library',
  current: { key: null, title: '', composer: '', source: null, pageCount: 0 },
  annotTool: 'pen',
  annotTabActive: false,
};

/* --------------------------------- DOM ---------------------------------- */

const dom = {
  library: $('#libraryView'),
  practice: $('#practiceView'),
  searchForm: $('#searchForm'),
  searchInput: $('#searchInput'),
  results: $('#results'),
  resultsMeta: $('#resultsMeta'),
  boardTitle: $('#boardTitle'),
  setlistList: $('#setlistList'),
  recentList: $('#recentList'),
  stage: $('#stage'),
  stageEmpty: $('#stageEmpty'),
  pageShell: $('#pageShell'),
  pdfCanvas: $('#pdfCanvas'),
  annotCanvas: $('#annotCanvas'),
  playhead: $('#playhead'),
  phFill: $('#playhead .ph-fill'),
  phLine: $('#playhead .ph-line'),
  pageLabel: $('#pageLabel'),
  zoomLabel: $('#zoomLabel'),
  prTitle: $('#prTitle'),
  prSub: $('#prSub'),
  filePicker: $('#filePicker'),
  toolsPanel: $('#toolsPanel'),
  prBody: $('.pr-body'),
  transport: $('.transport'),
};

/* -------------------------------- Engines -------------------------------- */

const metronome = new Metronome({ onBeat: handleBeat });

const viewer = new PdfViewer({
  shell: dom.pageShell,
  canvas: dom.pdfCanvas,
  stage: dom.stage,
  onPageChange: handlePageChange,
  onRender: handleRender,
});

const annotator = new Annotator({
  canvas: dom.annotCanvas,
  viewer,
  onChange: () => {},
});

const transport = new Transport({
  viewer,
  metronome,
  els: {
    playhead: dom.playhead,
    phFill: dom.phFill,
    phLine: dom.phLine,
    progressFill: $('#progressFill'),
    timeLabel: $('#timeLabel'),
    timeProgress: $('#tpProgress'),
    pageMarks: $('#pageMarks'),
    playBtn: $('#playBtn'),
    playGlyph: $('#playGlyph'),
  },
  onStateChange: handleTransportState,
});

const tuner = new Tuner({
  onUpdate: handleTunerUpdate,
  onStatus: handleTunerStatus,
});

/* ------------------------------- Helpers -------------------------------- */

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function isTypingTarget(target) {
  return target?.closest?.('input, textarea, select, [contenteditable="true"]');
}

/* ------------------------------- Views ---------------------------------- */

function enterPractice() {
  if (state.view === 'practice') return;
  state.view = 'practice';
  dom.practice.hidden = false;
  document.body.style.overflow = 'hidden';
  if (location.hash !== '#practice') history.pushState(null, '', '#practice');
  requestAnimationFrame(() => {
    if (viewer.isLoaded) {
      viewer.rerender();
      transport.refresh();
    }
  });
}

function leavePractice() {
  if (state.view === 'library') return;
  state.view = 'library';
  dom.practice.hidden = true;
  document.body.style.overflow = '';
  if (location.hash) history.pushState(null, '', location.pathname);
  transport.pause();
  tuner.stop();
  $('#tunerStart').textContent = 'Enable microphone';
}

/* ------------------------------- Search --------------------------------- */

function renderSearchSkeleton() {
  dom.results.replaceChildren(
    el('div', { class: 'skeleton' }),
    el('div', { class: 'skeleton' }),
    el('div', { class: 'skeleton' }),
  );
  dom.resultsMeta.textContent = 'Searching IMSLP…';
  dom.boardTitle.textContent = 'Search results';
}

async function runSearch(query) {
  const q = String(query || '').trim();
  if (q.length < 2) {
    toast('Type at least two characters to search.', 'error');
    return;
  }

  dom.searchInput.value = q;
  renderSearchSkeleton();

  try {
    const data = await searchWorks(q);
    renderSearchResults(data, q);
  } catch (error) {
    dom.results.replaceChildren(
      el('div', { class: 'error-block' },
        el('h3', {}, 'IMSLP could not be reached'),
        el('p', {}, 'Check your connection, or make sure the local server is running (`bun server.js`).'),
        el('p', { class: 'muted', style: 'margin-top:8px;font-size:.78rem' }, error.message)),
    );
    dom.resultsMeta.textContent = '';
  }
}

function renderSearchResults(data, query) {
  const results = data.results || [];
  dom.boardTitle.textContent = `“${query}”`;
  dom.resultsMeta.textContent = results.length
    ? `${data.total ?? results.length} work${results.length === 1 ? '' : 's'} on IMSLP`
    : '';

  if (!results.length) {
    dom.results.replaceChildren(
      el('div', { class: 'empty' },
        el('div', { class: 'empty-mark', 'aria-hidden': 'true' }, '𝄽'),
        el('h3', {}, 'Nothing found'),
        el('p', {}, 'Try the composer and work number, or a shorter search. IMSLP titles look like “Symphony No.5, Op.67 (Beethoven, Ludwig van)”.')),
    );
    return;
  }

  const cards = results.map((item, index) => {
    const { work, composer } = splitWorkTitle(item.title);
    const card = el('button', { type: 'button', class: 'result' },
      el('span', { class: 'result-index' }, String(index + 1).padStart(2, '0')),
      el('span', { class: 'result-body' },
        el('span', { class: 'result-title' }, work),
        el('span', { class: 'result-composer' }, composer || 'Composer unknown'),
        item.snippet
          ? el('span', { class: 'result-snippet', html: highlight(item.snippet.slice(0, 180), query) })
          : null),
      el('span', { class: 'result-action' }, 'Editions →'),
    );
    card.addEventListener('click', () => openWork(item.title));
    return card;
  });

  dom.results.replaceChildren(...cards);
}

/* ----------------------------- Work details ----------------------------- */

async function openWork(title) {
  const { work, composer } = splitWorkTitle(title);
  let selectedIndex = null;
  let workInfo = null;

  openModal({
    title: 'Loading editions…',
    body: el('div', { class: 'skeleton', style: 'height:120px' }),
  });

  try {
    workInfo = await loadWork(title);
  } catch (error) {
    openModal({
      title: 'Could not open that work',
      body: el('p', { class: 'muted' }, error.message),
      actions: [{ label: 'Close', onClick: (done) => done() }],
    });
    return;
  }

  const render = () => {
    const list = el('div', { class: 'edition-list' });
    if (!workInfo.editions.length) {
      list.append(el('p', { class: 'muted' }, 'No PDF editions are listed on this page — it may only hold audio or be a category page.'));
    }
    for (const edition of workInfo.editions) {
      const button = el('button', { type: 'button', class: `edition${edition.index === selectedIndex ? ' is-selected' : ''}` },
        el('span', { class: 'edition-radio' }),
        el('span', { class: 'edition-body' },
          el('span', { class: 'edition-title' }, edition.label || 'Score'),
          el('span', { class: 'edition-meta' }, [
            edition.pages ? `${edition.pages} pp` : null,
            edition.sizeMB ? `${edition.sizeMB} MB` : null,
            edition.fileName,
          ].filter(Boolean).join(' · '))),
      );
      button.addEventListener('click', () => {
        selectedIndex = edition.index;
        render();
      });
      list.append(button);
    }

    openModal({
      title: work,
      body: el('div', {},
        el('p', { class: 'muted', style: 'margin-bottom:12px;font-size:.85rem' }, composer || 'Composer unknown'),
        list,
        el('div', { class: 'modal-note' },
          'Scores live on IMSLP. If it asks for a browser check, download the PDF there and drop it into ScoreFlow.',
          el('br'),
          el('a', { href: imslpWorkUrl(title), target: '_blank', rel: 'noreferrer' }, 'Open this work on IMSLP ↗')),
      ),
      actions: [
        { label: 'Cancel', onClick: (done) => done() },
        {
          label: 'Load score',
          variant: 'primary',
          onClick: (done) => {
            done();
            if (selectedIndex) loadEdition(workInfo, selectedIndex);
            else toast('Choose an edition first.', 'error');
          },
        },
      ],
    });
  };

  render();
}

async function loadEdition(workInfo, index) {
  const edition = workInfo.editions.find((entry) => entry.index === index);
  toast('Fetching the score from IMSLP…', 'info', 2600);
  try {
    const bytes = await fetchScoreById(index);
    await openPdf(bytes, {
      key: `imslp:${index}`,
      title: workInfo.work,
      composer: workInfo.composer,
      source: { type: 'imslp', id: index, workTitle: workInfo.title, editionLabel: edition?.label },
    });
  } catch (error) {
    showBlockedDialog({
      title: workInfo.work,
      composer: workInfo.composer,
      imslpUrl: imslpFileUrl(index),
      message: error.message,
      workInfo,
      index,
    });
  }
}

function showBlockedDialog({ title, composer, imslpUrl, message, workInfo, index }) {
  const body = el('div', {},
    el('p', { style: 'margin-bottom:12px' },
      'IMSLP now serves its download pages behind a browser verification step, so the local proxy receives a challenge page instead of a PDF.'),
    el('ol', { style: 'margin:0 0 14px 18px;padding:0;font-size:.86rem;line-height:1.7;color:var(--text-muted)' },
      el('li', {}, 'Open the score on IMSLP (a new tab) and pass the check.'),
      el('li', {}, 'Download the PDF.'),
      el('li', {}, 'Drop it onto the practice view — ScoreFlow keeps the annotations and playhead.'),
    ),
    el('p', { class: 'muted', style: 'font-size:.78rem;margin-bottom:12px' }, message || ''),
    el('a', { href: imslpUrl, target: '_blank', rel: 'noreferrer' }, 'Open the PDF page on IMSLP ↗'),
  );

  openModal({
    title: `Open “${title}”`,
    body,
    actions: [
      {
        label: 'Demo score',
        onClick: (done) => {
          done();
          loadDemo();
        },
      },
      {
        label: 'Choose downloaded PDF',
        variant: 'primary',
        onClick: (done) => {
          done();
          pendingSource = {
            key: index ? `imslp:${index}` : null,
            title,
            composer: composer || '',
            source: workInfo ? { type: 'imslp', id: String(index), workTitle: workInfo.title } : null,
          };
          dom.filePicker.click();
        },
      },
    ],
  });
}

/* ------------------------------ PDF loading ------------------------------ */

let pendingSource = null;

async function openPdf(bytes, meta) {
  if (!window.pdfjsLib) {
    toast('PDF.js could not load — check the internet connection and reload.', 'error');
    return;
  }

  try {
    const { pageCount } = await viewer.load(bytes, { key: meta.key, title: meta.title });
    state.current = {
      key: meta.key,
      title: meta.title,
      composer: meta.composer || '',
      source: meta.source || null,
      pageCount,
    };
  } catch (error) {
    toast(`That PDF could not be opened: ${error.message}`, 'error');
    return;
  }

  annotator.setDoc(state.current.key);
  transport.reset();
  transport.refresh();
  updatePracticeHeader();
  dom.stageEmpty.hidden = true;
  updateZoomLabel();
  enterPractice();

  store.pushRecent({
    key: state.current.key,
    title: state.current.title,
    composer: state.current.composer,
    source: state.current.source,
    pageCount: state.current.pageCount,
  });
  renderRecent();

  toast(`Loaded ${state.current.pageCount} page${state.current.pageCount === 1 ? '' : 's'}`, 'good', 2200);
}

async function loadDemo() {
  try {
    const res = await fetch(DEMO.path);
    if (!res.ok) throw new Error(`demo PDF missing (${res.status})`);
    await openPdf(await res.arrayBuffer(), {
      key: DEMO.key,
      title: DEMO.title,
      composer: DEMO.composer,
      source: DEMO.source,
    });
  } catch (error) {
    toast(`Demo score unavailable: ${error.message}`, 'error');
  }
}

function handleFile(file) {
  if (!file) return;
  if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') {
    toast('That file is not a PDF.', 'error');
    return;
  }

  const meta = pendingSource || {
    key: `file:${file.name}:${file.size}`,
    title: file.name.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' '),
    composer: '',
    source: { type: 'file', name: file.name },
  };
  pendingSource = null;

  file
    .arrayBuffer()
    .then((bytes) => openPdf(bytes, meta))
    .catch((error) => toast(`Could not read the file: ${error.message}`, 'error'));
}

function updatePracticeHeader() {
  dom.prTitle.textContent = state.current.title || 'No score loaded';
  dom.prSub.textContent = state.current.composer
    || (state.current.pageCount ? `${state.current.pageCount} pages` : 'Load a PDF, or open something from the library');
}

/* ----------------------------- Page + zoom ------------------------------ */

function handlePageChange(page, pageCount) {
  dom.pageLabel.textContent = pageCount ? `${page} / ${pageCount}` : '– / –';
  $('#pagePrev').disabled = page <= 1;
  $('#pageNext').disabled = page >= pageCount;
  annotator.setPage(page);

  if (!transport.playing && transport.totalSeconds) {
    const pageStart = (page - 1) * transport.pageSeconds;
    if (Math.abs(transport.elapsed - pageStart) > 0.05) {
      transport.elapsed = Math.min(pageStart, transport.totalSeconds);
      transport.refresh();
    }
  }
}

function handleRender() {
  annotator.resize();
  transport.refresh();
  updateZoomLabel();
}

function updateZoomLabel() {
  dom.zoomLabel.textContent = Math.abs(viewer.zoom - 1) < 0.01
    ? 'Fit'
    : `${Math.round(viewer.zoom * 100)}%`;
}

/* ----------------------------- Transport UI ----------------------------- */

function handleTransportState({ playing, bpm, speed }) {
  $('#tpBpm').textContent = String(Math.round(bpm));
  $('#tpEffective').textContent = `× ${speed.toFixed(2)}`;
  $('#tpEffective').title = `${Math.round(bpm * speed)} BPM at this speed`;
  $('#playBtn').classList.toggle('is-playing', playing);
}

function setTempo(value, origin) {
  const v = clamp(Math.round(Number(value) || 96), 40, 240);

  transport.setBpm(v);
  if (!metronome.playing) metronome.setBpm(v);

  $('#tpBpmRange').value = String(v);
  $('#metroBpmRange').value = String(v);
  $('#metroBpmInput').value = String(v);
  $('#metroBpmText').textContent = String(v);
  if (origin !== 'range') $('#tpBpm').textContent = String(v);
}

/* ------------------------------- Metronome ------------------------------ */

function buildBeatRow() {
  const beats = metronome.beatsPerBar;
  $('#beatRow').replaceChildren(
    ...Array.from({ length: beats }, (_, index) => {
      const dot = el('span', { class: `beat-dot${index === 0 ? ' is-accent' : ''}` });
      return dot;
    }),
  );
}

function handleBeat({ beat, running }) {
  $$('.beat-dot', $('#beatRow')).forEach((dot, index) => {
    dot.classList.toggle('is-on', running && index === beat);
  });

  const button = $('#metroToggle');
  button.setAttribute('aria-pressed', String(metronome.playing));
  button.textContent = metronome.playing ? 'Stop' : 'Start';

  $('#topbarStatus').textContent = metronome.playing
    ? `♩ ${Math.round(metronome.bpm)} BPM · ${metronome.meter}`
    : '';
}

function toggleMetronome() {
  metronome.toggle();
  handleBeat({ beat: -1, running: metronome.playing ? 0 : -1 });
  if (metronome.playing) handleBeat({ beat: 0, running: true });
}

/* --------------------------------- Tuner -------------------------------- */

function handleTunerUpdate({ freq, note, octave, cents, level }) {
  $('#tunerLevel').style.width = `${clamp((level || 0) * 100, 0, 100)}%`;

  if (!freq) {
    $('#tunerNote').textContent = '–';
    $('#tunerOctave').textContent = '';
    $('#tunerHz').textContent = '0.0';
    $('#tunerCents').textContent = '0';
    $('#tunerNeedle').style.left = '50%';
    if (tuner.running) handleTunerStatus({ state: 'listening', message: 'Listening — play a steady note' });
    return;
  }

  $('#tunerNote').textContent = note;
  $('#tunerOctave').textContent = octave;
  $('#tunerHz').textContent = freq.toFixed(1);
  $('#tunerCents').textContent = `${cents > 0 ? '+' : ''}${Math.round(cents)}`;

  const needleCents = clamp(cents, -50, 50);
  $('#tunerNeedle').style.left = `${50 + (needleCents / 50) * 46}%`;

  if (Math.abs(cents) <= 5) {
    handleTunerStatus({ state: 'good', message: 'In tune' });
  } else {
    handleTunerStatus({
      state: 'off',
      message: cents < 0 ? 'Flat — tighten up' : 'Sharp — ease down',
    });
  }
}

function handleTunerStatus({ state, message }) {
  const node = $('#tunerStatus');
  node.textContent = message;
  node.classList.toggle('is-good', state === 'good');
  node.classList.toggle('is-off', state === 'off');
}

async function toggleTuner() {
  const button = $('#tunerStart');
  if (tuner.running) {
    await tuner.stop();
    button.textContent = 'Enable microphone';
    return;
  }
  button.disabled = true;
  try {
    await tuner.start();
    button.textContent = 'Stop microphone';
  } catch (error) {
    const message = error?.name === 'NotAllowedError'
      ? 'Microphone permission was denied.'
      : error?.message || 'Could not start the microphone.';
    toast(message, 'error');
    handleTunerStatus({ state: 'idle', message: 'Microphone unavailable' });
  } finally {
    button.disabled = false;
  }
}

/* ------------------------------ Annotations ----------------------------- */

function applyAnnotTool() {
  $$('[data-annot]').forEach((button) => {
    button.classList.toggle('is-active', button.dataset.annot === state.annotTool);
  });

  const active = Boolean(state.annotTool) && state.annotTabActive;
  dom.stage.classList.toggle('is-drawing', active);
  dom.stage.classList.toggle('is-erasing', active && state.annotTool === 'eraser');
  if (state.annotTool) annotator.setTool(state.annotTool);
}

/* ------------------------------ Setlists -------------------------------- */

function setlistItemFromCurrent() {
  return {
    key: state.current.key,
    title: state.current.title,
    composer: state.current.composer,
    pageCount: state.current.pageCount,
    source: state.current.source,
  };
}

function renderSetlists() {
  const lists = store.getSetlists();

  if (!lists.length) {
    dom.setlistList.replaceChildren(
      el('p', { class: 'rail-empty' }, 'No setlists yet. Use ☆ in practice mode or “Save to setlist” after choosing an edition.'),
    );
    return;
  }

  const nodes = lists.map((list) => {
    const wrap = el('div', { class: 'setlist' });
    const toggle = el('button', { type: 'button', class: 'setlist-toggle' },
      el('span', { class: 'chev' }, '▸'),
      el('span', { class: 'name' }, list.name),
      el('span', { class: 'count' }, String(list.items.length)),
    );
    toggle.addEventListener('click', () => wrap.classList.toggle('is-open'));

    const remove = el('button', { type: 'button', class: 'mini-x', title: 'Delete setlist', 'aria-label': `Delete ${list.name}` }, '×');
    remove.addEventListener('click', (event) => {
      event.stopPropagation();
      openModal({
        title: 'Delete setlist',
        body: el('p', { class: 'muted' },
          `Delete “${list.name}” and its ${list.items.length} saved score${list.items.length === 1 ? '' : 's'}? Annotations stay on this device.`),
        actions: [
          { label: 'Cancel', onClick: (done) => done() },
          {
            label: 'Delete setlist',
            variant: 'primary',
            onClick: (done) => {
              store.deleteSetlist(list.id);
              renderSetlists();
              done();
              toast('Setlist deleted');
            },
          },
        ],
      });
    });

    const head = el('div', { class: 'setlist-head' }, toggle, remove);

    const items = el('div', { class: 'setlist-items' });
    if (!list.items.length) {
      items.append(el('p', { class: 'rail-empty' }, 'Empty folder'));
    }
    for (const item of list.items) {
      const row = el('div', { class: 'mini-item', role: 'button', tabindex: '0' },
        el('span', { class: 'mini-title', title: `${item.title}${item.composer ? ` · ${item.composer}` : ''}` }, item.title),
        el('button', { type: 'button', class: 'mini-x', 'aria-label': `Remove ${item.title}` }, '×'),
      );
      row.addEventListener('click', (event) => {
        if (event.target.closest('.mini-x')) return;
        openSavedItem(item);
      });
      row.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') openSavedItem(item);
      });
      row.querySelector('.mini-x').addEventListener('click', () => {
        store.removeFromSetlist(list.id, item.key);
        renderSetlists();
        toast('Removed from setlist');
      });
      items.append(row);
    }

    wrap.append(head, items);
    return wrap;
  });

  dom.setlistList.replaceChildren(...nodes);
}

function renderRecent() {
  const recent = store.getRecent();
  if (!recent.length) {
    dom.recentList.replaceChildren(el('p', { class: 'rail-empty' }, 'Scores you open appear here.'));
    return;
  }

  dom.recentList.replaceChildren(
    ...recent.map((item) => {
      const row = el('button', { type: 'button', class: 'mini-item' },
        el('span', { class: 'mini-title', title: item.title }, item.title),
      );
      row.addEventListener('click', () => openSavedItem(item));
      return row;
    }),
  );
}

async function openSavedItem(item) {
  if (item.source?.type === 'demo') {
    loadDemo();
    return;
  }

  if (item.source?.type === 'imslp' && item.source.id) {
    toast('Fetching the score from IMSLP…', 'info', 2400);
    try {
      const bytes = await fetchScoreById(item.source.id);
      await openPdf(bytes, {
        key: item.key,
        title: item.title,
        composer: item.composer,
        source: item.source,
      });
    } catch (error) {
      showBlockedDialog({
        title: item.title,
        composer: item.composer,
        imslpUrl: imslpFileUrl(item.source.id),
        message: error.message,
        workInfo: { title: item.source.workTitle || item.title },
        index: item.source.id,
      });
    }
    return;
  }

  if (item.source?.type === 'file') {
    pendingSource = {
      key: item.key,
      title: item.title,
      composer: item.composer,
      source: item.source,
    };
    dom.filePicker.click();
    return;
  }

  toast('That item has no downloadable source. Open it from your device.', 'error');
}

function saveCurrentToSetlist() {
  if (!state.current.key) {
    toast('Load a score first.', 'error');
    return;
  }

  const item = setlistItemFromCurrent();
  const lists = store.getSetlists();

  if (!lists.length) {
    promptText({ title: 'New setlist', label: 'Setlist name', placeholder: 'Concert Repertoire 2026' })
      .then((name) => {
        if (!name) return;
        const list = store.createSetlist(name);
        store.addToSetlist(list.id, item);
        renderSetlists();
        toast(`Saved to “${name}”`, 'good');
      });
    return;
  }

  const rows = lists.map((list) => {
    const saved = () => store.setlistsContaining(item.key).some((entry) => entry.id === list.id);
    const row = el('button', { type: 'button', class: `edition${saved() ? ' is-selected' : ''}` },
      el('span', { class: 'edition-radio' }),
      el('span', { class: 'edition-body' },
        el('span', { class: 'edition-title' }, list.name),
        el('span', { class: 'edition-meta' }, `${list.items.length} item${list.items.length === 1 ? '' : 's'}`)),
    );
    row.addEventListener('click', () => {
      if (saved()) {
        store.removeFromSetlist(list.id, item.key);
        row.classList.remove('is-selected');
      } else {
        store.addToSetlist(list.id, item);
        row.classList.add('is-selected');
      }
      renderSetlists();
    });
    return row;
  });

  openModal({
    title: 'Save to setlist',
    body: el('div', {}, el('div', { class: 'edition-list' }, ...rows)),
    actions: [
      {
        label: 'New setlist',
        onClick: (done) => {
          done();
          promptText({ title: 'New setlist', label: 'Setlist name', placeholder: 'Concert Repertoire 2026' })
            .then((name) => {
              if (!name) return;
              const list = store.createSetlist(name);
              store.addToSetlist(list.id, item);
              renderSetlists();
              toast(`Saved to “${name}”`, 'good');
            });
        },
      },
      { label: 'Done', variant: 'primary', onClick: (done) => done() },
    ],
  });
}

/* ------------------------------- Wiring -------------------------------- */

function wireSearch() {
  dom.searchForm.addEventListener('submit', (event) => {
    event.preventDefault();
    runSearch(dom.searchInput.value);
  });

  $('#searchChips').addEventListener('click', (event) => {
    const button = event.target.closest('[data-q]');
    if (!button) return;
    runSearch(button.dataset.q);
    dom.searchInput.focus();
  });

  $('#demoScoreBtn').addEventListener('click', loadDemo);
}

function wirePracticeChrome() {
  $('#topPracticeBtn').addEventListener('click', enterPractice);
  $('#backBtn').addEventListener('click', leavePractice);

  $('#pagePrev').addEventListener('click', () => viewer.prev());
  $('#pageNext').addEventListener('click', () => viewer.next());
  $('#zoomIn').addEventListener('click', () => viewer.zoomBy(1.15));
  $('#zoomOut').addEventListener('click', () => viewer.zoomBy(1 / 1.15));
  $('#fitBtn').addEventListener('click', () => viewer.fit());

  $('#loadBtn').addEventListener('click', () => {
    pendingSource = null;
    dom.filePicker.click();
  });
  $('#dropPick').addEventListener('click', () => {
    pendingSource = null;
    dom.filePicker.click();
  });
  $('#dropDemo').addEventListener('click', loadDemo);

  dom.filePicker.addEventListener('change', (event) => {
    handleFile(event.target.files?.[0]);
    event.target.value = '';
  });

  $('#fullscreenBtn').addEventListener('click', async () => {
    if (document.fullscreenElement) await document.exitFullscreen().catch(() => {});
    else await dom.practice.requestFullscreen?.().catch(() => toast('Fullscreen was blocked by the browser.', 'error'));
  });

  $('#toolsToggle').addEventListener('click', () => {
    dom.prBody.classList.toggle('is-tools-open');
  });

  $('#saveBtn').addEventListener('click', saveCurrentToSetlist);
  $('#newSetlistBtn').addEventListener('click', () => {
    promptText({ title: 'New setlist', label: 'Setlist name', placeholder: 'Concert Repertoire 2026' })
      .then((name) => {
        if (!name) return;
        store.createSetlist(name);
        renderSetlists();
        toast(`Created “${name}”`, 'good');
      });
  });

  const stage = dom.stage;
  ['dragenter', 'dragover'].forEach((type) => {
    stage.addEventListener(type, (event) => {
      event.preventDefault();
      stage.classList.add('is-dragover');
    });
  });
  ['dragleave', 'dragend'].forEach((type) => {
    stage.addEventListener(type, () => stage.classList.remove('is-dragover'));
  });
  stage.addEventListener('drop', (event) => {
    event.preventDefault();
    stage.classList.remove('is-dragover');
    handleFile(event.dataTransfer?.files?.[0]);
  });
}

function wireTransport() {
  $('#playBtn').addEventListener('click', () => {
    if (!viewer.isLoaded) {
      toast('Load a score to follow along.', 'error');
      return;
    }
    transport.toggle();
  });
  $('#resetBtn').addEventListener('click', () => {
    transport.reset();
    transport.refresh();
  });

  $('#tpProgress').addEventListener('click', (event) => {
    const rect = event.currentTarget.getBoundingClientRect();
    transport.seekTo(clamp((event.clientX - rect.left) / rect.width, 0, 1));
    transport.refresh();
  });

  $('#tpBpmRange').addEventListener('input', (event) => setTempo(event.target.value, 'range'));
  $('#speedRange').addEventListener('input', (event) => {
    const speed = Number(event.target.value) / 100;
    transport.setSpeed(speed);
    $('#speedText').textContent = `${speed.toFixed(2)}×`;
    transport.refresh();
  });

  $('#measuresInput').addEventListener('input', (event) => {
    transport.setMeasures(event.target.value);
    transport.refresh();
  });

  $('#tpMeter').addEventListener('change', (event) => {
    transport.setMeter(event.target.value);
    $('#metroMeter').value = event.target.value;
    buildBeatRow();
    transport.refresh();
  });

  $('#syncClick').addEventListener('change', (event) => transport.setSyncClick(event.target.checked));
  $('#autoTurn').addEventListener('change', (event) => transport.setAutoTurn(event.target.checked));
}

function wireMetronome() {
  $('#metroToggle').addEventListener('click', toggleMetronome);

  $('#metroBpmRange').addEventListener('input', (event) => setTempo(event.target.value, 'metro'));
  $('#metroBpmInput').addEventListener('change', (event) => setTempo(event.target.value, 'metro'));

  $('#metroMeter').addEventListener('change', (event) => {
    metronome.setMeter(event.target.value);
    transport.setMeter(event.target.value);
    $('#tpMeter').value = event.target.value;
    buildBeatRow();
    transport.refresh();
  });

  $('#metroVolume').addEventListener('input', (event) => {
    metronome.setVolume(Number(event.target.value) / 100);
    $('#metroVolumeText').textContent = `${event.target.value}%`;
  });

  let taps = [];
  $('#metroTap').addEventListener('click', () => {
    const now = performance.now();
    if (taps.length && now - taps[taps.length - 1] > 2200) taps = [];
    taps.push(now);
    if (taps.length > 6) taps.shift();
    if (taps.length < 2) {
      toast('Tap again to set the tempo');
      return;
    }
    const intervals = taps.slice(1).map((time, index) => time - taps[index]);
    const average = intervals.reduce((sum, value) => sum + value, 0) / intervals.length;
    setTempo(clamp(Math.round(60000 / average), 40, 240), 'tap');
  });
}

function wireTuner() {
  $('#tunerStart').addEventListener('click', toggleTuner);
  $('#tunerClear').addEventListener('click', () => handleTunerUpdate({ freq: 0, note: null, cents: 0, level: 0 }));

  $('#tunerRef').addEventListener('input', (event) => {
    tuner.setReference(Number(event.target.value));
    $('#tunerRefText').textContent = event.target.value;
  });
}

function wireTools() {
  $$('.tool-tabs [data-tool]').forEach((tab) => {
    tab.addEventListener('click', () => {
      $$('.tool-tabs [data-tool]').forEach((node) => node.classList.toggle('is-active', node === tab));
      $$('[data-panel]').forEach((panel) => {
        panel.classList.toggle('is-active', panel.dataset.panel === tab.dataset.tool);
      });
      state.annotTabActive = tab.dataset.tool === 'annotate';
      applyAnnotTool();
    });
  });

  $$('[data-annot]').forEach((button) => {
    button.addEventListener('click', () => {
      const tool = button.dataset.annot;
      state.annotTool = state.annotTool === tool ? null : tool;
      applyAnnotTool();
    });
  });

  $$('.swatch').forEach((swatch) => {
    swatch.addEventListener('click', () => {
      $$('.swatch').forEach((node) => node.classList.toggle('is-active', node === swatch));
      annotator.setColor(swatch.dataset.color);
    });
  });

  $('#annotWidth').addEventListener('input', (event) => {
    annotator.setWidth(Number(event.target.value));
    $('#annotWidthText').textContent = `${event.target.value} px`;
  });

  $('#annotClearPage').addEventListener('click', () => {
    annotator.clearPage();
    toast('Page cleared');
  });

  $('#annotClearAll').addEventListener('click', () => {
    annotator.clearDoc();
    toast('Annotations cleared for this score');
  });
}

function wireKeyboard() {
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      dom.prBody.classList.remove('is-tools-open');
      return;
    }
    if (state.view !== 'practice' || isTypingTarget(event.target)) return;

    switch (event.key) {
      case ' ':
        event.preventDefault();
        if (viewer.isLoaded) transport.toggle();
        break;
      case 'ArrowRight':
      case 'PageDown':
        event.preventDefault();
        viewer.next();
        break;
      case 'ArrowLeft':
      case 'PageUp':
        event.preventDefault();
        viewer.prev();
        break;
      case 'r':
      case 'R':
        transport.reset();
        transport.refresh();
        break;
      case 'm':
      case 'M':
        toggleMetronome();
        break;
      case '+':
      case '=':
        viewer.zoomBy(1.15);
        break;
      case '-':
      case '_':
        viewer.zoomBy(1 / 1.15);
        break;
      case 'f':
      case 'F':
        if (document.fullscreenElement) document.exitFullscreen();
        else dom.practice.requestFullscreen?.();
        break;
      default:
        break;
    }
  });
}

/* --------------------------------- Init --------------------------------- */

function init() {
  initModal();
  wireSearch();
  wirePracticeChrome();
  wireTransport();
  wireMetronome();
  wireTuner();
  wireTools();
  wireKeyboard();

  buildBeatRow();
  setTempo(96);
  metronome.setVolume(0.7);
  handleTunerUpdate({ freq: 0, note: null, cents: 0, level: 0 });
  applyAnnotTool();
  renderSetlists();
  renderRecent();

  transport.refresh();
  dom.stageEmpty.hidden = false;

  if (location.hash === '#practice') {
    state.view = 'library';
    enterPractice();
  }

  window.addEventListener('popstate', () => {
    if (location.hash === '#practice') enterPractice();
    else leavePractice();
  });

  let resizeTimer = null;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (viewer.isLoaded && state.view === 'practice') viewer.rerender();
    }, 160);
  });
}

init();
