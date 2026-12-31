# HANDOFF_features.md — making the game more fun

Written Dec 19 2026, after a spitball of what could make this proof of concept more fun, weighed against how much it would weigh on the player and how much work it is. **Alex's verdicts are below, and his answers to §4 the same day.** Read [HANDOFF.md](HANDOFF.md) first as always.

**[HANDOFF_cleanup.md](HANDOFF_cleanup.md) came first and is done** (Dec 19: the game measured and made quicker, saving to files only). Now this brief, in §7's order.

The bar, in Alex's words and verdicts: a feature must make cause and effect **visible** ("city growing around you … would confuse the player with no obvious sign as to why"), anything the player reads must **name real places** ("rather than a generic 'Stop 3 just opened'"), and extra complexity has to earn its place. Disruptive extras must be as simple as possible and toggleable.

---

## 1. Verdicts

| idea | verdict |
| --- | --- |
| **Headlines** — a news ticker reacting to the network | **Yes**, always with the right place name, never a generic stop |
| **Who's waiting** — on a stop's panel | **Yes**: how many wait to go where |
| **Follow a vehicle** — the camera rides along | **Yes**, paired with **plan a trip** (§3.3) |
| **Unserved pins** — markers over high, unserved demand | **Yes, worth a look**: an occasional pin over one or a few of the most wanting areas |
| **Milestones** | **Yes**, nice |
| **Poster export** — the network as an image to keep or share | **Worth looking into** |
| Ferries beyond the region, like intercity trains (ferry brief Q11) | **TBD, maybe** — fun to build |
| Weather: storms stop ferries, floods stop land transport | **Perhaps in future** — as simple as possible, more likely in winter (by hemisphere), **toggleable** (§5) |
| Destination shapes for dots (Mini Metro's circles and squares) | **Parked** — would have to come from nearby buildings, which the import does not classify; may yet be useful |
| Events (a cruise ship, a festival, a match) | No — "a bit much" |
| The city growing around good stops | **No** — an effect with no visible cause |
| Time-lapse of the network | No — lines would just appear, as play unfolds |
| Vehicle sizes per line | No — more complexity than it is worth |
| Day and night, rush hours | No — Alex chose seasons over it at the start for this reason |
| Road traffic, breakdowns, rival operators | No — heavy, and against the calm pace (the spec left them out) |

---

## 2. Groundwork first: real place names

Headlines, who's waiting, the pins and milestones all have to name places. Today a region knows **street names** (stops are named after their street) and its **own name** (town and district, from one reverse geocode, HISTORY.md §39). That is not enough:

- **Most roads have no name.** The Lefkada import (Dec 18) has thousands of road edges and **12 named streets**; nearly every stop there is plain *Stop*, numbered *Stop 1, Stop 2…* — exactly what Alex does not want read back to him.
- **Islands, villages and neighbourhoods have no name at all** in the region.

**Proposal:** import OSM's place names — `node["place"~"^(city|town|village|hamlet|suburb|neighbourhood|quarter|locality|island|islet)$"]`, plus `place=island|islet` ways and relations for islands mapped as areas — as `region.places` (`REGION.IMPORT_VERSION` 4: cached regions re-fetch once). Then one function, `placeOf(lon, lat)`, answers "where is this?": the island it is on if any, the nearest village or neighbourhood within a sensible distance, else the region's own town. Cheap: a few hundred nodes at most.

It pays twice: **unnamed stops get real names** — *Spartochori* instead of *Stop 3* — and every feature below has its words. Street names stay where they exist; the place could prefix them where two places share a street name.

---

## 3. What to build

### 3.1 Headlines
**A ticker in the top bar; clicking it opens a panel of past headlines — like Chirper in Cities: Skylines** (Alex). A short line of news at a time, reacting to what happened. Each is made from figures the game already tracks, and **each names a place** — or is not said at all.

- a line opened: *"New ferry links Nydri and Meganisi"* (the places at its ends, not its stops);
- a first: *"Spartochori gets its first bus"*, *"Meganisi is no longer cut off"* (the first lifeline to an island);
- trouble, gently: *"Passengers give up waiting in Vlychó"* (give-ups concentrated at a place), *"Ferry to Meganisi full to the rail"* (a line at capacity);
- good news: *"Ridership in Nydri doubles"*, *"The network pays its way for the first time"*, a season turning: *"Summer crowds reach Lefkada"*.

Built from a small set of triggers checked once a day, with a quiet interval so it never chatters. All text in `STRINGS`, so it can be translated (Greek, one day).

### 3.2 Who's waiting
On a stop's panel: **how many are waiting, and for where** — *"14 for Nydri harbour, 6 for Vlychó, 2 for Lefkada"* — counted in people (dots × people per dot), grouped by each passenger's destination, named by place. Every waiting dot already knows its origin, destination and route (`Dot.fromId`, `toId`, `route`), so this is a few lines in [ui/panels.js](ui/panels.js). The longest wait could sit beside each.

### 3.3 Follow a vehicle, and plan a trip
- **Follow:** click a vehicle — a bus, a tram, the ferry — and the camera rides with it until Esc or a drag; its line's panel opens. Vehicles cannot be clicked today; hit-testing them is new but small (their positions are known every frame).
- **Plan a trip** (Alex's pairing): a **toolbar tool — click a start, click a destination**; the game works out the best way — walk to a stop, ride, change, walk — and says how long it takes, **beside how long walking and driving all the way would**.
- **Driving and walking times, Alex's way:** route an *invisible bus* between the two points on the road graph and time it — the bus routing exists (`RoadIndex.shortestPath`). Walking is the same with an invisible "bus" **capped at 5 km/h and allowed on walkways**, ignoring one-way rules. Note: footways, paths and steps are **not imported** today (`ROAD_CLASSES` in [data/overpass.js](data/overpass.js) keeps roads only, pedestrian streets included), so either walk along the roads the region has — a fair approximation — or import footways too (a larger import, another re-fetch). Driving at what speed is a choice: the bus's 25 km/h cruise, or a car's by road class. The passenger router ([sim/routing.js](sim/routing.js)) already plans stop to stop with waits and changes; what is new is walking to and from the nearest stops and choosing the best pair. Then **Go**: a marked traveller makes the trip in the running game, the camera following it — waiting at the stop, boarding, crossing, changing — and the time it really took is shown on arrival. (`placeDot` already puts a passenger into the network; this one is followed and not counted as demand.)

### 3.4 Unserved pins
**Non-intrusive: once per in-game month, on a random day within a 10-day window** (Alex), a pin above **one or a few** of the areas with the most people and no stop in reach, saying so by name: *"2,300 people in Katomeri have no stop within walking distance"*. The demand model already maps unserved demand (`DemandModel.unserved`, the heat map's data); this clusters it, names each cluster with `placeOf`, and shows the top few for a while. Clicking one could glide the camera there. Dismissable, and gone once served.

### 3.5 Milestones
**Alex's list, and that's about it:**

- **1 million, 10 million, 100 million and 1 billion passengers transported** (`economy.transported`);
- **all modes of transport present** — all five running;
- **total line length**, a few milestones far apart: all lines combined, out-and-back lines counted once along their length whatever loops (`Line.lengthM` counts a loop's closing segment; an open line's length is its stops' segments once).

A toast when reached and a list in the menu, kept with the save. No rewards — recognition only, in keeping with a game with no win condition.

### 3.6 Poster export
**Alex: the map, the lines, a title, the date and a legend; square, the whole region zoomed out; interchanges marked as triangles.** A button that saves the network as an image worth keeping: the region's map (land, water, roads, buildings faint), every line in its colour and pattern, stops, interchanges as triangles, the region's name as the title, the date, a legend of lines by name. No vehicles, dots or UI. The map canvas and the overlay canvas are composed into one image at a higher resolution, framed to the region (or to the network), and downloaded as PNG. MapLibre needs to keep its drawing buffer for the capture (`preserveDrawingBuffer`, or capturing in its `render` event).

---

## 4. Alex's answers (Dec 19 2026)

1. **Place names** — yes: import them, and name unnamed stops with them too.
2. **Headlines** — a ticker in the top bar, which opens a panel of past headlines, like Chirper in Cities: Skylines.
3. **Plan a trip** — a toolbar tool; compare against driving and walking, both timed by an invisible bus on the roads (walking capped at 5 km/h, allowed on walkways) — §3.3.
4. **Unserved pins** — non-intrusive: once per in-game month, on a random day in a 10-day window.
5. **Milestones** — 1 million, 10 million, 100 million and 1 billion passengers; all modes present; a few, far apart, for total line length. "That's about it."
6. **Poster** — map, lines, title, date, legend; square, the whole region zoomed out; interchanges as triangles.

Still open: how often headlines may come at most; how many unserved pins at once (one, or a few) and for how long; the total-length milestones' figures (say 10, 50, 100, 250 km?).

---

## 5. Parked, with notes for later

- **Weather** (perhaps in future): a random chance each day of a storm (ferries do not sail) or a flood (some land lines stopped), more likely in winter — by hemisphere, as the seasons already are (`seasonMonth` in [config.js](config.js)). As simple as possible: a whole-region on/off for a day or two, announced by a headline, no damage, nothing to repair. A switch in Settings, off by default.
- **Ferries beyond the region** (TBD): a terminal on the region's edge could offer a service out, like intercity trains do from stations on existing rail ([sim/intercity.js](sim/intercity.js)).
- **Destination shapes** (parked): would need the import to classify buildings by use (it keeps outlines only), so dots could take the shape of where they are going.

---

## 6. Two more changes Alex noted (Dec 19 2026)

### 6.1 One way to save: the `.otomig` file
*"Saving a game needs to exclusively save the .otomig files. Having two different ways of saving and loading a game feels confusing."* Today there are two: a save (and an autosave each month) **in the browser**, listed under Load, and **save files** that carry the map ([model/save.js](model/save.js)). Keep only the files. What the browser keeps of imported places stays — it saves Overpass a re-import — but is shown for what it is: **"Areas"**, already-imported empty maps, named as now (town and district), to start a new game on.

To settle while building it: **autosave**. A browser cannot write a file without asking, so a monthly autosave cannot simply become a file. Options: drop it, and warn before leaving a game with unsaved changes; or, in Chromium browsers, after the first *Save* the File System Access API can write that same file again each month without asking (Firefox and Safari would fall back to asking). Old browser saves could be offered once as files to download before they go. This removes code, so it belongs with the clean-up ([HANDOFF_cleanup.md](HANDOFF_cleanup.md) §3.1).

### 6.2 Challenges: areas shipped with the game
*"Ship a few areas in forms of challenges … let's say 5 levels with existing goals? E.g. fixing a metro network, reaching certain ridership."* A level is naturally **a save file** — it already carries the map and can carry a network, broken or half-built — **plus goals**, checked from figures the game tracks (riders a day, coverage, passengers transported, money, months). Shipping them also means no Overpass request at all for those places.

**Is it allowed?** Yes, with conditions — the map data is OpenStreetMap's, under the **ODbL**:
- **Attribution**: "© OpenStreetMap contributors", as the game already shows; also Microsoft/Overture for gap-filled buildings (also ODbL) and the terrain sources, as now.
- **Share-alike**: a shipped area file is a *derivative database* of OSM, so it must itself be offered under the ODbL — say so in a notice beside the files (e.g. `levels/LICENSE`: "Map data © OpenStreetMap contributors, ODbL; buildings in part © Overture Maps Foundation, Microsoft, ODbL"). The repository being public already makes the data available.
- **Not a problem**: Overpass's usage policy is about load on its servers, which shipping files *reduces*; Nominatim's reverse lookup gave only a name.

Not legal advice — the OSMF's licence pages and community guidelines are the reference. Size: a 6 km area is a few MB of JSON and about 1 MB as a compressed save file, so five levels are a few MB in the repository.

To decide: the five places and their goals; whether levels sit on the main menu (*Challenges*) or among the Areas; whether a level's map is the 5 km minimum or smaller.

**Alex, Dec 31 2026:** *"in future updates, add pre-loaded overpass maps as levels, potentially with ridership goals. Major cities for example. Just like mini-metro."* — so levels are wanted, major cities among them, goals likely ridership.

**What is already in place for it** (Dec 31): the import can build a region from a supplied Overpass file instead of asking any server (`REGION.OVERPASS_SOURCE = 'file'`, `buildFileQuery`, `readOverpassFile`, the worker's `overpassFile`), and a save file already carries a whole region. So a level can ship in one of two forms:
- **a ready `.otomig` file** (region, and optionally a starting network) — opens instantly and fully offline through `restore`, nothing fetched at all; about 4 MB for 6 km of central Athens. It has to be rebuilt if `REGION.IMPORT_VERSION` moves on, or carried by the region migrations as Alex's files are. **The likely choice.**
- **the square's Overpass file** — the game builds the region from it as file mode does, so it always matches the current import, but still fetches elevation and Overture at play time, and a city's raw Overpass JSON is tens of MB.

Either way the files can live, like the soundtrack, in a repository of their own served by Pages, so this one stays small; with the ODbL notice of the list above. What is new to build: the level list and its menu, the goals (a `goals` block beside the save: riders a day, coverage, passengers, months, money), checking them from figures the game already tracks, and saying so when one is met.

---

## 7. Suggested order

0. ~~**The clean-up**~~ ([HANDOFF_cleanup.md](HANDOFF_cleanup.md)), including one way to save (§6.1) — done Dec 19.
1. **Place names** (§2) — the groundwork everything else speaks with; also fixes *Stop 1, Stop 2…*
2. **Who's waiting** (§3.2) — smallest, immediately useful.
3. **Headlines** (§3.1) and **milestones** (§3.5) — share their triggers and their words.
4. **Unserved pins** (§3.4).
5. **Follow a vehicle**, then **plan a trip** (§3.3).
6. **Poster export** (§3.6).
7. **Challenges** (§6.2), once the places and goals are chosen.

