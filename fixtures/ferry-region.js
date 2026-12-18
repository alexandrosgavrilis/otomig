/**
 * A small synthetic island region for the ferry tests, built in memory.
 *
 * The main fixture's bay has a cliff for a shore — land jumps to about 26 m
 * at the water — so no ramp could stand on it, and regenerating it would
 * move every pixel the browser suite samples. This region is made for
 * ferries instead, and its roads go through the real `buildGraph`, as the
 * main fixture's do, so their shape cannot drift from an import's.
 *
 *   - A mainland along the south, low at the shore, with a coast road.
 *   - A headland jutting north from it, between the two mainland harbours.
 *   - A breakwater out from the shore east of the headland.
 *   - An island to the north-east with a ring road of its own: a separate
 *     road network, which is what makes a ferry to it a lifeline.
 *   - A cliff at the mainland's east end, too high for a ramp.
 *   - A small lake inland, wide in places but too small as a whole.
 *
 * Every place a test clicks is in `PLACES`, local metres.
 */

import { LocalFrame, squareBbox, makeOccupancy } from '../model/region.js';
import { buildGraph } from '../data/overpass.js';

const SIZE_KM = 5;
const CENTER = [20.72, 38.70];
const SEA_M = -8;
const SHORE_Y = 1400;
const HEADLAND = { x0: 1500, x1: 1800, y1: 2600 };
const ISLAND = { x: 3000, y: 3600, r: 700 };
const LAKE = { x: 700, y: 500, r: 220 };
const CLIFF_X = 3800;

/** Where the tests click, local metres. */
export const PLACES = {
  west: [600, 1370],
  east: [2900, 1370],
  island: [3000, ISLAND.y - 660 - 15],
  cliff: [4300, 1370],
  inland: [2200, 600],
  lake: [700, LAKE.y + LAKE.r + 30],
  /** A bus stop beside the east terminal, and one far inland. */
  eastBus: [2950, 1340],
  inlandBus: [2200, 300],
  breakwater: [[2400, SHORE_Y - 20], [2400, 1750]],
  headlandTip: [1650, HEADLAND.y1],
};

/** Ground height, local metres. Negative is sea. */
export function heightAtLocal(x, y) {
  if (y < SHORE_Y) return 1 + (SHORE_Y - y) * 0.005 + (x > CLIFF_X ? 40 : 0);
  if (x >= HEADLAND.x0 && x <= HEADLAND.x1 && y < HEADLAND.y1) return 3 + (y - SHORE_Y) * 0.004;
  const r = Math.hypot(x - ISLAND.x, y - ISLAND.y);
  if (r < ISLAND.r) return 1 + (ISLAND.r - r) * 0.06;
  return SEA_M;
}

/** The region, shaped as an import makes it. */
export function makeFerryRegion() {
  const bbox = squareBbox(CENTER[0], CENTER[1], SIZE_KM);
  const frame = new LocalFrame(bbox);

  const cellM = 30;
  const cols = Math.ceil(frame.widthM / cellM);
  const rows = Math.ceil(frame.heightM / cellM);
  const values = new Array(cols * rows);
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      values[row * cols + col] = heightAtLocal((col + 0.5) * cellM, (row + 0.5) * cellM);
    }
  }
  const terrain = { cols, rows, cellM, values };

  // Roads, as Overpass ways through shared nodes.
  const osmNodes = new Map();
  const ids = new Map();
  let nextId = 1;
  const node = (x, y) => {
    const key = `${Math.round(x)},${Math.round(y)}`;
    if (!ids.has(key)) {
      ids.set(key, nextId);
      osmNodes.set(nextId, frame.toLonLat(x, y));
      nextId++;
    }
    return ids.get(key);
  };
  const ways = [];
  const way = (points, name, highway = 'tertiary') => ways.push({
    type: 'way', id: nextId++, nodes: points.map(([x, y]) => node(x, y)), tags: { highway, name },
  });
  const line = (x0, y0, x1, y1, step = 200) => {
    const n = Math.max(1, Math.round(Math.hypot(x1 - x0, y1 - y0) / step));
    return Array.from({ length: n + 1 }, (_, i) => [x0 + (x1 - x0) * (i / n), y0 + (y1 - y0) * (i / n)]);
  };
  // Ways join only where they share a node, so each road is laid in pieces
  // that meet at its junctions. The four make a loop a bus can go round.
  const coast = SHORE_Y - 30;
  for (const [x0, x1] of [[100, 2200], [2200, 2950], [2950, 4900]]) {
    way(line(x0, coast, x1, coast), 'Coast Road', 'secondary');
  }
  way(line(2200, coast, 2200, 300), 'Hill Road');
  way(line(2200, 300, 2200, 200), 'Hill Road');
  way(line(2200, 300, 2950, 300), 'Market Street', 'residential');
  way(line(2950, 300, 2950, coast), 'Harbour Lane', 'residential');
  way(line(300, LAKE.y + LAKE.r + 30, 1100, LAKE.y + LAKE.r + 30), 'Lake Road', 'residential');
  const ring = Array.from({ length: 25 }, (_, i) => {
    const angle = (i / 24) * Math.PI * 2 - Math.PI / 2;
    return [ISLAND.x + Math.cos(angle) * 660, ISLAND.y + Math.sin(angle) * 660];
  });
  ring[24] = ring[0];
  way(ring, 'Island Road');
  const roads = buildGraph(ways, osmNodes, frame);

  const lake = Array.from({ length: 33 }, (_, i) => {
    const angle = (i / 32) * Math.PI * 2;
    return frame.toLonLat(LAKE.x + Math.cos(angle) * LAKE.r, LAKE.y + Math.sin(angle) * LAKE.r);
  });
  lake[32] = lake[0];

  // People: a village at each harbour, a town inland, one on the island.
  const demandCell = 200;
  const dCols = Math.ceil(frame.widthM / demandCell);
  const dRows = Math.ceil(frame.heightM / demandCell);
  const residents = new Array(dCols * dRows).fill(0);
  const attraction = new Array(dCols * dRows).fill(0);
  const people = (x, y, count, pull) => {
    const index = Math.floor(y / demandCell) * dCols + Math.floor(x / demandCell);
    residents[index] += count;
    attraction[index] += pull;
  };
  people(600, 1200, 1500, 300);
  people(2900, 1200, 1500, 300);
  people(3000, 3600, 3000, 400);
  people(3000, 3200, 1500, 200);
  people(2200, 300, 4000, 2000);
  const populationTotal = residents.reduce((a, b) => a + b, 0);

  return {
    meta: {
      name: 'Ferry test island', center: CENTER, sizeKm: SIZE_KM, bbox,
      season: 'urban', difficulty: 'normal', populationTotal, populationScaled: true,
      importedAt: 0, hasOsmRail: false, seaSource: 'elevation',
    },
    roads,
    rail: { nodes: [], edges: [] },
    stations: [],
    water: [lake],
    piers: {
      lines: [PLACES.breakwater.map(([x, y]) => frame.toLonLat(x, y))],
      areas: [],
    },
    buildings: [],
    terrain,
    demand: { cols: dCols, rows: dRows, cellM: demandCell, residents, attraction },
    occupancy: makeOccupancy(frame),
    contours: { type: 'FeatureCollection', features: [] },
  };
}
