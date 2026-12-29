# Performance baseline

How fast Devot is, measured before anything is optimised. Two scripts, both run locally (before a release, or before and after a performance change); neither is a CI job, and CI keeps only the budgets the UI tests already enforce (`tests/ui/render-cost.spec.ts`).

- `pnpm bench` measures the renderer in Playwright's WebKit and writes `results.json`.
- `pnpm bench:app` measures a built Devot.app (launch time and memory) and writes `app-results.json`. It needs a Mac with Accessibility permission for the terminal.
- `pnpm bench:large` measures large-note storage, search, sync encoding and local relay paths; see [the method, results and bottleneck investigation](large-notes.md). It imports `tests/support/*` and `tests/relay/client.ts`, so a refactor of those helpers must keep it running.

## Method

### `pnpm bench`

It builds the UI the way the UI tests do (a production build with the in-memory note storage and Tauri's IPC mocked, `vite.ui-test.config.ts`), serves it under the production CSP (`scripts/serve-csp.ts`) and drives it in WebKit with the UI tests' mock (`tests/ui/fixtures.ts`). Timings are taken inside the page (`scripts/bench/page.ts`): from the event to the frame after the change is painted.

Fixtures are generated when it runs (`scripts/bench/fixtures.ts`) and never committed:

- Two sample notes, about 20 KB and 100 KB: headings, paragraphs with inline marks, nested, numbered and task lists, quotes, alerts, tables, code in ten languages, inline and block math, images, and 3 (20 KB) or 8 (100 KB) Mermaid diagrams.
- Libraries of 1,000 and 10,000 notes with one line of text each, in 12 or 50 notebooks: half the notes in one big notebook, a tenth unfiled, the rest spread over the others.

| Measurement     | What is timed                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Runs     |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| Ready           | page load until the window sets `data-ready` (1,000 and 10,000 notes; HTTP cache warm after the first load)                                                                                                                                                                                                                                                                                                                                                                                                | 9        |
| Open a note     | click on a row until the editor shows the note, until the preview shows its last line, and until every Mermaid diagram within a screen of the view is drawn (the others wait until scrolled near, before #224 every diagram); Split view, from a small note, 2 s after load. The first open after load is reported apart (`first`), the rest as medians; warm opens reuse the worker's rendered pieces, so a note never rendered before is opened once at the end (`unseen`) as the fair match for `first` | 15       |
| Typing          | key down until the editor is painted, and until the preview's first heading shows the typed text; 30 keys at the start of the note, Split view                                                                                                                                                                                                                                                                                                                                                             | 30 keys  |
| Notebook switch | click on a sidebar item until the list shows its notes (count and first row), into All Notes, into the big notebook and into a small one                                                                                                                                                                                                                                                                                                                                                                   | 8 cycles |
| List scroll     | frame time while the list scrolls 48 px a frame, 1,200 frames; share of frames over 20 ms                                                                                                                                                                                                                                                                                                                                                                                                                  | 5 passes |
| Bundle          | the app's production build: files reached from the main page and the core worker without a dynamic `import()` are startup, the rest loads on demand                                                                                                                                                                                                                                                                                                                                                        | 1        |

`results.json` holds each series as `n`, `median`, `p90`, `min` and `max` (milliseconds), and the commit, machine and WebKit version. `pnpm bench -- --quick` runs a few of each, to check the harness; do not keep its numbers.

Split-note opens report separate `editor`, `firstHeading`, `firstDiagram` and `preview` marks: editor text, the preview's first heading, its first Mermaid SVG and its last line, each followed by the paint helper.
The first-diagram mark requires an actual SVG in a nonempty Mermaid target without scrolling; it does not infer readiness from an empty set of nearby diagrams.
The older `mermaid` mark still measures all diagrams near the viewport after the last line arrives and is not a substitute for first-diagram paint.
The first open and fresh unseen note each have one sample; the warm series has 14 samples in a full run, with medians and p90s for every mark.

`pnpm bench --search-only --out <file>` measures the desktop search UI with 10,000 notes and writes a separate report (`search-results.json` by default).
It times the final keystroke to the paint that first shows the one correct row, after the previous prefix showed that row and a distractor.
It interleaves an indexed-length body term and a two-character body term, with one warm-up and 40 measured samples each, and reports P95 as well as the usual statistics.
It also types the same indexed word at two cadences and counts full-text worker calls per word and per second of active typing, alongside their round-trip P95.
It uses the same in-memory store as the other renderer measurements, not native IPC or SQLite.

What the web harness cannot say: the real app's startup and memory (see below), the SQLite store (notes are in `localStorage` here, so a save at the end of typing costs more than in the app), and the display's refresh rate. WebKit in Playwright draws at 60 Hz, so frame times cluster at 17 ms.

### Large-note typing in Split

Run `pnpm bench --large-typing 250KB --quick` to check the harness. Omit `--quick` for measurements. Choose one of `250KB`, `1MB` or `5MB` at a time. Each run writes a fresh `out/benchmarks/split-<size>-<timestamp>.json` file. Use `--out <new-file>` to name a report. Existing files are protected.

The two smaller notes mix prose, code, diagrams, math, tables, lists, footnotes, emoji and Chinese characters. The 5 MB note uses prose. The report gives actual UTF-8 bytes and the source line of each edit. The sizes and note types follow [#721](https://github.com/devot-notes/devot/issues/721).

The harness opens a generated note in Split, waits for the final marker, then types at the top, middle and end. It uses 30 keys per position (six with `--quick`), waiting for both frames and another 120 ms between keys. Each sample starts on keydown. The editor mark checks the edited line and cursor at the next frame. The preview mark waits for the exact changed paragraph on the same source line and the end of its frame. A missing marker, partial series or failed check stops the report.

Use the same machine and WebKit version when comparing commits. This mode builds the test UI and uses mocked IPC. The test adapter stores its serialized records in page memory to accommodate Markdown and Yjs data beyond WebKit's storage quota. External requests are blocked. Native saves, device memory and continuous typing in the [Split UI test](../../tests/ui/split-typing.spec.ts) require separate measurements.

### `pnpm bench:app`

`scripts/bench/app.sh [Devot.app] [runs] [--cold]` runs the built app on a data folder of its own (HOME in a temporary folder, as `scripts/perf/launch-cost.sh` does, never an installed Devot's notes) and takes, per launch, the time from starting the binary to the first frame and to the open note on screen (read from the accessibility tree by `scripts/perf/first-paint.swift`), and the resident size of the app plus the WebKit processes that started with it 3 s later. One more launch idles for 60 s and is sampled the same way. `--cold` drops the file cache first (`sudo purge`, which asks for the password).

Not measured: resident size after opening the 100 KB note or after minutes of typing. The probe reads the window but cannot type, so these need a person (or a later full-app test).

## Results

Machine: MacBook Pro (MacBookPro18,3), Apple M1 Pro, 8 cores, 16 GB, macOS 27.3, WebKit 27.2, Node 26.14. The renderer run was taken with other work on the machine (load average 7.79 at the start; search run 3.63), so absolute values are conservative upper bounds; compare runs only on a quiet machine, with the load average noted in `results.json`.

### Renderer (`results.json`)

| Measurement                                                                |                    Median |                p90 |
| -------------------------------------------------------------------------- | ------------------------: | -----------------: |
| Window ready, 1,000 notes (8 files loaded)                                 |                    180 ms |             223 ms |
| Window ready, 10,000 notes (8 files loaded)                                |                    214 ms |             218 ms |
| Open 20 KB note: editor shows                                              |                     39 ms |              46 ms |
| Open 20 KB note: first heading / first diagram / preview complete          |        122 / 122 / 122 ms | 127 / 127 / 127 ms |
| Open 100 KB note: editor shows                                             |                     44 ms |              49 ms |
| Open 100 KB note: first heading / first diagram                            |                94 / 94 ms |         97 / 97 ms |
| Open 100 KB note: preview complete / diagrams drawn                        |              278 / 278 ms |       283 / 283 ms |
| First open after load, 20 KB (editor / heading / first diagram / preview)  |   59 / 207 / 560 / 207 ms |                    |
| First open after load, 100 KB (editor / heading / first diagram / preview) | 65 / 151 / 1,122 / 529 ms |                    |
| Unseen note, 20 KB (editor / heading / first diagram / preview)            |   39 / 152 / 152 / 152 ms |                    |
| Unseen note, 100 KB (editor / heading / first diagram / preview)           |   43 / 101 / 101 / 437 ms |                    |
| Keystroke to editor paint, 20 KB                                           |                     16 ms |              17 ms |
| Keystroke to preview updated, 20 KB                                        |                     24 ms |              27 ms |
| Keystroke to editor paint, 100 KB                                          |                     20 ms |              22 ms |
| Keystroke to preview updated, 100 KB                                       |                     25 ms |              29 ms |
| Switch notebook, 1,000 notes: to All Notes / big / small                   |           15 / 18 / 23 ms |    17 / 25 / 24 ms |
| Switch notebook, 10,000 notes: to All Notes / big / small                  |           14 / 17 / 20 ms |    18 / 22 / 23 ms |
| List scroll, 1,000 notes: frame time (share over 20 ms, 23 rows rendered)  |                17 ms (0%) |              17 ms |
| List scroll, 10,000 notes: frame time (share over 20 ms, 22 rows rendered) |              17 ms (0.1%) |              18 ms |

### Search at 10,000 notes (`pnpm bench -- --search-only`)

Measured on the same Apple M1 Pro (40 samples per query class, load average 3.63):

| Measurement                                                | Median |    p90 |      p95 |
| ---------------------------------------------------------- | -----: | -----: | -------: |
| Indexed query (≥ 3 chars), keystroke to painted result     |  50 ms |  52 ms |    52 ms |
| Short query (2 chars), keystroke to painted result         | 136 ms | 138 ms |   139 ms |
| Full-text search worker RPC (25 ms / 60 ms typing cadence) |        |        | 4 / 3 ms |

Debounce delays are intentionally preserved at 40 ms (indexed) and 120 ms (short), so measured end-to-end latencies sit within ~10–16 ms of the debounce floor.

### Bundle (production build)

| Part                                        | Files |          Raw |        Gzip |
| ------------------------------------------- | ----: | -----------: | ----------: |
| Startup, main page (2.36 MB JS, 340 KB CSS) |     6 |  2,697,670 B |   805,054 B |
| Startup, core worker                        |     2 |    894,426 B |   287,699 B |
| Loaded on demand                            |   470 | 15,214,120 B | 4,624,180 B |
| Whole build                                 |   478 | 18,806,216 B | 5,716,933 B |

Largest on-demand files: isolated diagram frames (`mermaid-frame-mermaid.js` 5.16 MB, `mermaid-frame-plantuml.js` 3.36 MB, `mermaid-frame-markmap.js` 672 KB), shared worker bundle (`core-shared` 560 KB), CJK glyph table (437 KB), two Temml builds (~205 KB each), and emoji map (188 KB).

### App (`app-results.json`)

Release build 0.9.3-beta1, 5 warm launches, a new data folder (the welcome notes). Cold launches (`--cold`) need a password for `sudo purge` and were not taken.

| Measurement                                                       | Median |    p90 |
| ----------------------------------------------------------------- | -----: | -----: |
| Warm launch to first frame                                        | 579 ms | 593 ms |
| Warm launch to open note on screen                                | 710 ms | 741 ms |
| Footprint 3 s after the note shows (app and its WebKit processes) | 165 MB | 168 MB |
| Footprint idle, 7 samples from 30 s to 90 s                       | 163 MB | 188 MB |

Footprint is what Activity Monitor shows as Memory, with pages the processes share counted once (`footprint -p … -p …`). Summed resident size, kept in the JSON as `residentMB`, counts the system frameworks once per process and reads 60-130 MB higher (290 MB and 204 MB here). At idle the WebContent process holds about 106 MB (most of it WebKit's JavaScript and DOM heap), the app 34 MB, the GPU process 15 MB and networking 7 MB. The p90 is the list redrawing its relative times once a minute, which lifts WebContent and GPU for a few seconds.

The WebKit processes are those that started with the app; another WebKit app starting during a run would be counted too.

## Reading the numbers

The budgets (keystroke to paint under 8 ms on a 120 Hz display, switching notes under 16 ms) are judged on the real app; the web harness gives the shape of the costs, not their final size. The numbers that stand out are listed with the measurement they would be judged by in the issues filed from this baseline.
