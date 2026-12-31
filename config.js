/**
 * OTOMIG — every tunable number in the game.
 *
 * Rule from the spec: no magic numbers anywhere else. If a value might ever be
 * argued about, it belongs here.
 *
 * Values marked [spec] come straight from the design spec. Values marked
 * [research] were pinned down in Phase 0 — see RESEARCH.md for the source.
 *
 * Four figures were disputed and are now resolved by Alex (Oct 10, 2026);
 * they are marked [C1]..[C4] at the value they were settled on. One further
 * value departs from the spec deliberately — `passengersPerDot` — and says so
 * where it is defined. Everything else matches the spec as written.
 */

// ─── Region and import ────────────────────────────────────────────────────────

export const REGION = {
  /**
   * Bumped whenever the import gains data a region needs. A region cached by
   * an older import is fetched afresh the next time it is chosen on the
   * new-game screen; a saved game keeps loading whatever region is cached.
   *
   *   1  Phases 1–6
   *   2  Oct 16 2026: narrow-gauge rail, one-way streets, buildings far from
   *      roads make no demand, the sea from OSM's coastline
   *   3  Dec 18 2026, ferries: piers and breakwaters, river areas, and water
   *      mapped as multipolygons (big lakes and rivers), with their islands
   */
  IMPORT_VERSION: 3,

  /** Region square side length, km. The new-game slider range. [spec] */
  SIZE_KM_MIN: 5,
  SIZE_KM_MAX: 15,
  /**
   * Default box side, km. Lowered from 10 after measuring the real cost of an
   * import: central Athens runs about 1.87 MB/km², so a 15 km box is 200–400 MB
   * and 10–20 minutes while a 6 km box is a few tens of MB and a few minutes.
   * The slider still reaches 15 km for anyone who wants it.
   */
  SIZE_KM_DEFAULT: 6,

  /**
   * Overpass is queried as a grid of tiles and merged. The grid is derived
   * from a target TILE SIZE rather than a fixed tile count, so chunk size
   * stays roughly constant whatever the region size.
   *
   * This matters because Overpass fails on area, not on region size. Measured
   * over central Athens: a 2 km box succeeds (7.5 MB, 18 s) while a 5 km box
   * returns 504 every time. With a fixed 3×3 grid a 15 km region would start
   * with 5 km chunks — all nine guaranteed to fail, each burning a full
   * 2+4+8+16 s retry cycle before subdividing, about four wasted minutes
   * before any real work. Deriving the count from a size that is known to
   * work avoids the whole pantomime.
   *
   * 2.5 km keeps a 6 km region at exactly 3×3 (unchanged), and takes a 15 km
   * region to 6×6 = 36 requests, which is inside Overpass's ~100/day
   * guidance for a regular user.
   */
  OVERPASS_CHUNK_TARGET_KM: 6,
  /** Cap on grid side, so one import can never fire hundreds of requests. */
  OVERPASS_CHUNKS_MAX: 8,
  /** Retry backoff for HTTP 429/504, ms. Doubles each attempt. [spec] */
  OVERPASS_RETRY_MS: 2000,
  OVERPASS_RETRY_MAX: 4,

  /**
   * How many times to re-send a query Overpass called *too heavy* (504, or a
   * 200 carrying a `remark`) before giving up so `fetchChunkAdaptive` can
   * subdivide the box instead.
   *
   * Deliberately much smaller than OVERPASS_RETRY_MAX. Re-sending an identical
   * too-big query mostly fails identically — asking for less is the only real
   * fix — but a 504 often is transient, so one retry is worth it. Measured: a
   * 10 km dense import cost 22 Overpass requests on the full ladder against an
   * ideal of 5.
   */
  OVERPASS_HEAVY_RETRY_MAX: 1,
  /**
   * Every keyless public Overpass server the import may ask, in order, each
   * passed over for the next when it is busy or down (Alex, Dec 18 2026,
   * after a day of overpass-api.de answering 502). From the OSM wiki's list
   * of public instances; each was checked to answer a browser (CORS) that
   * day. Whichever last answered is asked first next time.
   *
   * **The ones that welcome apps first, overpass-api.de last** (Alex, Dec 31
   * 2026). Their policies, as the wiki gave them that day: Private.coffee
   * "Feel free to use our service in any project, there is no rate limit in
   * place" (tell them first of a large-scale project); VK Maps "no requests
   * limitations"; dresel.systems four parallel queries per IP. overpass-api.de
   * is "for use by the OSM community only", and its use in apps that only
   * read OSM data "is strongly discouraged" — so it is only the last resort.
   * See OVERPASS_SOURCE for what happens if OTOMIG ever has many players.
   *
   * `covers` limits a server holding only part of the world to regions that
   * lie wholly inside one of its boxes, [west, south, east, north]. The
   * dresel.systems servers hold Geofabrik's continent extracts, updated
   * nightly; the boxes are drawn well inside each continent's edges, so a
   * region near a border simply does not use them.
   */
  OVERPASS_ENDPOINTS: [
    { url: 'https://overpass.private.coffee/api/interpreter' },
    { url: 'https://maps.vk.com/osm/tools/overpass/api/interpreter' },
    { url: 'https://maps.mail.ru/osm/tools/overpass/api/interpreter' },
    {
      url: 'https://ovp.dresel.systems/api/interpreter',
      // Europe: the north and west; Greece, Crete and western Turkey; southern
      // Spain; Sicily and Calabria. Clear of Russia and of North Africa.
      covers: [[-11, 38, 26, 71], [19, 34.7, 30, 42], [-10, 36, -1, 38], [12, 36, 19, 38]],
    },
    { url: 'https://ovp.dresel.systems/api-na/interpreter', covers: [[-170, 27.5, -66, 84]] },
    { url: 'https://ovp.dresel.systems/api-oc/interpreter', covers: [[112, -48, 180, -12]] },
    { url: 'https://overpass-api.de/api/interpreter' },
    { url: 'https://lz4.overpass-api.de/api/interpreter' },
    { url: 'https://z.overpass-api.de/api/interpreter' },
  ],
  /**
   * Where an import gets its OpenStreetMap data (Alex, Dec 31 2026).
   *
   *   'servers' — the game asks the public Overpass servers itself, in
   *               OVERPASS_ENDPOINTS' order.
   *   'file'    — the player runs the game's query for their square once,
   *               themselves (overpass-turbo.eu, or curl), and opens the file
   *               it gives; the game then sends Overpass nothing at all.
   *
   * OTOMIG is a proof of concept and does not expect many players, so it
   * asks the servers. Should it ever have many, switch this to 'file': the
   * public servers are not meant as the backend of a public app, while a
   * player's own one-off query is exactly what they are for. The rest of the
   * import — elevation, Overture's buildings, contours — is the same either way.
   */
  OVERPASS_SOURCE: 'servers',
  /** Seconds a player's own query may run, in 'file' mode: one query for the whole square. */
  OVERPASS_FILE_TIMEOUT_S: 900,
  /**
   * A player's file must hold at least this share of its points inside the
   * square (a little enlarged), or it is refused as another place's data.
   * Roads that cross the edge bring some points from outside.
   */
  OVERPASS_FILE_MIN_INSIDE: 0.5,
  /**
   * Abort a chunk that never answers. `fetch` has no timeout of its own, so a
   * silently-dropped connection would hang the import forever behind a frozen
   * progress bar. An aborted chunk is retried like any other failure.
   */
  OVERPASS_TIMEOUT_MS: 180000,
  /**
   * How many times a chunk may be split when Overpass refuses it.
   *
   * Measured against the live API: a 5 km chunk of central Athens returns
   * HTTP 504 every time — the public instance simply will not build it — while
   * a 2 km box of the same place succeeds in 18 s and 7.5 MB. A fixed chunk
   * count therefore cannot serve both a dense city and a quiet island, so a
   * chunk that fails is split into four and retried. Three levels takes a
   * 5 km chunk down to 625 m, which is far below anything observed to fail.
   */
  OVERPASS_MAX_SUBDIVIDE: 3,
  /** Same, for an elevation tile. Tiles are small, so this is generous. */
  TERRAIN_TIMEOUT_MS: 30000,

  /**
   * Terrarium elevation tile zoom. [research]
   * z12 gives ~30 m cells at 38°N, ~24 m at 52°N, and needs only 3–5 tiles per
   * side for a 15 km box. z13 is false precision: the source data is ~30 m SRTM.
   */
  TERRAIN_ZOOM: 12,
  TERRAIN_TILE_URL: 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png',
  /** Terrarium decode: metres = R*256 + G + B/256 − TERRAIN_OFFSET. [spec] */
  TERRAIN_OFFSET: 32768,

  /** Height grid cell size, m. Resampled from the terrain tiles. [spec] */
  HEIGHT_CELL_M: 30,
  /** Building occupancy grid cell size, m — one bit per cell. [spec] */
  OCCUPANCY_CELL_M: 10,
  /** Demand grid cell size, m. A 15 km box is 75×75 = 5,625 cells. [spec] */
  DEMAND_CELL_M: 200,

  /** Contour line interval, m, and the stronger emphasised interval. [spec] */
  CONTOUR_INTERVAL_M: 20,
  CONTOUR_MAJOR_M: 100,
  /**
   * Closed contour loops shorter than this are dropped. A single 30 m height
   * cell poking above a level traces a ~85 m diamond, and dozens of them were
   * scattered over hillsides like confetti (Alex, Oct 16 2026). Real hilltops
   * a contour map should show are far larger.
   */
  CONTOUR_MIN_LOOP_M: 250,
  /**
   * The sea traced from elevation — the fallback where OSM has no usable
   * coastline — is smoothed this many times (Chaikin), and rings smaller
   * than this many height cells are dropped. Both take the staircase and the
   * one-cell specks out of a 30 m grid.
   */
  SEA_SMOOTHING_PASSES: 2,
  SEA_MIN_RING_CELLS: 4,

  /** Sea is anything below this height. Terrarium includes bathymetry. [spec] */
  SEA_LEVEL_M: 0,
  /**
   * Depth given to open sea that the elevation tiles report as exactly 0 m.
   *
   * Terrarium does NOT always include bathymetry. Measured at Kiato, on the
   * Gulf of Corinth: 10,327 of 27,889 cells — the whole gulf — are exactly
   * 0.000 m, so the sea read as land and the grade rule would have run train
   * track across it at grade. Ground at or below sea level that connects to
   * the edge of the region is open sea; it is lowered to this so that the
   * map, the grade rule and every other "is this sea?" test agree. Any depth
   * below zero would do; it is never drawn or priced.
   */
  FLAT_SEA_DEPTH_M: -1,
};

/**
 * Filling in buildings OSM has not mapped, from Overture Maps.
 *
 * In much of Greece outside the cities, OSM has the roads but barely any
 * buildings: Kiato's 5 km box has 45, where Microsoft's ML footprints find
 * about 6,900 (HISTORY.md §12). Overture's buildings theme merges OSM with
 * those footprints and publishes them as one PMTiles archive on public S3,
 * read here by range request — keyless, CORS-open, ODbL like OSM.
 *
 * Only tiles where OSM looks unmapped are fetched, so a well-mapped city
 * costs nothing extra, and only Overture's non-OSM footprints are used:
 * OSM's own buildings still come from Overpass, with their tags.
 */
export const OVERTURE = {
  /** Names the latest release; release paths change, so never hard-code one. */
  STAC_URL: 'https://stac.overturemaps.org/catalog.json',
  TILES_URL: 'https://overturemaps-extras-us-west-2.s3.us-west-2.amazonaws.com/tiles/{release}/buildings.pmtiles',
  /** The archive's maximum zoom: ~1.2 km tiles at 38°N, 0.3 m precision. */
  ZOOM: 14,
  /**
   * A tile is treated as unmapped when OSM has fewer buildings than this per
   * km of road inside it. A built-up street has a building every 15–20 m on
   * each side, so 100+ per km; Kiato's tiles measured 0–3.
   */
  MAPPED_BUILDINGS_PER_ROAD_KM: 15,
  /** Abort a request that never answers, as for Overpass. */
  TIMEOUT_MS: 30000,
};

/** Nominatim place search, region-selection screen only. [research] */
export const NOMINATIM = {
  ENDPOINT: 'https://nominatim.openstreetmap.org/search',
  /** One reverse lookup per import names the region: its nearest town and district. */
  REVERSE_ENDPOINT: 'https://nominatim.openstreetmap.org/reverse',
  /** Seconds an import waits for that name before going on without it. */
  REVERSE_WAIT_S: 5,
  /** Policy maximum is 1 request/second. Never lower this. */
  MIN_INTERVAL_MS: 1000,
  /** Policy requires caching results our side to avoid repeat queries. */
  CACHE: true,
  /**
   * Policy forbids client-side autocomplete outright. Search fires on Enter.
   * This flag exists only to make the prohibition visible in code.
   */
  AUTOCOMPLETE: false,
};

/** Optional faded real-map underlay. [research] */
export const OSM_UNDERLAY = {
  TILE_URL: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
  SATURATION: -1,
  OPACITY: 0.35,
  /** Prefetching is forbidden by the OSM tile usage policy. Keep false. */
  PREFETCH: false,
};

// ─── Population and demand ────────────────────────────────────────────────────

export const POPULATION = {
  /** Floor area per resident, m². [spec] */
  M2_PER_RESIDENT: 40,
  /** Assumed levels when `building:levels` is missing. [spec] */
  DEFAULT_LEVELS: 2,
  /**
   * A building further than this from any road makes no demand: no residents,
   * no attraction (Alex, Oct 16 2026). It is still drawn and still blocks
   * track. It catches the sheds, barns and greenhouses that ML footprints
   * bring in, which stand in fields with no road to them; a house on a long
   * unmapped driveway is the case it gets wrong. A real stop needs a road to
   * stand on anyway, so demand nowhere near one could only ever be served by
   * rail, which is not where people live.
   */
  MAX_ROAD_DISTANCE_M: 100,

  /**
   * How the building-derived resident count is scaled for each seasonal
   * profile — the player saying what kind of place this is.
   *
   * The building model (footprint × levels ÷ 40 m²) is calibrated on central
   * Athens, where it lands within 0.5% of the real density, so `urban` is
   * 1 by construction and every other profile is expressed RELATIVE to it.
   * Outside a city the raw count overshoots several times (HISTORY.md §13):
   * Kiato's buildings, gap-filled from Microsoft's ML footprints, come to
   * ~50,000 residents for a real ~12,000.
   *
   * Each profile is the product of four parts. No single published "people
   * per building, urban vs rural" average exists — household size alone runs
   * from 2 to 9 across countries (UN DESA) — so the parts are taken from the
   * nearest published figures where there are any, and named as assumptions
   * where there are not. Kiato and Lefkada were used only to CHECK the result,
   * never to tune it; they are case studies, not the model (Alex, Oct 16 2026).
   *
   *   space     floor area per person, urban ÷ this profile. Rural homes are
   *             roomier: EU rooms per person 1.5 in cities against 1.7 rural
   *             (0.88, Eurostat via CBS); China 38.6 m² against 48.9 (0.79,
   *             NBS). Taken as 0.85.
   *   occupied  share of homes with usual residents, this profile ÷ urban.
   *             Lithuania's 2021 census: 80% rural, 86.5% urban (0.92).
   *             Athens itself was 73% (2021), and is already inside the
   *             calibration.
   *   storeys   ASSUMPTION. Most buildings outside a city carry no
   *             `building:levels`, and ML footprints never do, so they get
   *             the 2 calibrated in Athens. Rural houses average nearer 1.5.
   *   homes     ASSUMPTION. Share of footprints that are homes at all, rather
   *             than barns, garages, sheds or greenhouses. Footprint-based
   *             population studies agree that unadjusted rural models
   *             overestimate for exactly this reason, but publish no global
   *             share.
   *
   * Tourist is a resort town measured in the low season: `occupied` is low
   * because a resort's holiday homes are empty then (Greece's 2021 census:
   * 22.5% of all dwellings holiday or secondary, and more in resorts), and
   * `lowSeasonIsPermanent` makes the curve's lowest month equal the permanent
   * population, so every other month adds visitors on top of it.
   *
   * Overridden to 1 when a real population total was available
   * (`meta.populationScaled`), because that total already says how many.
   */
  PROFILE_HOUSING: {
    urban:       { space: 1, occupied: 1, storeys: 1, homes: 1 },
    // A university town is a town of flats; its curve empties it in summer.
    university:  { space: 1, occupied: 1, storeys: 1, homes: 1 },
    countryside: { space: 0.85, occupied: 0.92, storeys: 0.75, homes: 0.6 },
    // occupied 0.62 ≈ 45% of a resort's homes lived in year-round, against
    // Athens's 73%: an ASSUMPTION scaled from the national 34.5% unoccupied.
    tourist:     { space: 0.9, occupied: 0.62, storeys: 1, homes: 0.8,
      lowSeasonIsPermanent: true },
  },

  /** Attraction weight by building category. [spec] */
  ATTRACTION_WEIGHTS: {
    shop: 1.0,
    office: 1.0,
    school: 1.5,
    university: 1.5,
    hospital: 1.5,
    hotel: 1.0,
    residential: 0.2, // visiting
  },
  /** A standalone shop/amenity node with no building adds this much. [spec] */
  POINT_ATTRACTION: 50,

  /**
   * Which `amenity=*` nodes count as places people travel to.
   *
   * This is a CORRECTNESS filter, not a bandwidth one. Measured over a 1 km
   * box of central Athens: of 1,558 shop/amenity nodes, only 224 are dropped
   * — benches (34), waste baskets (43), recycling points (22), telephones,
   * ATMs, postboxes, parking entrances. That is just 2.9% of the import
   * payload, because the great majority of POI nodes in a city centre are
   * cafés, restaurants, shops and banks, which are all kept.
   *
   * The reason to do it is the demand model. Every POI node contributes
   * POINT_ATTRACTION, so before this filter a park bench generated as much
   * trip attraction as a bakery, and roughly 14% of all point attraction in
   * that sample was street furniture. In a suburb, where benches and parking
   * outnumber shops, the distortion is worse.
   *
   * Every shop is kept (a shop really is somewhere people go). Buildings are
   * unaffected — they come from `way[building]` with all their tags, so a
   * school building is still classified as a school whether or not `school`
   * appears here.
   */
  POI_AMENITIES: [
    // Education
    'school', 'university', 'college', 'kindergarten', 'library',
    // Health
    'hospital', 'clinic', 'doctors', 'dentist', 'pharmacy',
    // Food and drink — genuine all-day trip generators in a city
    'restaurant', 'cafe', 'bar', 'pub', 'fast_food', 'food_court',
    // Civic and cultural
    'townhall', 'courthouse', 'post_office', 'police', 'community_centre',
    'place_of_worship', 'theatre', 'cinema', 'arts_centre', 'museum',
    'conference_centre', 'social_facility',
    // Money and markets
    'bank', 'marketplace',
  ],
};

export const DEMAND = {
  /** Transit trips produced per resident per day. [spec] */
  TRIPS_PER_RESIDENT: 0.4,

  /** Walking catchment radius by mode, m. [spec] */
  CATCHMENT_M: { bus: 400, tram: 400, metro: 600, train: 600, ferry: 800 },

  /** Distance decay f(d) = e^(−d / DECAY_KM), zeroed below WALK_FLOOR_M. [spec] */
  DECAY_KM: 3,
  WALK_FLOOR_M: 800,

  /** Fare elasticity: demand scales by (price multiplier) ^ FARE_EXPONENT. [spec] */
  FARE_EXPONENT: -0.3,

  /**
   * How many real passengers one visible dot stands for.
   *
   * The spec fixes this at 10, which is right for a big city and wrong
   * everywhere else. Small places get one person per dot, always (Alex, Oct 16
   * 2026): a village really does have only a handful of people on its buses
   * at any moment, and showing them as they are is the honest picture. The
   * dot only grows to LIMIT how many are drawn in a big place.
   *
   * The rule: a well-built network should show at most about
   * VISIBLE_DOTS_TARGET dots at once, at the region's year-round population.
   * Not the busiest month: sizing for August gave Lefkada town, a Tourist
   * place of ~10,000 real people, two people per dot, which is exactly what
   * small places should not get. A Tourist August runs over the target
   * instead, which "about" allows. By Little's law the dots
   * on screen are (trips per second × time each trip lasts) ÷ dot size, so
   * this needs one measured figure: how many dots a well-built network shows
   * per resident at one person per dot. Measured on the fixture town with a
   * bus grid covering three-quarters of its residents: 2.8 per 1,000
   * (HISTORY.md §16). With every resident covered it was 5.4, so a network
   * that covers absolutely everyone can reach about twice the target.
   *
   * The dot is a whole number of people, fixed at the start of a game, and
   * never larger than a bus: a dot has to fit in the smallest vehicle.
   *
   * [spec, amended twice — see HISTORY.md §3 and §16]
   */
  VISIBLE_DOTS_TARGET: 200,
  VISIBLE_DOTS_PER_1000_RESIDENTS: 3,
  PASSENGERS_PER_DOT_MIN: 1,
  PASSENGERS_PER_DOT_MAX: 50,

  /** Walking speed between stops in an interchange, m/s. [spec] */
  WALK_SPEED_MS: 1.2,
  /** Stops within this distance form one interchange, m. [spec] */
  INTERCHANGE_M: 150,
};

/**
 * Twelve monthly multipliers, one curve per profile. [spec]
 *
 * Applied to the POPULATION, not to trip generation (Alex, Oct 16 2026): a
 * tourist town in August has more people in it, who make trips at the usual
 * rate. For the number of trips the two are the same arithmetic; the
 * difference is that residents shown in a stop's catchment, the heat map and
 * everything else that counts people now swell and shrink with the season.
 *
 * January is index 0 in the NORTHERN hemisphere. `seasonalMultiplier` shifts
 * every curve by six months south of the equator, and shifts Tourist by six
 * more for a winter-peak resort.
 */
export const SEASON_PROFILES = {
  urban:       [1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 0.9, 0.75, 1.0, 1.0, 1.0, 0.95],
  tourist:     [0.5, 0.5, 0.6, 0.8, 1.1, 1.6, 2.3, 2.5, 1.6, 0.9, 0.5, 0.5],
  university:  [1.0, 0.9, 1.0, 0.95, 1.0, 0.8, 0.5, 0.45, 0.9, 1.05, 1.05, 0.8],
  countryside: [0.9, 0.9, 0.95, 1.0, 1.0, 1.05, 1.15, 1.25, 1.0, 0.95, 0.9, 1.0],
};

// ─── The two clocks ───────────────────────────────────────────────────────────

export const CLOCK = {
  /** Sim time per real second at 1×. [spec] */
  SIM_SECONDS_PER_REAL_SECOND: 20,
  /** Real seconds per in-game calendar day at 1×. [spec] */
  REAL_SECONDS_PER_DAY: 10,
  /** Available speed multipliers. 0 is pause. [spec] */
  SPEEDS: [0, 1, 2, 4],

  /** Hours of service represented by one calendar day. [spec] */
  SERVICE_HOURS_PER_DAY: 18,

  /**
   * The bridge between the clocks. One calendar day shows
   * SIM_SECONDS_PER_REAL_SECOND × REAL_SECONDS_PER_DAY = 200 sim seconds of
   * operation, treated as a true-rate sample of a typical moment. Daily totals
   * (tickets, advertising, passengers transported) multiply by:
   *   S = 18 h × 3600 ÷ 200 = 324
   * Live counts — waiting now, on board now — are never scaled. [spec]
   */
  get DAILY_SCALE() {
    const simSecondsPerDay = this.SIM_SECONDS_PER_REAL_SECOND * this.REAL_SECONDS_PER_DAY;
    return (this.SERVICE_HOURS_PER_DAY * 3600) / simSecondsPerDay;
  },

  /** Fixed simulation timestep, ms of real time. */
  TICK_MS: 50,

  /**
   * A line's riders per day are averaged over enough days to see this many
   * of its full cycles, at most RIDERSHIP_MAX_DAYS. A day shows only 200 sim
   * seconds, less than one round trip of an infrequent line, so a single day
   * catches a whole boatload or nobody: a ferry carrying 60 read 19,440 a
   * day, then 0 (Alex, Dec 18 2026). Until a full cycle has been seen, the
   * panel shows no figure.
   */
  RIDERSHIP_CYCLES: 2,
  RIDERSHIP_MAX_DAYS: 60,
};

// ─── Vehicles ─────────────────────────────────────────────────────────────────

/**
 * The modes a player can build, in toolbar and keyboard order (1–5), and any
 * planned but not built yet. A planned mode shows as a disabled button, the
 * way each mode did before its phase shipped: a dead button that names the
 * plan tells the player more than a missing one. None is planned now.
 */
export const PLAYABLE_MODES = ['bus', 'tram', 'metro', 'train', 'ferry'];
export const PLANNED_MODES = [];

/**
 * What kind of way a mode runs on — one question each, so nothing asks
 * `mode === 'metro' || mode === 'train'` on its own. Bus and tram run on
 * roads, metro and train on track, ferries over water.
 */
export const isRoad = (mode) => mode === 'bus' || mode === 'tram';
export const isRail = (mode) => mode === 'metro' || mode === 'train';
export const isWater = (mode) => mode === 'ferry';

/**
 * Capacities are ~55–65% of real crush capacity across the four land modes —
 * a comfortable load, applied consistently. Speeds are CRUISE speeds between
 * stops; dwell is modelled separately, so effective door-to-door speed works
 * out at 18.5 / 22.5 / 40 / 57.6 km/h, which matches real commercial speeds.
 * Verified in Phase 0 — see RESEARCH.md §3. [spec]
 *
 * The ferry is the *Meganisi II* (Lefkada–Meganisi): 300 passengers, its
 * own figure; 13 knots, Alex's choice for play (it averages 9.1 door to
 * door); three minutes at the ramp. Its 60 cars are not modelled — the game
 * has no cars. RESEARCH.md, Ferries.
 */
export const MODES = {
  bus:   { capacity: 50,  cruiseKmh: 25, dwellS: 20 },
  tram:  { capacity: 200, cruiseKmh: 30, dwellS: 20 },
  metro: { capacity: 900, cruiseKmh: 60, dwellS: 30 },
  train: { capacity: 500, cruiseKmh: 90, dwellS: 45 },
  ferry: { capacity: 300, cruiseKmh: 24, dwellS: 180 },
};

export const VEHICLES = {
  /** Vehicles are capped so headway never drops below this, sim seconds. [spec] */
  MIN_HEADWAY_S: 60,
  /**
   * Modes that run past a stop where nobody gets off and nobody is waiting,
   * like a real bus or tram with request stops (Alex, Oct 16 2026). Metro
   * and train always stop. Line ends always dwell: that is the layover.
   */
  SKIP_EMPTY_STOPS: ['bus', 'tram'],

  /**
   * Keeping vehicles evenly spread (each line's "Keep even spacing" switch,
   * on by default). A vehicle less than (1 − tolerance) of the target gap
   * behind the one ahead waits at its stop for this share of the shortfall,
   * at most this long. Half the shortfall settles bunching over a few stops
   * without the gaps swinging past even and back.
   */
  SPACING_TOLERANCE: 0.1,
  SPACING_HOLD_SHARE: 0.5,
  SPACING_MAX_HOLD_S: 90,
};

// ─── Building rules ───────────────────────────────────────────────────────────

export const BUILD = {
  /** Click-to-road snap distance for bus and tram stops, m. [spec] */
  STOP_SNAP_M: 50,
  /**
   * A stop goes exactly where it was clicked on the road (Alex, Oct 17
   * 2026) — unless an existing node is this close, which it then uses
   * rather than splitting the road a few metres from it (a junction is
   * kept this far away: a stop stands on one road, on one side of it); and
   * a click this close to an existing stop on the same side reuses it.
   */
  STOP_NODE_SNAP_M: 15,
  STOP_REUSE_M: 15,
  /** Click-to-track snap distance for rail stations, m. [spec] */
  STATION_SNAP_M: 40,

  /** Road classes a bus may drive on. Never service/track/footway/path/cycleway. [spec] */
  BUS_ROADS: [
    'motorway', 'motorway_link', 'trunk', 'trunk_link', 'primary', 'primary_link',
    'secondary', 'secondary_link', 'tertiary', 'tertiary_link',
    'unclassified', 'residential', 'living_street',
  ],
  /** Road classes a tram may run on. No residential, service, footway or path. [spec] */
  TRAM_ROADS: [
    'trunk', 'trunk_link', 'primary', 'primary_link', 'secondary', 'secondary_link',
    'tertiary', 'tertiary_link', 'pedestrian',
  ],

  /** Track is sampled every this many m for the grade rule. [spec] */
  SAMPLE_M: 20,
  /** Catmull-Rom alpha. 0.5 = centripetal, which never self-intersects. [spec] */
  SPLINE_ALPHA: 0.5,

  /**
   * Which track each rail mode's vehicles may run on. Metro vehicles run on
   * both kinds; train vehicles only on train track (and, from Phase 6,
   * existing OSM rail). [spec]
   */
  TRACK_COMPATIBILITY: { metro: ['metro', 'train'], train: ['train'] },

  /** Maximum grade by mode, as a fraction. [spec] */
  MAX_GRADE: { tram: 0.07, metro: 0.045, train: 0.025 },
  /**
   * The steepest street a tram will follow, rise over run. Gentler on the
   * player than real trams, which mostly manage 6–8%, and far kinder than
   * metro track; a steeper street is refused, and the tram goes round it if
   * it can (Alex, Oct 18 2026). Judged from the terrain at each end of a
   * stretch of street. On the tuning panel.
   */
  TRAM_STREET_MAX_GRADE: 0.10,

  /** Metro's default depth below terrain, m — underground by default. [spec] */
  METRO_DEPTH_M: 15,
  /** Tram and train track stays at least this far above any water, m. [spec] */
  WATER_CLEARANCE_M: 8,

  /** Structure classification thresholds, m. [spec] */
  TUNNEL_BELOW_M: 8,  // track this far below terrain is a tunnel
  BRIDGE_ABOVE_M: 6,  // track this far above terrain (or over water) is a bridge
  /** Structure runs shorter than this are merged into neighbours, m. [spec] */
  MIN_STRUCTURE_RUN_M: 60,

  /**
   * How much of each end of an off-road segment is still treated as street
   * running, and so exempt from the "buildings block surface track" rule, m.
   *
   * Not in the spec. An off-road segment starts and ends at stops, which sit
   * on road centrelines, and Phase R measured that **23.7% of buildings in
   * central Athens come within 3 m of a road centreline in OSM itself** —
   * against a 26.9% same-source control, so it is OSM's own geometry rather
   * than any import artefact (RESEARCH_TILES.md §5.1). Without this, the first
   * and last samples of nearly every off-road segment in a real city would sit
   * inside a building and block track that visibly runs down the middle of a
   * street. The spec exempts on-street tram track from the rule; this makes
   * the exemption real at the point where the track leaves and rejoins the
   * street, rather than leaving it to luck.
   */
  OFF_ROAD_STREET_LEAD_M: 25,

  /** An at-grade rail/road crossing must meet the road at this angle or more, degrees. [spec] */
  MIN_CROSSING_ANGLE_DEG: 45,
  /** More than this much continuous at-grade track inside a road corridor is blocked, m. [spec] */
  MAX_ALONG_ROAD_M: 40,
  /** Road corridor half-widths by class, m. [spec] */
  ROAD_CORRIDOR_M: {
    motorway: 12, motorway_link: 12, trunk: 12, trunk_link: 12,
    primary: 8, primary_link: 8, secondary: 8, secondary_link: 8,
    default: 4,
  },
  /** Motorways and trunk roads are never crossed at grade: clearances, m. [spec] */
  MOTORWAY_CLEARANCE_ABOVE_M: 7,
  MOTORWAY_CLEARANCE_BELOW_M: 8,
  /** Road classes that are never crossed at grade. Links count as the road they serve. */
  GRADE_SEPARATED_ROADS: ['motorway', 'motorway_link', 'trunk', 'trunk_link'],

  /**
   * How close a Build track click must land to existing track to join it, m.
   *
   * Not in the spec, which says only that clicking existing track makes a
   * junction. Generous on purpose: a junction is the one click where missing
   * by a few metres silently produces a dead end that looks connected.
   */
  JUNCTION_SNAP_M: 30,
  /**
   * Where a new track crosses built track, the two are joined if their
   * heights there differ by no more than this, m. A tunnel or bridge
   * passing over or under is several metres clear, and does not join.
   */
  JOIN_HEIGHT_M: 3,
  /**
   * Traffic keeps to the right, as in Greece and most of Europe: a bus or
   * tram stop clicked on the right of a two-way street serves the traffic
   * going that way, and lines are drawn on the right of the road.
   */
  RIGHT_HAND_TRAFFIC: true,

  /**
   * Routing cost per metre by road class, as a multiple of its length. Real
   * buses keep to main roads; routing by length alone sent them threading
   * through residential streets to save a few metres. Kept mild: strong
   * weights sent lines round blocks to avoid a short side street. Anything
   * unlisted is 1.
   */
  ROAD_CLASS_COST: {
    motorway: 1, motorway_link: 1, trunk: 1, trunk_link: 1,
    primary: 1, primary_link: 1, secondary: 1, secondary_link: 1,
    tertiary: 1.05, tertiary_link: 1.05, unclassified: 1.15,
    residential: 1.25, living_street: 2, pedestrian: 1.1,
  },
  /**
   * A station placed on existing rail takes the name of a real OSM station or
   * halt this close, m — about half a long platform. Further than that it is
   * a new station and is named after its street like any other.
   */
  OSM_STATION_NAME_M: 150,
  /**
   * A waypoint closer than this to the previous one is ignored, m. A
   * double-click to finish fires two clicks on the same spot first, and two
   * coincident control points would put a kink in the spline.
   */
  WAYPOINT_MIN_M: 5,
};

// ─── Economy ──────────────────────────────────────────────────────────────────

/** All costs in euros. [spec] */
export const COSTS = {
  /**
   * Track per km by mode and structure.
   *
   * Tram on-street €15M/km is supported by German practice (recent light rail
   * track at £13–20M/km; an Essen at-grade line at about €17.8M/km) rather than
   * by the Eno figure the spec originally cited — Eno publishes no per-mode
   * costs at all. Citation corrected, number unchanged. [C1, resolved]
   *
   * Metro and train tunnel costs are SWAPPED relative to the spec: metro
   * €80M/km, train €120M/km. This fixes both problems at once. Heavy-rail
   * bores are larger and really do cost more per km than metro tunnels, so the
   * original ordering was backwards; and €80M/km keeps metro reachable instead
   * of a loan-only endgame. It sits below the efficient-European band
   * ($80–120M/km in Spain and France) — deliberately optimistic, for
   * playability. [C2, C3, resolved]
   */
  TRACK_PER_KM: {
    tram:  { onStreet: 15e6, atGrade: 25e6, tunnel: 100e6, bridge: 50e6 },
    metro: { atGrade: 30e6, tunnel: 80e6, bridge: 60e6 },
    train: { atGrade: 15e6, tunnel: 120e6, bridge: 40e6 },
  },

  /**
   * Stop or station, by mode and structure. A ferry terminal is a ramp, a
   * concrete slipway where a road meets the water: Agia Roumeli's cost
   * €0.82–1.07M (RESEARCH.md, Ferries).
   */
  STOP: {
    bus: 20e3,
    tram: 0.5e6,
    metro: { underground: 50e6, atGrade: 5e6, elevated: 15e6 },
    train: { atGrade: 5e6, tunnel: 15e6, elevated: 15e6 },
    ferry: 1e6,
  },

  /** A small car ferry: Jadrolinija's newest of the kind were €12–13M. [research] */
  VEHICLE: { bus: 400e3, tram: 4.5e6, metro: 10e6, train: 10e6, ferry: 12e6 },

  /**
   * Running cost per vehicle per year. The ferry's is an estimate: no figure
   * exists for a boat this small (RESEARCH.md, Ferries).
   */
  RUNNING_PER_VEHICLE_YEAR: { bus: 250e3, tram: 600e3, metro: 2e6, train: 2.5e6, ferry: 1.5e6 },

  /** Maintenance: this fraction of construction cost per year. [spec] */
  MAINTENANCE_RATE: 0.015,
  /** Rail maintenance discount when the region has OSM railways. [spec] */
  OSM_RAIL_DISCOUNT: 0.25,

  /** Bulldozing or selling returns this fraction. [spec] */
  REFUND_RATE: 0.5,

  /** A valid at-grade rail/road crossing becomes a level crossing. [spec] */
  LEVEL_CROSSING: 0.3e6,
};

export const INCOME = {
  /** Flat fare per trip. Transfers are free. [spec] */
  FARE: 1.5,
  /**
   * What a trip that crosses by ferry pays instead: the *Meganisi II*'s
   * passenger fare (Alex, Dec 18 2026). Still one fare a trip, transfers free.
   */
  FERRY_FARE: 1.7,
  /** Global ticket-price slider range. Demand scales by multiplier^-0.3. [spec] */
  FARE_MULTIPLIER_MIN: 0.5,
  FARE_MULTIPLIER_MAX: 2.0,
  /** Advertising per trip, always paid — including by fare evaders. [spec] */
  ADVERTISING_PER_TRIP: 0.02,
};

/**
 * Three loan slots, sized as a fraction of starting capital.
 *
 * Terms shortened from the spec's 5/10/20 years at 3/5/8%. One in-game year is
 * about one real hour, so a 20-year loan was 20 real hours of play — it could
 * never be repaid in any realistic session, and its interest compounded across
 * a span the player would never see the end of. At 3/6/12 years the Small loan
 * clears in roughly three hours and the Large one is a decision with a visible
 * end. Rates rise to keep the three slots meaningfully different risks.
 * [C4, resolved]
 */
export const LOANS = [
  { slot: 'small',  fraction: 0.2, interest: 0.04, termYears: 3 },
  { slot: 'medium', fraction: 0.5, interest: 0.06, termYears: 6 },
  { slot: 'large',  fraction: 1.0, interest: 0.09, termYears: 12 },
];

// ─── Difficulty ───────────────────────────────────────────────────────────────

/** [spec] */
export const DIFFICULTY = {
  creative: {
    label: 'Creative',
    unlimitedMoney: true,
    capitalPerResident: 0, capitalMin: 0,
    subsidyShare: 0,
    fareEvasion: 0,
    patienceSimMinutes: 20,
    blockBuildWhenNegative: false,
    gameOverMonths: null,
    loans: false,
  },
  easy: {
    label: 'Easy',
    unlimitedMoney: false,
    capitalPerResident: 2000, capitalMin: 20e6,
    subsidyShare: 0.9,
    fareEvasion: 0,
    patienceSimMinutes: 20,
    blockBuildWhenNegative: true,
    gameOverMonths: null,
    loans: true,
  },
  normal: {
    label: 'Normal',
    unlimitedMoney: false,
    capitalPerResident: 500, capitalMin: 5e6,
    subsidyShare: 0.7,
    fareEvasion: 0,
    patienceSimMinutes: 15,
    blockBuildWhenNegative: true,
    gameOverMonths: null,
    loans: true,
  },
  hard: {
    label: 'Hard',
    unlimitedMoney: false,
    capitalPerResident: 100, capitalMin: 1e6,
    subsidyShare: 0.5,
    fareEvasion: 0.016,
    patienceSimMinutes: 12,
    blockBuildWhenNegative: true,
    /** Game over after this many consecutive months with a negative balance. [spec] */
    gameOverMonths: 12,
    loans: true,
  },
};

// ─── Waiting and satisfaction ─────────────────────────────────────────────────

export const PATIENCE = {
  /**
   * Mini Metro gives a station a 2-second grace against its 45-second overcrowd
   * timer so a train that is almost there still counts. Borrowed and widened to
   * ~3% of a 15-minute patience, which is roughly the last 200 m of a bus's
   * approach: a dot will not give up if a boardable vehicle is this close.
   * My number, not a sourced one — tune in Phase 2. [research]
   */
  GRACE_SIM_S: 30,

  /** Satisfaction penalty when a dot gives up, and its floor. [spec] */
  GIVE_UP_PENALTY: 0.15,
  SATISFACTION_FLOOR: 0.2,
  /** Satisfaction recovery per calendar day, toward 1.0. [spec] */
  RECOVERY_PER_DAY: 0.02,
};

/** Passenger routing graph penalties. [spec] */
export const ROUTING = {
  /** Flat penalty added to every transfer, sim seconds. [spec] */
  TRANSFER_PENALTY_S: 300,
  /** Expected wait when boarding = this fraction of the headway. [spec] */
  BOARDING_WAIT_FRACTION: 0.5,
  /**
   * Lines running less often than this keep a timetable, and passengers time
   * their arrival to it instead of turning up at random (Alex, Oct 16 2026).
   * Two things follow:
   *
   *   - Route choice counts the wait as if the line ran exactly this often,
   *     so an infrequent line is a little less attractive than a frequent one
   *     but is not treated as a half-hour wait at the stop. The cost is
   *     continuous at the threshold.
   *   - Patience: a passenger waiting for such a line gives up only after a
   *     full headway plus the grace, if that is longer than the difficulty's
   *     patience. A half-hourly island bus no longer loses half its riders.
   *
   * 10 minutes is roughly where real riders stop turning up at random and
   * start checking the timetable. Tunable in the ` panel.
   */
  TIMETABLE_HEADWAY_S: 600,
};

// ─── Ferries ──────────────────────────────────────────────────────────────────

/**
 * Where a ferry may go, and where its terminals may stand (HANDOFF_ferries.md
 * §5.2–5.3; Alex, Dec 18 2026). The vessel itself is in MODES, its prices in
 * COSTS.
 *
 * A terminal is a ramp on a road that comes down close enough to the sea.
 * A route is found by the game between the terminals clicked, over water
 * only, keeping MIN_CLEARANCE_M from anything that is not a terminal — land,
 * and piers and breakwaters too. Near the two terminals of a hop the
 * clearance falls linearly to nothing at the quay over APPROACH_M, so a boat
 * can come in to its own ramp and nowhere else close to land.
 *
 * Clearance is the one rule for the sea, rivers and lakes alike: 100 m from
 * each bank means a channel must be about 200 m wide, which closes many
 * rivers — that is the setting doing its job. On the tuning panel.
 */
export const FERRY = {
  /** How far the water a boat sails through keeps from land, m. */
  MIN_CLEARANCE_M: 100,
  /** Within this distance of a terminal the clearance needed falls to nothing, m. */
  APPROACH_M: 500,
  /**
   * Wide water must also be big as a whole: a stretch of it whose wide part
   * reaches this area, or the edge of the region (the open sea, a river
   * flowing on), km². A wide pond is not a ferry route.
   */
  MIN_WATER_AREA_KM2: 0.5,
  /**
   * A region this small, year-round, gets one ferry line free: the first
   * that links road networks no road joins — an island and the mainland —
   * has its ramps and first boat for nothing; running it is still paid
   * (Alex, Dec 18 2026). Below 30,000 people, Normal's €500 a resident
   * cannot buy a €14M ferry line, so without it a small island never could.
   */
  FREE_LINE_MAX_RESIDENTS: 30000,
  /** The highest a road may stand where a ramp goes down from it, m. */
  RAMP_MAX_HEIGHT_M: 5,
  /** How far from the water the road may be, m: the length of the ramp. */
  TERMINAL_SHORE_M: 60,
  /** A click this close to a road can put a terminal on it, m. */
  ROAD_SNAP_M: 80,
  /** A click this close to an existing terminal uses it, m. */
  TERMINAL_REUSE_M: 50,
  /**
   * The water raster's cell, m: the building occupancy grid's, and the
   * game's finest. A 15 km region is 2.25 M cells, built once on first use.
   */
  WATER_CELL_M: 10,
  /** A pier or breakwater mapped as a line is drawn this wide, m. */
  PIER_WIDTH_M: 10,
  /**
   * Leaving a ramp, a ferry backs away still facing it, and this far out
   * from the quay stops to turn round about its middle, taking this long,
   * before sailing on bow first (Alex, Dec 18 2026). m and sim seconds.
   */
  TURN_AT_M: 30,
  TURN_S: 60,
  /**
   * Boats keep mid-channel: a step costs up to this much more, as a share
   * of its length, the nearer it is to the bank, until it has twice the
   * clearance it needs.
   */
  BANK_COST: 1,
};

// ─── Existing OSM rail (Phase 6) ──────────────────────────────────────────────

/**
 * NPC intercity trains calling at a station on existing rail whose service the
 * player has switched on. Each call pays one ticket per passenger aboard and
 * drops a share of them into the network as new trips.
 *
 * Calls happen on the SIM clock, like everything that moves, so the tickets
 * are a daily total and scale by CLOCK.DAILY_SCALE like any other: a call
 * every 30 sim minutes is 36 calls over a service day, though the player sees
 * one about every nine calendar days. At these values one station earns about
 * €16k a day (36 × 300 × €1.50), roughly €5.9M a year — far more than a bus
 * line, which is probably too generous. They are tunable in the ` panel.
 */
export const INTERCITY = {
  /** Sim seconds between intercity calls at a station with the service on. */
  INTERVAL_SIM_S: 1800,
  /** Passengers aboard an arriving intercity train. */
  PASSENGERS_PER_CALL: 300,
  /** Fraction of those dropped into the network as new trips. */
  DROP_FRACTION: 0.3,
};

// ─── Input ────────────────────────────────────────────────────────────────────

export const INPUT = {
  /**
   * On a touch screen a stop or a line is picked up by holding a finger on it
   * this long, then dragging. A quick swipe pans the map as usual. A mouse
   * picks up at once.
   */
  TOUCH_HOLD_MS: 350,
  /** A finger moving further than this before the hold completes is panning. */
  TOUCH_SLOP_PX: 10,
};

// ─── Visual design ────────────────────────────────────────────────────────────

export const COLORS = {
  land: '#F4F1EA',
  water: '#BFD9E8',
  /**
   * Roads are darker than the spec's #DCD6CC. At that value against #F4F1EA
   * land the contrast is a few percent of luminance — technically drawn,
   * effectively invisible, which rather defeats a game about buses following
   * real streets. Still flat and calm, just actually legible.
   */
  roadMajor: '#CAC2B2',
  roadMinor: '#DED7C9',

  /**
   * Buildings. The spec says not to draw them, but seeing the city you are
   * serving is the point of putting the game on a real map — and from Phase 4
   * the player needs to see what their track cannot cross.
   */
  building: '#E6E0D4',
  buildingStroke: '#D8D1C2',
  contour: '#D8D0C2',
  contourMajor: '#C9BFAE',

  stopFill: '#FFFFFF',
  stopStroke: '#2B2B2B',
  /** The thin line joining two stops of an interchange: black, 30% opaque. */
  interchangeLink: 'rgba(0, 0, 0, 0.3)',
  passenger: '#2B2B2B',
  /** One-way arrows, on the map and on lines running along one-way streets. */
  onewayArrow: '#2B2B2B',
  /** The halo under a selected line. */
  selectionHalo: 'rgba(43, 43, 43, 0.28)',
  /** Flows layer arcs: the ink, faded, so lines and stops stay on top. */
  flow: 'rgba(110, 84, 168, 0.42)',
  bareTrack: '#B5AFA4',
  /** Train track's sleeper ticks, a shade darker than the rail itself. */
  sleeper: '#9C958A',
  /** Anything that cannot be built: a blocked preview, a refused crossing. */
  blocked: '#A03B2C', // the logo's red

  /**
   * Track being drawn is coloured by structure, before it belongs to any line
   * and so before it has a line colour of its own. [spec: "coloured by
   * structure"; the colours are mine]
   */
  structure: { atGrade: '#5B5F66', tunnel: '#8C8F95', bridge: '#2C7BD6' },
  /** The height-profile strip. */
  profileTerrain: '#E2DACB',
  profileTerrainEdge: '#B9AE9A',

  /** Heat map ramp for unserved demand, low to high. */
  heat: ['rgba(255,170,60,0)', 'rgba(255,140,40,0.35)', 'rgba(230,70,30,0.55)'],
};

/** Mini Metro-like line palette the player picks from. [spec] */
export const LINE_PALETTE = [
  '#E4463C', '#2C7BD6', '#3FA64B', '#F0A52E', '#8E54A8',
  '#19A6A6', '#D9478C', '#6B4F3A', '#5A6B8C', '#9BBF30',
  '#E0742E', '#3C3C3C',
];

/**
 * Sound effects (soundfx/). The files are already levelled to one loudness
 * when converted — one-shots to −24 dBFS, loops to −28 — so these are the
 * only volume settings, and they keep everything well in the background:
 * the game should never compete with whatever else the player is hearing
 * (Alex, Oct 18 2026). Multipliers of full volume.
 */
export const AUDIO = {
  /** Everything together. */
  MASTER: 0.45,
  /** A sound for something the player did, or the month turning. */
  EFFECTS: 0.6,
  /** The quiet loop for the mode of the selected line. */
  LOOPS: 0.35,
  /**
   * The music, as a volume 0..1: the menu track, levelled to −20 LUFS in its
   * file, and the soundtrack, brought to the same by each song's gain.
   */
  MUSIC: 0.3,

  /**
   * The soundtrack in a game (ui/soundtrack.js), served from its own site so
   * this repository stays small (HISTORY.md §36). The first address that
   * answers wins: a local build from tools/build-music.js, then the
   * published one.
   */
  SOUNDTRACK_URLS: ['music/soundtrack/', 'https://alexandrosgavrilis.github.io/otomig-music/'],
  /**
   * When the music grows (sim/music.js). Silence until a line serves anyone
   * (an ambient sound may go there one day), then a bassline. The
   * instruments come with the share of all the region's trips the network
   * serves (DemandModel.servedShare) — per head, so a few lines can fill a
   * small town and barely start a city (Alex, Dec 15 2026). The full tracks,
   * some of which play only then, take more gameplay (Dec 16): a higher
   * share, most residents near a stop, last month's running result above
   * MUSIC_FULL_MIN_RESULT, and as many kinds of transport as the place's
   * year-round population calls for — one, two from the first size here,
   * three from the second.
   */
  MUSIC_INSTRUMENTS_AT: 0.25,
  MUSIC_FULL_AT: 0.4,
  /** Lines running for each, wherever the place: one line never earns the instruments. */
  MUSIC_INSTRUMENTS_MIN_LINES: 2,
  MUSIC_FULL_MIN_LINES: 3,
  MUSIC_FULL_COVERAGE: 0.65,
  MUSIC_FULL_MIN_RESULT: 0,
  MUSIC_TWO_MODES_FROM: 100000,
  MUSIC_THREE_MODES_FROM: 400000,
  /**
   * Falling back takes the share (and, from the full tracks, the coverage)
   * dropping below this fraction of its threshold, so one bad day does not
   * drop the music.
   */
  MUSIC_STEP_DOWN: 0.8,
  /**
   * Rising steps up at once; falling waits this many seconds of the lower
   * tier holding, then steps the song down in place, or fades it out if it
   * has no version that low (Alex, Dec 17 2026: it used to wait for the song
   * to end, minutes for a full track after the whole network was gone).
   */
  MUSIC_STEP_DOWN_AFTER_S: 12,
  /** Seconds a song takes to fade out when it has no version low enough. */
  MUSIC_FADE_OUT_S: 3,
  /** Seconds a mid-song step up takes to blend into the fuller version. */
  MUSIC_CROSSFADE_S: 2,
  /** Seconds the music takes to fade out on the pause screen, and back in after. */
  MUSIC_PAUSE_FADE_S: 0.8,
  /** Seconds of quiet between songs. */
  MUSIC_GAP_S: 2,
  /** The next song is downloaded this many seconds before the current one ends. */
  MUSIC_PREFETCH_S: 30,
  /** Seconds a loop takes to fade in or out. */
  LOOP_FADE_S: 0.6,
  /** The same sound twice within this many seconds plays once. */
  REPEAT_GAP_S: 0.15,
};

export const RENDER = {
  /**
   * The frame round the map (ui/mood-border.js): green while earnings cover
   * running costs, gold from this share of them, red below (Alex, Dec 16 2026).
   */
  MOOD_FAIR_FROM: 0.85,
  /** Line width at default zoom, px. [spec] */
  LINE_WIDTH_PX: 6,
  /** Side-by-side offset for lines sharing a road or track, px. [spec] */
  LINE_OFFSET_PX: 7,
  /** Bare track width, px. [spec] */
  BARE_TRACK_PX: 2,

  /** Tunnels mix the line colour this far toward black. [spec] */
  TUNNEL_DARKEN: 0.4,
  /** Overground metro brightens this far toward white — the inverse. [spec] */
  METRO_SURFACE_LIGHTEN: 0.4,

  /** Stop radius by mode, px. Metro and train stations, and ferry terminals, are larger. [spec] */
  STOP_RADIUS_PX: { bus: 4, tram: 5, metro: 7, train: 7, ferry: 7 },
  /** Minimum on-screen vehicle length, px. [spec] */
  VEHICLE_MIN_PX: 8,

  /** Past this many passenger dots at a stop, show "+N" instead. [spec] */
  MAX_PASSENGER_DOTS: 12,
  /** The waiting ring appears once the oldest passenger has used this much patience. [spec] */
  WAIT_RING_AT: 0.5,

  /** Minor roads appear at this zoom and above. [spec] */
  MINOR_ROAD_MIN_ZOOM: 14,

  /** Spacing of the sleeper ticks on bare train track, px. */
  SLEEPER_SPACING_PX: 7,
  /** Height-profile strip size, CSS px. */
  PROFILE_WIDTH_PX: 520,
  PROFILE_HEIGHT_PX: 110,

  /**
   * The Flows layer: one arc per pair of stops people travel between, as
   * thick as the people a day who want that trip. Only the busiest are
   * drawn, so a big network stays legible; the rest are thinner than a
   * hairline anyway.
   */
  FLOW_MAX_ARCS: 300,
  FLOW_MAX_PX: 14,
  FLOW_MIN_PX: 1,
  /** One-way arrows on the map: shown from this zoom, on stretches at least this long. */
  ONEWAY_ARROW_MIN_ZOOM: 15,
  ONEWAY_ARROW_MIN_EDGE_M: 25,
  /** Chevrons along bus and tram lines showing which way they run: from this zoom, this far apart. */
  LINE_ARROW_MIN_ZOOM: 14,
  LINE_ARROW_SPACING_PX: 60,

  /** While a line is selected, every other line is drawn at this opacity. */
  UNSELECTED_LINE_ALPHA: 0.3,

  /** How far an arc bows out from the straight line, as a share of its length. */
  FLOW_BOW: 0.18,
};

// ─── Saving ───────────────────────────────────────────────────────────────────

export const SAVE = {
  DB_NAME: 'otomig',
  /** 2 since Dec 19 2026: games are saved to files, and the saves store is gone. */
  DB_VERSION: 2,
};

// ─── Attribution ──────────────────────────────────────────────────────────────

/** Required, verbatim. Shown in the footer. [research] */
export const ATTRIBUTION = {
  osm: '© OpenStreetMap contributors (ODbL)',
  terrain:
    'Terrain Tiles by Mapzen/Tilezen — SRTM (NASA), 3DEP (USGS), ' +
    'GMTED2010 (USGS), ETOPO1 (NOAA), and other sources',
  /** Shown only for a region whose buildings were gap-filled from Overture. */
  overture: 'Buildings in part © Overture Maps Foundation, Microsoft (ODbL)',
};

/**
 * How many tiles per side to split the **building** query into.
 *
 * Only buildings are chunked. Roads, rail, water and POI nodes come back in a
 * single request for the whole region, because the thing that made Overpass
 * refuse large boxes was the `>;` recursion over building geometry nodes, not
 * the box area (RESEARCH_TILES.md §3).
 *
 * The 6 km target is measured, not guessed: a 6 km box of central Athens
 * serves `way["building"]; out geom;` in 12.2 s on the first attempt, while a
 * 15 km box needs several retries. So the default 6 km region is one request
 * and the 15 km maximum is nine of 5 km. Overshooting is expensive — a chunk
 * Overpass refuses burns the full retry ladder before `fetchChunkAdaptive`
 * subdivides it.
 *
 * @param {number} sizeKm region side length
 * @returns {number} tiles per side; the import fires this squared requests
 */
export function buildingChunkCount(sizeKm) {
  const wanted = Math.ceil(sizeKm / REGION.OVERPASS_CHUNK_TARGET_KM);
  return Math.min(REGION.OVERPASS_CHUNKS_MAX, Math.max(1, wanted));
}

/**
 * The calendar month a profile's curve should be read at.
 *
 * South of the equator the seasons are six months out, so every profile
 * shifts. A Tourist region can also be a winter resort (`meta.seasonPeak`),
 * which shifts its curve six months the other way — and a winter resort in
 * the south peaks in July, as it should.
 *
 * @param {{center:[number,number], season:string, seasonPeak?:string}} meta
 * @param {number} month 0–11, calendar month
 */
export function seasonMonth(meta, month) {
  let shift = 0;
  if ((meta.center?.[1] ?? 0) < 0) shift += 6;
  if (meta.season === 'tourist' && meta.seasonPeak === 'winter') shift += 6;
  return (month + shift) % 12;
}

/** This month's population multiplier for a region. */
export function seasonalMultiplier(meta, month) {
  return SEASON_PROFILES[meta.season]?.[seasonMonth(meta, month)] ?? 1;
}

/**
 * How far building-derived residents are scaled for this region's profile,
 * before the month's seasonal multiplier — the product of the four parts in
 * `POPULATION.PROFILE_HOUSING`.
 */
export function residentsFactor(meta) {
  if (meta.populationScaled) return 1;
  const housing = POPULATION.PROFILE_HOUSING[meta.season];
  if (!housing) return 1;
  const permanent = housing.space * housing.occupied * housing.storeys * housing.homes;
  // Make the quietest month of the curve the permanent population.
  if (housing.lowSeasonIsPermanent) return permanent / Math.min(...SEASON_PROFILES[meta.season]);
  return permanent;
}

/**
 * The region's year-round population, for the things fixed at the start of a
 * game: the size of a passenger dot and the starting capital.
 */
export function baselineResidents(meta) {
  return (meta.populationTotal || 0) * residentsFactor(meta);
}

/**
 * Passengers represented by one dot, for a region of this many year-round
 * residents. See `DEMAND.VISIBLE_DOTS_TARGET` for the rule.
 *
 * @param {number} residents
 * @returns {number} a whole number, at least 1
 */
export function passengersPerDot(residents) {
  const expectedDots = (residents || 0) * DEMAND.VISIBLE_DOTS_PER_1000_RESIDENTS / 1000;
  const raw = Math.ceil(expectedDots / DEMAND.VISIBLE_DOTS_TARGET);
  return Math.min(DEMAND.PASSENGERS_PER_DOT_MAX,
    Math.max(DEMAND.PASSENGERS_PER_DOT_MIN, raw));
}
