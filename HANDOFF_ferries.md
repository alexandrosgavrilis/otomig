# HANDOFF_ferries.md — making ferries the fifth mode

Written Dec 18 2026, for the session that builds ferries. Read [HANDOFF.md](HANDOFF.md) first as always; this file is the brief for this one piece of work. **The open questions in §6 are Alex's to answer before or while building** — the ones marked *blocking* change what gets built.

---

## 1. Where it stands

Only groundwork exists (HANDOFF.md §17, Oct 16 2026). Alex then: "pave the way for ferries in a very basic way, but don't add anything major."

| exists | where |
| --- | --- |
| Ferry as a **planned** mode: a disabled toolbar button, *Ferries are planned for a later version*; the 5 key does nothing | `PLANNED_MODES` in [config.js](config.js), [ui/toolbar.js](ui/toolbar.js) |
| `FERRY` — **placeholder, unsourced** figures: 250 people, 28 km/h, 180 s dwell, €6M a boat, €1.2M a year to run, €2M a terminal, 800 m catchment, terminal within 60 m of water | [config.js](config.js) |
| Ferry deliberately **absent from `MODES`**, so nothing that loops over modes meets it half-built | — |
| Sounds, already made and levelled: `new-line-ferry.mp3`, `loop-ferry.mp3` | [soundfx/](soundfx/), listed in [ui/sound.js](ui/sound.js) |
| Tests: the four playable modes, ferry planned and not in `MODES`, the placeholders present; the button disabled, 5 ignored | [tests/phase7.js](tests/phase7.js), [tests/browser.js](tests/browser.js) |

The spec ([Open Transit On Map Info Game — Build Prompt & Design Spec.md](Open%20Transit%20On%20Map%20Info%20Game%20—%20Build%20Prompt%20&%20Design%20Spec.md)) lists ferries under *out of scope for now* as "the most natural fifth mode later", for islands and the lifeline-subsidy idea — the coverage subsidy is modelled on Greek lifeline ferry support.

---

## 2. What Alex has decided (Dec 18 2026)

- **Capacity: as the *Meganisi II*** (Lefkada–Meganisi). Alex: ferries of that type share similar loading capabilities. Researched below: **300 passengers**.
- **The look**: his drawing, `8.png` in this session's images — described exactly in §4. **Twice the size of a bus.**
- The dark rectangle in the middle (not the one that overhangs) is the **load indicator**: it fills as the bus's dark bar does.
- **Front to the left** of the drawing, back to the right.
- **Ferry lines are dashed on the sea** (Q6 answered).
- **Size (Q1, answered):** at every zoom, **twice as long and twice as wide as a bus** — 26 × 14 px at scale 1, scaled with zoom exactly as other vehicles are. Real ferries are bigger still, but more would look odd in the game.
- **Routes (Q5, answered):** found **automatically between the terminals** the player clicks, **routing intelligently round islands and other obstacles**, keeping **at least 100 m from anything that isn't a terminal**. That distance is a tunable: it may need lowering later so boats can dock in marinas.
- **Terminals (Q7, answered):** **simple ramps**, connected to the **existing road network**, placed **where a road comes down close enough to sea level** — §5.2.
- **Ferries may also run on sufficiently large rivers** — decided algorithmically (§5.3, *Which water is wide enough*). Q12 (lakes) follows from the same rule.
- **The main menu changes a little** — §5.8: a small light-blue sea triangle in the top-left corner, opposite the corner with the menu buttons, with a dashed semicircular ferry line and a ferry coming in from the open sea and leaving again. **It must not cover the logo, and the logo does not move.**

---

## 3. The research: *Meganisi II*

| | | source |
| --- | --- | --- |
| **Passengers** | **300** | the operator's homepage, counter block "Επιβάτες": `data-to-value="300"` |
| Cars | 60 | same block, "Αυτοκίνητα" |
| Crossing | 3.8 nautical miles, 25 minutes (Nydri–Spilia) | same block |
| Ship | IMO 8968959; 55 m long, 14 m beam; built 1997; Greek flag | VesselFinder |
| Type | Ε/Γ–Ο/Γ: passenger and car ferry; also two-wheelers, trucks, parcels; indoor saloon | operator |
| Fares | passenger €1.70, car €12.90, truck €3.90/m | operator |
| Season | in January and February the route is run by another vessel | operator |

- The operator's counters are filled in by JavaScript, so a plain fetch reads them as 0; the targets are in the page source as `data-to-value`. Re-check by reading the source, not the rendered page.
- **Speed, derived:** 3.8 nm in 25 minutes is **9.1 knots ≈ 17 km/h door to door**, berthing included. Its cruise speed is not published in any source found; small Greek car ferries of this size cruise at roughly 10–12 knots (19–22 km/h) — **an estimate, unsourced**. The placeholder's 28 km/h (15 knots) is too fast for this kind of boat.
- Sources: [ferryboatmeganisi.gr](http://ferryboatmeganisi.gr/en/homepage/) (operator), [VesselFinder, IMO 8968959](https://www.vesselfinder.com/vessels/details/8968959), [Maritime Optima](https://maritimeoptima.com/public/vessels/pages/imo:8968959/mmsi:237364100/MEGANISI_II.html) (413 t deadweight), [Lefkada travel blog](https://blog.lefkada-rentals.com/ferries-from-lefkada-nidri-to-meganisi/) (route, frequency).
- **Still to research**, as Phase 0 did for the other four modes ([RESEARCH.md](RESEARCH.md)): a ferry's price, its running cost a year, and a terminal's or a pier's cost. The placeholders (€6M, €1.2M, €2M) are guesses.

---

## 4. The vehicle, from Alex's drawing

The drawing is 141 × 85 px with the ship 105 × 50 px inside it (x 15–119, y 17–67), measured pixel by pixel. Front to the left:

```
 x: 15      35   36              73 74      88 89                 119
           ┌──────────────────────────┬──────┬───────────────────────╮
  ┌────────┤ ┌──────────────────────┐ │      │                        ╲
  │ front  │ │   load indicator     │ │bridge│   after-deck            │  ← hull 42 px tall
  │ block  │ │   (dark, 37 × 29)    │ │ 50px │   (a shade lighter)     │
  └────────┤ └──────────────────────┘ │ tall │                        ╱
           └──────────────────────────┴──────┴───────────────────────╯
```

| part | where in the drawing | size | colour in the drawing | in the game |
| --- | --- | --- | --- | --- |
| front block | x 15–35, centred | 21 long × 22 tall — half the hull's height | pale `#AEC7CC` | the line colour, lightened (`shade(color, +0.35)`) |
| hull | x 25–119 | 42 tall, the back end rounded | `#79918B` | the line colour, outlined like other vehicles |
| load indicator | x 36–73, y 29–57 | 37 × 29 | dark `#2A4A53` | fills with the load, `shade(color, −0.4)`, as the other vehicles' bars do; empty shows the hull through it |
| bridge | x 74–88 | 14 wide × **50 tall — overhangs the hull** above and below | `#546D71` | `shade(color, −0.25)`, outlined |
| after-deck | x 89–119, rounded end | 31 long, 35 tall | a shade lighter `#849790` | `shade(color, +0.08)` |

**Size — decided (Q1):** a bus is 13 × 7 px at scale 1 (`CONSISTS.bus` in [render/shapes.js](render/shapes.js)); a ferry is **twice as long and twice as wide: 26 × 14**, at every zoom (the same `zoomScale` as every vehicle). The drawing is 2.5 : 1, so it is stretched to 1.86 : 1: scale its x by 26/105 and its y by 14/42 (the hull's height). The parts then come out at, in px at scale 1: front block 5.2 long × 7.3 tall; hull 14 tall; load indicator 9.2 × 9.7; bridge 3.5 wide × **16.7 tall** (still overhanging the 14 px hull); after-deck 7.7 long, 11.7 tall, rounded end.

**How to add it:** a `ferry` entry in `CONSISTS` — one rigid piece, so its own body kind, e.g. `{ body: 'ferry', length: 26 }` — and a branch in `carPath`/`drawVehicle` that draws the five parts in the piece's local frame (front = +x, so the drawing is mirrored: its left is our +x). The load fill clips to the indicator rectangle instead of the whole outline. The direction chevron: none in the drawing — Q4. Everything else (placed by its two ends on the route, `poseAlongRoute`, turning at the end of a line) already works for any mode.

Note: [render/shapes.js](render/shapes.js) says every vehicle's ends look alike "because vehicles run both ways". The ferry does not: on a line that turns back, the drawing turns round with it (the pose's bearing flips), which reads as a boat turning — fine, but worth knowing.

---

## 5. What has to be built

Ordered roughly as it should be done. File references are to today's code.

### 5.1 Figures and lists — [config.js](config.js)
- Move `'ferry'` from `PLANNED_MODES` to `PLAYABLE_MODES` (toolbar order and the **5** key follow).
- `MODES.ferry` = `{ capacity: 300, cruiseKmh, dwellS }` — 300 per §3; speed per Q8; dwell: the placeholder 180 s is reasonable for a car ferry, Alex to confirm.
- `COSTS.VEHICLE.ferry`, `COSTS.RUNNING_PER_VEHICLE_YEAR.ferry`, `COSTS.STOP.ferry` (the terminal), from research.
- `DEMAND.CATCHMENT_M.ferry` (placeholder 800 m — people walk further to a ferry), plus its tuning slider and label (`sim/tuning.js`, `STRINGS.tuning.labels`) — Alex tunes on the panel (memory: add new tunables).
- `RENDER.STOP_RADIUS_PX.ferry` (a terminal: 7, like a station?).
- Retire the `FERRY` placeholder block once its figures have homes; the `tests/phase7.js` ferry-groundwork assertions change from "planned and absent" to "playable".

### 5.2 Terminals — [model/network.js](model/network.js), [sim/game.js](sim/game.js)
**Decided (Q7): a terminal is just a ramp** — a slipway where boats tie up and people and cars walk or drive on — **joined to the existing road network, where a road comes down close enough to sea level.** No piers or harbour works are built; existing OSM terminals are not required (`amenity=ferry_terminal` could still suggest spots, optional).

**Where a click may put one:**
1. **On a road** — snapped as a bus stop is (`RoadIndex.snap`), so passengers walk to it along streets like to any stop. Every road class should count (memory: players don't learn road classes).
2. **Low enough:** the terrain height at that road point ≤ `FERRY_RAMP_MAX_HEIGHT_M` — a few metres, e.g. **5 m** — a tunable. A coast road on a cliff fails; a harbour front passes.
3. **At the water:** within `terminalShoreM` (60 m placeholder) of **navigable** water (§5.3's clearance rule, measured with the approach-corridor allowance) — not just any wet cell, or a ramp on a creek would be accepted and then have no route out.
4. The ramp itself: a point on the shoreline nearest the road point, where the boat ties up; the terminal's stop is drawn at the road end, its ramp — if drawn at all — a short stroke from the road down to the water.

**Measuring "close to sea level", carefully:** the height grid is 30 m a cell from SRTM-class data, coarse and noisy along coasts, and `settleSea` lowers open sea to `REGION.FLAT_SEA_DEPTH_M` (−1 m). Sampling `heightAt` at the road point blends land and sea cells near the shore. Safer: the **lowest height within ~30 m of the road point that is still land** (`!isSea`), or the road point's height bilinearly sampled — try both on a real coast (Nydri's quay, Lefkada town's waterfront, and a cliff road for a refusal) before trusting either.

**Refusals, in words** (`STRINGS.errors`): "Too far from the water", "Too high above the sea for a ramp", "No water wide enough for a ferry here".

**Cost:** a ramp is cheap next to a station — `COSTS.STOP.ferry` to be researched (a concrete slipway; the placeholder €2M "terminal" is too much for a ramp). Maintenance follows from the cost as for every stop.

Today `addStop` branches `isRail(mode)` → `addStation`, else road snapping; the ferry branch is road snapping **plus** the two checks above.

### 5.3 Routes over water — new, e.g. `build/water-routing.js`
The counterpart of `RoadIndex.stopPath` for roads and track routing for rail. Today `Network.routeSegment` branches `isRail` (track) and otherwise roads. Ferry: a path between two terminals **over water only**.
- **The water:** the terrain grid is 30 m a cell (`terrain.cellM`), sea settled by `settleSea`; real imports also carry `region.sea` (polygons from OSM's coastline, HANDOFF §18) and `region.water` (inland water polygons). A grid A* over sea cells, then smoothed (string-pulling) into a polyline, is the plan from §17.
- **Risk — narrow water:** 30 m cells lose channels narrower than ~60 m. Lefkada's own canal is the obvious test. Rasterising `region.sea` at a finer resolution for routing, or letting a route squeeze through a one-cell gap, may be needed. Measure on a Lefkada import.
- **Seeding from OSM:** `route=ferry` ways are the real crossings, as existing rail seeds track (Phase 6). The Overpass query ([data/overpass.js](data/overpass.js)) has no ferry clause today; adding one is a new import field → bump `REGION.IMPORT_VERSION`, which re-fetches every cached region once when next chosen (as after HANDOFF §18). `amenity=ferry_terminal` nodes could likewise suggest terminal spots.
- How the player draws a route is Q5.

**Routing — decided (Q5):** automatic between the terminals clicked; round islands, headlands and anything else in the way; **never closer than 100 m to anything that isn't a terminal** (`MIN_FERRY_CLEARANCE_M`, a tunable — Alex expects to lower it one day so ferries can dock in marinas). "Anything" is land, and **piers and breakwaters too — decided, Dec 18 (Alex: piers by design must count as obstacles)**. Both jut into exactly the water a ferry approaches through. OSM maps them as `man_made=pier` and `man_made=breakwater` (also `man_made=groyne`), as lines or as areas; neither is fetched today, so the Overpass query needs a clause for them (→ `REGION.IMPORT_VERSION` bump), and the water raster marks them as land — a line drawn a few metres wide. A breakwater is a wall of rock or concrete built out into the sea to shelter a harbour from waves; a harbour's entrance is the gap between breakwaters, often well under 200 m, which the approach corridor has to get a ferry through.

- **The clearance is the rule below** (step 3), with the threshold set to 100 m rather than half a minimum width.
- **But a terminal is on the shore**, by definition closer than 100 m to land. So near each terminal of the route being found, the requirement has to relax: an **approach corridor** — within **500 m** of the terminal (Alex, Dec 18: first 300 m, then 500 m "to be safe", so a harbour mouth further out still lets a ferry through) the needed clearance falls linearly from 100 m to 0 at the quay — so a boat can come in to its own terminal and nowhere else close to land. The corridor applies only to the two terminals of the hop being routed, not to others on the way.
- **Consequence to tell Alex when it bites:** 100 m from each bank means a channel must be about **200 m wide**. Many rivers, and very likely Lefkada's canal, will be closed to ferries until the value is lowered; that is the setting doing its job, not a bug. The tuning panel slider is how to try smaller values.
- **No route** (an enclosed lake, or a strait narrower than 200 m) → the hop is refused with its own words ("No water route wide enough"), as `noRoadPath` is for buses.

**Which water is wide enough — rivers included (Alex, Dec 18 2026).** Ferries may run on sufficiently large rivers, not only the sea. The one rule that answers rivers, lakes, canals and the sea alike is **clearance**: how far a point of water is from the nearest shore.
1. Rasterise all water — the sea mask, `region.sea`, and every water polygon (rivers and lakes) — onto one fine grid; the building occupancy grid's 10 m (`REGION.OCCUPANCY_CELL_M`) is a natural choice and is already the game's finest raster.
2. A **distance transform** over it (two passes, chamfer or exact Euclidean, O(cells) — a 15 km region at 10 m is 2.25 M cells, done once at import or on first use and cached) gives each water cell its distance to land.
3. A cell is **navigable** if that clearance is at least `MIN_FERRY_CLEARANCE_M` — **100 m, Alex's figure (Q5)**, so a channel must be about 200 m wide; relaxed only in the approach corridors to the route's own terminals (above). A river narrower than that simply has no navigable cells.
4. **Big enough as a whole**, so a wide pond does not qualify: keep only navigable components (flood fill) of at least some area, or connected to the open sea — e.g. a component of ≥ 0.5 km² or touching the region's edge. Another tunable.
5. Route with A* over navigable cells, preferring clearance (cost rising near the banks keeps boats mid-channel), then smooth.

The same clearance decides **Lefkada's canal**, which §5.3's 30 m grid would likely lose. It also gives terminals their rule: a terminal must reach a navigable cell within `terminalShoreM`.

**The data gap for rivers:** the import fetches only closed `way["natural"="water"]` ([data/overpass.js](data/overpass.js):74). Rivers drawn as such ways come through; but **large rivers are usually mapped as multipolygon relations** (`natural=water` + `water=river` relations), which are not fetched, nor the older `waterway=riverbank` areas. River **centrelines** (`waterway=river`) carry no width, though some have a `width=*` tag and big ones `CEMT=*` (the European inland-waterway class: anything CEMT ≥ I carries boats) or `boat=yes` — useful hints, not a substitute for the area. So supporting rivers needs the query to fetch water **relations** too, assembled into rings (the coastline joiner in [data/coastline.js](data/coastline.js) already joins ways into rings), → `REGION.IMPORT_VERSION` bump. Test on a region with a real river (none of the Greek test regions has one; e.g. a stretch of the Danube, the Rhine, or the Thames in London).

### 5.4 Every place that asks "road or rail?"
Ferry is neither. Each of these needs a ferry answer (found by grep, Dec 18):

| file:line (today) | what it decides |
| --- | --- |
| model/network.js:46 `isRail` | used for: loop or out-and-back (`Line.loop`, :236), station vs stop (:364, :484), closing a line into a loop (:562), the refusal word (:600), segment routing (:649), track cost (:696) |
| model/network.js:656, :680 | tram-only street rules (grade) — skip for ferry |
| sim/game.js:249 | per-tick rail handling |
| sim/game.js:456, :486 | refusal words ("too far from road/track") |
| sim/game.js:956, :982 | save/load: road-mode loops, rail `closed` |
| render/overlay.js:125 `isRoadMode` | side-of-road offset, direction arrows, vehicles' side — ferry: no side offset |
| render/shapes.js:53, :85 | the line's inner pattern per mode (`drawLinePattern`) — ferry needs its own (Q6) |
| ui/toolbar.js:30 `RAIL_MODES` | *Build track* only for rail — not ferry |
| ui/panels.js:397, :415 | station panel and intercity switch — not ferry |
| `VEHICLES.SKIP_EMPTY_STOPS` | whether *Skip empty stops* applies |

Worth replacing the scattered `mode === 'metro' || mode === 'train'` with one helper per question (`isRail`, `isRoad`, `isWater`) in config while at it.

### 5.5 What should just work
Lines, vehicles and their spacing, the demand model and catchments, the passenger router with transfers (a ferry terminal beside a bus stop forms an interchange within `DEMAND.INTERCHANGE_M`), the economy and the coverage subsidy, saves, the Flows layer, the music (a ferry line counts as a line and as one more kind of transport toward the full tracks), the sounds (`new-line-ferry`, `loop-ferry` are already loaded by name). Verify each with a test rather than trusting this list.

### 5.6 Strings, legend, sounds
`STRINGS.toolbar.ferry` exists; the "planned" hint goes. The legend gains nothing unless the ferry line pattern needs explaining. The sound files exist; check their levels against the others in play.

### 5.7 The line on the map
**Dashed on the sea** (Alex). Every mode draws a solid line in its colour with its own faint pattern inside (`strokePath` + `drawLinePattern`, [render/shapes.js](render/shapes.js); the overlay's lines painter, [render/overlay.js](render/overlay.js)). A ferry line instead strokes dashes in its colour — `ctx.setLineDash`, with the dash length scaling with zoom like the line width. "On the sea": a ferry route is all water by construction (§5.3), so the whole line is dashed; if a route ever touches land (a terminal's last metres to the quay), that stretch could be solid — decide when routing exists. The same dashed stroke is what the menu's ferry line uses (§5.8), so the two match. Selected-line highlighting and side-by-side offsets for lines sharing a stretch should keep working with a dashed stroke — check both.

### 5.8 The main menu: a corner of sea with a ferry
Alex, Dec 18 2026. The main menu ([ui/main-menu.js](ui/main-menu.js), its scene [render/menu-scene.js](render/menu-scene.js), HANDOFF §35) already answers his original sketch except one part, left out "until there are ferries": a **blue corner**. Now:

- **A light-blue triangle in the top-left corner** — the counterpart of the land-beige triangle with the buttons, bottom right (`.mm-corner`, an SVG polygon edged in ink; the same treatment mirrored). "A tiny section": small, well under the buttons' 31.5% of the screen. Its colour: the sea's, `COLORS.water` (`#BFD9E8`), so it reads as the same water as on the map.
- **Inside it, a dashed semicircular ferry line** (§5.7's stroke) — a half-circle whose ends are both at the open sea, i.e. on the screen's edges (the top edge and the left edge), bowing in towards a terminal on the triangle's shore (its diagonal edge). A white terminal stop there, as on the other lines.
- **A ferry that comes and goes from the open sea**: it sails in along one half of the arc from off-screen, stands at the terminal a moment, and sails out along the other half — or turns back the way it came; either reads as "comes and goes". The menu scene's vehicles already run on pixel paths with a dwell at stops (`step` and `along` in menu-scene.js) and are drawn with `drawVehicle` — the ferry is one more line there, `mode: 'ferry'`, once §4's drawing exists. Its waiting passengers build up like the other stops'.
- **The logo stays exactly where it is and is not covered**: `.mm-logo` sits at `top: 3vh; left: 30vw; width: min(54vw, 980px)` ([style.css](style.css)). The triangle and everything in it must stay left of and above it — keep the triangle's right-hand point short of 30vw at the top edge, and test at the narrow and portrait layouts too, where the logo moves to `left: 5vw; width: 90vw` and the corner gives way to a band of buttons: there the sea corner probably has to shrink or go. Check with a screenshot at several sizes (the browser suite samples the menu already: `tests/browser.js`, "Main menu").
- `prefers-reduced-motion`: one still frame, as the rest of the scene does.
- The existing sample lines run under where the triangle will be (the red train and the purple metro start off the left edge); the sea should sit **over** the street grid but they can pass under it, as lines pass under the buttons' corner — or be rerouted a little. A judgement call on the screenshot.

### 5.9 Tests
- Logic ([tests/phase7.js](tests/phase7.js) or a new `tests/ferries.js`): a terminal refused inland and accepted on the shore by a road; a route that stays on water and goes round a headland; refused where no water connects; a line carries people across and they transfer to a bus; the save round-trips a ferry line; costs booked.
- The fixture ([fixtures/make-fixture.js](fixtures/make-fixture.js)) has a bay but no `region.sea` and no island. A ferry fixture needs water with two shores — perhaps an island added to the synthetic region; regenerating the fixture changes every pixel-sampling browser test, so check those after.
- Browser: drawing a ferry line by clicks; the vehicle drawn (sample its colours); the 5 key.
- **Live:** a Lefkada import (Nydri–Meganisi, 5–6 km square centred near 20.71, 38.69) is the real test — Alex's island. Overpass was flaky in December; `OVERPASS_MIRROR` in `tools/import-region.js` routes the import through VK's mirror.

---

## 6. Open questions for Alex

Recommendations given where there is an obvious default.

**Q1 — Size.** ~~Answered, Dec 18: twice as long and twice as wide as a bus, at every zoom~~ — §4.

**Q2 — Colours.** In the game every vehicle is its line's colour. The drawing's greys mapped to shades of the line colour (table in §4) — agreed? Or keep the drawing's grey-green as a fixed ferry colour, with the line colour elsewhere (e.g. the bridge)?

**Q3 — Cars.** *Meganisi II* takes 60 cars; the game has no cars. Ignore them (capacity 300 people), or count car space as extra people? *Recommend ignore.*

**Q4 — Direction mark.** Other vehicles carry a small white chevron for their direction of travel. The ferry's shape already shows its front — no chevron? *Recommend none.*

**Q5 — Drawing a route.** ~~Answered, Dec 18: automatic between the terminals, round islands and obstacles, at least 100 m from anything but a terminal (tunable, for marinas later)~~ — §5.3. Then confirmed: the approach corridor is **500 m** (raised from 300 m to be safe), and **piers and breakwaters count as obstacles** (Alex: by design they must).

**Q6 — The line on the map.** ~~Answered, Dec 18: dashed on the sea~~ — §5.7.

**Q7 — Where terminals may go.** ~~Answered, Dec 18: ramps joined to the road network where a road is close enough to sea level~~ — §5.2. Its two numbers (the ramp's height limit, 5 m suggested; its distance to water, 60 m) are tunables to settle in play. The original options, for the record:
- anywhere on the shore that a road reaches, at a building cost; or
- only at existing piers or OSM ferry terminals (free, like existing railway, Phase 6); or
- both: existing terminals cheap, new ones dear?

**Q8 — Speed.** *Meganisi II* averages 9.1 knots door to door (17 km/h). Cruise ~11 knots (≈ 20 km/h) with a 180 s dwell would reproduce its 25-minute crossing. Use that, or something faster for play?

**Q9 — Lines: loop or out-and-back.** Buses and trams loop; metro and train run out and back. A ferry naturally shuttles out and back (Nydri–Spilia–Vathi and back). *Recommend out-and-back, closable into a loop like rail.*

**Q10 — Money.** Ferry ticket the same base fare as everything else (€1.50), or its own (Meganisi: €1.70)? And should the coverage subsidy be more generous for ferries, as the spec's lifeline origin suggests (e.g. a higher subsidy share on ferry running costs)?

**Q11 — Beyond the region.** A ferry to a port outside the square (the mainland, another island) — like intercity trains calling from outside (Phase 6), or not at all for now? *Recommend not for now.*

**Q12 — Lakes.** ~~Follows from the river rule~~: any water wide enough and large enough (§5.3) — the sea, rivers and lakes alike. Alex to confirm the two thresholds (minimum channel width, minimum water area) once they can be tried.

**Q13 — Seasons.** The operator swaps vessels in January–February; the game's seasons already move population. Anything ferry-specific (fewer sailings in winter)? *Recommend nothing for now.*

---

## 7. Suggested order

1. Q1, Q5 and Q7 are answered; the remaining questions have defaults the session can go with, asking Alex as each comes up.
2. Research the remaining costs (§3) into [RESEARCH.md](RESEARCH.md); write the figures (§5.1).
3. The vehicle drawing (§4) and the dashed line (§5.7) — quick, visible, and checkable on a contact sheet like the consists of HANDOFF §43. Then the main menu's sea corner (§5.8), which needs only those two and no routing — a good early, visible piece.
4. Water routing (§5.3), measured on a Lefkada import — the hard part.
5. Terminals (§5.2), then the mode branches (§5.4).
6. Tests (§5.9), then Alex's play-test on Lefkas.

Acceptance, in the spirit of the phases' `ACCEPTANCE:` tests: on a real island import, a ferry line drawn between two shore terminals carries passengers across, they change to and from buses at the terminals, the money moves, and a reload restores it.
