/**
 * Overpass: build the queries, fetch them, parse the responses.
 *
 * **Two queries, not one grid of chunks.** Phase R established that the thing
 * making Overpass refuse large boxes was never the box area — it was the `>;`
 * recursion over building geometry nodes, which a dense city supplies at about
 * 9,000 per km². Split on that line and the picture inverts:
 *
 *   - `buildMainQuery` — roads, rail, water, stations and POI nodes, with the
 *     recursion, because shared OSM node ids are what the routing graph is
 *     built from. One request covers a whole 15 km region in ~13 s.
 *   - `buildBuildingQuery` — buildings as `out geom`, no recursion. The only
 *     part heavy enough to need chunking at all.
 *
 * Payload turned out not to be the constraint it was thought to be: Overpass
 * gzips its JSON about 7.5×, so a dense 6 km import is ~7 MB on the wire rather
 * than the ~66 MB that decoded-size measurements suggested. The old caution
 * still applies though, and costs nothing: never `out meta`, and get node
 * geometry with `out skel qt`, which emits bare id/lat/lon and nothing else.
 *
 * Numbers and method: RESEARCH_TILES.md §3 and §8.
 */

import { REGION, POPULATION } from '../config.js';
import { chunkBbox } from '../model/region.js';

/** Road classes we keep. Service roads, tracks, footways and paths are not roads here. */
const ROAD_CLASSES = [
  'motorway', 'motorway_link', 'trunk', 'trunk_link', 'primary', 'primary_link',
  'secondary', 'secondary_link', 'tertiary', 'tertiary_link',
  'unclassified', 'residential', 'living_street', 'pedestrian',
];

/** Tags that make a building non-residential, used when `building=yes`. */
/**
 * Railway types imported as existing track. Narrow gauge is a railway like any
 * other — Patras's suburban line is metre gauge, tagged `narrow_gauge`, and
 * importing only `rail` left Patras with no usable track at all (Alex's
 * play-test, Oct 16 2026).
 */
export const LIVE_RAIL = ['rail', 'narrow_gauge'];

const COMMERCIAL_TAGS = ['shop', 'office', 'amenity', 'tourism'];

/**
 * What juts into the water and ferries keep clear of: piers, breakwaters and
 * groynes (HANDOFF_ferries.md §5.3; Alex, Dec 18 2026). Mapped as lines or
 * as areas.
 */
export const OBSTACLES = ['pier', 'breakwater', 'groyne'];

/** Overpass bbox order is south,west,north,east, unlike ours. */
function bboxQL([west, south, east, north]) {
  return `${south},${west},${north},${east}`;
}

/**
 * Everything except buildings, for one box.
 *
 * `out body` gives us tagged elements; `>;` recurses down to their nodes and
 * `out skel qt` emits those as bare coordinates. Roads and rail genuinely need
 * that recursion — shared OSM node ids are what let the routing graph cross way
 * boundaries without stitching — but it is cheap here, because roads drag far
 * fewer nodes behind them than buildings do.
 *
 * This is deliberately one query for the whole region rather than a grid of
 * chunks. Phase R measured a 15 km box of central Athens served in a single
 * request: 4.71 MB on the wire, 13.5 s. See RESEARCH_TILES.md §3.
 *
 * @param {[number,number,number,number]} bbox [west, south, east, north]
 */
export function buildMainQuery(bbox) {
  const bb = bboxQL(bbox);
  const roads = ROAD_CLASSES.join('|');
  // Only amenities people actually travel to; see POPULATION.POI_AMENITIES.
  const amenities = POPULATION.POI_AMENITIES.join('|');

  return `[out:json][timeout:${Math.round(REGION.OVERPASS_TIMEOUT_MS / 1000)}];
(
  way["highway"~"^(${roads})$"](${bb});
  way["natural"="water"](${bb});
  way["waterway"="riverbank"](${bb});
  relation["natural"="water"](${bb});
  relation["waterway"="riverbank"](${bb});
  way["natural"="coastline"](${bb});
  way["man_made"~"^(${OBSTACLES.join('|')})$"](${bb});
  way["railway"~"^(${LIVE_RAIL.join('|')})$"](${bb});
  node["railway"~"^(station|halt)$"](${bb});
  node["shop"](${bb});
  node["amenity"~"^(${amenities})$"](${bb});
);
out body;
>;
out skel qt;`;
}

/**
 * Buildings for one box, as inline geometry.
 *
 * `out geom` attaches each way's coordinates directly instead of emitting the
 * nodes separately, which means **no `>;` recursion**. That recursion was the
 * whole problem: a dense box drags ~9,000 building geometry nodes per km²
 * through it, and it — not the box area — is what made Overpass return 504 on
 * every 5 km chunk. Without it the same server happily builds a 15 km box
 * (RESEARCH_TILES.md §3).
 *
 * Buildings need no node ids. Nothing joins them to anything; they become
 * rings, a floor-area estimate and an occupancy raster. Roads are the only
 * thing whose topology matters, and they keep `out body` above.
 *
 * Full geometry rather than centroids, because outlines are drawn on the map
 * and Phase 4's "track cannot cross a building" rule has to agree with what the
 * player can see.
 *
 * @param {[number,number,number,number]} bbox [west, south, east, north]
 */
export function buildBuildingQuery(bbox) {
  return `[out:json][timeout:${Math.round(REGION.OVERPASS_TIMEOUT_MS / 1000)}];
way["building"](${bboxQL(bbox)});
out geom;`;
}

/**
 * Everything an import needs from Overpass for a square, as one query a
 * player can run themselves — the main query and the buildings, one after
 * the other — for REGION.OVERPASS_SOURCE 'file'. One query, not chunks: a
 * person running it once can wait, where the game cannot.
 *
 * @param {[number,number,number,number]} bbox [west, south, east, north]
 */
export function buildFileQuery(bbox) {
  const main = buildMainQuery(bbox).replace(/^\[out:json\]\[timeout:\d+\];\n/, '');
  const buildings = buildBuildingQuery(bbox).replace(/^\[out:json\]\[timeout:\d+\];\n/, '');
  return `[out:json][timeout:${REGION.OVERPASS_FILE_TIMEOUT_S}];
${main}
${buildings}`;
}

/**
 * A player's Overpass file, checked and ready for `parseResponses`, or an
 * error saying in words what is wrong with it: not Overpass's JSON, a query
 * that gave up (Overpass says so in a `remark`, with HTTP 200), nothing in
 * it, or data for somewhere other than this square.
 *
 * @param {unknown} data the file, parsed
 * @param {[number,number,number,number]} bbox the square it should cover
 * @returns {Object[]} responses, as `fetchChunk` would give them
 */
export function readOverpassFile(data, bbox) {
  if (!data || typeof data !== 'object' || !Array.isArray(data.elements)) {
    throw new Error('That file is not Overpass data. Run the query and save its result as JSON (raw data).');
  }
  if (data.remark && /error|timed out|out of memory/i.test(data.remark)) {
    throw new Error(`The query did not finish: ${data.remark}. Run it again, or try a smaller square.`);
  }
  if (data.elements.length === 0) {
    throw new Error('That file holds no map data. Was the query run for this square?');
  }
  // Where its points are: nodes, and the geometry of ways given inline.
  const [west, south, east, north] = bbox;
  const padLon = (east - west) * 0.1;
  const padLat = (north - south) * 0.1;
  let points = 0;
  let inside = 0;
  const count = (lon, lat) => {
    points++;
    if (lon >= west - padLon && lon <= east + padLon && lat >= south - padLat && lat <= north + padLat) inside++;
  };
  for (const element of data.elements) {
    if (element.type === 'node' && Number.isFinite(element.lon)) count(element.lon, element.lat);
    for (const point of element.geometry || []) if (point && Number.isFinite(point.lon)) count(point.lon, point.lat);
  }
  if (points === 0 || inside / points < REGION.OVERPASS_FILE_MIN_INSIDE) {
    throw new Error('That file is for another place: hardly any of it lies in this square. '
      + 'Copy the query for this square and run it again.');
  }
  return [data];
}

/** The server that answered last, asked first next time. */
let lastGood = null;

/**
 * The servers that may be asked for this box, in the order to ask them: the
 * one that last answered first, then the rest in their configured order.
 * A server holding only part of the world is left out unless the whole box
 * lies inside its coverage.
 *
 * @param {[number,number,number,number]} bbox
 * @returns {string[]} interpreter URLs
 */
export function overpassServers(bbox) {
  const [west, south, east, north] = bbox;
  const inside = ([w, s, e, n]) => west >= w && south >= s && east <= e && north <= n;
  const urls = REGION.OVERPASS_ENDPOINTS
    .filter((server) => !server.covers || server.covers.some(inside))
    .map((server) => server.url);
  if (lastGood && urls.includes(lastGood)) return [lastGood, ...urls.filter((url) => url !== lastGood)];
  return urls;
}

/** Forget which server answered last. For tests. */
export function resetOverpassServers() {
  lastGood = null;
}

/** A server's name, for the progress text. */
const hostOf = (url) => {
  try { return new URL(url).host; } catch { return url; }
};

/**
 * Fetch one chunk, from whichever public Overpass server will answer.
 *
 * Servers are asked in turn (`overpassServers`). One that is busy or down —
 * a 502 or 503 ("all query workers are busy"), a dropped connection, a page
 * of HTML where JSON should be — is passed over at once for the next: there
 * is no point waiting on it while another may answer now. Only when every
 * server has failed does the import wait and go round again, with backoff.
 *
 * Two answers are about the query rather than the server, and want opposite
 * treatment:
 *
 *   429 means "not now" — waiting genuinely helps, so it keeps the full
 *   ladder of rounds.
 *
 *   504, a time-out, and a 200 carrying a `remark` mean "this query is too
 *   big". Re-sending the identical query mostly fails identically; what helps
 *   is asking for less, which only `fetchChunkAdaptive` can do by
 *   subdividing. Burning the full ladder first just delays the fix —
 *   measured at 22 Overpass requests for a 10 km import that should cost 5.
 *   So they get a small budget, across all servers (another may be less
 *   loaded), and then we give up so the box can be split.
 *
 * @param {[number,number,number,number]} bbox
 * @param {(msg:string)=>void} [log]
 * @returns {Promise<Object>} the raw Overpass JSON
 */
export async function fetchChunk(bbox, log, buildBody = buildMainQuery) {
  const body = buildBody(bbox);
  const servers = overpassServers(bbox);
  let delay = REGION.OVERPASS_RETRY_MS;
  const heavyBudget = Math.min(REGION.OVERPASS_HEAVY_RETRY_MAX, REGION.OVERPASS_RETRY_MAX);
  let heavyAttempts = 0;
  let lastFailure = '';
  let lastReason = '';

  for (let round = 0; round <= REGION.OVERPASS_RETRY_MAX; round++) {
    // The one that answered last, first — which may have changed mid-import.
    const order = lastGood && servers.includes(lastGood)
      ? [lastGood, ...servers.filter((url) => url !== lastGood)] : servers;
    let refused = 0;
    for (let i = 0; i < order.length; i++) {
      const url = order[i];
      const next = order[i + 1] ? ` — asking ${hostOf(order[i + 1])}` : '';
      const outcome = await askOverpass(url, body);
      if (outcome.json) {
        lastGood = url;
        return outcome.json;
      }
      lastFailure = outcome.message;
      if (outcome.heavy) {
        heavyAttempts++;
        if (heavyAttempts > heavyBudget) throw new Error(outcome.message);
        log?.(`Overpass could not finish the query on ${hostOf(url)}${next}`);
        continue;
      }
      if (outcome.refused) refused++;
      lastReason = `${hostOf(url)} ${outcome.reason}`;
      log?.(`${hostOf(url)}: ${outcome.reason}${next}`);
    }
    // Every server refused the query itself: asking again will not help.
    if (refused === order.length) throw new Error(lastFailure);
    if (round === REGION.OVERPASS_RETRY_MAX) break;
    log?.(`Every Overpass server is busy — trying again in ${delay / 1000}s`);
    await new Promise((r) => setTimeout(r, delay));
    delay *= 2;
  }
  // Worded so `fetchChunkAdaptive` does not split the box: four quarters
  // asked of servers that are all down only fail four times as often.
  throw new Error(`Every Overpass server is busy or down — the last, ${lastReason}. Try again in a while.`);
}

/**
 * Ask one server once.
 * @returns {Promise<{json:Object}|{heavy:true, message:string}|
 *   {reason:string, message:string, refused?:boolean}>}
 */
async function askOverpass(url, body) {
  let response;
  try {
    response = await fetchWithTimeout(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body,
    }, REGION.OVERPASS_TIMEOUT_MS);
  } catch (error) {
    const message = String(error?.message || error);
    // Our own deadline: the query ran out of time, which a smaller box fixes.
    if (message.includes('timed out')) return { heavy: true, message: `Overpass ${message}` };
    // A dropped connection, or a server that is simply not there.
    return { reason: 'did not answer', message: `Overpass unreachable: ${message}` };
  }

  if (response.ok) {
    let json;
    try {
      json = await response.json();
    } catch {
      // A 200 with an HTML error page instead of JSON: a broken server
      // (private.coffee's database had gone missing on Dec 18 2026).
      return { reason: 'answered nonsense', message: 'Overpass answered with something other than JSON' };
    }
    // Overpass does not always signal failure with a status code. A query
    // that times out or runs out of memory server-side comes back as
    // **HTTP 200** with an empty `elements` array and a `remark` explaining
    // why. Treated as success it silently yields a region with no roads and
    // no buildings, which reaches the player as an empty blue map with no
    // error — exactly what the first live imports produced. Treat it as the
    // failure it is, and let the retry and subdivision logic handle it.
    if (json?.remark) return { heavy: true, message: `Overpass: ${json.remark}` };
    if (!Array.isArray(json?.elements)) {
      return { reason: 'answered nonsense', message: 'Overpass answered without elements' };
    }
    return { json };
  }

  const message = `Overpass HTTP ${response.status}`;
  // A 504 is the "too big" signal.
  if (response.status === 504) return { heavy: true, message };
  if (response.status === 429) return { reason: 'asked to slow down', message };
  if (response.status >= 500) return { reason: `busy (${response.status})`, message };
  // 400 and the like: this server will not take the query. Another might —
  // an older version — but if none will, the query itself is at fault.
  return { reason: `refused the query (${response.status})`, message, refused: true };
}

/**
 * `fetch` with a deadline. Without one, a connection that is silently dropped
 * — a firewall, a captive portal, a sandbox with no route out — never settles,
 * and the import hangs behind a progress bar that will never move again.
 *
 * @param {string|URL} url
 * @param {RequestInit} options
 * @param {number} timeoutMs
 */
export async function fetchWithTimeout(url, options, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } catch (error) {
    if (error?.name === 'AbortError') {
      throw new Error(`timed out after ${Math.round(timeoutMs / 1000)}s`);
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fetch a chunk, splitting it into four and recursing if Overpass refuses.
 *
 * This is what lets one chunk count serve both a dense city and an empty
 * island. A 504 means the server gave up building the result, and retrying the
 * identical query just fails again — the only thing that helps is asking for
 * less. Sparse regions never subdivide and pay nothing for this.
 *
 * @param {[number,number,number,number]} bbox
 * @param {(msg:string)=>void} [log]
 * @param {number} [depth]
 * @returns {Promise<Object[]>} one or more raw Overpass responses
 */
export async function fetchChunkAdaptive(bbox, log, depth = 0, buildBody = buildMainQuery) {
  try {
    return [await fetchChunk(bbox, log, buildBody)];
  } catch (error) {
    if (depth >= REGION.OVERPASS_MAX_SUBDIVIDE) throw error;

    const message = String(error?.message || error);
    // 504 and timeouts mean "too much to build". A 400 means our query is
    // wrong and splitting it would just fail four times as slowly.
    // Overpass's own `remark` wording is included: it reports a server-side
    // give-up as "runtime error: Query timed out" or "out of memory", both of
    // which a smaller box can fix.
    // Not a server that is down: every server has been tried by then, and
    // splitting would only ask four times as often.
    const tooHeavy = message.includes('504') || message.includes('timed out') ||
      message.includes('out of memory') || message.includes('runtime error');
    if (!tooHeavy) throw error;

    log?.('Area too dense for one query — splitting it');
    const responses = [];
    for (const quarter of chunkBbox(bbox, 2)) {
      responses.push(...await fetchChunkAdaptive(quarter, log, depth + 1, buildBody));
    }
    return responses;
  }
}

/**
 * Parse one or more Overpass responses into the raw pieces the region builder
 * needs. Chunks overlap at their edges, so elements are de-duplicated by id.
 *
 * @param {Object[]} responses
 * Water also comes as multipolygon relations — most big lakes and rivers are
 * mapped that way — whose member ways arrive untagged through `>;`. Every
 * way's nodes are kept by id so `waterRelations` can be assembled into rings.
 *
 * @returns {{roadWays: Object[], buildingWays: Object[], waterWays: Object[],
 *            railWays: Object[], stationNodes: Object[], poiNodes: Object[],
 *            obstacleWays: Object[], waterRelations: Object[],
 *            wayNodes: Map<number, number[]>, nodes: Map<number, [number,number]>}}
 */
export function parseResponses(responses) {
  /** @type {Map<number, [number, number]>} */
  const nodes = new Map();
  const seenWays = new Set();
  const seenNodes = new Set();

  const roadWays = [];
  const buildingWays = [];
  const waterWays = [];
  const coastWays = [];
  const railWays = [];
  const stationNodes = [];
  const poiNodes = [];
  const obstacleWays = [];
  const waterRelations = [];
  const seenRelations = new Set();
  /** Every way's node ids, tagged or not, for assembling relations. */
  const wayNodes = new Map();

  for (const response of responses) {
    for (const el of response.elements || []) {
      if (el.type === 'node') {
        nodes.set(el.id, [el.lon, el.lat]);
        const tags = el.tags;
        if (!tags || seenNodes.has(el.id)) continue;
        seenNodes.add(el.id);
        if (tags.railway === 'station' || tags.railway === 'halt') {
          stationNodes.push(el);
        } else if (tags.shop || POPULATION.POI_AMENITIES.includes(tags.amenity)) {
          // Mirrors the query filter, so a stray amenity arriving from a
          // cached or hand-made response is rejected the same way.
          poiNodes.push(el);
        }
      } else if (el.type === 'relation') {
        if (seenRelations.has(el.id)) continue;
        seenRelations.add(el.id);
        if (isWaterArea(el.tags || {})) waterRelations.push(el);
      } else if (el.type === 'way') {
        if (el.nodes && !wayNodes.has(el.id)) wayNodes.set(el.id, el.nodes);
        if (seenWays.has(el.id)) continue;
        // A relation's member arrives untagged first (`out skel`) and may
        // come again tagged: only a tagged sighting counts as seen.
        if (!el.tags) continue;
        seenWays.add(el.id);
        const tags = el.tags;
        if (tags.highway && ROAD_CLASSES.includes(tags.highway)) roadWays.push(el);
        else if (tags.building) buildingWays.push(el);
        else if (isWaterArea(tags)) waterWays.push(el);
        else if (tags.natural === 'coastline') coastWays.push(el);
        else if (OBSTACLES.includes(tags.man_made)) obstacleWays.push(el);
        else if (LIVE_RAIL.includes(tags.railway) && !isDeadRail(tags) && !isYard(tags)) {
          railWays.push(el);
        }
      }
    }
  }
  return {
    roadWays, buildingWays, waterWays, coastWays, railWays, stationNodes, poiNodes,
    obstacleWays, waterRelations, wayNodes, nodes,
  };
}

/** A lake, a river's area, a reservoir: water as an area, not a river's centreline. */
function isWaterArea(tags) {
  return tags.natural === 'water' || tags.waterway === 'riverbank';
}

/**
 * A water multipolygon's rings: its outer members joined end to end into
 * closed rings, and its inner ones — islands — likewise. Members may run
 * either way, as OSM allows; a ring that never closes (a member missing) is
 * dropped rather than guessed at.
 *
 * @param {Object} relation
 * @param {Map<number, number[]>} wayNodes
 * @param {Map<number, [number,number]>} nodes
 * @returns {{outer: Array<Array<[number,number]>>, inner: Array<Array<[number,number]>>}}
 */
export function relationRings(relation, wayNodes, nodes) {
  const byRole = { outer: [], inner: [] };
  for (const member of relation.members || []) {
    if (member.type !== 'way') continue;
    const ids = wayNodes.get(member.ref);
    if (!ids || ids.length < 2) continue;
    (member.role === 'inner' ? byRole.inner : byRole.outer).push(ids);
  }
  const toCoords = (ids) => ids.map((id) => nodes.get(id)).filter(Boolean);
  return {
    outer: joinRings(byRole.outer).map(toCoords).filter((ring) => ring.length >= 4),
    inner: joinRings(byRole.inner).map(toCoords).filter((ring) => ring.length >= 4),
  };
}

/** Join node-id chains end to end, either way round, into closed rings. */
export function joinRings(chains) {
  const rings = [];
  const left = chains.map((chain) => [...chain]);
  while (left.length > 0) {
    let ring = left.pop();
    while (ring[0] !== ring.at(-1)) {
      const end = ring.at(-1);
      const next = left.findIndex((chain) => chain[0] === end || chain.at(-1) === end);
      if (next === -1) break;
      const [chain] = left.splice(next, 1);
      ring = ring.concat((chain[0] === end ? chain : chain.reverse()).slice(1));
    }
    if (ring.length >= 4 && ring[0] === ring.at(-1)) rings.push(ring);
  }
  return rings;
}

/**
 * Yard tracks and spurs: dozens of short parallel stubs at every big station
 * and depot, which would pull new stations off the main line onto a siding.
 * Passing loops and sidings at stations stay.
 */
function isYard(tags) {
  return tags.service === 'yard' || tags.service === 'spur';
}

/** Abandoned, disused and razed rail is not usable track. */
function isDeadRail(tags) {
  return Boolean(tags.abandoned || tags.disused || tags.razed ||
    tags['railway:abandoned'] || tags['railway:disused']);
}

/**
 * Turn Overpass ways into a road graph: shared nodes become shared graph nodes,
 * so routing works across way boundaries without any extra stitching.
 *
 * @param {Object[]} ways
 * @param {Map<number, [number,number]>} osmNodes
 * @param {import('../model/region.js').LocalFrame} frame
 * @returns {import('../model/region.js').RoadGraph}
 */
export function buildGraph(ways, osmNodes, frame) {
  /** OSM node id → our node index. */
  const indexOf = new Map();
  const nodes = [];
  const edges = [];

  const nodeIndex = (osmId) => {
    let index = indexOf.get(osmId);
    if (index === undefined) {
      const coord = osmNodes.get(osmId);
      if (!coord) return -1;
      index = nodes.length / 2;
      nodes.push(coord[0], coord[1]);
      indexOf.set(osmId, index);
    }
    return index;
  };

  for (const way of ways) {
    const tags = way.tags || {};
    const cls = tags.highway || 'rail';
    const tunnel = Boolean(tags.tunnel) && tags.tunnel !== 'no';
    const bridge = Boolean(tags.bridge) && tags.bridge !== 'no';
    const name = tags.name;
    const { oneway, exempt } = tags.highway ? onewayOf(tags) : { oneway: 0, exempt: null };

    const refs = way.nodes || [];
    for (let i = 0; i < refs.length - 1; i++) {
      const a = nodeIndex(refs[i]);
      const b = nodeIndex(refs[i + 1]);
      if (a < 0 || b < 0 || a === b) continue;
      const lengthM = frame.distance(nodes[2 * a], nodes[2 * a + 1], nodes[2 * b], nodes[2 * b + 1]);
      if (lengthM === 0) continue;
      edges.push({
        a, b, cls, lengthM, tunnel, bridge,
        ...(name ? { name } : {}),
        // Only stored when set, so a two-way road costs no bytes.
        ...(oneway ? { oneway } : {}),
        ...(oneway && exempt ? { onewayExempt: exempt } : {}),
      });
    }
  }
  return { nodes, edges };
}

/**
 * A road's one-way rule, as buses and trams must obey it (Alex, Oct 16 2026).
 *
 * 1 means only from the way's first node towards its last, -1 the reverse,
 * 0 two-way. Roundabouts and motorways are one-way unless tagged otherwise,
 * as OSM implies. `exempt` lists the modes allowed against the flow: a
 * contraflow bus lane (`oneway:bus=no`, `oneway:psv=no`, `busway=opposite_lane`)
 * or tram track (`oneway:tram=no`).
 *
 * @returns {{oneway: -1|0|1, exempt: string[]|null}}
 */
export function onewayOf(tags) {
  const value = tags.oneway;
  let oneway = 0;
  if (value === 'yes' || value === 'true' || value === '1') oneway = 1;
  else if (value === '-1' || value === 'reverse') oneway = -1;
  else if (value === undefined && (
    tags.junction === 'roundabout' || tags.junction === 'circular' ||
    tags.highway === 'motorway' || tags.highway === 'motorway_link')) oneway = 1;
  if (!oneway) return { oneway: 0, exempt: null };

  const psv = tags['oneway:psv'] === 'no';
  const contraflowBus = psv || tags['oneway:bus'] === 'no' ||
    [tags.busway, tags['busway:left'], tags['busway:right'], tags['busway:both']]
      .includes('opposite_lane');
  const contraflowTram = psv || tags['oneway:tram'] === 'no';
  const exempt = [...(contraflowBus ? ['bus'] : []), ...(contraflowTram ? ['tram'] : [])];
  return { oneway, exempt: exempt.length ? exempt : null };
}

/**
 * A way → a lon/lat ring. Used for buildings and water.
 *
 * Handles both Overpass output modes, because the import uses both: water
 * arrives from `out body` + `>;` as node references to look up, and buildings
 * arrive from `out geom` with their coordinates attached. Preferring the inline
 * geometry keeps the building path independent of the node map entirely.
 *
 * @param {Object} way
 * @param {Map<number,[number,number]>} [osmNodes] only needed for `out body` ways
 * @returns {Array<[number,number]>}
 */
export function wayRing(way, osmNodes) {
  if (Array.isArray(way.geometry)) {
    const ring = [];
    // Overpass emits `null` for a point outside the queried box when a way is
    // clipped; skipping them would silently reshape the building.
    for (const point of way.geometry) {
      if (point) ring.push([point.lon, point.lat]);
    }
    return ring;
  }

  const ring = [];
  for (const ref of way.nodes || []) {
    const coord = osmNodes?.get(ref);
    if (coord) ring.push(coord);
  }
  return ring;
}

/**
 * Classify a building for the population model.
 *
 * Residential: house, apartments, residential, terrace, detached, and
 * `building=yes` with no commercial tags. Everything else is an attraction with
 * a category weight.
 *
 * @returns {{residential: boolean, category: string}}
 */
export function classifyBuilding(tags) {
  const b = tags.building;
  const RESIDENTIAL = ['house', 'apartments', 'residential', 'terrace', 'detached',
    'semidetached_house', 'bungalow', 'dormitory'];

  if (RESIDENTIAL.includes(b)) return { residential: true, category: 'residential' };

  if (tags.amenity === 'school' || tags.amenity === 'kindergarten' || b === 'school') {
    return { residential: false, category: 'school' };
  }
  if (tags.amenity === 'university' || tags.amenity === 'college' || b === 'university') {
    return { residential: false, category: 'university' };
  }
  if (tags.amenity === 'hospital' || tags.amenity === 'clinic' || b === 'hospital') {
    return { residential: false, category: 'hospital' };
  }
  if (tags.tourism === 'hotel' || b === 'hotel') return { residential: false, category: 'hotel' };
  if (tags.office || b === 'office' || b === 'commercial') {
    return { residential: false, category: 'office' };
  }
  if (tags.shop || b === 'retail' || b === 'supermarket') {
    return { residential: false, category: 'shop' };
  }

  // `building=yes` and friends: residential unless something says otherwise.
  const hasCommercial = COMMERCIAL_TAGS.some((t) => tags[t]);
  if (!hasCommercial) return { residential: true, category: 'residential' };
  return { residential: false, category: 'shop' };
}
