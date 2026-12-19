# HANDOFF_cleanup.md — a leaner, quicker game before the next features

> **Done, Dec 19 2026.** Measured (§2.1), then: the demand table rescales instead of rebuilding (the hitch), the overlay keeps its geometry and draws once per frame and not at all when still, saving is files only with a warning before leaving unsaved, dead code, legacy branches and the research probes removed, `npm test` 37 s → 4.5 s, and HANDOFF.md split into the current state and [HISTORY.md](HISTORY.md). The figures before and after are in [HANDOFF.md](HANDOFF.md) §5. Left as they were, on purpose: `PLANNED_MODES` (the way a sixth mode starts), the back-compatibility Alex's files still need (§4.2), and region storage as typed arrays (not worth it at 6 km).

Written Dec 19 2026 for a fresh session. Alex: *"Before we proceed with all of these … we could use a handoff for a new instance to make the game and code as efficient as possible. Stripping away needless or legacy stuff from code, and also improving performance."* The features waiting behind this are in [HANDOFF_features.md](HANDOFF_features.md). Read [HISTORY.md](HISTORY.md) §1–§3 and §7 first for how the project works, not all of it (see §5 below on why).

**The goal:** the same game, playing the same, from less code that runs faster — plus one decided simplification, saving to files only (§3). Measured before and after, so "quicker" is a number, not a feeling.

---

## 1. Ground rules

- **No change to how the game plays**, except §3's decided simplification. Balance figures in [config.js](config.js) are Alex's to tune (he uses the ` panel); do not retune them while cleaning.
- **Keep the house rules:** plain JavaScript ES modules, no build step, no runtime dependencies, no API keys, MapLibre pinned at v5.24.0 ([RESEARCH.md](RESEARCH.md) §5), every tunable number in config.js, every user-facing string in [ui/strings.js](ui/strings.js).
- **The tests are the safety net:** `npm test` (971 logic assertions) and `npm run test:browser` (241) must pass after every step. A test that only exercises code being deleted goes with it; a test that pins behaviour stays.
- **Measure first** (§2), change, measure again, and record the figures in HANDOFF.md.
- **Commit in small steps**, one area at a time, so any regression is easy to find. Alex has asked for pushes to GitHub when work is ready.
- **Alex, Dec 19, on how far to go:** *"run like melted butter in a pan. Smooth, simple, beautiful and satisfactory"* — core mechanics may be rethought for efficiency, at any cost that does not remove features or gameplay, change the look (very minor changes allowed), harm an API or the player, or bring instability or bugs. Where an optimisation could change the game's numbers, keep them **bit-identical** (same iteration order, same floating-point expressions), so the tests that pin outcomes still hold.

---

## 2. Measure first

No performance measurements exist for play itself; the figures on record are about importing (HISTORY.md §4). Build a small, rerunnable probe (Playwright, as the browser suite does) that loads a region, builds a network, and reports:

- **frame time** — the overlay's painters each frame (`Overlay.draw` in [render/overlay.js](render/overlay.js)), at a city zoom and zoomed out;
- **tick time** — `Game.tick` ([sim/game.js](sim/game.js)) at 4×;
- **edit time** — placing a stop and finishing a line (route, interchanges, router and demand rebuilds);
- **load time** — opening a cached region, and a save file;
- **memory and storage** — heap, and the region's size in IndexedDB.

Two regions: a **dense city** (central Athens, 6 km — one import, `tools/import-region.js 23.73 37.98 6 <file>`; then offline) and **Lefkada** with ferries (the Dec 18 import, or redo it). A network of 15–20 lines with several vehicles each, so the costs show.

### 2.1 Done Dec 19: `tools/probe-perf.js`, and what it found

No import was needed: Alex's own save files carry their maps and real networks — `athens.otomig` (6 km, 13 lines, 319 stops, 104 vehicles, a 19.7 MB region), `lefkas completed.otomig`, `PATRAS-TEST.otomig` (in ~/Downloads). `node tools/probe-perf.js [file.otomig …] [--profile]` opens each (and the fixture, with a network built on it) in headless Chromium and prints the figures and the hottest functions. Before any change, Athens:

| | median | p95 |
| --- | --- | --- |
| overlay draw, street level | 10.3 ms | 16.8 ms |
| overlay draw, zoomed out | 7.0 ms | 14.2 ms |
| `Game.tick` at 4× | 0.2 ms | **193 ms** |
| `Game.advance`, one 60 Hz frame | 9.3 ms | **178 ms** |
| finishing a line; the tick after | 115 ms; 214 ms | |
| load the file | 8.3 s, 83 MB heap | |

What the profile says, in order of what it costs:

1. **The stutter is the demand table.** `connectedPairs` + `buildPairTable` were 36% of all CPU in play. The table rebuilds in full — catchments, reachability, every pair — **each time a passenger gives up** (`DemandModel.penalise`) and **every day** satisfaction recovers (`recoverDaily`), although satisfaction only scales the rates. In a city with hundreds waiting that is a 70–200 ms hitch every few seconds. Fix: keep the structure (catchments, components, each pair's share) per network version, and recompute only the rates on a satisfaction, fare or month change; reachability is connected components, not a BFS per stop.
2. **The lines painter** is most of every frame: each route point goes through `map.project` (MapLibre's `fromLngLat`/`locationToScreenPoint`), then `offsetPolyline`, `segmentSignature` and the arrows — every frame, ~8,700 points in Athens. The overlay also draws **twice** in a frame while the map moves (its `render` event, and the tick listener).
3. **The HUD writes its text every frame** whether or not it changed.

---

## 3. Decided: one way to save — the `.otomig` file

From [HANDOFF_features.md](HANDOFF_features.md) §6.1 (Alex, Dec 19): *"Saving a game needs to exclusively save the .otomig files. Having two different ways of saving and loading a game feels confusing."*

- **Remove the browser saves**: the per-region save slot, the monthly autosave in IndexedDB, their listing under Load, the red bins of §46, and their code in [model/save.js](model/save.js) (`saveGame`, `loadGame`, `newestSaveOf`, `listSaveSlots`, `deleteSaveSlot`, `autosave`, `manualSlot`, `autoSlot`) and [data/cache.js](data/cache.js) (the saves store), and the callers in [main.js](main.js) and [ui/main-menu.js](ui/main-menu.js).
- **Keep the save file**: *Save* writes the `.otomig` file (today's *Save to file*), *Load* opens one.
- **Keep the cached regions**, shown for what they are: **"Areas"** — already-imported empty maps, named as now (town and district) — to start a new game on without importing again.
- **Autosave — Alex, Dec 19: drop it, and warn before leaving a game with unsaved changes** (the cog's *Main menu*, *Load*, and closing or reloading the tab). No File System Access API.
- **Old browser saves — Alex: drop them.** The saves store goes from IndexedDB (a version bump deletes it); nothing is offered for download.
- With browser saves gone, so goes their back-compatibility: the old `version: 1` files that refer to a cached region (model/save.js's header).

---

## 4. Leads, from reading the code (Dec 19) — verify each by measuring

### 4.1 Performance

Ranked by §2.1's measurements: the demand rebuild first, then the lines painter and the double draw, then the HUD. The rest below were not hot in the profile at 6 km and are worth doing only where cheap.

- **Lines are re-projected every frame.** `linesPainter` projects every point of every segment through `map.project`, offsets them, groups shared stretches by signature and draws the patterns — every frame, including frames where only a vehicle moved. Bus routes follow streets, so a city network is tens of thousands of points. Candidates: cache projected geometry per camera state; or a lines layer redrawn only when the camera or network changes, with vehicles on their own layer; or simplify polylines to the zoom (Douglas–Peucker) once per zoom level.
- **Every waiting passenger's patience is recomputed every frame** for the wait ring (`stopsPainter` → `patienceFor`). Once a tick would do.
- **Interchanges are O(n²)** — in `Network.recomputeInterchanges` on every stop change, and in `interchangesPainter` each frame per interchange. A grid bucket (the 150 m radius) makes the first near linear.
- **Catchments are cells × stops** (`DemandModel.buildCatchments`): every demand cell against every served stop. A spatial bucket of stops by catchment radius.
- **Hover work on every mouse move.** With a line selected, `insertionAt` → `Network.segmentNear` converts every point of the line to local metres on every `mousemove`; `stopNear` and `trackNear` scan everything. Cache local coordinates on the segment; bucket stops and track.
- **Each car of each vehicle walks its route each frame** (`poseAlongRoute`, per car of a tram, metro or train). Fine for a few dozen vehicles; check it at a hundred.
- **The router rebuilds on every network change** (`Router.refreshIfNeeded` on `network.version`, which bumps on nearly everything, including buying a vehicle). Check how often in play, and whether a vehicle change needs a full rebuild.
- **Region storage and loading** — HISTORY.md §8: a dense 15 km region is ~76 MB of nested JSON in IndexedDB; delta-encoded typed arrays would shrink it several times and load faster. A known, separate task; measure the 6 km case before deciding whether it is worth doing now.
- **The ferry water map** builds in ~80 ms at 6 km; extrapolated ~0.7 s and slow failed routes at 15 km (HANDOFF_ferries.md §8, known gaps). Measure on a 15 km coastal region.

### 4.2 Needless and legacy code

- **Dead exports — referenced only where they are defined** (checked Dec 19): `MAPLIBRE_VERSION` (config.js), `deleteRegion` (data/cache.js), `totalResidents` (model/population.js), `monthName` (sim/clock.js), `vehicleCapacity` and `vehiclePrice` (sim/game.js), `costPreview` (ui/toolbar.js), `DRIVABLE` (data/overpass.js). Many more exports are used only by the tests; those are fine — they are tested units.
- **Back-compatibility branches** for saves and regions from before various dates: loans in one ledger row (`renamedLoans`, sim/economy.js), stops without sides (`Game.fromJSON`), lines from before bus loops and before the running-rule switches, contour specks and 0 m contour lines pruned on load (model/region.js, render/basemap.js), version-1 save files (§3). **Alex, Dec 19: current files only** — the game-state branches go, and a file too old to read is refused in words. **Caution:** every `.otomig` file Alex has (Oct 17 – Dec 18) is `version: 2` and still carries a **region of import version 2**, so the *region* branches (specks and 0 m contours pruned on load, anything keyed on `importVersion`) stay: those regions only come from files now, and files never re-fetch. Check each branch against Alex's files before cutting it; they must all still open.
- **`PLANNED_MODES`** is now empty; the toolbar's planned-mode buttons and their test could go, or stay as the way a sixth mode would start.
- **[tools/](tools/)**: 20 one-off research probes from Phase R and Phase 4 (about 3,500 lines; `probe-*.js`, `probe-*.sh`) next to the tools still in use (`serve.js`, `import-region.js`, `build-music.js`, `probe-balance.js`, `probe-music.js`, and now `probe-perf.js`). Their findings are written up in RESEARCH_TILES.md. **Alex, Dec 19: delete them**, and name the commit that still holds them in RESEARCH_TILES.md and tools/README.md.
- **Comments recording history** ("used to …", "until Phase 6 …", dated decisions) are this project's style and useful; trim only where one describes code that no longer exists.

### 4.3 The tests themselves

- **`npm test` takes ~35 s of wall time for ~2 s of work** (HISTORY.md §2): some Overpass tests wait out real retry back-off. Set `REGION.OVERPASS_RETRY_MS` low inside those tests, as the server-fallback tests already do.
- The browser suite takes about 3 minutes; look for fixed `waitForTimeout`s that could wait for a condition instead.

---

## 5. The documents are heavy too

**[HANDOFF.md](HANDOFF.md) is 192 KB, about 1,400 lines**, and every session is told to read it first. Most of it is history: phase by phase, play-test by play-test. That costs each new session a large share of its working memory before any work starts. Propose to Alex:

- **HANDOFF.md** becomes the *current state*: what the game is, how it is built, how to run and test it, decisions still in force, known gaps, what is next — a few hundred lines at most.
- **The history moves** to a separate file (e.g. `HISTORY.md`), unchanged, linked from HANDOFF.md, read only when the story behind a decision is needed.
- Same idea, lighter, for the briefs (HANDOFF_ferries.md, HANDOFF_maptileresearch.md): done ones can say so at the top and be linked as history.

This is documentation, not code, but it is likely the single biggest efficiency gain for whoever works on the game next.

---

## 6. Deliverables

1. The measurement probe (§2), with its before and after figures in HANDOFF.md.
2. One way to save (§3), once Alex has answered about autosave.
3. Performance fixes worth their measured gain (§4.1), each its own commit.
4. Dead and legacy code removed (§4.2) as Alex agrees.
5. Faster tests (§4.3).
6. The documents slimmed (§5), with Alex's agreement on the split.

Then on to [HANDOFF_features.md](HANDOFF_features.md).
