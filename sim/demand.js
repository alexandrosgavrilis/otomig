/**
 * Who wants to go where.
 *
 * The model is deliberately simple and recomputed rarely: catchments assign
 * each demand cell to its nearest stop, every stop pair gets an expected
 * passengers-per-sim-second rate, and dots pop out whenever a pair's
 * accumulator reaches one dot's worth.
 *
 * The one rule that gives the game its shape: a stop's trips are divided by the
 * attraction of the WHOLE region, not just the served part. Trips aimed at
 * places with no stop are simply lost, so extending coverage raises ridership
 * directly rather than just redistributing it.
 */

import {
  DEMAND, PATIENCE, CLOCK, passengersPerDot, residentsFactor, seasonalMultiplier,
  baselineResidents,
} from '../config.js';
import { Clock } from './clock.js';

export class DemandModel {
  /**
   * @param {import('../model/region.js').Region} region
   * @param {import('../model/region.js').LocalFrame} frame
   * @param {import('../model/network.js').Network} network
   */
  constructor(region, frame, network) {
    this.region = region;
    this.frame = frame;
    this.network = network;
    /**
     * Passengers per dot, fixed for this region at import. Everything that
     * converts between dots and people reads this one value.
     */
    this.passengersPerDot = passengersPerDot(baselineResidents(region.meta));

    /**
     * Residents per demand cell as the game sees them this month: the
     * building-derived count from the import, scaled for the profile and the
     * season. The import's own grid is never modified, so a cached region can
     * be replayed under a different profile.
     * @type {number[]}
     */
    this.residents = [];
    this.scaleResidents(0);

    /** Cell index → stop id, for cells inside some catchment. @type {Map<number,string>} */
    this.catchment = new Map();
    /** Stop id → residents and attraction summed over its catchment. */
    this.stopTotals = new Map();
    /**
     * The pairs that can carry anyone, flat and in table order: each one's
     * two stops (indices into `pairStopIds`), its share of its origin's
     * trips, and its rate — expected passengers per sim second. `origins`
     * says which run of them starts at which stop. Only connected pairs
     * appear, so this stays far smaller than stops². See `pairRate` for them
     * as a map.
     */
    this.pairStopIds = [];
    this.pairFrom = new Int32Array(0);
    this.pairTo = new Int32Array(0);
    this.pairShare = new Float64Array(0);
    this.rates = new Float64Array(0);
    /** Each pair's satisfaction, kept in step with `satisfaction`. */
    this.pairSat = new Float64Array(0);
    /** @type {Array<{fromId:string, start:number, end:number, active:boolean}>} */
    this.origins = [];
    /** Stop id → its index in `pairStopIds`. */
    this.stopIndex = new Map();
    /** Stop index → its run in `origins`, or −1. */
    this.originOf = new Int32Array(0);
    this.pairRateMap = null;
    /** Trips a day the pair table carries, summed over it. See `servedShare`. */
    this.servedTripsPerDay = 0;
    /**
     * People banked toward the next dot, for the whole network at once. See
     * `spawn`. Rebuilt with the pair table: its cumulative rates and keys.
     */
    this.carry = 0;
    this.spawnTable = null;
    /** State of the random stream that picks each new dot's trip, saved with the game. */
    this.randomState = 1;
    /**
     * Same keys → satisfaction, 0.2..1. Survives network rebuilds, because a
     * route the player neglected should stay unpopular even if they redraw it.
     * @type {Map<string, number>}
     */
    this.satisfaction = new Map();

    /**
     * Stop id → its connected component on the network, from the last
     * rebuild: two stops are connected when they share one. See `buildPairs`.
     * @type {Map<string, string>}
     */
    this.componentOf = new Map();
    /** Stop id → its distance-weighted attraction of the whole region, by position. */
    this.weightCache = new Map();
    /** Satisfaction moved since the rates were last worked out. */
    this.ratesStale = false;
    /** `flows()` merged and sorted, until the next rebuild. */
    this.sortedFlows = null;

    /** Per-cell unserved demand, 0..1, for the heat map. */
    this.unserved = new Array(region.demand.cols * region.demand.rows).fill(0);

    this.builtForVersion = -1;
    this.builtForMonth = -1;
    this.builtForFare = -1;
  }

  /**
   * Bring the pair table up to date, doing only what is stale. Called every
   * tick but almost always returns immediately — the spec is explicit that
   * this must never run per frame.
   *
   * A change of network or month rebuilds it all. Satisfaction (a dot giving
   * up, the daily recovery) and the fare only scale each pair's rate, so they
   * recompute the rates alone over the pairs already found. Until Dec 19 2026
   * every give-up rebuilt everything: in Athens, with hundreds waiting, a
   * 70–200 ms hitch every few seconds.
   */
  refreshIfNeeded(clock, fareMultiplier) {
    const structural = this.builtForVersion !== this.network.version
      || this.builtForMonth !== clock.month;
    if (!structural && !this.ratesStale && this.builtForFare === fareMultiplier) return false;

    if (structural) {
      // -1 means forced: a tuned constant may have changed what a stop's
      // denominator is, so nothing cached survives it.
      if (this.builtForVersion === -1) this.weightCache.clear();
      const network = this.builtForVersion !== this.network.version;
      const before = this.catchment;
      this.scaleResidents(clock.month);
      this.buildCatchments();
      // A new month changes how many live in each catchment, not which
      // pairs there are or their shares — unless the cells each stop
      // covers changed too.
      if (network || !sameEntries(before, this.catchment)) this.buildPairs();
      this.buildUnservedMap();
    }
    this.buildRates(fareMultiplier);
    this.builtForVersion = this.network.version;
    this.builtForMonth = clock.month;
    this.builtForFare = fareMultiplier;
    return true;
  }

  /** Rebuild everything from scratch, for this month and fare. */
  rebuild(month, fareMultiplier) {
    this.weightCache.clear();
    this.scaleResidents(month);
    this.buildCatchments();
    this.buildPairTable(month, fareMultiplier);
    this.buildUnservedMap();
  }

  /**
   * Scale the imported residents for the profile and this month's season.
   *
   * The seasonal curve applies to people, not to trip rates: a tourist town
   * in August has more people in it, each making trips at the usual rate.
   */
  scaleResidents(month) {
    const factor = residentsFactor(this.region.meta) * seasonalMultiplier(this.region.meta, month);
    this.residents = this.region.demand.residents.map((value) => value * factor);
    this.residentsTotal = this.residents.reduce((sum, value) => sum + value, 0);
  }

  /**
   * Assign every demand cell within walking radius of a SERVED stop to its
   * nearest served stop, and sum residents and attraction per stop.
   *
   * Walking radius depends on mode: 400 m for bus and tram, 600 m for metro
   * and train, so a metro station pulls from a wider area.
   *
   * Only a stop on a running line — at least two stops and a vehicle — covers
   * anyone. A stop standing on its own used to count as served, so the heat
   * map went quiet around it and the coverage subsidy paid for it, with no
   * bus ever calling (Alex, Oct 16 2026). An unserved stop still gets totals,
   * marked `served: false`, so its panel can say what it WOULD cover.
   */
  buildCatchments() {
    const { cols, rows, cellM, attraction } = this.region.demand;
    const { residents } = this;
    this.catchment = new Map();
    this.stopTotals.clear();

    const servedIds = new Set();
    for (const line of this.network.activeLines) for (const id of line.stops) servedIds.add(id);
    const stops = [...this.network.stops.values()].filter((stop) => servedIds.has(stop.id));
    for (const stop of stops) {
      this.stopTotals.set(stop.id, { residents: 0, attraction: 0, served: true });
    }
    for (const stop of this.network.stops.values()) {
      if (!servedIds.has(stop.id)) this.stopTotals.set(stop.id, this.wouldCover(stop));
    }
    if (stops.length === 0) return;

    // Each stop claims the cells within its walking radius, unless an
    // earlier stop is strictly nearer — so a cell goes to its nearest stop,
    // the first of them on a tie, as when every cell searched every stop.
    // Only cells near a stop are looked at: a city's cells × stops was most
    // of a rebuild.
    const owner = new Int32Array(cols * rows).fill(-1);
    const best = new Float64Array(cols * rows).fill(Infinity);
    stops.forEach((stop, s) => {
      const [x, y] = this.frame.toLocal(stop.lon, stop.lat);
      const radius = DEMAND.CATCHMENT_M[stop.mode];
      const c0 = Math.max(0, Math.floor((x - radius) / cellM - 0.5));
      const c1 = Math.min(cols - 1, Math.ceil((x + radius) / cellM - 0.5));
      const r0 = Math.max(0, Math.floor((y - radius) / cellM - 0.5));
      const r1 = Math.min(rows - 1, Math.ceil((y + radius) / cellM - 0.5));
      for (let row = r0; row <= r1; row++) {
        for (let col = c0; col <= c1; col++) {
          const index = row * cols + col;
          if (residents[index] === 0 && attraction[index] === 0) continue;
          const distance = Math.hypot(x - (col + 0.5) * cellM, y - (row + 0.5) * cellM);
          if (distance <= radius && distance < best[index]) {
            best[index] = distance;
            owner[index] = s;
          }
        }
      }
    });

    // In cell order, as before, so every sum adds up in the same order.
    for (let index = 0; index < owner.length; index++) {
      if (owner[index] < 0) continue;
      const id = stops[owner[index]].id;
      this.catchment.set(index, id);
      const totals = this.stopTotals.get(id);
      totals.residents += residents[index];
      totals.attraction += attraction[index];
    }
  }

  /** What a stop no line serves would cover on its own, for its panel. */
  wouldCover(stop) {
    const { cols, rows, cellM, attraction } = this.region.demand;
    const [x, y] = this.frame.toLocal(stop.lon, stop.lat);
    const radius = DEMAND.CATCHMENT_M[stop.mode];
    const totals = { residents: 0, attraction: 0, served: false };
    const c0 = Math.max(0, Math.floor((x - radius) / cellM));
    const c1 = Math.min(cols - 1, Math.floor((x + radius) / cellM));
    const r0 = Math.max(0, Math.floor((y - radius) / cellM));
    const r1 = Math.min(rows - 1, Math.floor((y + radius) / cellM));
    for (let row = r0; row <= r1; row++) {
      for (let col = c0; col <= c1; col++) {
        if (Math.hypot((col + 0.5) * cellM - x, (row + 0.5) * cellM - y) > radius) continue;
        totals.residents += this.residents[row * cols + col];
        totals.attraction += attraction[row * cols + col];
      }
    }
    return totals;
  }

  /**
   * Build the sparse origin→destination rate table.
   *
   * For stop s: trips produced = catchment residents × trips per resident.
   * The season is already in the residents (`scaleResidents`). Those trips are split across destinations in
   * proportion to attraction × f(distance) — but the denominator sums over
   * every cell in the region, served or not, so unserved attraction swallows
   * its share and that demand is lost.
   */
  buildPairTable(month, fareMultiplier) {
    this.buildPairs();
    this.buildRates(fareMultiplier);
  }

  /**
   * Which pairs can carry anyone, and each one's share of its origin's
   * trips: attraction × f(distance) over the whole region's. Depends on the
   * network alone, so satisfaction and the fare never redo it.
   */
  buildPairs() {
    this.buildComponents();
    const stops = [...this.network.stops.values()];
    const count = stops.length;
    const component = stops.map((stop) => this.componentOf.get(stop.id));
    // What each stop draws as a destination: nothing unless it is served.
    const draw = stops.map((stop) => {
      const totals = this.stopTotals.get(stop.id);
      return totals?.served && totals.attraction > 0 ? totals.attraction : 0;
    });
    const from = [];
    const to = [];
    const shares = [];
    const origins = [];

    for (let f = 0; count >= 2 && f < count; f++) {
      const origin = stops[f];
      if (!this.stopTotals.get(origin.id)?.served) continue;
      const totalWeight = this.regionWeight(origin);
      if (totalWeight <= 0) continue;

      const start = to.length;
      for (let t = 0; t < count; t++) {
        if (t === f || draw[t] === 0 || component[t] !== component[f]) continue;
        const distance = this.frame.distance(origin.lon, origin.lat, stops[t].lon, stops[t].lat);
        const weight = draw[t] * decay(distance);
        if (weight <= 0) continue;
        from.push(f);
        to.push(t);
        shares.push(weight / totalWeight);
      }
      if (to.length > start) origins.push({ fromId: origin.id, start, end: to.length, active: false });
    }
    this.pairStopIds = stops.map((stop) => stop.id);
    this.stopIndex = new Map(this.pairStopIds.map((id, i) => [id, i]));
    this.pairFrom = Int32Array.from(from);
    this.pairTo = Int32Array.from(to);
    this.pairShare = Float64Array.from(shares);
    this.rates = new Float64Array(to.length);
    this.origins = origins;
    this.originOf = new Int32Array(count).fill(-1);
    origins.forEach((origin, i) => { this.originOf[from[origin.start]] = i; });
    this.pairSat = new Float64Array(to.length).fill(1);
    for (const [key, value] of this.satisfaction) this.setPairSatisfaction(key, value);
  }

  /** A pair's key, `${fromId}|${toId}`, as satisfaction and the map view use. */
  pairKeyAt(i) {
    return pairKey(this.pairStopIds[this.pairFrom[i]], this.pairStopIds[this.pairTo[i]]);
  }

  /** Copy one pair's satisfaction into the flat table, if it is in it. */
  setPairSatisfaction(key, value) {
    const bar = key.indexOf('|');
    const f = this.stopIndex.get(key.slice(0, bar));
    const t = this.stopIndex.get(key.slice(bar + 1));
    if (f === undefined || t === undefined || this.originOf[f] < 0) return;
    // An origin's pairs run in stop order, so its destination is found by halving.
    let { start: lo, end: hi } = this.origins[this.originOf[f]];
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.pairTo[mid] < t) lo = mid + 1; else hi = mid;
    }
    if (lo < this.origins[this.originOf[f]].end && this.pairTo[lo] === t) this.pairSat[lo] = value ?? 1;
  }

  /**
   * A stop's denominator: the whole region's attraction, distance-weighted
   * from where it stands. Kept by position, since a stop that has not moved
   * has the same one.
   */
  regionWeight(stop) {
    const cached = this.weightCache.get(stop.id);
    if (cached && cached.lon === stop.lon && cached.lat === stop.lat) return cached.weight;

    const { cols, rows, cellM, attraction } = this.region.demand;
    const [fx, fy] = this.frame.toLocal(stop.lon, stop.lat);
    let weight = 0;
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        const index = row * cols + col;
        const a = attraction[index];
        if (a <= 0) continue;
        const distance = Math.hypot((col + 0.5) * cellM - fx, (row + 0.5) * cellM - fy);
        weight += a * decay(distance);
      }
    }
    this.weightCache.set(stop.id, { lon: stop.lon, lat: stop.lat, weight });
    return weight;
  }

  /**
   * How many travel each pair: the origin's trips × the pair's share ×
   * satisfaction × the fare's effect, as a rate per sim second.
   */
  buildRates(fareMultiplier) {
    this.pairRateMap = null;
    this.spawnTable = null;
    this.sortedFlows = null;
    this.servedTripsPerDay = 0;
    this.ratesStale = false;

    // Fare elasticity: demand scales by (price multiplier) ^ -0.3.
    const fareFactor = fareMultiplier ** DEMAND.FARE_EXPONENT;
    /*
     * Convert a daily trip count into the true average spawn rate per sim
     * second — the hinge the whole two-clock model turns on.
     *
     * A day is 18 h = 64,800 seconds of real service, so the real rate is
     * perDay / 64,800. One calendar day shows only 200 sim seconds, so
     * over a day we actually spawn perDay / 324 dots — and the reporting
     * side multiplies daily totals back up by exactly that 324. The two
     * cancel, which is what makes the fast calendar honest.
     *
     * 64,800 is DAILY_SCALE × simSecondsPerDay, written that way so
     * changing any clock constant in config.js keeps this correct.
     */
    const perSimSecond = CLOCK.DAILY_SCALE * Clock.simSecondsPerDay;
    const { pairShare, pairSat, rates } = this;
    // The running total `spawn` picks from. A pair that carries nobody adds
    // nothing to it, so it can never be picked.
    const cumulative = new Float64Array(rates.length);
    let total = 0;

    for (const origin of this.origins) {
      const totals = this.stopTotals.get(origin.fromId);
      const tripsPerDay = totals.residents * DEMAND.TRIPS_PER_RESIDENT;
      origin.active = totals.residents > 0 && tripsPerDay > 0;
      if (!origin.active) {
        rates.fill(0, origin.start, origin.end);
        cumulative.fill(total, origin.start, origin.end);
        continue;
      }
      for (let i = origin.start; i < origin.end; i++) {
        const perDay = tripsPerDay * pairShare[i] * pairSat[i] * fareFactor;
        this.servedTripsPerDay += perDay;
        rates[i] = perDay / perSimSecond;
        total += Math.max(0, rates[i]);
        cumulative[i] = total;
      }
    }
    this.spawnTable = { cumulative, total };
  }

  /**
   * The pair table as a map, `${fromId}|${toId}` → passengers per sim
   * second, for the panels and the tests. Built when first asked for after
   * a change; play itself reads the flat arrays.
   * @type {Map<string, number>}
   */
  get pairRate() {
    if (!this.pairRateMap) {
      this.pairRateMap = new Map();
      for (const origin of this.origins) {
        if (!origin.active) continue;
        for (let i = origin.start; i < origin.end; i++) this.pairRateMap.set(this.pairKeyAt(i), this.rates[i]);
      }
    }
    return this.pairRateMap;
  }

  /**
   * Which stops the network can carry someone between: connected
   * components over "same line" and "same interchange", both of which work
   * both ways. The passenger router works out the actual best route later;
   * this only decides whether a pair may spawn at all. It was a breadth-first
   * search from every stop into a set of every pair — a third of all the
   * CPU a city spent in play.
   */
  buildComponents() {
    const parent = new Map();
    const find = (id) => {
      if (!parent.has(id)) parent.set(id, id);
      let root = id;
      while (parent.get(root) !== root) root = parent.get(root);
      while (parent.get(id) !== root) {
        const next = parent.get(id);
        parent.set(id, root);
        id = next;
      }
      return root;
    };
    const join = (a, b) => {
      const ra = find(a);
      const rb = find(b);
      if (ra !== rb) parent.set(ra, rb);
    };

    for (const stop of this.network.stops.values()) {
      find(stop.id);
      for (const { stop: walkable } of this.network.walkableFrom(stop)) join(stop.id, walkable.id);
    }
    // A line with no vehicles carries nobody, so it connects nothing.
    for (const line of this.network.activeLines) {
      for (let i = 1; i < line.stops.length; i++) join(line.stops[0], line.stops[i]);
    }

    this.componentOf = new Map();
    for (const id of parent.keys()) this.componentOf.set(id, find(id));
  }

  /** Whether the network can carry anyone from one stop to another. */
  isConnected(fromId, toId) {
    if (fromId === toId) return false;
    const component = this.componentOf.get(fromId);
    return component !== undefined && component === this.componentOf.get(toId);
  }

  /**
   * Unserved demand per cell, normalised 0..1 for the heat map.
   * A cell inside any catchment contributes nothing: it is served.
   */
  buildUnservedMap() {
    const { attraction } = this.region.demand;
    const { residents } = this;
    const values = new Array(residents.length).fill(0);
    let peak = 0;

    for (let i = 0; i < residents.length; i++) {
      // Attraction is a floor-area number and dwarfs resident counts, so it is
      // damped to keep the map readable as "where people are".
      const value = residents[i] + attraction[i] * 0.05;
      // The scale is the whole region's peak, served or not. Normalising to
      // the peak of what is still UNSERVED made every stop that covered the
      // busiest cell rescale the entire map, which flickered wildly while a
      // line was being placed (Alex, Oct 16 2026).
      if (value > peak) peak = value;
      if (!this.catchment.has(i)) values[i] = value;
    }

    this.unserved = peak > 0 ? values.map((v) => v / peak) : values;
  }

  /**
   * The dots to create after `simSeconds`.
   *
   * People are banked for the whole network at once, and each time a dot's
   * worth has built up, one dot is born on a trip picked at random, weighted
   * by how many people want each pair. Every pair gets its share on average.
   *
   * Banking pair by pair instead, as before, throttled the network hard: the
   * game shows a 1-in-324 sample of the day, so a network wants only a few
   * dots a day, spread over hundreds of pairs — and each pair waited for a
   * whole dot of its own. A new network on 10-person dots had started 7% of
   * its trips by day 30 (Alex, Oct 17 2026).
   *
   * @param {number} simSeconds elapsed sim seconds
   * @returns {Array<{fromId:string, toId:string}>}
   */
  spawn(simSeconds) {
    const born = [];
    if (simSeconds <= 0) return born;
    if (!this.spawnTable) return born;
    const { cumulative, total } = this.spawnTable;
    if (total <= 0) return born;

    this.carry += total * simSeconds;
    while (this.carry >= this.passengersPerDot) {
      this.carry -= this.passengersPerDot;
      // The first pair whose running total passes a random point.
      const target = this.random() * total;
      let lo = 0;
      let hi = cumulative.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (cumulative[mid] > target) hi = mid; else lo = mid + 1;
      }
      born.push({ fromId: this.pairStopIds[this.pairFrom[lo]], toId: this.pairStopIds[this.pairTo[lo]] });
    }
    return born;
  }

  /**
   * A number in [0, 1) from a seeded stream (mulberry32), so a game — and a
   * test — plays out the same way every time, and a save carries on as it was.
   */
  random() {
    this.randomState = (this.randomState + 0x6D2B79F5) | 0;
    let t = this.randomState;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /**
   * Where people arriving at a stop from outside the region want to go:
   * every stop the network connects it to, weighted like ordinary trips by
   * attraction and distance. Used for intercity arrivals.
   * @returns {Array<{toId:string, weight:number}>}
   */
  destinationsFrom(fromId) {
    const from = this.network.stops.get(fromId);
    if (!from) return [];
    const result = [];
    for (const to of this.network.stops.values()) {
      if (!this.isConnected(fromId, to.id)) continue;
      const attraction = this.stopTotals.get(to.id)?.attraction ?? 0;
      const weight = attraction * decay(this.frame.distance(from.lon, from.lat, to.lon, to.lat));
      if (weight > 0) result.push({ toId: to.id, weight });
    }
    return result;
  }

  /**
   * People a day wanting to travel between each pair of stops, both
   * directions together, busiest first: what the Flows layer draws. Only
   * pairs the network connects carry any demand, so every flow is a trip the
   * player's network can make — including the rare ones that only produce a
   * dot every few minutes.
   *
   * @param {number} [limit]
   * @returns {Array<{a:string, b:string, perDay:number}>}
   */
  flows(limit = Infinity) {
    // The overlay asks every frame; the answer only changes with the table.
    if (!this.sortedFlows) this.sortedFlows = this.mergeFlows();
    return this.sortedFlows.slice(0, limit);
  }

  /**
   * One stop's flows: people a day between it and each other stop, both
   * directions together, busiest first. For the Flows layer with a stop
   * selected, and the stop's own panel.
   * @returns {Array<{a:string, b:string, other:string, perDay:number}>}
   */
  flowsAt(stopId, limit = Infinity) {
    return this.flows()
      .filter((flow) => flow.a === stopId || flow.b === stopId)
      .slice(0, limit)
      .map((flow) => ({ ...flow, other: flow.a === stopId ? flow.b : flow.a }));
  }

  mergeFlows() {
    const perSimSecondToPerDay = CLOCK.DAILY_SCALE * Clock.simSecondsPerDay;
    const merged = new Map();
    for (const [key, rate] of this.pairRate) {
      if (!(rate > 0)) continue;
      const [from, to] = key.split('|');
      const [a, b] = from < to ? [from, to] : [to, from];
      const pair = `${a}|${b}`;
      const flow = merged.get(pair) || { a, b, perDay: 0 };
      flow.perDay += rate * perSimSecondToPerDay;
      merged.set(pair, flow);
    }
    return [...merged.values()].sort((x, y) => y.perDay - x.perDay);
  }

  /**
   * A dot gave up: knock this pair's satisfaction down by the penalty for
   * every person it stands for — what that many people giving up one by one
   * would cost. Charged per dot, as before, a big city's 10-person dot cost
   * a tenth of what ten people cost a small town (Alex, Oct 17 2026).
   */
  penalise(fromId, toId) {
    const key = pairKey(fromId, toId);
    const current = this.satisfaction.get(key) ?? 1;
    const value = Math.max(PATIENCE.SATISFACTION_FLOOR,
      current - PATIENCE.GIVE_UP_PENALTY * this.passengersPerDot);
    this.satisfaction.set(key, value);
    this.setPairSatisfaction(key, value);
    // The lower satisfaction shows up in the spawn rates from the next tick.
    this.ratesStale = true;
  }

  /** Satisfaction creeps back toward 1 each calendar day. */
  recoverDaily() {
    let changed = false;
    for (const [key, value] of this.satisfaction) {
      if (value >= 1) continue;
      const recovered = Math.min(1, value + PATIENCE.RECOVERY_PER_DAY);
      this.satisfaction.set(key, recovered);
      this.setPairSatisfaction(key, recovered);
      changed = true;
    }
    if (changed) this.ratesStale = true;
  }

  /** Residents within any stop's walking radius, over all residents. */
  coverageFraction() {
    const { residents } = this;
    let covered = 0;
    let total = 0;
    for (let i = 0; i < residents.length; i++) {
      total += residents[i];
      if (this.catchment.has(i)) covered += residents[i];
    }
    return total > 0 ? covered / total : 0;
  }

  /**
   * The trips a day the network serves, over the trips a day the whole
   * region makes — every resident's, reached by a stop or not. Per head by
   * construction, so a few lines can fill a small town's share and barely
   * touch a city's. It counts only what the network connects, so it grows
   * with places joined up rather than stops scattered, and falls with
   * satisfaction and a higher fare. What the music listens to (Alex, Dec 15
   * 2026). Changes only when the pair table is rebuilt.
   */
  servedShare() {
    const potential = this.residentsTotal * DEMAND.TRIPS_PER_RESIDENT;
    return potential > 0 ? this.servedTripsPerDay / potential : 0;
  }

  toJSON() {
    return { satisfaction: [...this.satisfaction], carry: this.carry, random: this.randomState };
  }

  loadJSON(data) {
    this.satisfaction = new Map(data?.satisfaction || []);
    this.carry = data?.carry ?? 0;
    this.randomState = data?.random ?? 1;
    this.builtForVersion = -1;
  }
}

/** Whether two maps hold the same keys with the same values. */
function sameEntries(a, b) {
  if (a.size !== b.size) return false;
  for (const [key, value] of a) if (b.get(key) !== value) return false;
  return true;
}

/** Distance decay. People walk under 800 m, so those trips never ride. */
function decay(distanceM) {
  if (distanceM < DEMAND.WALK_FLOOR_M) return 0;
  return Math.exp(-distanceM / (DEMAND.DECAY_KM * 1000));
}

export function pairKey(fromId, toId) {
  return `${fromId}|${toId}`;
}

/** Fare multiplier → the demand factor it implies. Shared with the UI. */
export function fareFactor(multiplier) {
  return multiplier ** DEMAND.FARE_EXPONENT;
}
