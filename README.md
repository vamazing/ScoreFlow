# ScoreFlow

A practice companion for orchestra musicians: search the Petrucci Music Library
(IMSLP), read the score in the browser, and rehearse with a metronome, a tuner
and a blue playhead that travels down the page at your tempo.

Vanilla ES modules, no build step, one small Bun server that hosts the app and
bridges IMSLP.

---

## Run it

```bash
# Bun is what Freebuff ships; any Bun ≥ 1.1 works
bun server.js

# or
npm start
```

Open <http://127.0.0.1:4173>.

You *can* open `index.html` straight from disk, but then the IMSLP search API is
unavailable (CORS), so use the server. `bun --hot server.js` restarts on edits.

Optional: regenerate the bundled demo score (plain vector PDF, no dependencies):

```bash
node tools/make-demo-score.mjs   # writes demo/demo-score.pdf
```

---

## What is in the box

| Area | Implementation |
| --- | --- |
| Search | IMSLP MediaWiki API (`action=query&list=search`), proxied by `server.js` |
| Editions | Work pages are parsed server-side into `{ label, pages, size, index }` |
| Reader | PDF.js 3.11 (CDN) rendering one page at a time into a canvas |
| Playhead | Time model derived from meter + BPM + measures per page |
| Metronome | Web Audio API, look-ahead scheduling, accent grouping |
| Tuner | `getUserMedia` + normalised autocorrelation (60–1600 Hz) |
| Annotations | Pointer events on an overlay canvas, saved per score and page |
| Setlists | `localStorage` folders plus a recently-played list |

### Files

```
index.html              both views: library and practice theatre
css/styles.css          design system (charcoal #35373b, accent #2976a6)
js/app.js               controller: search, view switching, wiring
js/api.js               client for the local IMSLP endpoints
js/viewer.js            PDF.js page renderer, zoom, page navigation
js/playhead.js          transport timing model + overlay painting
js/annotate.js          pen / highlighter / eraser ink layer
js/metronome.js         Web Audio click engine
js/tuner.js             pitch detection + note maths
js/setlist.js           setlist and recent-score storage
js/ui.js                DOM helpers, toasts, modal, formatting
server.js               static hosting + IMSLP bridge
tools/make-demo-score.mjs  generator for the demo PDF
```

---

## IMSLP, CORS and PDF fetching

Three separate constraints are handled:

**1. The API has no CORS headers.** `server.js` calls
`https://imslp.org/api.php` and returns JSON to the browser. Endpoints:

| Endpoint | Purpose |
| --- | --- |
| `GET /api/search?q=&limit=` | MediaWiki search limited to main-namespace works |
| `GET /api/work?title=` | Parses a work page into PDF editions |
| `GET /api/score?id=` | Streams a PDF (or explains why it cannot) |
| `GET /api/score?url=` | Proxies a direct https PDF on an IMSLP domain |

**2. IMSLP's download pages require a browser check.** Since 2025 the
`/wiki/Special:ImagefromIndex/…` route redirects through a script page and, for
suspicious clients, an MTCaptcha gate that sets a `BOT_DETECT_CLEARED` cookie.
A server-side proxy cannot pass that without solving a captcha, and ScoreFlow
does not try to. So:

- if the proxy does receive a PDF (IMSLP sometimes serves it to a normal
  fetch), it streams straight into the reader;
- otherwise `/api/score` answers `502` with `{ code: "blocked", imslpUrl }` and
  the UI explains the three-step fallback: open on IMSLP → download → drop the
  PDF into ScoreFlow.

The same path covers scores you already own, scans from your orchestra's
library, or anything saved from another source.

**3. Canvas rendering needs bytes, not a URL.** PDF.js is given an
`ArrayBuffer`, so uploading a file, a proxy response and the demo PDF all behave
identically. That is also why there is no iframe viewer and no CSRF/cookie
dependency on imslp.org.

### Using a different proxy

If you host ScoreFlow behind your own CORS proxy (Cloudflare Worker, nginx,
cors-anywhere), point the two calls in `js/api.js` at it. The server's parser
only needs the HTML of an IMSLP work page, so any proxy that returns that HTML
works. Keep the domain allow-list in `proxyScore()` — an open proxy is a
liability.

---

## Web Audio details

### Metronome

`setInterval` jitters badly under canvas work, so the click is scheduled
~120 ms ahead on the `AudioContext` clock by a 25 ms timer. Each click is a
short sine burst (`1660 Hz` accent, `1180 Hz` secondary, `920 Hz` beat) with an
exponential envelope. Meters are accented on beat 1; compound meters (6/8, 9/8,
12/8) also accent every third eighth. The visual dot is fired by a `setTimeout`
aligned to the audio clock, not to the UI thread.

Browsers block audio until a gesture — the first click on **Start** (or Play)
unlocks the context.

### Tuner

- `getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } })`
- `AnalyserNode` with `fftSize = 2048`, read via `getFloatTimeDomainData`
- Normalised autocorrelation restricted to 60–1600 Hz, peak refined by parabolic
  interpolation, median-of-5 smoothing, RMS noise gate
- Note maths relative to an adjustable A4 reference (415–446 Hz), cents =
  `1200 · log₂(f / f_note)`

Microphone access requires a secure context: `http://localhost` and
`http://127.0.0.1` count, a plain-HTTP LAN address does not.

### Playhead model

```
quarter notes per bar = numerator × 4 / denominator
seconds per bar       = quarter notes per bar × 60 / BPM
seconds per page      = seconds per bar × measures per page
```

Elapsed time accumulates as `dt × speed`, so 0.5× doubles the time the playhead
takes. When "Click with playhead" is on, the metronome runs at
`BPM × speed`. "Auto page turn" off stops the playhead at the foot of each
page — useful when you want to work one page at a time.

`Measures / page` is the one setting you must align with your edition: count the
measures on a page (or take an average) and the playhead speed will match the
music. The progress bar divides itself into one segment per page.

---

## Interaction

- **Library**: search, chips for common works, click a result to see its
  editions, then *Load score*. ☆ saves the current score to a setlist.
- **Practice mode**: page arrows, zoom, Fit, fullscreen, mobile tools drawer.
- **Annotate**: choose Pen / Highlighter / Eraser; click the active tool again
  to go back to scrolling. Marks are stored per score key and page number.
- **Keyboard**: `Space` play/pause · `←`/`→` page · `R` reset · `M` metronome ·
  `+`/`-` zoom · `F` fullscreen · `Esc` closes modals and the tablet drawer.

Local data lives under `scoreflow.setlists`, `scoreflow.recent` and
`scoreflow.annotations`. Clearing site data removes it.

---

## Known limits

- IMSLP's captcha means the "click a result and the PDF appears" path works only
  when IMSLP serves the file; otherwise the download-and-drop flow is the
  supported route.
- IMSLP's parser depends on its current HTML (`<div id="IMSLP…">` file blocks).
  If IMSLP redesigns the page, update `parseWorkPage()` in `server.js`.
- Fit-to-page assumes a single page per screen; two-page spreads are not
  implemented.
- Annotations are vector strokes in `localStorage` (~5 MB budget), not embedded
  into the PDF.
