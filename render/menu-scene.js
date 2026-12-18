/**
 * The main menu's backdrop: a zoomed-in sample of a network on a street
 * grid, lines of every mode running and crossing in right-angled paths, with
 * vehicles that never stop — drawn with the game's own shapes, so it looks
 * like the game. Purely graphical: no game logic, no network, no demand
 * (Alex's sketch, Oct 18 2026).
 *
 * Paths are in fractions of the screen and snapped to the streets, so every
 * line runs down a street whatever the screen size. Most run off the edges
 * or under the menu's corner; a tram line that ends on screen has a terminus,
 * and its trams turn back there as real double-ended trams do.
 *
 * In the top-left corner, opposite the buttons, a small triangle of sea
 * (Alex, Dec 18 2026): a dashed ferry line bows in from the open sea towards
 * its shore and out again, and a ferry sails along it, passing by without
 * calling — a real ferry never docks side-on, so it does not pretend to.
 * Lines on the street grid pass under it. It keeps
 * clear of the logo, and goes on the narrow and portrait layouts, where the
 * logo spans the top of the screen.
 */

import { COLORS, RENDER } from '../config.js';
import {
  strokePath, strokeDashedPath, drawLinePattern, drawStop, drawVehicle, drawWaiting,
} from './shapes.js';

/** The sample network. `stops` are fractions of the way along each path. */
const LINES = [
  { mode: 'metro', color: '#2C7BD6', path: [[0.2, -0.1], [0.2, 1.1]], stops: [0.27, 0.43, 0.6, 0.82], vehicles: 2 },
  { mode: 'train', color: '#E4463C', path: [[-0.1, 0.28], [0.12, 0.28], [0.12, 0.57], [0.29, 0.57], [0.29, 1.1]],
    stops: [0.36, 0.6], vehicles: 1 },
  { mode: 'bus', color: '#3FA64B', path: [[-0.1, 0.39], [0.36, 0.39], [0.36, 0.73], [1.1, 0.73]],
    stops: [0.2, 0.36, 0.52, 0.66], vehicles: 3 },
  { mode: 'tram', color: '#F0A52E', path: [[0.47, 0.26], [0.47, 1.1]], stops: [0, 0.3, 0.62], vehicles: 2,
    shuttle: true },
  { mode: 'metro', color: '#8E54A8', path: [[-0.1, 0.88], [0.4, 0.88], [0.4, 0.62], [1.1, 0.62]],
    stops: [0.18, 0.4, 0.62], vehicles: 2 },
  { mode: 'tram', color: '#19A6A6', path: [[1.1, 0.3], [0.68, 0.3], [0.68, 1.1]], stops: [0.3, 0.55], vehicles: 2 },
];

/** Speed along the line, in grid cells a second, by mode. */
const SPEED = { bus: 1.1, tram: 1.3, metro: 2.2, train: 2.6, ferry: 0.9 };

/**
 * The sea corner: how far it reaches along the top edge and down the left,
 * as fractions of the screen. The logo starts at 30% across and 3% down, so
 * the shore crosses the logo's top well short of it.
 */
const SEA = { top: 0.23, left: 0.42 };
/** The layout where the menu's corner gives way to a band, as in style.css. */
const NARROW = '(max-width: 760px), (max-aspect-ratio: 1/1)';
/** Seconds a vehicle stands at a stop. */
const DWELL_S = 1.1;

/**
 * Draw the scene into `canvas`, animated until `signal` aborts.
 * @param {HTMLCanvasElement} canvas
 * @param {{signal?: AbortSignal}} [options]
 */
export function mountMenuScene(canvas, { signal } = {}) {
  const ctx = canvas.getContext('2d');
  const still = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  let width = 0;
  let height = 0;
  let cell = 40;
  let lines = [];
  /** The sea corner and its ferry, or null where there is no room for it. */
  let sea = null;

  /** Size the canvas to the screen, then lay the network out on its grid. */
  function layout() {
    const dpr = window.devicePixelRatio || 1;
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    cell = Math.max(28, Math.min(width, height) / 18);
    const snap = (v, size) => Math.round((v * size) / cell) * cell;
    const previous = lines;
    lines = LINES.map((spec, index) => {
      const points = spec.path.map(([x, y]) => [snap(x, width), snap(y, height)]);
      const lengths = [0];
      for (let i = 1; i < points.length; i++) {
        lengths.push(lengths[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
      }
      const length = lengths.at(-1);
      const stops = spec.stops.map((f) => ({ at: f * length, waiting: Math.floor(Math.random() * 4) }));
      // Keep the vehicles where they were through a resize, by fraction.
      const old = previous[index];
      const vehicles = Array.from({ length: spec.vehicles }, (_, i) => {
        const was = old?.vehicles[i];
        return {
          at: was ? (was.at / old.length) * length : ((i + 0.37) / spec.vehicles) * length,
          direction: was?.direction ?? (spec.shuttle && i % 2 ? -1 : 1),
          dwell: 0,
          load: 0.25 + 0.5 * ((i * 0.618 + index * 0.31) % 1),
        };
      });
      return { ...spec, points, lengths, length, stops, vehicles };
    });
    sea = globalThis.matchMedia?.(NARROW).matches ? null : seaCorner(sea);
  }

  /**
   * The triangle of sea, and a ferry line across it: a half circle whose
   * ends stand on the top and left edges and whose middle passes just off
   * the shore, the boat clear of it. Past the ends it runs on straight, off
   * screen, where the ferry waits out of sight before coming in again.
   */
  function seaCorner(previous) {
    const tw = SEA.top * width;
    const lh = SEA.left * height;
    const shore = Math.hypot(tw, lh);
    // The shore's outward normal, and how far out the half circle's chord
    // sits so its middle passes a boat's half-width and a little off the shore.
    const nx = lh / shore;
    const ny = tw / shore;
    const toShore = (tw * lh) / shore;
    const clear = 7 * (cell / 28) * 1.8 + 8;
    const reach = (toShore - clear) / (shore / 2 + toShore);
    const a = [reach * tw, 0];
    const b = [0, reach * lh];
    const radius = Math.hypot(a[0] - b[0], a[1] - b[1]) / 2;
    const centre = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const startAngle = Math.atan2(a[1] - centre[1], a[0] - centre[0]);
    const offscreen = cell * 4;
    const points = [[a[0] - nx * offscreen, a[1] - ny * offscreen]];
    for (let i = 0; i <= 32; i++) {
      // Bowing outward, towards the shore.
      const angle = startAngle + Math.PI * (i / 32);
      points.push([centre[0] + Math.cos(angle) * radius, centre[1] + Math.sin(angle) * radius]);
    }
    points.push([b[0] - nx * offscreen, b[1] - ny * offscreen]);
    const lengths = [0];
    for (let i = 1; i < points.length; i++) {
      lengths.push(lengths[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
    }
    const length = lengths.at(-1);
    const was = previous?.vehicle;
    return {
      mode: 'ferry', color: '#19A6A6', tw, lh, points, lengths, length,
      vehicle: { at: was ? (was.at / previous.length) * length : offscreen * 0.4, load: was?.load ?? 0.4 },
    };
  }

  /** Point and heading at a distance along a line. */
  /**
   * The point `distance` along a line's path. Past either end it carries
   * straight on, so the last car of a tram at its terminus stands beyond it.
   */
  function along(line, distance) {
    const { points, lengths } = line;
    let i = 1;
    while (i < points.length - 1 && lengths[i] < distance) i++;
    const [ax, ay] = points[i - 1];
    const [bx, by] = points[i];
    const span = lengths[i] - lengths[i - 1] || 1;
    const t = (distance - lengths[i - 1]) / span;
    return { x: ax + (bx - ax) * t, y: ay + (by - ay) * t, angle: Math.atan2(by - ay, bx - ax) };
  }

  /** Move every vehicle on by `dt` seconds, standing a while at each stop. */
  function step(dt) {
    if (sea) stepFerry(dt);
    for (const line of lines) {
      for (const stop of line.stops) {
        // People gather at every stop until a vehicle takes them.
        if (Math.random() < dt * 0.35) stop.waiting = Math.min(RENDER.MAX_PASSENGER_DOTS, stop.waiting + 1);
      }
      for (const vehicle of line.vehicles) {
        if (vehicle.dwell > 0) { vehicle.dwell -= dt; continue; }
        const before = vehicle.at;
        vehicle.at += vehicle.direction * SPEED[line.mode] * cell * dt;
        // A stop passed on this step — never the one just left, which a
        // tram heading back the other way kept arriving at again, standing
        // there for ever.
        const passed = (stop) => (vehicle.direction > 0
          ? stop.at > before && stop.at <= vehicle.at
          : stop.at < before && stop.at >= vehicle.at);
        const reached = line.stops.find(passed);
        if (reached) {
          vehicle.at = reached.at;
          vehicle.dwell = DWELL_S;
          reached.waiting = 0;
        }
        if (line.shuttle) {
          // Turn back at either end, after standing there.
          if (vehicle.at >= line.length) { vehicle.at = line.length; vehicle.direction = -1; vehicle.dwell = DWELL_S; }
          if (vehicle.at <= 0) { vehicle.at = 0; vehicle.direction = 1; vehicle.dwell = DWELL_S; }
        } else if (vehicle.at > line.length) {
          vehicle.at -= line.length; // Off one edge, back on at the other.
        }
      }
    }
  }

  /** The ferry: in from the open sea, past the shore, and out again. */
  function stepFerry(dt) {
    const ferry = sea.vehicle;
    ferry.at += SPEED.ferry * cell * dt;
    if (ferry.at > sea.length) { ferry.at -= sea.length; ferry.load = 0.2 + 0.6 * Math.random(); }
  }

  /** The sea corner, over the street grid and the lines under it. */
  function drawSea(scale, lineWidth) {
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(sea.tw, 0);
    ctx.lineTo(0, sea.lh);
    ctx.closePath();
    ctx.fillStyle = COLORS.water;
    ctx.fill();
    // The shore, edged in ink like the buttons' corner.
    ctx.beginPath();
    ctx.moveTo(sea.tw, 0);
    ctx.lineTo(0, sea.lh);
    ctx.strokeStyle = COLORS.stopStroke;
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.restore();

    strokeDashedPath(ctx, sea.points, sea.color, lineWidth);
    const ferry = sea.vehicle;
    drawVehicle(ctx, (ahead) => { const p = along(sea, ferry.at + ahead); return [p.x, p.y]; },
      'ferry', sea.color, ferry.load, scale * 1.8);
  }

  function draw() {
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, width, height);

    // Streets: a minor one every cell, a main road every fourth.
    for (const major of [false, true]) {
      ctx.strokeStyle = major ? COLORS.roadMajor : COLORS.roadMinor;
      ctx.lineWidth = major ? 2.2 : 1;
      ctx.beginPath();
      for (let x = 0, i = 0; x <= width + cell; x += cell, i++) {
        if ((i % 4 === 0) !== major) continue;
        ctx.moveTo(x, 0); ctx.lineTo(x, height);
      }
      for (let y = 0, i = 0; y <= height + cell; y += cell, i++) {
        if ((i % 4 === 0) !== major) continue;
        ctx.moveTo(0, y); ctx.lineTo(width, y);
      }
      ctx.stroke();
    }

    const scale = cell / 28;
    const lineWidth = RENDER.LINE_WIDTH_PX * scale;
    for (const line of lines) {
      strokePath(ctx, line.points, line.color, lineWidth);
      drawLinePattern(ctx, line.points, line.mode, line.color, lineWidth);
    }
    for (const line of lines) {
      for (const stop of line.stops) {
        const { x, y } = along(line, stop.at);
        const radius = (RENDER.STOP_RADIUS_PX[line.mode] ?? 4) * scale;
        drawStop(ctx, x, y, line.mode, false, radius);
        drawWaiting(ctx, x, y, stop.waiting, radius);
      }
    }
    for (const line of lines) {
      for (const vehicle of line.vehicles) {
        // Ahead is the way it is going, which on a shuttle's way back is down the path.
        const poseAt = (ahead) => {
          const { x, y } = along(line, vehicle.at + ahead * vehicle.direction);
          return [x, y];
        };
        drawVehicle(ctx, poseAt, line.mode, line.color, vehicle.load, scale * 1.8);
      }
    }
    if (sea) drawSea(scale, lineWidth);
  }

  let last = performance.now();
  let frame = 0;
  function tick(now) {
    if (signal?.aborted) return;
    // A hidden tab hands back a long gap; never jump more than a moment.
    step(Math.min(0.1, (now - last) / 1000));
    last = now;
    draw();
    frame = requestAnimationFrame(tick);
  }

  layout();
  if (still) {
    draw();
  } else {
    frame = requestAnimationFrame(tick);
  }
  const onResize = () => { layout(); draw(); };
  window.addEventListener('resize', onResize, { signal });
  signal?.addEventListener('abort', () => cancelAnimationFrame(frame));
}
