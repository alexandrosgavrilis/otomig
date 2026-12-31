# HANDOFF.md

Read this first in every session. Update it last. **This is the current state only**; the story behind any decision — phase by phase, play-test by play-test — is in [HISTORY.md](HISTORY.md), cited as "HISTORY.md §n" here and in code comments. Read a section of it when you need the why, not all of it.

**State, Dec 19 2026:** every phase of the build plan is in (0–6; 7 is polish) — region import, base map, buses, trams, metro and train on built track, the full economy with loans, existing railways with intercity service, and ferries, the fifth mode (Dec 18). Then **the clean-up** ([HANDOFF_cleanup.md](HANDOFF_cleanup.md)): the game measured and made quicker (§5 below), saving to `.otomig` files only, dead and legacy code and the research probes removed, the tests 8× quicker, and this file split from its history.

**Next: [HANDOFF_features.md](HANDOFF_features.md)** — what makes it more fun, with Alex's verdicts and answers, in its §7 order: real place names first (the groundwork for the rest), then who's waiting, headlines and milestones, unserved pins, following a vehicle and planning a trip, a poster export, challenge levels.

---

## 1. Running, testing, pushing

```bash
npm start                           # tools/serve.js on :8000 — no-cache, so updates always load
npm test                            # 971 logic assertions, plain Node, ~5 s
npm run test:browser                # 247 assertions in real Chromium (Playwright), ~1.5 min, port 4001
npm run test:browser -- --headed    # ...and watch it
npm run test:live                   # 25 assertions against a REAL import, port 4002 — don't loop it
npm run fixture                     # regenerate fixtures/test-region.json
node tools/probe-perf.js [save.otomig …] [--profile]   # how quickly it plays (§5), port 4003
```

- **Serve over `http://`, never `file://`**: modules, the worker and the OSM services (which identify us by `Referer`) need a real origin. After pulling an update into a browser that ran an old server, hard-refresh once.
- **The browser suite checks pixels, not events** — MapLibre's `load` can fire on a blank map. Screenshots land in `tests/screenshots/`: **look at them**, they have caught what no assertion did (HISTORY.md §2).
- **Acceptance criteria** of each phase live in `tests/phase2.js` … `tests/phase7.js`, marked `ACCEPTANCE:`, so they stay checked.
- **`test:live`** geocodes a *stable* subject ("Syntagma Square, Athens") and imports it from the live services. It found two bugs the fixture never could (HISTORY.md §1). Overpass is flaky: an occasional retry in its output is normal.
- **Real data offline:** Alex's own save files carry their maps — `athens.otomig` (6 km, 13 lines, 319 stops, 104 vehicles), `lefkas completed.otomig`, `PATRAS-TEST.otomig` in `~/Downloads`, more in `~/Music/OTOMIG`. Open them in the game, or pass them to `probe-perf.js`. `tools/import-region.js <lon> <lat> <km> <out.json>` snapshots a new region once.
- **Pushing:** `main` tracks `github.com/alexandrosgavrilis/otomig`, **public by Alex's choice** — there are no API keys anywhere, and that is worth keeping. `gh` is logged in; `gh auth setup-git` is what makes `git push` work without a prompt on a new machine. Alex asks for pushes when work is ready.
- **Live on GitHub Pages** since Dec 31 2026: [alexandrosgavrilis.github.io/otomig](https://alexandrosgavrilis.github.io/otomig/), served from `main`'s root as it is (`.nojekyll` skips Jekyll), so **every push to `main` is a release**. Pages caches files for up to 10 minutes — hard-refresh after an update. A proof of concept for few players (README's note at the top); see §4 for what happens if that changes.
- **The soundtrack** lives in its own repository, `otomig-music`, served by GitHub Pages; `npm run music` rebuilds it (HISTORY.md §36).

## 2. Layout

```
index.html  style.css  config.js  main.js      package.json (no runtime deps; Playwright for tests)
data/    overpass.js (query, parse, server fallback)  terrain.js  coastline.js  import.worker.js
         cache.js (IndexedDB: Areas and the geocode cache)  overture.js (ML building gap-fill)  mvt.js
model/   region.js (contract, LocalFrame, grids, migrations)  population.js  network.js  save.js (.otomig)
build/   road-routing.js  track-geometry.js (grade rule, structures)  rail-roads.js  track-routing.js
         osm-rail.js (existing railways → track)  water-routing.js (ferry routes)
sim/     clock.js  demand.js  routing.js  vehicles.js  passengers.js  economy.js  intercity.js
         music.js (which tier)  tuning.js (live config for the ` panel)  game.js
render/  basemap.js (MapLibre style)  overlay.js (Canvas 2D)  shapes.js  profile.js  menu-scene.js
ui/      main-menu.js  new-game.js  hud.js  toolbar.js  panels.js  tuning.js  strings.js
         sound.js  soundtrack.js  music.js  audio-settings.js  theme.js  mood-border.js
vendor/  maplibre-gl.js  maplibre-gl.css  fonts/       (MapLibre v5.24.0, UMD — v6 is ESM-only)
fixtures/ make-fixture.js  test-region.json  ferry-region.js
tests/   run.js  phase2.js … phase7.js  profiles.js  music.js  ferries.js  browser.js  live.js
tools/   serve.js  import-region.js  build-music.js  probe-balance.js  probe-music.js  probe-perf.js
```

**House rules:** plain JavaScript ES modules with JSDoc, no build step, no runtime dependencies, no API keys. **Every tunable number is in [config.js](config.js)**; every user-facing string in [ui/strings.js](ui/strings.js). Comments record *why*, often with the date and Alex's words — keep that style.

The fixture is a 6×6 km synthetic coast (bay, lake, river, a ridge with a notched valley, a motorway, an existing railway with three stations, an abandoned branch the parser must reject), 41,828 residents, built by the real import pipeline from synthetic Overpass JSON so it cannot drift from real data.

## 3. How it works, briefly

- **Local metres.** `LocalFrame` converts lon/lat to metres from the region's south-west corner once, at the edges; grids, the grade rule and collisions all work in plain metres.
- **Import** (a module worker): two Overpass requests (everything but buildings for the whole box, then buildings chunked), from the public servers that welcome apps first and overpass-api.de last, each passed over when busy (HISTORY.md §48); or, with `REGION.OVERPASS_SOURCE = 'file'`, from the player's own run of the square's one query (`buildFileQuery`), checked by `readOverpassFile` — the rest of the import is the same either way; Overture's ML footprints fill unmapped buildings (§13); terrain at z12 from Terrain Tiles; contours and sea by marching squares; the sea from OSM's coastline where there is one. `REGION.IMPORT_VERSION` (3) re-fetches a cached region made by an older import. A dense 5 km import is ~20 s.
- **Two clocks.** The sim runs at 20× real time and shows 200 sim seconds of each 18-hour service day (10 real seconds a day); daily figures scale by `CLOCK.DAILY_SCALE` (324). The game advances in fixed 50 ms ticks (HISTORY.md §16).
- **Demand** ([sim/demand.js](sim/demand.js)): each served stop catches the 200 m cells within its walking radius; trips from a stop are shared over destinations by attraction × distance decay **over the whole region**, so unserved places swallow their share and coverage raises ridership directly. Only stops the network connects (connected components of lines and walkable interchanges) form pairs. A network change or a new month rebuilds the pairs; satisfaction (give-ups, daily recovery) and the fare only recompute rates, over flat arrays (§5).
- **Passengers** route over a platform graph: every change of vehicle pays the 5-minute transfer penalty, a first boarding never does; past a 10-minute headway they time their arrival to the timetable. One dot is one person in small places and grows only to keep ~200 on screen; it is fixed for the game.
- **Bus and tram lines work as in Cities: Skylines**: a stop stands on the side of the road clicked and serves traffic going that way; every line loops back to its first stop; one-way streets are obeyed; no U-turns mid-road (HISTORY.md §30). Metro, train and ferry lines run out and back or close into a loop.
- **The terrain decides tunnels and bridges**, never the player: the grade rule smooths a climbable profile and classifies each 20 m sample (HISTORY.md §9–10).
- **Rendering.** MapLibre draws the static world from our own GeoJSON; a Canvas 2D overlay draws everything that moves or is drawn by the player, on MapLibre's `render` event and on each tick. The map never pitches or rotates, so the overlay projects with an affine map of Web Mercator calibrated once a frame, keeps line outlines between frames (re-offset only on zoom, translated on pan), skips what is off screen, and does not repaint a still, paused game (§5).
- **Saving** ([model/save.js](model/save.js)): *Save* downloads one gzipped `.otomig` file holding the game **and its map**; *Load* opens one, anywhere. There is no autosave: Load and Main menu ask with a red second click, and closing the tab asks, while anything is unsaved. Every imported map stays in IndexedDB as one of the **Areas** on the new-game screen. Passengers are not saved; line routes are re-derived on load.
- **Play-testing:** the **`** key opens the tuning panel — live sliders for passenger behaviour and money, kept across reloads, *Copy changes* gives the list of new defaults. Alex retunes balance himself this way; add new constants to `TUNABLES` and report findings rather than retuning (HISTORY.md §15).

## 4. Decisions in force

**From Alex, standing:**
- No win condition; a good network settles into balance, and a place that supports only a bus line or two is fine.
- New features need **visible cause and effect**, **real place names** (never "Stop 3"), and little complexity; disruptive extras must be simple and toggleable ([HANDOFF_features.md](HANDOFF_features.md)).
- **Never rely on players knowing road classes**: buses, stops and ferry ramps stay allowed on any road, motorways included.
- Saving is the `.otomig` file only; no autosave; old browser saves dropped; only current files need to open (Dec 19).
- **A proof of concept, for few players** (Dec 31). Each player's browser asks the public OSM services itself — Overpass counts per IP, so a player is nowhere near its limits; Nominatim counts the whole site (1 request a second), which the game's light use fits. Overpass servers that welcome apps are asked first, overpass-api.de (OSM community only) last. **If OTOMIG ever has many players, switch `REGION.OVERPASS_SOURCE` to `'file'`**: players copy the square's query, run it once themselves, and open the file; the game asks Overpass nothing. Built and tested (logic and browser suites), and tried end to end on Meganisi: a 0.75 MB file, the region built in 7 s.
- The coastline's steps at street zoom are accepted — don't spend a session on them.

**Costs and figures** (Phase 0, all Alex's, HISTORY.md §3): tram on-street €15M/km; tunnels metro €80M/km, train €120M/km; loans 3/6/12 years at 4/6/9%. The spec's cruise speeds and capacities are right once dwell is counted, and `tests/run.js` guards their relationships. Population: `M2_PER_RESIDENT` 40 puts central Athens within 0.5% of its real density.

**Spec amendments:** buildings are drawn and their outlines kept; unmapped buildings are filled from Overture; the seasonal profiles multiply the population, not trip rates; the dot rule above (HISTORY.md §3, §13, §16).

**Worth not relitigating** — each with its reasoning in HISTORY.md: off-road ends pinned to the street and via-points keyed by stop pair (§9); metro may join train track but not the reverse, free rail ends pinned, water clearance a hard floor for trains, rail lines pay nothing for track and cannot be dragged (§10); two kinds of Overpass failure — a 429 keeps the full retry ladder, a 504 or a 200 with a `remark` gets one retry and then subdivision (§3 item 19); Undo refunds in full, Bulldoze half (§18); the heat map scaled to the region's peak, served or not (§18); MapLibre v5.24.0, not v6 (RESEARCH.md §5).

**Back-compatibility that stays**, because Alex's files need it: regions of import version 2 inside save files (contour specks pruned on load, in `model/region.js`), ledgers with loans in one row (`renamedLoans`), saves without `monthNets`. A file in a shape the game no longer reads is refused in words.

## 5. Performance — measured Dec 19 2026

`tools/probe-perf.js` on Alex's `athens.otomig` (6 km, 13 lines, 319 stops, 104 vehicles, 8,748 route points, ~250 people waiting), headless Chromium, the game's own JavaScript only:

| | before | after |
| --- | --- | --- |
| overlay draw, street level | 10.3 ms (p95 16.8) | **1.7 ms** (p95 3.4) |
| overlay draw, zoomed out | 7.0 ms (p95 14.2) | **2.7 ms** |
| `Game.tick` at 4× | 0.2 ms, **p95 193 ms** | 0.1 ms, p95 0.8 ms |
| one 60 Hz frame of play | 9.3 ms, **p95 178 ms** | 0.1 ms, p95 3.9 ms |
| finish a line; the tick after | 115 ms; 214 ms | 44 ms; 21 ms |
| main thread busy, paused / at 4× | 100% / 100% | **20% / 62%** |
| 4,000 ticks of Athens, in Node | 418 s | **1.7 s** |
| open the file | 8.3 s | ~6 s |

What made the difference, each its own commit: the demand table no longer rebuilds on every give-up (the 200 ms hitch), the overlay keeps its line geometry and projects with a calibrated affine map, one draw per frame instead of two while the map moves, no repaint of a still game, a HUD that writes only what changed. **Simulation results are bit-identical**: the Athens, Lefkas and Patras saves replay 4,000 ticks to the same state hash before and after.

**What remains:** opening a city is dominated by MapLibre's workers indexing its buildings (~2.2 s of Athens's ~4 s map load, for ~50,000 polygons) — inherent to drawing every building; pre-tiled vector data would fix it and is costed and shelved in [RESEARCH_TILES.md](RESEARCH_TILES.md) §8. The overlay's remaining ~2 ms is mostly native canvas calls. A dense 15 km region is ~76 MB of JSON in IndexedDB; delta-encoded typed arrays would shrink it several times (RESEARCH_TILES.md §5.5) — not yet worth it at 6 km.

## 6. Known gaps

**Building:**
- A drag always wins over a click within 10 px of a bus or tram line; a hand that wobbles a pixel drags instead.
- The cost preview follows the cursor only while dragging a segment or drawing track, not while placing stops.
- Junctions are made only at the ends of new track; track drawn across existing track or existing rail crosses without connecting. Track cannot be edited, only bulldozed and redrawn; a track whose junction partner is bulldozed becomes a silent dead end.
- Lines sharing only part of a track are not offset side by side.
- The height-profile strip can hide track being drawn near the bottom of the screen.

**Simulation:**
- Dots appear at random times, even for a timetabled line.
- `revalidateDots` releases passengers aboard a deleted line at the next stop rather than somewhere sensible.
- No intercity train is drawn; intercity calls continue at a station no line serves.
- A tram on a one-way street pays for track both ways where the way back runs elsewhere (right for a tram).

**Economy and UI:**
- The finance panel is one panel, not separate Finances and Loans; Hard's countdown says nothing about loans.
- No "type the population" field where Nominatim has none.

**Data:**
- Building multipolygon relations are not imported (malls, courtyard blocks: 166 against 30,686 ways in 4 km of Athens).
- Overture footprints newer than its OSM snapshot are not de-duplicated against OSM.
- Overpass timing is unpredictable — read import figures as "minutes, variable".
- Most roads in small places have no name, so stops there are "Stop 1, Stop 2…" — the first item of [HANDOFF_features.md](HANDOFF_features.md) (place names) fixes it.

## 7. Documents

- [HANDOFF_features.md](HANDOFF_features.md) — **next**: making it more fun, Alex's verdicts and answers.
- [HANDOFF_cleanup.md](HANDOFF_cleanup.md) — the Dec 19 clean-up brief, with Alex's answers; done (§5 above).
- [HISTORY.md](HISTORY.md) — everything before, cited by section.
- [HANDOFF_ferries.md](HANDOFF_ferries.md) — ferries: the brief, Alex's decisions, what was built and measured (§8). Done.
- [RESEARCH_TILES.md](RESEARCH_TILES.md) and [HANDOFF_maptileresearch.md](HANDOFF_maptileresearch.md) — Phase R, whether to move to vector tiles: no. Done.
- [RESEARCH.md](RESEARCH.md) — Phase 0: Mini Metro and Cities: Skylines, every cost and speed checked, the endpoint policies.
- `Open Transit On Map Info Game — Build Prompt & Design Spec.md` — the design spec.
