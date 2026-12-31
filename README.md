# OTOMIG — Open Transit On Map Info Game

A transit sandbox with Mini Metro's look and drawing feel and Cities: Skylines' public-transport management, set on a real 15×15 km piece of the world from OpenStreetMap.

You draw bus, tram, metro, train and ferry lines. Passengers appear where people live and want to go. Money comes from tickets, coverage subsidies and advertising. There is no win condition — a good network settles into balance. Some places can only ever support a bus line or two, and that is fine.

> **A proof of concept.** OTOMIG is one person's experiment, and we do not expect it to see many players. It reads OpenStreetMap through free public services run by volunteers — each player's browser asks them directly, a few requests per imported region. Should it ever be used widely, the game will stop asking Overpass itself, and players will bring their own downloaded Overpass file instead. That switch is already built and tested (`REGION.OVERPASS_SOURCE` in [config.js](config.js), see "Data and attribution" below).

**Status:** every phase of the build plan is in (0–6 of 7, the seventh being polish) — region import, base map, the bus core loop (lines, passengers, transfers, money, save/load), trams with on-street track and off-road dragged segments, metro and train on track built through waypoints, the full economy (loans, the fare slider, a finance panel that adds up), and existing railways as free, ready-made track with intercity service. Ferries, the fifth mode, sail routes the game finds over the water between ramps the player puts on low roads at the shore. Wherever track leaves the street, the terrain decides where it tunnels and bridges, and a height-profile strip shows why while you draw. The import is verified against live OpenStreetMap data: a 5 km slice of central Athens imports in about 20 seconds and two Overpass requests. Since Dec 19 it is leaner and quicker: a city network plays without hitches and a paused game sits idle. Next are features that make it more fun — see [HANDOFF.md](HANDOFF.md).

## Playing it

**Online: [alexandrosgavrilis.github.io/otomig](https://alexandrosgavrilis.github.io/otomig/)** — GitHub Pages serves `main` as it is, so every push is the new version a minute or two later. Pages lets a browser keep a file for up to 10 minutes, so right after an update a hard refresh (Ctrl+Shift+R) makes sure no old module is mixed with new ones.

## Running it locally

No build step and no dependencies to install.

```bash
npm start          # node tools/serve.js 8000 — a no-cache server, so updates always load
# then open http://localhost:8000
```

Click **Use the test region** for a synthetic region that needs no network at all, or search a real place and import it. Regions default to 6 × 6 km; the slider reaches 15 km. A dense 5 km import takes about 20 seconds and two Overpass requests, a 10 km one about two minutes; rural areas are much faster. Overpass's own query time dominates and is variable, so an occasional retry in the progress text is normal.

**On screen:** a dot is one person in a town; in a big city it grows so that no more than about 200 are drawn, and the legend in the bottom-left corner says what a dot is worth. The **Flows** toggle draws where people on your network want to go, one arc per pair of stops. Buses running less often than every 10 minutes keep a timetable, and their passengers wait for them. Bus and tram lines work as in Cities: Skylines: a stop stands on the side of the road you click and serves traffic going that way, and every line heads back to its first stop — so a line up a road and back down it is its stops up one side, then down the other. Clicking the first stop again finishes the line; select a line with *Line / Stops* and click beside it to insert a stop. Buses and trams obey one-way streets (marked with black arrows), never turn round in the middle of a road, and skip stops nobody needs. A ferry terminal is a ramp: click a road that comes down near the water, and the game refuses it, in words, where the road is too high, the water too far, or the water too narrow for a ferry; click a second terminal and it finds the way across, at least 100 m from land, piers and breakwaters except as a boat comes in to its own ramp. Ferry lines are dashed, run out and back, and close into a loop like rail. A small place with an island gets its first ferry line to the island free — the Ferry button says FREE while it is to be had.

**Saving:** *Save* writes one compressed `.otomig` file holding the whole game — network, money and the map itself — which *Load* opens on any browser or device, nothing to import. There is no autosave: leaving a game with unsaved changes (Load, Main menu, closing the tab) asks first. Every map imported in this browser stays under **Areas** on the new-game screen, to start a new game on without importing it again.

**Play-testing:** press **`** in a game for the tuning panel — live sliders for passenger behaviour and money. Changes survive a reload, a red badge shows while any are active, and *Copy changes* gives the list of new values to make the defaults.

Serve it over `http://` — don't open `index.html` as a `file://` URL. ES modules, the import worker and the OSM services all need a real origin.

```bash
npm test               # 971 logic assertions, plain Node, no framework, no dependencies, ~5 s
npm run test:browser   # 247 assertions driving real Chromium (needs: npm install)
npm run test:live      # 25 assertions against a REAL import — hits live OSM services
npm run fixture        # regenerate fixtures/test-region.json
```

The browser suite serves the project on port 4001, loads the fixture and checks that the map genuinely renders — by sampling pixels, not by trusting MapLibre's `load` event. Screenshots land in `tests/screenshots/`. Playwright is a devDependency; `npm test` needs nothing installed.

`test:live` imports a real region from the live OSM services and is deliberately separate from the other two. It found two bugs the fixture never could — one that rendered every map as open sea, and one where Overpass reports failure as HTTP 200. Run it when the import path changes; don't loop it.

## How it is built

Plain JavaScript ES modules with JSDoc types. No TypeScript, no bundler, no framework. The only vendored library is MapLibre GL JS, pinned at v5.24.0 and copied into `vendor/` — [v5 rather than v6](RESEARCH.md) because v6 ships ESM only and would need a bundler.

- **MapLibre** draws the calm static world — land, water, roads, contour lines, heat map — entirely from our own imported GeoJSON, so the map works offline once a region is imported.
- **A Canvas 2D overlay**, synced to MapLibre's `render` event, draws everything that moves or that the player draws. Mini Metro's line patterns are far easier with a path and a stroke than with style rules.
- **A Web Worker** runs the import: Overpass parsing, building processing, elevation decoding and contour tracing.
- **The terrain decides where tunnels and bridges go**, not the player. Drag a tram line off the road, or draw metro or train track, and the grade rule smooths a profile the mode can actually climb, then classifies each 20 m sample as tunnel, bridge or at grade and prices it accordingly. Rail also has to respect the roads: it may cross them at 45° or more (each becomes a priced level crossing) but never run along them, and it bridges or tunnels motorways on its own.
- **IndexedDB** caches imported regions and autosaves. A region is fetched once and never again.

## Data and attribution

Map data © OpenStreetMap contributors, [ODbL](https://opendatacommons.org/licenses/odbl/). Roads, buildings, water, the coastline and existing railways come from the [Overpass API](https://wiki.openstreetmap.org/wiki/Overpass_API); place search from [Nominatim](https://nominatim.org/).

Where OSM has the roads but not the buildings — much of Greece outside its cities — the import fills the gap with Microsoft's ML building footprints, read from [Overture Maps](https://overturemaps.org)' buildings tiles (Overture Maps Foundation; Microsoft, [ODbL](https://opendatacommons.org/licenses/odbl/)). It fetches only tiles where OSM looks unmapped, and the footer credits them for any region that used them.

The typeface is [Sansation](https://fonts.google.com/specimen/Sansation) by Bernd Montag, under the [SIL Open Font License](vendor/fonts/OFL-Sansation.txt), served from `vendor/fonts/` so the game works offline.

Sound effects are from [Freesound](https://freesound.org), converted to mono mp3 and levelled to one loudness, in [soundfx/](soundfx/) with [their credits](soundfx/Attribution.txt). Most are CC0. Three ask for credit: *Jingle4h* by jochen1988 ([CC BY 3.0](https://creativecommons.org/licenses/by/3.0/), [source](https://freesound.org/s/420643/)), a new tram line; *Budapest_metro_loop_sound1* by csengeri ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), [source](https://freesound.org/s/108739/)), a selected metro line; and *13750 cargo train passing loop* by Robinhood76 ([CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/), [source](https://freesound.org/s/827942/)), a selected train line — **non-commercial only**, so it would have to be replaced if the game were ever sold.

The menu music is *Hot Skates* by Dry, from [Newgrounds](https://www.newgrounds.com), under [CC BY-NC-SA 3.0](https://creativecommons.org/licenses/by-nc-sa/3.0/) — re-encoded for the game and shared under the same licence ([music/Attribution.txt](music/Attribution.txt)). **Non-commercial only**, like the train loop.

The soundtrack in a game is nineteen tracks from Newgrounds, each under its own Creative Commons 3.0 licence, most of them **non-commercial** — every one is credited, with its licence, in the [soundtrack's credits](https://github.com/alexandrosgavrilis/otomig-music/blob/main/ATTRIBUTION.md). Where a licence allows derivatives, the game also plays a bassline and a bassline-with-instruments version split from the original, shared under the same licence. The music grows with the network: silence until a line runs, then the bassline and the instruments as the network serves more of the region's trips, per head; the full tracks also want most residents near a stop, a network that pays its way, and — in a city — more than one kind of transport. The tracks live in their own repository, [otomig-music](https://github.com/alexandrosgavrilis/otomig-music), served by GitHub Pages, so this one stays small; the game streams one song at a time. `npm run music` rebuilds it (HISTORY.md §36).

Elevation from [Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) on the Registry of Open Data on AWS — Terrain Tiles by Mapzen/Tilezen, from SRTM (NASA), 3DEP (USGS), GMTED2010 (USGS), ETOPO1 (NOAA) and other sources.

The game follows the OSMF usage policies for [tiles](https://operations.osmfoundation.org/policies/tiles/) and [Nominatim](https://operations.osmfoundation.org/policies/nominatim/): visible attribution, place search on Enter only (never autocomplete, which the policy forbids), one reverse lookup per import to name the region after its town and district, at most one request per second, results cached, and no tile prefetching or bulk download.

**Which Overpass server.** The import asks the public servers that welcome apps first — [Private.coffee](https://overpass.private.coffee) ("feel free to use our service in any project"), then VK Maps, then dresel.systems' continent servers where they cover the region — and **overpass-api.de only as the last resort**, since its policy reserves it for the OSM community and strongly discourages apps that only read OSM data. Whichever answers is kept for the rest of the import (HISTORY.md §48).

**Hosted publicly on GitHub Pages since Dec 31 2026, for few players.** Overpass's limits are per user — per IP address — and about 10,000 requests and 1 GB a day each ([Overpass commons](https://dev.overpass-api.de/overpass-doc/en/preface/commons.html)); an import is a handful of requests and a few MB, so a player importing regions is nowhere near them. What would not be fine is the game as a whole becoming the backend of a widely used app: the public servers are not meant for that. Nominatim's limit, by contrast, counts the whole site: one request a second across all players ([policy](https://operations.osmfoundation.org/policies/nominatim/)) — the game searches only on Enter, looks up one name per import and caches both. **If OTOMIG ever has many players**, set `REGION.OVERPASS_SOURCE` to `'file'`: the new-game screen then offers the square's query to copy, the player runs it once themselves at [overpass-turbo.eu](https://overpass-turbo.eu) or with curl — the one-off manual use the servers are for — and opens the file, and the game asks Overpass nothing. Opening a save file, an Area or the test region never asks Overpass anything either way.

## Documents

- [HANDOFF.md](HANDOFF.md) — the current state: how it works and is built, decisions in force, performance, known gaps, what is next. Read first.
- [HANDOFF_features.md](HANDOFF_features.md) — next: what makes it more fun, Alex's verdicts on the ideas, and the open questions.
- [HISTORY.md](HISTORY.md) — the story of the build up to Dec 19 2026, phase by phase; the why behind any decision, cited as "HISTORY.md §n".
- [HANDOFF_cleanup.md](HANDOFF_cleanup.md) — the Dec 19 clean-up: a leaner, quicker game, and saving to files only. Done.
- [HANDOFF_ferries.md](HANDOFF_ferries.md) — ferries: the brief, Alex's decisions, and what was built and measured (§8).
- [RESEARCH_TILES.md](RESEARCH_TILES.md) — Phase R: whether to move buildings and POIs to vector tiles. Answer: no — the payload figure that motivated it was decoded JSON, not transfer. Measured provider terms, schema contents, alignment and costs, with rerunnable probes in `tools/`.
- [HANDOFF_maptileresearch.md](HANDOFF_maptileresearch.md) — the Phase R brief, answered. Kept for its question numbering.
- [RESEARCH.md](RESEARCH.md) — Phase 0: what to borrow from Mini Metro and Cities: Skylines, every cost and speed figure checked against public sources, the endpoint policies, and the four disputed figures (since resolved).
- `Open Transit On Map Info Game — Build Prompt & Design Spec.md` — the design spec.
- [config.js](config.js) — every tunable number in the game. There are no magic numbers anywhere else.
