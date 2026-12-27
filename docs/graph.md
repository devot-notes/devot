# Knowledge Graph Design

Design and architecture specification for Devot's Knowledge Graph, replacing the legacy modal sheet with a first-class workspace graph view (`src/renderer/src/graph/GraphView.tsx`) and a live local graph (`src/renderer/src/graph/LocalGraphPanel.tsx`) inside the trailing Inspector.

## Goals

- Keep writing and exploration side by side through a persistent **Graph View** in the sidebar and a live **Graph** tab in the Inspector (`src/renderer/src/outline/Inspector.tsx`).
- Reuse Devot's existing primitives rather than inventing parallel systems: the `links` index (`src-tauri/migrations/0007_links.sql`), the covering `notes_list` index (`src-tauri/src/storage/notes.rs`), the search query parser (`src/core/search.ts`), notebook and tag palettes, and the on-device semantic index (`src-tauri/src/semantic/index.rs`).
- Deliver a calm, restrained Liquid Glass presentation in both Light and Dark appearances with harmonized low-chroma mineral pigments, curved links, legible haloed labels, and zero idle CPU after layout settles.
- Ship complete functionality (including on-device semantic similarity edges) in Phase 1, then run dedicated rendering and spatial-index optimizations once the feature is complete.

## Entry Points and Surfaces

### Global Graph View

- **Sidebar entry:** add a permanent `Graph View` row directly beneath `All Notes` in the sidebar source list, displaying the active link count and using the standard row keylines and selection fill.
- **Commands and shortcuts:** keep `view.graph` in the command palette and View menu, assign `Cmd+Shift+G` as the default shortcut, and open the Global Graph View instead of a modal sheet.
- **Workspace layout:** the floating Liquid Glass sidebar remains visible while the content sheet switches to the full-width graph canvas.
  When a notebook is open as a Workspace, the Global Graph scopes to that Workspace and its sub-notebooks by default, with a one-click control to widen to All Notes.
- **Floating Glass chrome:** all controls float over the canvas in Devot's single glass material (`--glass-material-bg`, glass rim, popover shadow), strictly obeying no-glass-on-glass:
  - Top-left: capsule search/filter input (`size.toolbar-control`) accepting Devot's search syntax.
  - Top-right: `Fit` capsule button and `Controls` toggle capsule.
  - Right drawer: collapsible glass popover (`radius.glass-popover`, 220–240 px wide) housing Palette, Layers/Filters, Display, and Forces; `fitCamera` centers the graph inside the unobstructed canvas region when the drawer is open.
  - Bottom-left: quiet stats capsule (notes, explicit links, semantic edges, and cap notice when truncated).
  - Bottom-right: zoom capsule (`-`, percentage reset, `+`).
- **Replacing the modal sheet:** the legacy modal graph dialog is deleted once Global Graph View and Inspector Local Graph land.

### Inspector Local Graph

- **Fourth Inspector tab:** extend `INSPECTOR_TABS` in `src/renderer/src/outline/inspectorTab.ts` to `['outline', 'info', 'graph', 'history']`.
- **Live synchronization:** automatically centers on the active note and refreshes when the note saves updated links or receives cross-window updates (`DB_CHANGED`).
- **Compact controls below the canvas:**
  - Depth slider (`1` to `5` hops, default `2`).
  - Direction toggles: `Incoming` (backlinks), `Outgoing`, and `Neighbor links` (edges between neighbors).
  - Layer toggles: `Semantic links` (when available) and `Tags`.
  - Direct connections list below the controls for one-click navigation, distinguishing outgoing links, incoming backlinks, and semantic neighbors.
  - Top-right floating `Expand` capsule inside the local canvas opens Global Graph View focused on the active note.
- **Narrow windows and Focus Mode:** follow `inspectorRoute` (`src/renderer/src/outline/inspectorTab.ts`); when the trailing Inspector cannot fit, graph commands open Global Graph View scoped around the active note.

## Visual Language and Colour System

Every colour, spacing, radius, and motion value comes from DTCG tokens in `design/tokens/themes/` (compiled via `pnpm tokens`) and is checked by `src/renderer/src/theme/contrast.test.ts` (minimum 3:1 for graphical marks and 4.5:1 for labels in both Light and Dark appearances).
No colour literals are permitted in renderer code or CSS.

### Colour Modes

| Mode                        | Visual Intent                                                                   | Mapping                                                                                                                                                       |
| --------------------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Quiet**                   | Calm editorial monochrome; colour is reserved for focus                         | Neutral cool-slate ink (`color.graph.node`), darker/brighter weight for hubs (`color.graph.node-hub`), and `color.accent.fill` for the active or hovered note |
| **Notebook** (default)      | Cohesive low-chroma mineral pigments (Light) / luminous jewel-mist tones (Dark) | Uses the notebook's `icon_color` mapped to desaturated graph tokens; notebooks without a colour receive a deterministic palette slot                          |
| **Status**                  | Task-oriented overview                                                          | Maps `active`, `on_hold`, `completed`, `dropped`, and `none` to harmonized status tokens                                                                      |
| **Tag**                     | Topic clustering                                                                | Uses the note's primary coloured tag (`tags.color`, palette token or custom `#rrggbb` adapted through `src/renderer/src/theme/tagInk.ts`)                     |
| **Custom Groups** (Phase 2) | Ordered query rules                                                             | First matching Devot search query wins, styled with palette or custom `#rrggbb` colour                                                                        |

### Node, Edge, and Typography Craft

- **Canvas atmosphere:** sits on `color.surface.editor` with an ultra-subtle radial ambient tint behind the graph center (`color.graph.canvas-glow`) and a faint dot grid (`color.graph.canvas-grid`) that stays quieter than any edge.
- **Node hierarchy:**
  - **Regular notes:** subtly shaded circular fill with a 1.5–2 px canvas-coloured knock-out halo so incoming edges break cleanly before meeting the dot.
  - **Hub notes (degree >= 4):** scaled smoothly by square root of degree with a delicate concentric outer orbit ring (and soft radial glow in Dark appearance).
  - **Orphan notes (degree = 0):** hollow tinted ring (soft interior wash + crisp stroke) settled softly around the outer perimeter so unlinked thoughts stay legible without visual clutter.
  - **Tag nodes (`#tag`):** rounded hollow diamond in `color.graph.node-tag` (Devot teal).
  - **Unresolved targets:** subtle dashed hollow ring representing links whose target note is missing or in the Trash.
- **Organic curved edges:**
  - Explicit `[[` links render as gently curved quadratic Bezier arcs in quiet `color.graph.edge` so parallel or crossing edges separate cleanly.
  - Bidirectional links (`A -> B` and `B -> A`) collapse into a single arc with subtle micro-arrows at both ends when directional arrows are enabled.
  - Hovering a node illuminates connected edges with a gradient between the two endpoints' colours and dims unrelated nodes and edges to low opacity at once.
  - **Semantic edges (Phase 1):** drawn as fine dotted curves with a wider bend in `color.graph.edge-semantic` (translucent violet derived from `color.editor.caret`), visually unmistakable from explicit links while staying calm at rest.
- **Unobscured labels:**
  - Every label draws a canvas-coloured outline halo (`strokeText`) beneath `fillText` so edges never slice through glyphs.
  - Labels follow priority-ordered AABB collision avoidance (hovered > active focus > 1-hop neighbors > high-degree hubs > remaining notes once zoomed past the fade threshold).
  - The hovered node's label sits inside a compact frosted pill directly below its dot.
- **Controls:** switches and hairline sliders inside the floating glass drawer use custom macOS-proportioned tracks (`color.fill.track`, 3 px height) and crisp circular thumbs rather than unstyled native range inputs.

### Motion and Reduce Motion

- Direct manipulation (panning, zooming, node dragging, force sliders): immediate with no lag (motion rule 1).
- Hover highlight and dimming: immediate state update (motion rule 2).
- Controls drawer and hover peek card: enter with `motion.scale.popover-enter` and `motion.duration.popover` on `motion.easing.move`, and degrade to opacity-only fade under `:root[data-motion='reduced']`.
- Interactive physics settles smoothly when dragging or adjusting forces and halts completely once energy drops below threshold; under Reduce Motion, dragging moves only the dragged node without ongoing spring animation.

## Functional Specification

### Filtering (Unified Search Syntax)

The graph filter bar parses queries with `parseSearch` (`src/core/search.ts`), supporting `book:`, `in:`, `tag:`, `#tag`, `status:`, `is:`, `pinned:`, quoted phrases, and `-` negation.
Metadata clauses evaluate directly against graph node metadata in the core worker; text clauses match titles immediately (with optional body FTS5 ID set when `body:` is specified).

### Layers and Toggles

- **Semantic links (Phase 1):** displays top-K high-similarity pairs from `semantic-index.sqlite` that do not already share an explicit link in `links`.
  Strictly gated by the `semanticSearch` entitlement (`src/core/entitlements.ts`) and on-device model availability (`src-tauri/src/semantic/`); when unavailable, starting, or locked, the toggle is disabled or hidden with a concise caption and zero errors.
- **Orphans:** show or hide notes with zero explicit links (default on).
- **Tags:** materialize `#tag` diamond nodes connected to tagged notes (default off).
- **Unresolved links:** include links pointing to trashed or missing note IDs (default off).
- **Directional arrows:** toggle arrowheads on explicit link arcs (default on).

### Interactions and Accessibility

- **Click node:** opens the note (in Global Graph, navigates to the note; in Inspector Local Graph, opens the note and re-centers the local graph).
- **`Shift+Click`:** opens the note in a standalone Note Window.
- **`Cmd+Click`:** focuses the node's local neighborhood (in Global Graph, isolates or highlights its 2-hop cluster; in Local Graph, jumps to Global Graph centered on it).
- **Drag node:** repositions the node and gently pulls connected neighbors via damped interactive physics.
- **Hover peek card (Phase 2):** after `motion.delay.tooltip` (400 ms), shows a glass card with notebook, status, title, two-line excerpt, tags, and link counts.
- **Native context menu:** right-clicking a node opens a native macOS menu: `Open Note`, `Open in New Window`, `Focus in Local Graph`, `Filter by Notebook`, `Copy Note Link`, and (on a semantic edge or semantic neighbor) `Link Notes`.
- **Keyboard and VoiceOver:** arrow keys pan, `+`/`-` zoom, `0` fits the canvas, `/` focuses the filter input, `Escape` clears filters or closes the controls drawer, and a visually hidden accessible note list preserves full screen-reader navigation.

## Architecture and Data Model

### Storage Layer (Zero SQLite Migration)

All required tables (`notes`, `links`, `note_tags`, `tags`, `books`) and covering indexes (`notes_list`, `links_target`) already exist.
No schema migration is needed.

1. **Structural graph read (`note_link_graph` upgrade in `src-tauri/src/storage/notes.rs` and `src-tauri/src/commands/notes.rs`):**
   - Query all live notes outside Templates via `notes INDEXED BY notes_list` (zero `body_md` or `ydoc` overflow-page reads), returning `{ id, title, bookId, status, pinned, updatedAt, tagIds }` up to `MAX_GRAPH_NOTES_RAW` (10,000), including orphans.
   - Query directed `links` with `LEFT JOIN notes` on `target_id` to preserve direction and report whether each target is live (`targetLive`), up to `MAX_GRAPH_LINKS` (20,000).
   - Validate all arguments in Rust, declare commands in `src-tauri/build_commands.rs`, grant in `src-tauri/capabilities/main.json` (and `note-window.json` if Note Windows expose the Inspector graph), and mirror the exact SQL in `tests/support/sqlite-adapter.ts`.
2. **On-device semantic graph edges (Phase 1, `src-tauri/src/semantic/`):**
   - Add a read-only Rust command (`semantic_graph_edges`) behind the `semanticSearch` entitlement check.
   - Reads quantized `i8` passage vectors from `semantic-index.sqlite` (`src-tauri/src/semantic/index.rs`), averages and re-normalizes each note's passages per `(language, revision)` tag into a single unit centroid vector, and computes top-K cosine neighbors excluding existing `links`:
     - Global scope: top `3` neighbors per note with cosine similarity `>= 0.72`, capped at `MAX_SEMANTIC_EDGES` (1,500) highest-scoring pairs.
     - Local scope (`focus` note ID): top `5` neighbors with cosine similarity `>= 0.60`.
   - Returns `{ edges: [sourceId, targetId, score][], status }`.
   - Never blocks editing or database writes; runs off the main SQLite writer thread and cancels cleanly if the index is unavailable or rebuilding.

### Core Layer (`src/core/graph.ts` and supporting core modules)

The core remains pure TypeScript with zero `@tauri-apps/*`, `better-sqlite3`, or `node:*` imports, executing inside the Web Worker (`src/renderer/src/core.worker.ts`):

- **Graph builder and filter pipeline:** applies Workspace scope, search clauses (`src/core/search.ts`), local N-hop BFS with direction toggles, orphan/tag/unresolved toggles, semantic edge merging, and deterministic capping when a library exceeds display limits.
- **Colour resolver:** maps each node to a semantic colour key (`quiet`, `book`, `status`, `tag`, or custom query rules) validated against Devot's palette and `#rrggbb` rules.
- **Dual-mode layout engine:**
  - Deterministic Barnes-Hut Fruchterman-Reingold initial pass with configurable `centerForce`, `repelForce`, `linkForce`, and `linkDistance`, placing disconnected orphans on a calm outer ring instead of pushing them to infinity.
  - Reusable single-step damped velocity-Verlet integrator for live drag and slider interaction on the UI side.

### Renderer State Machines and Lifecycle

Renderer state in `src/renderer/src/graph/` uses explicit tagged unions rather than loose booleans:

- **Load lifecycle:** `idle | loading(generation, scopeKey) | ready(generation, scopeKey, view) | failed(generation, scopeKey, code)` — drops any late worker or semantic response whose `generation` is stale.
- **Pointer interaction:** `idle(hovered) | panning(pointerId, origin, camera, moved) | draggingNode(pointerId, nodeIndex, origin, moved)` — resets unconditionally on `pointercancel`, window blur, scope change, or unmount.
- **Physics loop:** `settled | running(alpha, rafId)` — stops `requestAnimationFrame` as soon as `alpha < 0.002`, the tab hides (`document.visibilityState === 'hidden'`), or the view unmounts, guaranteeing zero idle CPU.

### Persistence and Localisation

- Graph view preferences (palette mode, layer toggles, display sliders, force sliders, local depth) persist locally per scope in `localStorage` with schema validation and a one-click `Reset Defaults` action; preferences never sync across devices.
- All user-facing text lives in `src/renderer/src/i18n/en/` and `src/renderer/src/i18n/zh-Hans/`, compiled via `pnpm i18n:apple`.

## Implementation Plan

### Phase 1: Full Core Functionality (Including Semantic Links)

1. **Design tokens and contrast:** add `color.graph.*` tokens across all built-in light and dark themes (`design/tokens/themes/`), run `pnpm tokens`, and extend `src/renderer/src/theme/contrast.test.ts`.
2. **Rust storage and semantic edges:** upgrade `note_link_graph` to return live note metadata (with orphans) and directed edges, add `semantic_graph_edges` in `src-tauri/src/semantic/`, register commands and capabilities, and add real-SQLite Rust and TS adapter tests.
3. **Core graph engine:** extend `src/core/graph.ts` with search filtering, local depth/direction BFS, semantic edge merging, colour resolution, tag/unresolved nodes, and configurable Barnes-Hut layout, backed by unit and property tests.
4. **Global Graph View and Inspector Local Graph:** add the permanent `Graph View` sidebar entry, build the shared Canvas 2D renderer (`src/renderer/src/graph/GraphCanvas.tsx`: curved links, knock-out halos, hub rings, hollow orphans, semantic dotted arcs, haloed labels with AABB avoidance, floating Liquid Glass controls), add the fourth `Graph` tab to `src/renderer/src/outline/Inspector.tsx`, add `en` + `zh-Hans` strings, and remove the legacy modal graph sheet.
5. **UI verification:** add Vitest component tests and Playwright WebKit UI tests covering Global Graph, Inspector Local Graph, filtering, semantic edge toggle/gating, colour modes, keyboard navigation, and Reduce Motion.

### Phase 2: Interaction Polish and Performance Optimization

1. **Rich node interactions:** hover Glass Peek card, native macOS node context menu (including `Open in New Window` and one-click `Link Notes` on semantic neighbors), and ordered custom query colour groups.
2. **Large-graph performance pass:** viewport frustum culling, colour/alpha-bucketed Canvas batching, spatial grid hit-testing for $O(1)$ hover, `Float32Array` worker coordinate transfers, and `*.bench.test.ts` benchmarks guarded by `expectWithinBudget` for 3,000+ node libraries.

## Large-library rendering and verification

The native read has a 10,000-note base window and a separate 20,000-link limit. The renderer shows up to 1,500 nodes, including optional tag and unresolved nodes. A partial graph offers a direct jump to the filter. A text filter searches the scoped library before requesting its graph. It can find notes beyond the base window. A broad filter can still exceed the result or link budget.

### Following the evidence

Open **Controls** and choose **Shortest link path**. Select two notes by title or ID. Use the arrow keys and Return to choose a result. By default the search follows explicit links in either direction between visible notes. Enable **Follow arrows** to require a directed path. Tags and semantic suggestions never form a step. Expand a step to read the original link in context, or copy the route as a Markdown list.

**Search beyond the canvas** ignores the canvas filter while respecting the active workspace scope. The endpoint picker uses the current library summaries and skips templates. The worker expands one complete layer from the smaller frontier on each round. It follows incoming links on the target side of a directed search. Expansion stops at 12 rounds, a frontier over 1,500 notes, or a shared budget of 20,000 link rows. A final indexed read verifies the candidate notes and links together. If a step disappeared or a note moved outside the scope, the result is discarded. An incomplete result cannot rule out other paths. Turn the option off or close the panel to return to the overview.

Expand a suggested connection to compare short previews of both notes. The score reflects note similarity. The previews show the opening text, which can differ from the passages most relevant to a particular topic. Copying both links leaves the originals untouched.

### Reading the timeline

With the path tool closed, expand **Note timeline** in **Controls**. Move the slider with the arrow keys or play from the first date. The canvas highlights notes through the selected creation or last-update time. Notes with the same timestamp appear together. Playback stops when the window is hidden and is unavailable with reduced motion.

Only notes on the current canvas contribute dates. The timeline uses their current metadata. It leaves links, note positions and the camera unchanged, so it cannot reconstruct previous revisions or deleted links. Scrubbing uses the visible snapshot without querying storage or running the layout again.

### Connecting two notes

In Graph View, choose **Review direct link** after selecting a start and end note or expanding a suggested pair. The review shows the end of the source and the Markdown that would be appended. Use **Swap ends** to review the reverse direction. **Append link** adds one ordinary Markdown link. The target receives a backlink through the existing link index.

The worker rechecks both notes, the active scope, versions, titles and proposed text before applying the change. It skips an existing direct link, a deleted note, a template or an unsuitable source such as a standalone HTML document. Undo in the open sheet removes only that addition and stops if the source body has changed. Closing the sheet leaves the link editable in the source note.

### Rendering

A fresh storage read replaces the entire snapshot. Recolouring an unchanged snapshot reuses its layout, preserves dragged positions and keeps the camera. A change to filters, focus, direction, depth, layers or forces recomputes the layout. Force sliders show their draft value immediately and settle for 120 ms before requesting another layout.

A dense graph with at least 2,000 edges can reuse an offscreen edge layer for panning. The layer adds 16–128 CSS pixels on each side within a six-million-pixel budget. A wheel gesture can rescale a cached layer while the padded area covers the viewport. At rest the renderer redraws at the exact scale. Resize, pixel ratio, appearance, positions and arrow visibility invalidate the layer. Highlighting and live physics draw directly. Labels remain live and collision checks use rows of equal height. Small graphs and large displays outside the budget draw directly.

For regressions run the graph benchmark, graph core tests and renderer graph tests. For a browser comparison use the same seeded positions in both builds, turn on arrows, pan one CSS pixel per step and include a pixel readback after each paint. Separate cold draws, warm pans, highlighted edges and cache misses. Timing only canvas command submission can hide slower rasterization. Never use a user's notes as the benchmark fixture.

### Reproducing the checks

Run these commands from the project root. The opt-in native benchmark creates temporary SQLite libraries, including a 50,000-note library, and measures graph reads and JSON encoding. Keep those times separate from worker layout and canvas presentation.

```sh
pnpm exec vitest run tests/core/graph.test.ts tests/core/graphRoute.test.ts tests/core/graph.bench.test.ts src/renderer/src/graph
cargo test --manifest-path src-tauri/Cargo.toml --release --lib measure_graph_reads -- --ignored --nocapture
```
