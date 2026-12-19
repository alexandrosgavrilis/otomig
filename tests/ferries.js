/**
 * Ferries, the fifth mode (HANDOFF_ferries.md): terminals that are ramps on
 * low roads at the water, routes the game finds over water keeping clear of
 * land, piers and breakwaters, the ferry fare, the lifeline subsidy, saves,
 * and passengers crossing and changing to a bus.
 *
 * Played on fixtures/ferry-region.js, a small synthetic island built for
 * this. Imported by tests/run.js; `check` and `near` are passed in.
 */

import { CLOCK, COSTS, FERRY, INCOME, DIFFICULTY } from '../config.js';
import { Game, rollRidership } from '../sim/game.js';
import { Economy } from '../sim/economy.js';
import { WaterMap, clearanceOf, rampHeight } from '../build/water-routing.js';
import { LocalFrame } from '../model/region.js';
import { drawVehicle } from '../render/shapes.js';
import { makeFerryRegion, PLACES, heightAtLocal } from '../fixtures/ferry-region.js';
import { buildMainQuery, parseResponses, relationRings, joinRings } from '../data/overpass.js';
import { buildSeaPolygons } from '../data/terrain.js';
import { piersToGeoJSON } from '../render/basemap.js';
import { ferryPose } from '../render/overlay.js';
import { stepVehicle, cycleOf } from '../sim/vehicles.js';
import { hopSeconds, turnOf } from '../sim/routing.js';

/** Run the game for this many real seconds at a speed. */
function run(game, realSeconds, speedIndex = 1) {
  game.clock.setSpeedIndex(speedIndex);
  const step = CLOCK.TICK_MS / 1000;
  for (let elapsed = 0; elapsed < realSeconds; elapsed += step) game.tick(step);
}

const newGame = (difficulty = 'creative') => {
  const region = makeFerryRegion();
  region.meta.difficulty = difficulty;
  return new Game(region);
};
const lonLat = (game, [x, y]) => game.frame.toLonLat(x, y);

/** Draw a line of a mode through places, clicking each as a player would. */
function drawLine(game, mode, places) {
  game.startLine(mode);
  const results = places.map((place) => game.extendDraft(...lonLat(game, place)));
  return { line: game.finishDraft(), results };
}

/** Distance from a point to a segment, local metres. */
function toSegment([px, py], [ax, ay], [bx, by]) {
  const dx = bx - ax;
  const dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

export function runFerryTests(check, near) {
  // ─── What the import brings for ferries ────────────────────────────────
  {
    const query = buildMainQuery([20.7, 38.7, 20.72, 38.72]);
    check('the import asks for piers, breakwaters and groynes',
      /way\["man_made"~"\^\(pier\|breakwater\|groyne\)\$"\]/.test(query), query);
    check('…for river areas, and for water mapped as multipolygons',
      query.includes('way["waterway"="riverbank"]') && query.includes('relation["natural"="water"]')
        && query.includes('relation["waterway"="riverbank"]'));

    // A river as a multipolygon: two outer members, one of them reversed, and an island.
    const nodes = new Map([[1, [0, 0]], [2, [4, 0]], [3, [4, 2]], [4, [0, 2]],
      [5, [1, 0.5]], [6, [2, 0.5]], [7, [2, 1.5]], [8, [1, 1.5]], [9, [9, 9]], [10, [9.5, 9]]]);
    const parsed = parseResponses([{ elements: [
      ...[...nodes].map(([id, [lon, lat]]) => ({ type: 'node', id, lon, lat })),
      { type: 'relation', id: 100, tags: { type: 'multipolygon', natural: 'water', water: 'river' },
        members: [{ type: 'way', ref: 11, role: 'outer' }, { type: 'way', ref: 12, role: 'outer' },
          { type: 'way', ref: 13, role: 'inner' }] },
      { type: 'way', id: 11, nodes: [1, 2, 3] },
      { type: 'way', id: 12, nodes: [1, 4, 3] },
      { type: 'way', id: 13, nodes: [5, 6, 7, 8, 5] },
      { type: 'way', id: 14, nodes: [9, 10], tags: { man_made: 'breakwater' } },
      { type: 'way', id: 15, nodes: [5, 6, 7, 5], tags: { man_made: 'pier' } },
    ] }]);
    check('a water multipolygon and its untagged members are kept',
      parsed.waterRelations.length === 1 && parsed.wayNodes.get(12)?.length === 3
        && parsed.waterWays.length === 0);
    const rings = relationRings(parsed.waterRelations[0], parsed.wayNodes, parsed.nodes);
    check('…its outer members joined into one closed ring, either way round, its island an inner one',
      rings.outer.length === 1 && rings.outer[0].length === 5 && rings.inner.length === 1,
      JSON.stringify(rings));
    check('a ring missing a member is dropped, not guessed at', joinRings([[1, 2, 3]]).length === 0);
    check('piers and breakwaters are kept, as obstacles', parsed.obstacleWays.length === 2);
    const piers = piersToGeoJSON({ lines: [[[0, 0], [1, 1]]], areas: [[[0, 0], [1, 0], [1, 1], [0, 0]]] });
    check('…and drawn on the map as lines and areas',
      piers.features.map((f) => f.geometry.type).join() === 'LineString,Polygon');

    // An island in an elevation-traced sea is a hole in it, not painted over.
    const region = makeFerryRegion();
    const sea = buildSeaPolygons(region.terrain, new LocalFrame(region.meta.bbox));
    check('an island in a sea traced from elevation is a hole in the sea, so it is drawn as land',
      sea.features.length === 1 && sea.features[0].geometry.coordinates.length === 2,
      JSON.stringify(sea.features.map((f) => f.geometry.coordinates.length)));
  }

  // ─── The water map ─────────────────────────────────────────────────────
  {
    // Clearance is exact Euclidean distance to land.
    const cols = 7;
    const water = new Uint8Array(cols * 5).fill(1);
    water[2 * cols] = 0;
    const clearance = clearanceOf(water, cols, 5, 10);
    near('clearance is the straight-line distance to the nearest land', clearance[4 * cols + 4], Math.hypot(4, 2) * 10, 1e-4);
    check('land has no clearance', clearance[2 * cols] === 0);

    const region = makeFerryRegion();
    const frame = new LocalFrame(region.meta.bbox);
    const map = new WaterMap(region, frame);
    check('the water map is the occupancy grid\'s 10 m', map.cellM === 10 && map.cols * map.rows > 200000);
    check('the sea is water and the mainland is not', map.isWater(1000, 3500) && !map.isWater(2500, 1000));
    check('the lake, a water polygon, is water too', map.isWater(700, 500));
    check('the breakwater is stamped back in as land', !map.isWater(2400, 1600) && map.isWater(2500, 1600));
    const wide = map.wide();
    check('wide water: the sea counts, reaching the edge; the lake is too small as a whole',
      wide.counts.length === 2 && wide.counts[wide.label[map.cellAt(1000, 3500)]] === 1
        && wide.label[map.cellAt(700, 500)] >= 0 && wide.counts[wide.label[map.cellAt(700, 500)]] === 0);

    // Halfway between the last row of land and the first of sea, 8 m deep.
    near('a ramp\'s height reads the sea as sea level, not its depth',
      rampHeight(region.terrain, 600, 1410), heightAtLocal(600, 1395) / 2, 1e-6);
  }

  // ─── Terminals ─────────────────────────────────────────────────────────
  {
    const game = newGame();
    const place = (name) => game.placeStop(...lonLat(game, PLACES[name]), 'ferry');
    const west = place('west');
    check('a terminal goes on a low road by the sea', west.stop && !west.reused && west.stop.mode === 'ferry',
      JSON.stringify(west.error));
    const [qx, qy] = game.frame.toLocal(...west.stop.quay);
    check('…with a quay at the water nearest the road, within a ramp\'s length',
      game.network.water.isWater(qx, qy)
        && game.frame.distance(west.stop.lon, west.stop.lat, ...west.stop.quay) <= FERRY.TERMINAL_SHORE_M);
    check('…standing on the road, as a stop does', typeof west.stop.node === 'number' && west.stop.heading === null);
    check('a click beside it uses it again', place('west').reused === true);
    check('refused far from the water', place('inland').error === 'tooFarFromWater');
    check('refused on a cliff road, too high for a ramp', place('cliff').error === 'tooHighForRamp');
    check('refused on a lake too small for a ferry', place('lake').error === 'noWideWater');
    check('refused far from any road',
      game.placeStop(...lonLat(game, [2500, 3000]), 'ferry').error === 'tooFarFromRoad');
    check('a terminal costs a ramp', west.stop.cost === COSTS.STOP.ferry);
    check('a refused terminal is never built', [...game.network.stops.values()].length === 1);

    const spot = game.network.snapStop(...lonLat(game, PLACES.east), 'ferry');
    check('the draft shows where a terminal would go, and nothing where it cannot',
      spot && spot.quay && game.network.snapStop(...lonLat(game, PLACES.cliff), 'ferry') === null);
  }

  // ─── Routes over water ─────────────────────────────────────────────────
  {
    const game = newGame();
    const { line, results } = drawLine(game, 'ferry', [PLACES.west, PLACES.east]);
    check('a ferry line between two harbours', line && line.stops.length === 2 && results.every((r) => r.ok),
      JSON.stringify(results));
    const segment = line.segments[0];
    const points = segment.points.map(([lon, lat]) => game.frame.toLocal(lon, lat));
    const map = game.network.water;
    const quays = line.stops.map((id) => game.frame.toLocal(...game.network.stops.get(id).quay));
    check('the route goes round the headland, not over it',
      Math.max(...points.map(([, y]) => y)) > PLACES.headlandTip[1] + FERRY.MIN_CLEARANCE_M * 0.9);

    // Every stretch of it, sampled finely, stays on water clear enough.
    let worst = Infinity;
    let onLand = 0;
    for (let i = 2; i < points.length - 1; i++) {
      const [ax, ay] = points[i - 1];
      const [bx, by] = points[i];
      const steps = Math.ceil(Math.hypot(bx - ax, by - ay) / 5);
      for (let s = 0; s <= steps; s++) {
        const x = ax + (bx - ax) * (s / steps);
        const y = ay + (by - ay) * (s / steps);
        if (!map.isWater(x, y)) { onLand++; continue; }
        const fromQuay = Math.min(...quays.map(([qx, qy]) => Math.hypot(x - qx, y - qy)));
        if (fromQuay >= FERRY.APPROACH_M) worst = Math.min(worst, map.clearance[map.cellAt(x, y)]);
      }
    }
    check('…never over land between the quays', onLand === 0, `${onLand} samples on land`);
    check('…and at least the clearance from land outside the approach corridors',
      worst >= FERRY.MIN_CLEARANCE_M - map.cellM, `closest ${worst.toFixed(0)} m`);
    const breakwater = PLACES.breakwater;
    check('…and clear of the breakwater',
      points.slice(1).every((p, i) => {
        // The segment against the breakwater's line, sampled.
        for (let s = 0; s <= 20; s++) {
          const q = [points[i][0] + (p[0] - points[i][0]) * s / 20, points[i][1] + (p[1] - points[i][1]) * s / 20];
          if (toSegment(q, breakwater[0], breakwater[1]) < FERRY.MIN_CLEARANCE_M * 0.5) return false;
        }
        return true;
      }));
    check('the line runs from the terminals\' roads, down the ramps',
      game.frame.distance(...segment.points[0], game.network.stops.get(line.stops[0]).lon,
        game.network.stops.get(line.stops[0]).lat) < 1 && segment.onWater === true);
    near('its length is the route walked', segment.lengthM,
      points.slice(1).reduce((sum, p, i) => sum + Math.hypot(p[0] - points[i][0], p[1] - points[i][1]), 0), 1);
    check('a ferry line runs out and back, not round', line.loop === false);
    check('a ferry line has its first boat, and no track to pay for',
      line.vehicles.length === 1 && line.trackCost === 0);

    // Out and back, then closed into a loop by clicking the first terminal.
    game.selection = null;
    game.draft = { line, cursor: null, spot: null };
    const island = game.extendDraft(...lonLat(game, PLACES.island));
    const closed = game.extendDraft(...lonLat(game, PLACES.west));
    check('clicking the first terminal again closes a ferry line into a loop',
      island.ok && closed.finished && line.closed && line.loop && line.segments.length === 3,
      JSON.stringify({ island, closed }));

    // Refused when the water between is too narrow everywhere.
    const saved = FERRY.MIN_CLEARANCE_M;
    const narrow = newGame();
    narrow.startLine('ferry');
    const a = narrow.network.addStop(...lonLat(narrow, PLACES.west), 'ferry');
    const b = narrow.network.addStop(...lonLat(narrow, PLACES.east), 'ferry');
    FERRY.MIN_CLEARANCE_M = 1600;
    const draftLine = narrow.draft.line;
    narrow.network.insertStop(draftLine, a.stop, -1);
    const refused = narrow.network.insertStop(draftLine, b.stop, 0);
    FERRY.MIN_CLEARANCE_M = saved;
    check('no route where the water is too narrow, refused in words', refused.error === 'noWaterRoute',
      JSON.stringify(refused));
  }

  // ─── The lifeline subsidy and the fare ─────────────────────────────────
  {
    const game = newGame();
    const coast = drawLine(game, 'ferry', [PLACES.west, PLACES.east]).line;
    const island = drawLine(game, 'ferry', [PLACES.east, PLACES.island]).line;
    check('a ferry to the island is a lifeline: no road joins its ends', game.network.isLifeline(island));
    check('a ferry along one coast is not: a road already joins them', !game.network.isLifeline(coast));
    const bus = drawLine(game, 'bus', [PLACES.eastBus, PLACES.inlandBus]).line;
    check('a bus is never a ferry lifeline', !game.network.isLifeline(bus));
    const economy = game.economy;
    near('only the island ferry and the bus draw the coverage subsidy',
      economy.subsidisedRunningPerYear(game.network),
      COSTS.RUNNING_PER_VEHICLE_YEAR.ferry * island.vehicles.length
        + COSTS.RUNNING_PER_VEHICLE_YEAR.bus * bus.vehicles.length, 1e-6);
    check('…while every line still costs its running',
      economy.runningCostPerYear(game.network) > economy.subsidisedRunningPerYear(game.network));

    // The fare: base at the first boarding, the ferry's difference on the first ferry.
    const ledger = new Economy('normal', 0, 1);
    ledger.recordTick({ firstBoardings: 10, arrived: 10, ferryBoardings: 4 });
    ledger.endDay({ lines: new Map(), stops: new Map() }, 0, false);
    near('a trip by ferry pays the ferry\'s fare, the others the base fare', ledger.month.tickets,
      (6 * INCOME.FARE + 4 * INCOME.FERRY_FARE) * CLOCK.DAILY_SCALE, 1e-6);
    near('the ferry fare is the Meganisi II\'s €1.70', INCOME.FERRY_FARE, 1.7, 1e-9);
    const hard = new Economy('hard', 0, 1);
    hard.recordTick({ firstBoardings: 10, arrived: 10, ferryBoardings: 10 });
    hard.endDay({ lines: new Map(), stops: new Map() }, 0, false);
    near('fare dodgers dodge the ferry\'s fare too', hard.month.tickets,
      10 * (1 - DIFFICULTY.hard.fareEvasion) * INCOME.FERRY_FARE * CLOCK.DAILY_SCALE, 1e-6);
  }

  // ─── ACCEPTANCE: across by ferry, on by bus, money, and a reload ───────
  {
    // Easy: a ferry line is 14 million, beyond Normal's capital on a place this small.
    const game = newGame('easy');
    const balance = game.economy.balance;
    const ferry = drawLine(game, 'ferry', [PLACES.island, PLACES.east]).line;
    const bus = drawLine(game, 'bus', [PLACES.eastBus, PLACES.inlandBus]).line;
    check('ACCEPTANCE: a ferry line and a bus line', ferry?.stops.length === 2 && bus?.stops.length === 2);
    near('ACCEPTANCE: the bus line is paid for, the island\'s free ferry line is not',
      balance - game.economy.balance, 2 * COSTS.STOP.bus + COSTS.VEHICLE.bus, 1);
    check('ACCEPTANCE: …it is the region\'s free line', ferry.free && ferry.grantedBoats === 1);
    game.addVehicle(bus);
    game.network.recomputeInterchanges();
    const terminal = game.network.stops.get(ferry.stops[1]);
    check('ACCEPTANCE: the east terminal and the bus stop beside it form an interchange',
      game.network.changesAt(terminal));

    game.invalidate();
    game.router.refreshIfNeeded();
    const route = game.router.route(ferry.stops[0], bus.stops[1]);
    check('ACCEPTANCE: from the island inland is a ferry and then a bus',
      route?.legs.length === 2 && route.legs[0].lineId === ferry.id && route.legs[1].lineId === bus.id,
      JSON.stringify(route?.legs));

    // Anyone on the bus who has paid the ferry's fare crossed by ferry first.
    const crossed = new Set();
    let ferryBoardings = 0;
    const record = game.economy.recordTick.bind(game.economy);
    game.economy.recordTick = (stats) => { ferryBoardings += stats.ferryBoardings; record(stats); };
    const step = CLOCK.TICK_MS / 1000;
    game.clock.setSpeedIndex(3);
    for (let elapsed = 0; elapsed < 240; elapsed += step) {
      game.tick(step);
      for (const vehicle of bus.vehicles) {
        for (const dot of vehicle.passengers) if (dot.ferryFarePaid) crossed.add(dot.id);
      }
    }
    check('ACCEPTANCE: passengers cross by ferry and change to the bus',
      crossed.size > 0 && ferryBoardings > 0, `${crossed.size} on the bus after the ferry, ${ferryBoardings} ferry boardings`);
    check('ACCEPTANCE: and arrive', game.totals.arrived > 0);
    // One boat of 300 can carry no more a day than its crossings allow.
    const crossings = CLOCK.SERVICE_HOURS_PER_DAY * 3600 / (ferry.cycleSeconds / 2);
    check('the ferry\'s riders a day are within what its boat can carry',
      ferry.ridersPerDay !== null && ferry.ridersPerDay > 0
        && ferry.ridersPerDay <= ferry.vehicles.length * 300 * crossings,
      `${Math.round(ferry.ridersPerDay)} a day, at most ${Math.round(ferry.vehicles.length * 300 * crossings)}`);
    const ledger = { ...game.economy.lastMonth };
    for (const [key, value] of Object.entries(game.economy.month)) ledger[key] += value;
    check('ACCEPTANCE: the money moves — tickets in, a ferry\'s running out, a lifeline subsidy',
      ledger.tickets > 0 && ledger.running < 0 && ledger.subsidy > 0, JSON.stringify(ledger));

    // A reload restores it: the terminals with their quays, the route, the boats.
    const saved = JSON.parse(JSON.stringify(game.toJSON('ferry-test')));
    const loaded = Game.fromJSON(saved, makeFerryRegion());
    const again = loaded.network.lines.get(ferry.id);
    const savedTerminal = saved.stops.find((stop) => stop.id === ferry.stops[0]);
    check('ACCEPTANCE: a save keeps each terminal\'s quay', Array.isArray(savedTerminal?.quay));
    check('ACCEPTANCE: a reload restores the ferry line, routed over the water again',
      again && again.mode === 'ferry' && again.vehicles.length === ferry.vehicles.length
        && Math.abs(again.lengthM - ferry.lengthM) < 1 && again.segments[0].onWater);
    check('ACCEPTANCE: …still a lifeline after the reload', loaded.network.isLifeline(again));
    run(loaded, 5, 3);
    check('the reloaded game runs', loaded.clock.days > 0);
  }

  // ─── The free ferry line ───────────────────────────────────────────────
  {
    const price = 2 * COSTS.STOP.ferry + COSTS.VEHICLE.ferry;
    // Hard: €1.25M, which one ramp nearly spends.
    const game = newGame('hard');
    const start = game.economy.balance;
    check('a small region with an island offers one free ferry line', game.freeFerryAvailable());
    const first = drawLine(game, 'ferry', [PLACES.east, PLACES.island]);
    check('on Hard, with a ramp\'s worth of money, the free line is built', first.results.every((r) => r.ok)
      && first.line?.free && first.line.vehicles.length === 1, JSON.stringify(first.results));
    check('…the click that reaches the island says so', first.results[1].granted === true);
    near('…and costs nothing at all: the first ramp is paid back', start - game.economy.balance, 0, 1e-6);
    check('…its ramps marked free', first.line.stops.every((id) => game.network.stops.get(id).granted));
    check('only one: none is left to have', !game.freeFerryAvailable());

    // A second lifeline pays in full. Easy, whose €25M can buy it.
    const twice = newGame('easy');
    drawLine(twice, 'ferry', [PLACES.east, PLACES.island]);
    const spent = twice.economy.balance;
    const second = drawLine(twice, 'ferry', [PLACES.west, PLACES.island]).line;
    near('a second line to the island pays for its new ramp and its boat',
      spent - twice.economy.balance, COSTS.STOP.ferry + COSTS.VEHICLE.ferry, 1e-6);
    check('…and is not free', !second.free);

    // A line along one coast is not free; reaching the island makes it so.
    const coast = newGame('easy');
    const before = coast.economy.balance;
    const along = drawLine(coast, 'ferry', [PLACES.west, PLACES.east]).line;
    near('a ferry along one coast is paid for', before - coast.economy.balance, price, 1e-6);
    coast.draft = { line: along, cursor: null, spot: null };
    coast.extendDraft(...lonLat(coast, PLACES.island));
    coast.finishDraft();
    near('…extended to the island it becomes the free line: everything it was built with comes back',
      before - coast.economy.balance, 0, 1e-6);

    // Nothing free is refunded.
    const sold = newGame('easy');
    const line = drawLine(sold, 'ferry', [PLACES.east, PLACES.island]).line;
    sold.addVehicle(line);
    const after = sold.economy.month.construction;
    sold.removeVehicle(line);
    sold.removeVehicle(line);
    near('selling the bought boat gives half back, the free one nothing',
      sold.economy.month.construction - after, COSTS.VEHICLE.ferry * 0.5, 1e-6);
    const kept = sold.economy.month.construction;
    sold.bulldoze(sold.network.stops.get(line.stops[0]));
    near('bulldozing a free ramp gives nothing back', sold.economy.month.construction, kept, 1e-6);
    check('…and with the free line gone, it can be had again', sold.freeFerryAvailable());

    // Undo takes the gift back; discarding the draft costs nothing either way.
    const undo = newGame('easy');
    const balance = undo.economy.balance;
    undo.startLine('ferry');
    undo.extendDraft(...lonLat(undo, PLACES.east));
    undo.extendDraft(...lonLat(undo, PLACES.island));
    check('drawing reaches the island: the line is free at once', undo.draft.line.free);
    undo.undoDraftStop();
    check('undoing the island terminal takes the free line back',
      !undo.draft.line.free && undo.freeFerryAvailable());
    near('…the first ramp charged after all', balance - undo.economy.balance, COSTS.STOP.ferry, 1e-6);
    undo.discardDraft();
    near('…and Cancel gives everything back', undo.economy.balance, balance, 1e-6);

    // Too many people, or no island: none.
    const saved = FERRY.FREE_LINE_MAX_RESIDENTS;
    FERRY.FREE_LINE_MAX_RESIDENTS = 10000;
    check('a region with more people than the limit gets none', !newGame().freeFerryAvailable());
    FERRY.FREE_LINE_MAX_RESIDENTS = saved;
    const oneNetwork = newGame();
    Object.defineProperty(oneNetwork.roadIndex, 'networkCount', { value: 1 });
    check('a region whose roads all join gets none', !oneNetwork.freeFerryAvailable());

    // A reload keeps it free, and keeps it the only one.
    const loaded = Game.fromJSON(JSON.parse(JSON.stringify(game.toJSON('free'))), makeFerryRegion());
    const again = loaded.network.lines.get(first.line.id);
    check('a reload keeps the free line free, its ramps and boat with it',
      again.free && again.grantedBoats === 1 && again.stops.every((id) => loaded.network.stops.get(id).granted)
        && !loaded.freeFerryAvailable());
  }

  // ─── Off the ramp: backing away, a pause to turn, then bow first ────────
  {
    const game = newGame();
    const line = drawLine(game, 'ferry', [PLACES.east, PLACES.island]).line;
    const boat = line.vehicles[0];
    Object.assign(boat, { direction: 0, hop: 0, progress: 0, dwellRemaining: 0, turnRemaining: 0 });
    const turn = turnOf(line, 0, 0);
    const ramp = line.segments[0].ramps[0];
    near('a ferry turns round 30 m out from the quay it leaves', turn.at, ramp + FERRY.TURN_AT_M, 1e-9);
    let steps = 0;
    while (boat.turnRemaining === 0 && steps++ < 1000) stepVehicle(boat, line, 1, game.frame);
    near('…and stops there to do it', boat.progress, turn.at, 1e-9);
    check('…for the time a turn takes', boat.turnRemaining === FERRY.TURN_S);
    for (let s = 0; s < FERRY.TURN_S / 2; s++) stepVehicle(boat, line, 1, game.frame);
    near('…standing still while it turns', boat.progress, turn.at, 1e-9);
    for (let s = 0; s < FERRY.TURN_S / 2 + 5; s++) stepVehicle(boat, line, 1, game.frame);
    check('…and sailing on after', boat.turnRemaining === 0 && boat.progress > turn.at + 10);

    // Drawn: facing the ramp at the quay and backing off, bow first after.
    const overlay = { project: (lon, lat) => game.frame.toLocal(lon, lat) };
    const heading = () => {
      const pose = ferryPose(overlay, boat, line, game.frame, 1);
      const [ax, ay] = pose(1);
      const [bx, by] = pose(-1);
      return [ax - bx, ay - by];
    };
    const terminal = game.network.stops.get(line.stops[0]);
    const toRamp = (() => {
      const [qx, qy] = game.frame.toLocal(...terminal.quay);
      const [px, py] = ferryPose(overlay, boat, line, game.frame, 1)(0);
      return [qx - px, qy - py];
    });
    const dot = ([ax, ay], [bx, by]) => (ax * bx + ay * by) / (Math.hypot(ax, ay) * Math.hypot(bx, by) || 1);
    Object.assign(boat, { progress: 0, turnRemaining: 0 });
    const [qx, qy] = game.frame.toLocal(...terminal.quay);
    // At one metre a pixel and scale 1 the boat is 26 m long: its bow 13 m ahead.
    const [bowX, bowY] = ferryPose(overlay, boat, line, game.frame, 1)(13);
    check('standing at a terminal, its bow is at the quay, not up the ramp on the road',
      Math.hypot(bowX - qx, bowY - qy) < 1, `${Math.hypot(bowX - qx, bowY - qy).toFixed(1)} m off`);
    Object.assign(boat, { progress: turn.at - 10 });
    check('backing off, it still faces the ramp', dot(heading(), toRamp()) > 0.9, JSON.stringify(heading()));
    Object.assign(boat, { progress: turn.at, turnRemaining: FERRY.TURN_S / 2 });
    check('halfway through its turn, it lies across the way', Math.abs(dot(heading(), toRamp())) < 0.2);
    Object.assign(boat, { progress: turn.at + 50, turnRemaining: 0 });
    check('turned, it sails bow first, away from the ramp', dot(heading(), toRamp()) < -0.9);

    // Timetables count the turns.
    const saved = FERRY.TURN_S;
    const withTurns = { cycle: line.cycleSeconds, ofCycle: cycleOf(line).total, hop: hopSeconds(line, 0, 0) };
    FERRY.TURN_S = 0;
    const without = { cycle: line.cycleSeconds, ofCycle: cycleOf(line).total, hop: hopSeconds(line, 0, 0) };
    FERRY.TURN_S = saved;
    near('a hop\'s time counts its turn', withTurns.hop - without.hop, saved, 1e-9);
    near('…and so does the line\'s cycle, one turn a hop, out and back', withTurns.cycle - without.cycle, 2 * saved, 1e-9);
    near('…the same in the spacing\'s own reckoning', withTurns.ofCycle - without.ofCycle, 2 * saved, 1e-9);
  }

  // ─── Riders a day, for a line that comes round rarely ──────────────────
  {
    // A day shows 200 sim seconds; this line's cycle is 2,160. One boatload
    // of 60 in one day read 19,440 a day (Alex, Dec 18 2026).
    const line = { cycleSeconds: 2160, riderDays: [], ridersToday: 0 };
    const days = [];
    for (let day = 0; day < 30; day++) {
      line.ridersToday = day % 11 === 3 ? 60 : 0;
      rollRidership(line, 1);
      days.push(line.ridersPerDay);
    }
    check('no figure until a whole cycle has been seen', days.slice(0, 10).every((value) => value === null));
    check('…then an average over two cycles\' days, not one day\'s boatload',
      days.slice(11).every((value) => value !== null && value < 3000), JSON.stringify(days.slice(10, 14)));
    near('…which is the boatloads over the days seen', days.at(-1), (2 * 60 / 22) * CLOCK.DAILY_SCALE, 1e-6);
    const bus = { cycleSeconds: 600, riderDays: [], ridersToday: 0 };
    for (let day = 0; day < 3; day++) { bus.ridersToday = 4; rollRidership(bus, 1); }
    near('a frequent bus is judged over a few days only', bus.ridersPerDay, 4 * CLOCK.DAILY_SCALE, 1e-6);
  }

  // ─── The boat as drawn ─────────────────────────────────────────────────
  {
    const calls = { rotate: 0, fillRect: [] };
    const ctx = new Proxy({}, {
      get: (target, key) => (key in target ? target[key] : (...args) => {
        if (key === 'rotate') calls.rotate++;
        if (key === 'fillRect') calls.fillRect.push(args);
      }),
      set: (target, key, value) => { target[key] = value; return true; },
    });
    drawVehicle(ctx, (ahead) => [ahead, 0], 'ferry', '#3366CC', 0.5, 1);
    check('a ferry is one rigid boat', calls.rotate === 1);
    near('…its load window half full when the boat is', calls.fillRect[0]?.[2], (73 - 35) * (26 / 105) / 2, 1e-6);
  }
}
