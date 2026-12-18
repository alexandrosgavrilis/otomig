/**
 * Routing on water: where a ferry may sail, where its terminals may stand,
 * and the way between two of them — the counterpart of `RoadIndex` for roads
 * and `TrackGraph` for rail (HANDOFF_ferries.md §5.2–5.3).
 *
 * **One rule for the sea, rivers and lakes alike: clearance**, how far a
 * point of water is from the nearest land. All water is rasterised onto one
 * fine grid — the sea, every lake and river polygon — with piers and
 * breakwaters stamped back in as land, since they jut into exactly the water
 * a ferry approaches through. A distance transform then gives every water
 * cell its distance to land. Water at least `FERRY.MIN_CLEARANCE_M` from land
 * is *wide*; a stretch of wide water big enough as a whole, or reaching the
 * edge of the region, is where ferries run. A river narrower than twice the
 * clearance simply has none.
 *
 * Near the two terminals of a hop the clearance needed falls linearly to
 * nothing at the quay over `FERRY.APPROACH_M` — the approach corridor — so a
 * boat comes in to its own ramp, and nowhere else close to land.
 *
 * Built once per region on first use, so a game with no ferries never pays
 * for it, and never saved: it is derived from the region.
 */

import { FERRY, REGION } from '../config.js';
import { heightAt } from '../model/region.js';

/** Cells' distance stand-in for "no land anywhere". */
const FAR = 1e12;

/** The water map of each region, built on first use. */
const maps = new WeakMap();

/**
 * The water map for a region, built once.
 * @param {import('../model/region.js').Region} region
 * @param {import('../model/region.js').LocalFrame} frame
 * @returns {WaterMap}
 */
export function waterMapFor(region, frame) {
  let map = maps.get(region);
  if (!map) {
    map = new WaterMap(region, frame);
    maps.set(region, map);
  }
  return map;
}

export class WaterMap {
  /**
   * @param {import('../model/region.js').Region} region
   * @param {import('../model/region.js').LocalFrame} frame
   * @param {number} [cellM]
   */
  constructor(region, frame, cellM = FERRY.WATER_CELL_M) {
    this.region = region;
    this.frame = frame;
    this.cellM = cellM;
    this.cols = Math.max(1, Math.ceil(frame.widthM / cellM));
    this.rows = Math.max(1, Math.ceil(frame.heightM / cellM));
    /** 1 where there is water. */
    this.water = rasteriseWater(region, frame, this.cols, this.rows, cellM);
    /** Each water cell's distance to the nearest land, m; 0 on land. */
    this.clearance = clearanceOf(this.water, this.cols, this.rows, cellM);
    /** Wide-water components, by the thresholds they were found for. */
    this._wide = null;
    /** Routes found, by quay cells and the rules they were found under. */
    this._routes = new Map();
    /** Search scratch, kept between routes: a route can visit millions of cells. */
    this._scratch = null;
  }

  /** Cell index at a local position, or -1 outside the region. */
  cellAt(x, y) {
    const col = Math.floor(x / this.cellM);
    const row = Math.floor(y / this.cellM);
    if (col < 0 || row < 0 || col >= this.cols || row >= this.rows) return -1;
    return row * this.cols + col;
  }

  /** A cell's centre, local metres. @returns {[number,number]} */
  centreOf(index) {
    return [((index % this.cols) + 0.5) * this.cellM, (Math.floor(index / this.cols) + 0.5) * this.cellM];
  }

  /** Is there water at this local position? */
  isWater(x, y) {
    const index = this.cellAt(x, y);
    return index >= 0 && this.water[index] === 1;
  }

  /**
   * Wide water, labelled: cells at least the clearance from land, in
   * 4-connected components, and whether each component counts — big enough,
   * or reaching the region's edge. Found again only when the thresholds move.
   * @returns {{label:Int32Array, counts:Uint8Array}}
   */
  wide() {
    const minClearance = FERRY.MIN_CLEARANCE_M;
    const minArea = FERRY.MIN_WATER_AREA_KM2;
    if (this._wide?.minClearance === minClearance && this._wide.minArea === minArea) return this._wide;

    const { cols, rows, clearance } = this;
    const label = new Int32Array(cols * rows).fill(-1);
    const counts = [];
    const stack = [];
    for (let start = 0; start < label.length; start++) {
      if (label[start] !== -1 || clearance[start] < minClearance) continue;
      const id = counts.length;
      let cells = 0;
      let edge = false;
      label[start] = id;
      stack.push(start);
      while (stack.length > 0) {
        const index = stack.pop();
        cells++;
        const col = index % cols;
        const row = (index - col) / cols;
        if (col === 0 || row === 0 || col === cols - 1 || row === rows - 1) edge = true;
        const visit = (next) => {
          if (label[next] === -1 && clearance[next] >= minClearance) { label[next] = id; stack.push(next); }
        };
        if (col > 0) visit(index - 1);
        if (col < cols - 1) visit(index + 1);
        if (row > 0) visit(index - cols);
        if (row < rows - 1) visit(index + cols);
      }
      counts.push(edge || cells * this.cellM * this.cellM >= minArea * 1e6 ? 1 : 0);
    }
    this._wide = { minClearance, minArea, label, counts: Uint8Array.from(counts) };
    return this._wide;
  }

  /**
   * Can a terminal stand at this road point? It must be low enough for a
   * ramp, have water within the ramp's length, and that water must lead out
   * to wide water through its approach corridor.
   *
   * @param {number} x local metres, on the road
   * @param {number} y
   * @returns {{quay:[number,number], height:number}|{error:string, height?:number}}
   *   `quay` is where the boat ties up, local metres: the water nearest the road
   */
  terminalAt(x, y) {
    const quay = this.nearestWater(x, y, FERRY.TERMINAL_SHORE_M);
    if (quay === null) return { error: 'tooFarFromWater' };
    const height = rampHeight(this.region.terrain, x, y);
    if (height > FERRY.RAMP_MAX_HEIGHT_M) return { error: 'tooHighForRamp', height };
    const [qx, qy] = this.centreOf(quay);
    if (!this.approachReachesWide(quay)) return { error: 'noWideWater', height };
    return { quay: [qx, qy], height };
  }

  /** The water cell nearest a point within `maxM`, or null. */
  nearestWater(x, y, maxM) {
    const reach = Math.ceil(maxM / this.cellM);
    const col0 = Math.floor(x / this.cellM);
    const row0 = Math.floor(y / this.cellM);
    let best = null;
    let bestDist = maxM;
    for (let row = row0 - reach; row <= row0 + reach; row++) {
      if (row < 0 || row >= this.rows) continue;
      for (let col = col0 - reach; col <= col0 + reach; col++) {
        if (col < 0 || col >= this.cols) continue;
        const index = row * this.cols + col;
        if (!this.water[index]) continue;
        const distance = Math.hypot((col + 0.5) * this.cellM - x, (row + 0.5) * this.cellM - y);
        if (distance <= bestDist) { bestDist = distance; best = index; }
      }
    }
    return best;
  }

  /**
   * Does the water at a quay lead out to wide water that counts, keeping to
   * the approach corridor's clearance on the way? Searched only within the
   * corridor: past it the clearance needed is the full one, which is wide
   * water by definition.
   */
  approachReachesWide(quay) {
    const { label, counts } = this.wide();
    const [qx, qy] = this.centreOf(quay);
    const seen = new Set([quay]);
    const queue = [quay];
    for (let head = 0; head < queue.length; head++) {
      const index = queue[head];
      if (label[index] >= 0 && counts[label[index]]) return true;
      for (const next of this.neighbours(index)) {
        if (seen.has(next)) continue;
        const [cx, cy] = this.centreOf(next);
        const distance = Math.hypot(cx - qx, cy - qy);
        if (distance > FERRY.APPROACH_M + this.cellM) continue;
        if (this.clearance[next] < FERRY.MIN_CLEARANCE_M * Math.min(1, distance / FERRY.APPROACH_M)) continue;
        seen.add(next);
        queue.push(next);
      }
    }
    return false;
  }

  /** A cell's 4-neighbours inside the grid. */
  *neighbours(index) {
    const col = index % this.cols;
    if (col > 0) yield index - 1;
    if (col < this.cols - 1) yield index + 1;
    if (index >= this.cols) yield index - this.cols;
    if (index < this.water.length - this.cols) yield index + this.cols;
  }

  /**
   * The way by water between two quays, as a polyline in local metres from
   * one to the other, or null when there is none wide enough. Clear of land
   * by the full clearance, except inside the two quays' approach corridors.
   *
   * A* over the grid, 8-connected, a step costing more the nearer it runs to
   * a bank so boats keep mid-channel, then pulled straight wherever the line
   * between two points of it stays on water clear enough.
   *
   * @param {[number,number]} from quay, local metres
   * @param {[number,number]} to quay, local metres
   * @returns {{points:Array<[number,number]>, lengthM:number}|null}
   */
  route(from, to) {
    const start = this.cellAt(from[0], from[1]);
    const goal = this.cellAt(to[0], to[1]);
    if (start < 0 || goal < 0 || !this.water[start] || !this.water[goal]) return null;
    const key = `${start}|${goal}|${FERRY.MIN_CLEARANCE_M}|${FERRY.APPROACH_M}|${FERRY.BANK_COST}|${FERRY.MIN_WATER_AREA_KM2}`;
    if (this._routes.has(key)) return this._routes.get(key);

    const corridor = new Corridor(this, from, to);
    const cells = this.search(start, goal, corridor);
    const result = cells && this.pull(cells, corridor, from, to);
    if (this._routes.size > 500) this._routes.clear();
    this._routes.set(key, result);
    return result;
  }

  /** A* from one cell to another. @returns {number[]|null} the cells, start to goal */
  search(start, goal, corridor) {
    const { cols, cellM, clearance } = this;
    const n = this.water.length;
    if (!this._scratch) {
      this._scratch = { g: new Float64Array(n).fill(Infinity), came: new Int32Array(n).fill(-1),
        closed: new Uint8Array(n), touched: [] };
    }
    const { g, came, closed, touched } = this._scratch;
    for (const index of touched) { g[index] = Infinity; came[index] = -1; closed[index] = 0; }
    touched.length = 0;

    const goalCol = goal % cols;
    const goalRow = (goal - goalCol) / cols;
    const heuristic = (index) => {
      const dx = Math.abs((index % cols) - goalCol);
      const dy = Math.abs(Math.floor(index / cols) - goalRow);
      // Octile distance: never more than the grid path, so the search stays exact.
      return cellM * (Math.max(dx, dy) + (Math.SQRT2 - 1) * Math.min(dx, dy));
    };
    const heap = new IndexHeap();
    g[start] = 0;
    touched.push(start);
    heap.push(start, heuristic(start));
    const steps = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1],
      [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2]];

    while (heap.size > 0) {
      const index = heap.pop();
      if (closed[index]) continue;
      if (index === goal) break;
      closed[index] = 1;
      const col = index % cols;
      const row = (index - col) / cols;
      for (const [dc, dr, length] of steps) {
        const nc = col + dc;
        const nr = row + dr;
        if (nc < 0 || nr < 0 || nc >= cols || nr >= this.rows) continue;
        const next = nr * cols + nc;
        if (closed[next] || !corridor.passable(next)) continue;
        // A diagonal may not slip between two cells of land.
        if (dc && dr && (!this.water[row * cols + nc] || !this.water[nr * cols + col])) continue;
        const need = Math.max(corridor.need(next), cellM);
        const nearBank = Math.max(0, 1 - clearance[next] / (2 * need));
        const cost = g[index] + length * cellM * (1 + FERRY.BANK_COST * nearBank);
        if (cost >= g[next]) continue;
        if (g[next] === Infinity) touched.push(next);
        g[next] = cost;
        came[next] = index;
        heap.push(next, cost + heuristic(next));
      }
    }
    if (g[goal] === Infinity) return null;
    const cells = [goal];
    while (cells.at(-1) !== start) cells.push(came[cells.at(-1)]);
    return cells.reverse();
  }

  /**
   * Pull a cell path straight: from each point, on to the furthest later
   * point that a straight line still reaches over passable water.
   */
  pull(cells, corridor, from, to) {
    const centres = cells.map((index) => this.centreOf(index));
    centres[0] = from;
    centres[centres.length - 1] = to;
    const points = [centres[0]];
    let i = 0;
    while (i < centres.length - 1) {
      // Forward while the straight line holds: cheap on a winding route,
      // where scanning back from the far end would test every point.
      let j = i + 1;
      while (j + 1 < centres.length && this.clearLine(centres[i], centres[j + 1], corridor)) j++;
      points.push(centres[j]);
      i = j;
    }
    let lengthM = 0;
    for (let k = 1; k < points.length; k++) {
      lengthM += Math.hypot(points[k][0] - points[k - 1][0], points[k][1] - points[k - 1][1]);
    }
    return { points, lengthM };
  }

  /** Does a straight line stay on passable water all the way? Sampled every half cell. */
  clearLine([ax, ay], [bx, by], corridor) {
    const steps = Math.ceil(Math.hypot(bx - ax, by - ay) / (this.cellM / 2));
    for (let s = 1; s < steps; s++) {
      const t = s / steps;
      const index = this.cellAt(ax + (bx - ax) * t, ay + (by - ay) * t);
      if (index < 0 || !corridor.passable(index)) return false;
    }
    return true;
  }
}

/**
 * The clearance a hop needs, cell by cell: the full clearance, falling
 * linearly to nothing at either of its own two quays over the approach.
 */
class Corridor {
  constructor(map, from, to) {
    this.map = map;
    this.from = from;
    this.to = to;
  }

  need(index) {
    const [x, y] = this.map.centreOf(index);
    const nearest = Math.min(Math.hypot(x - this.from[0], y - this.from[1]),
      Math.hypot(x - this.to[0], y - this.to[1]));
    return FERRY.MIN_CLEARANCE_M * Math.min(1, nearest / FERRY.APPROACH_M);
  }

  passable(index) {
    return this.map.water[index] === 1 && this.map.clearance[index] >= this.need(index);
  }
}

/**
 * How high the ground is where a ramp would go down from the road: the
 * terrain under the road point, with the sea read as sea level. The height
 * grid is 30 m a cell and the open sea is settled below zero, so sampling it
 * plain beside the shore blends in a negative depth; reading the sea as 0 m
 * gives a quay a metre or two and a cliff road its height, roughly halved
 * by the sea next to it.
 */
export function rampHeight(terrain, x, y) {
  if (!terrain) return 0;
  const { cols, rows, cellM, values } = terrain;
  const fx = Math.min(Math.max(x / cellM - 0.5, 0), cols - 1);
  const fy = Math.min(Math.max(y / cellM - 0.5, 0), rows - 1);
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const x1 = Math.min(x0 + 1, cols - 1);
  const y1 = Math.min(y0 + 1, rows - 1);
  const tx = fx - x0;
  const ty = fy - y0;
  const at = (col, row) => Math.max(REGION.SEA_LEVEL_M, values[row * cols + col]);
  return at(x0, y0) * (1 - tx) * (1 - ty) + at(x1, y0) * tx * (1 - ty)
    + at(x0, y1) * (1 - tx) * ty + at(x1, y1) * tx * ty;
}

/**
 * Every kind of water onto one grid: 1 water, 0 land.
 *
 * The sea from OSM's coastline where the region has it, finer than the
 * height grid it was applied to; otherwise from the height grid itself.
 * Then every lake and river polygon, and finally piers and breakwaters
 * stamped back as land.
 */
export function rasteriseWater(region, frame, cols, rows, cellM) {
  const water = new Uint8Array(cols * rows);
  const local = (ring) => ring.map(([lon, lat]) => frame.toLocal(lon, lat));

  if (region.sea?.features?.length) {
    const rings = [];
    for (const feature of region.sea.features) {
      for (const ring of feature.geometry.coordinates) rings.push(local(ring));
    }
    // Even-odd over every ring at once, so islands come out as land.
    fillRings(water, cols, rows, cellM, rings, 1);
  } else if (region.terrain) {
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        if (heightAt(region.terrain, (col + 0.5) * cellM, (row + 0.5) * cellM) < REGION.SEA_LEVEL_M) {
          water[row * cols + col] = 1;
        }
      }
    }
  }

  for (const ring of region.water || []) fillRings(water, cols, rows, cellM, [local(ring)], 1);
  // Islands in a river or a lake, mapped as holes in its polygon.
  for (const ring of region.waterHoles || []) fillRings(water, cols, rows, cellM, [local(ring)], 0);

  const piers = region.piers || { lines: [], areas: [] };
  for (const ring of piers.areas || []) fillRings(water, cols, rows, cellM, [local(ring)], 0);
  for (const line of piers.lines || []) stampLine(water, cols, rows, cellM, local(line), FERRY.PIER_WIDTH_M / 2);
  return water;
}

/**
 * Set every cell whose centre is inside the rings (even-odd) to `value`.
 * Crossings are bucketed by row, so a coastline of tens of thousands of
 * edges costs one pass over its edges, not one per row.
 */
function fillRings(grid, cols, rows, cellM, rings, value) {
  const crossings = new Map();
  for (const ring of rings) {
    for (let i = 1; i < ring.length; i++) {
      const [x1, y1] = ring[i - 1];
      const [x2, y2] = ring[i];
      if (y1 === y2) continue;
      const lo = Math.max(0, Math.ceil(Math.min(y1, y2) / cellM - 0.5));
      const hi = Math.min(rows - 1, Math.floor(Math.max(y1, y2) / cellM - 0.5));
      for (let row = lo; row <= hi; row++) {
        const y = (row + 0.5) * cellM;
        if ((y1 > y) === (y2 > y)) continue;
        const x = x1 + ((y - y1) / (y2 - y1)) * (x2 - x1);
        if (!crossings.has(row)) crossings.set(row, []);
        crossings.get(row).push(x);
      }
    }
  }
  for (const [row, xs] of crossings) {
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const from = Math.max(0, Math.ceil(xs[k] / cellM - 0.5));
      const to = Math.min(cols - 1, Math.floor(xs[k + 1] / cellM - 0.5));
      for (let col = from; col <= to; col++) grid[row * cols + col] = value;
    }
  }
}

/** Mark as land every cell within `half` metres of a polyline. */
function stampLine(grid, cols, rows, cellM, points, half) {
  const reach = Math.ceil(half / cellM) + 1;
  for (let i = 1; i < points.length; i++) {
    const [ax, ay] = points[i - 1];
    const [bx, by] = points[i];
    const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / (cellM / 2)));
    for (let s = 0; s <= steps; s++) {
      const x = ax + (bx - ax) * (s / steps);
      const y = ay + (by - ay) * (s / steps);
      const col0 = Math.floor(x / cellM);
      const row0 = Math.floor(y / cellM);
      for (let row = row0 - reach; row <= row0 + reach; row++) {
        if (row < 0 || row >= rows) continue;
        for (let col = col0 - reach; col <= col0 + reach; col++) {
          if (col < 0 || col >= cols) continue;
          if (Math.hypot((col + 0.5) * cellM - x, (row + 0.5) * cellM - y) <= Math.max(half, cellM / 2)) {
            grid[row * cols + col] = 0;
          }
        }
      }
    }
  }
}

/**
 * Each water cell's distance to the nearest land cell, m, by the exact
 * Euclidean distance transform (Felzenszwalb and Huttenlocher): squared
 * distances down each column, then along each row. Beyond the region's edge
 * there is no land: the open sea carries on.
 */
export function clearanceOf(water, cols, rows, cellM) {
  const squared = new Float64Array(cols * rows);
  for (let i = 0; i < squared.length; i++) squared[i] = water[i] ? FAR : 0;

  const size = Math.max(cols, rows);
  const f = new Float64Array(size);
  const d = new Float64Array(size);
  const v = new Int32Array(size);
  const z = new Float64Array(size + 1);
  for (let col = 0; col < cols; col++) {
    for (let row = 0; row < rows; row++) f[row] = squared[row * cols + col];
    transform1d(f, rows, d, v, z);
    for (let row = 0; row < rows; row++) squared[row * cols + col] = d[row];
  }
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) f[col] = squared[row * cols + col];
    transform1d(f, cols, d, v, z);
    for (let col = 0; col < cols; col++) squared[row * cols + col] = d[col];
  }
  const clearance = new Float32Array(cols * rows);
  for (let i = 0; i < clearance.length; i++) {
    // No land anywhere at all: a region of open sea.
    clearance[i] = squared[i] >= FAR ? Infinity : Math.sqrt(squared[i]) * cellM;
  }
  return clearance;
}

/** One dimension of the squared distance transform: the lower envelope of parabolas. */
function transform1d(f, n, d, v, z) {
  const meet = (q, p) => ((f[q] + q * q) - (f[p] + p * p)) / (2 * q - 2 * p);
  let k = -1;
  for (let q = 0; q < n; q++) {
    if (f[q] >= FAR) continue;
    if (k < 0) { k = 0; v[0] = q; z[0] = -Infinity; z[1] = Infinity; continue; }
    let s = meet(q, v[k]);
    // z[0] is −∞, so this always stops by the first parabola.
    while (s <= z[k]) { k--; s = meet(q, v[k]); }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = Infinity;
  }
  if (k < 0) { for (let q = 0; q < n; q++) d[q] = FAR; return; }
  let j = 0;
  for (let q = 0; q < n; q++) {
    while (z[j + 1] < q) j++;
    const p = v[j];
    d[q] = (q - p) * (q - p) + f[p];
  }
}

/** A binary min-heap of cell indices by priority, in typed-array-free form. */
class IndexHeap {
  constructor() {
    this.items = [];
    this.priorities = [];
  }

  get size() { return this.items.length; }

  push(item, priority) {
    const { items, priorities } = this;
    let i = items.length;
    items.push(item);
    priorities.push(priority);
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (priorities[parent] <= priority) break;
      items[i] = items[parent];
      priorities[i] = priorities[parent];
      i = parent;
    }
    items[i] = item;
    priorities[i] = priority;
  }

  pop() {
    const { items, priorities } = this;
    const top = items[0];
    const lastItem = items.pop();
    const lastPriority = priorities.pop();
    if (items.length > 0) {
      let i = 0;
      const n = items.length;
      for (;;) {
        const left = 2 * i + 1;
        if (left >= n) break;
        const right = left + 1;
        const child = right < n && priorities[right] < priorities[left] ? right : left;
        if (priorities[child] >= lastPriority) break;
        items[i] = items[child];
        priorities[i] = priorities[child];
        i = child;
      }
      items[i] = lastItem;
      priorities[i] = lastPriority;
    }
    return top;
  }
}
