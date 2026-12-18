/**
 * Mini Metro's vocabulary, in Canvas 2D: thick flat lines with a faint pattern
 * inside, double-ended vehicles, white stops, dark passenger dots.
 *
 * Each mode is told apart twice over — once by the pattern running inside its
 * line, once by the silhouette of its vehicles — so the map reads at a glance
 * without a legend and without text.
 */

import { RENDER, COLORS } from '../config.js';

/** Mix a hex colour toward black (negative) or white (positive). */
export function shade(hex, amount) {
  const value = parseInt(hex.slice(1), 16);
  let r = (value >> 16) & 255;
  let g = (value >> 8) & 255;
  let b = value & 255;
  if (amount >= 0) {
    r += (255 - r) * amount; g += (255 - g) * amount; b += (255 - b) * amount;
  } else {
    const k = 1 + amount;
    r *= k; g *= k; b *= k;
  }
  return `rgb(${Math.round(r)},${Math.round(g)},${Math.round(b)})`;
}

/**
 * Stroke a polyline of screen points with the line's colour and width.
 * Round joins and caps are what stop a bus route's corners looking chipped.
 */
export function strokePath(ctx, points, color, width) {
  if (points.length < 2) return;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i++) ctx.lineTo(points[i][0], points[i][1]);
  ctx.stroke();
  ctx.restore();
}

/**
 * The faint pattern that runs inside a line and names its mode: dotted circles
 * for tram, triangles for metro, squares for train. Bus has none.
 *
 * Marks are placed at a fixed screen spacing along the path and rotated to
 * follow it, so they stay legible at every zoom.
 */
export function drawLinePattern(ctx, points, mode, color, width) {
  if (mode === 'bus' || mode === 'ferry' || points.length < 2) return;

  const spacing = Math.max(10, width * 2.2);
  const size = width * 0.26;
  ctx.save();
  ctx.fillStyle = shade(color, 0.55); // Faint: it must not fight the colour.

  let carry = spacing / 2;
  for (let i = 1; i < points.length; i++) {
    const [x1, y1] = points[i - 1];
    const [x2, y2] = points[i];
    const dx = x2 - x1;
    const dy = y2 - y1;
    const length = Math.hypot(dx, dy);
    if (length === 0) continue;
    const angle = Math.atan2(dy, dx);

    for (let d = carry; d < length; d += spacing) {
      const t = d / length;
      drawMark(ctx, mode, x1 + dx * t, y1 + dy * t, size, angle);
    }
    carry = (carry - length) % spacing;
    if (carry < 0) carry += spacing;
  }
  ctx.restore();
}

function drawMark(ctx, mode, x, y, size, angle) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.beginPath();
  if (mode === 'tram') {
    ctx.arc(0, 0, size, 0, Math.PI * 2);
  } else if (mode === 'metro') {
    ctx.moveTo(size, 0);
    ctx.lineTo(-size * 0.8, size * 0.9);
    ctx.lineTo(-size * 0.8, -size * 0.9);
    ctx.closePath();
  } else {
    ctx.rect(-size, -size, size * 2, size * 2);
  }
  ctx.fill();
  ctx.restore();
}

/**
 * A ferry line: dashes in the line's colour, as on a map of sea routes
 * (Alex, Dec 18 2026). The dashes scale with the width, and so with zoom.
 * The main menu's ferry line is drawn with this too, so the two match.
 */
export function strokeDashedPath(ctx, points, color, width) {
  ctx.save();
  ctx.setLineDash([width * 1.6, width * 1.1]);
  // Butt ends: round caps would close the gaps up at this width.
  ctx.lineCap = 'butt';
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i++) ctx.lineTo(points[i][0], points[i][1]);
  ctx.stroke();
  ctx.restore();
}

/**
 * Each mode's vehicle, front first, as pieces along its path (Alex, Dec 16
 * 2026). A look only: capacity is MODES', which these agree with — a tram
 * twice a bus, a metro of three cars. Lengths in pixels at scale 1; a `link`
 * is a gap bridged by a coupling. A land vehicle's ends look alike, because
 * it runs both ways; a ferry has a bow, and turns round with its line.
 *
 *   bus    one plain car
 *   tram   two cars with rounded ends, coupled
 *   metro  a pointed car, a square one, a pointed one
 *   train  [square][carriage][square][carriage][square]
 *   ferry  one boat, twice a bus each way (Alex's drawing — see drawFerry)
 */
const CONSISTS = {
  bus: [{ body: 'box', length: 13 }],
  tram: [{ body: 'round', length: 10 }, { link: 2 }, { body: 'round', length: 10 }],
  metro: [{ body: 'noseFront', length: 9 }, { link: 1.5 }, { body: 'box', length: 8 },
    { link: 1.5 }, { body: 'noseBack', length: 9 }],
  train: [{ body: 'cab', length: 4 }, { body: 'box', length: 11 }, { body: 'cab', length: 4 },
    { body: 'box', length: 11 }, { body: 'cab', length: 4 }],
  ferry: [{ body: 'ferry', length: 26 }],
};

/**
 * A vehicle, as its mode's cars. Each car is placed by where its front and
 * back fall on the path and drawn along the chord between them — as a real
 * car's bogies follow the track — and the couplings join path points too, so
 * a tram, metro or train bends round a corner instead of cutting across it.
 *
 * A small light chevron on the leading car shows which way it is going, and
 * a dark fill growing from the back through the cars shows how full it is.
 *
 * @param {(ahead:number) => [number, number]} poseAt the screen point `ahead`
 *   pixels further along the path than the vehicle's middle (behind when
 *   negative), on its side of the road
 * @param {number} load 0..1
 */
export function drawVehicle(ctx, poseAt, mode, color, load, scale = 1) {
  const size = Math.max(scale, RENDER.VEHICLE_MIN_PX / 13);
  const width = 7 * size;
  const pieces = (CONSISTS[mode] ?? CONSISTS.bus).map((piece) => ({ ...piece }));

  // Front to back, the whole centred on the vehicle's point.
  let front = pieces.reduce((sum, piece) => sum + (piece.length ?? piece.link), 0) * size / 2;
  for (const piece of pieces) {
    piece.span = (piece.length ?? piece.link) * size;
    piece.a = poseAt(front);
    piece.b = poseAt(front - piece.span);
    front -= piece.span;
  }

  // Couplings, under the cars.
  ctx.save();
  ctx.strokeStyle = shade(color, -0.45);
  ctx.lineWidth = width * 0.4;
  ctx.beginPath();
  for (const link of pieces.filter((piece) => piece.link)) {
    ctx.moveTo(link.a[0], link.a[1]);
    ctx.lineTo(link.b[0], link.b[1]);
  }
  ctx.stroke();
  ctx.restore();

  // The load, shared out from the back: the rear car fills first.
  const cars = pieces.filter((piece) => piece.body && piece.body !== 'cab');
  const filled = Math.min(1, Math.max(0, load)) * cars.length;
  cars.forEach((car, index) => { car.fill = Math.min(1, Math.max(0, filled - (cars.length - 1 - index))); });

  for (const piece of pieces) {
    if (!piece.body) continue;
    const [ax, ay] = piece.a;
    const [bx, by] = piece.b;
    const half = piece.span / 2;
    const halfWidth = width / 2;
    ctx.save();
    ctx.translate((ax + bx) / 2, (ay + by) / 2);
    ctx.rotate(Math.atan2(ay - by, ax - bx));

    if (piece.body === 'ferry') {
      drawFerry(ctx, piece.span, size, color, load);
      ctx.restore();
      continue;
    }

    if (piece.body === 'cab') {
      // The train's little squares — a cab at each end, a coupling between —
      // darker, and outlined like the carriages so they read on the line.
      const side = piece.span;
      ctx.fillStyle = shade(color, -0.25);
      ctx.strokeStyle = shade(color, -0.45);
      ctx.lineWidth = 1;
      ctx.fillRect(-half, -side / 2, side, side);
      ctx.strokeRect(-half, -side / 2, side, side);
      ctx.restore();
      continue;
    }

    ctx.beginPath();
    carPath(ctx, piece.body, half, halfWidth);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = shade(color, -0.45);
    ctx.stroke();

    if (piece.fill > 0) {
      ctx.save();
      ctx.clip(); // Inside the car's own outline, nose and all.
      ctx.fillStyle = shade(color, -0.4);
      ctx.fillRect(-half + 2, -halfWidth + 2, (piece.span - 4) * piece.fill, width - 4);
      ctx.restore();
    }

    if (piece === cars[0]) {
      // Direction chevron, light so it reads against the line colour.
      ctx.strokeStyle = 'rgba(255,255,255,0.85)';
      ctx.lineWidth = 1.4;
      ctx.lineCap = 'round';
      ctx.beginPath();
      const tip = half - 2.5;
      ctx.moveTo(tip - 3, -halfWidth * 0.55);
      ctx.lineTo(tip, 0);
      ctx.lineTo(tip - 3, halfWidth * 0.55);
      ctx.stroke();
    }
    ctx.restore();
  }
}

/**
 * The ferry, from Alex's drawing (HANDOFF_ferries.md §4), its bow towards
 * +x: the drawing faces left, so it is mirrored. Every part is placed by its
 * pixels in the drawing — the ship runs from x 15 at the bow to 119 at the
 * stern, its hull 42 tall about y 42 — stretched to 26 × 14 at scale 1,
 * twice a bus each way. Drawn over a top-down photo of a real ferry (Alex,
 * Dec 18 2026); many look as if sailing backwards, so the shape is kept as
 * drawn, not smoothed into a boat.
 *
 *   front block  pale, x 15–35 by y 31–54, over the hull's bow
 *   hull         the line colour, outlined: its bow cut back in straight
 *                diagonals to the ramp, its stern tapering from x 102 to a
 *                point at x 119
 *   load         a dark window, x 35–73 by y 28–57, filling from aft
 *   bridge       darker, x 73–88 by y 17–67, proud of the hull both sides
 *   deck         a shade lighter, a square block x 95–114 by y 25–59 on the
 *                stern, its corners standing over the taper
 *   chevron      white, across the bridge, pointing to the bow
 *
 * @param {number} length the boat's length on screen, px
 * @param {number} size the vehicle scale
 */
function drawFerry(ctx, length, size, color, load) {
  const sx = length / 105;
  const sy = 14 * size / 42;
  // Drawing pixels to ours: bow (x 15) at +length/2, the hull's middle (y 42) at 0.
  const X = (x) => length / 2 - (x - 15) * sx;
  const Y = (y) => (y - 42) * sy;
  const ink = shade(color, -0.45);
  const outline = () => { ctx.lineWidth = 1; ctx.strokeStyle = ink; ctx.stroke(); };
  /** A path through drawing points; `[x, y, cx, cy]` curves there round a control point. */
  const path = (points) => {
    ctx.beginPath();
    points.forEach(([x, y, cx, cy], i) => {
      if (i === 0) ctx.moveTo(X(x), Y(y));
      else if (cx === undefined) ctx.lineTo(X(x), Y(y));
      else ctx.quadraticCurveTo(X(cx), Y(cy), X(x), Y(y));
    });
    ctx.closePath();
  };
  const box = (x0, y0, x1, y1) => { ctx.beginPath(); ctx.rect(X(x1), Y(y0), X(x0) - X(x1), Y(y1) - Y(y0)); };

  // The hull: its bow cut back straight to the ramp, a point at the stern.
  path([[37, 21], [102, 21], [116, 35], [116, 49, 120, 42], [102, 63], [37, 63],
    [28, 54.5], [28, 30.5]]);
  ctx.fillStyle = color;
  ctx.fill();
  outline();

  // The deck on the stern: square, a shade lighter, unoutlined, as drawn.
  box(95, 25, 114, 59);
  ctx.fillStyle = shade(color, 0.08);
  ctx.fill();

  // The front block, over the bow.
  box(15, 31, 35, 54);
  ctx.fillStyle = shade(color, 0.35);
  ctx.fill();
  outline();

  // The load window: the hull shows through until it fills, from aft.
  box(35, 28, 73, 57);
  ctx.lineWidth = 0.8;
  ctx.strokeStyle = shade(color, -0.3);
  ctx.stroke();
  const filled = Math.min(1, Math.max(0, load));
  if (filled > 0) {
    const back = X(73);
    ctx.fillStyle = shade(color, -0.4);
    ctx.fillRect(back, Y(28), (X(35) - back) * filled, Y(57) - Y(28));
  }

  // The bridge, its corners a little rounded, proud of the hull.
  path([[75, 17], [86, 17], [88, 19, 88, 17], [88, 65], [86, 67, 88, 67], [75, 67],
    [73, 65, 73, 67], [73, 19], [75, 17, 73, 17]]);
  ctx.fillStyle = shade(color, -0.25);
  ctx.fill();
  outline();

  // The direction chevron, light as on every vehicle, across the bridge's
  // whole width and pointing to the bow (Alex, Dec 18 2026).
  ctx.beginPath();
  ctx.moveTo(X(85.5), Y(21));
  ctx.lineTo(X(76), Y(42));
  ctx.lineTo(X(85.5), Y(63));
  ctx.strokeStyle = 'rgba(255,255,255,0.85)';
  // As bold as the other vehicles' chevrons, a little more on a big boat.
  ctx.lineWidth = Math.min(2, Math.max(1.2, 0.9 * size));
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.stroke();
}

/** One car's outline, its front towards +x. */
function carPath(ctx, body, half, halfWidth) {
  const nose = halfWidth * 0.9;
  if (body === 'round') {
    roundedRect(ctx, -half, -halfWidth, half * 2, halfWidth * 2, halfWidth);
  } else if (body === 'noseFront' || body === 'noseBack') {
    // Pointed at one end, like a pencil: the front of the leading car, the
    // back of the last.
    const sign = body === 'noseFront' ? 1 : -1;
    ctx.moveTo(sign * half, 0);
    ctx.lineTo(sign * (half - nose), -halfWidth);
    ctx.lineTo(-sign * half, -halfWidth);
    ctx.lineTo(-sign * half, halfWidth);
    ctx.lineTo(sign * (half - nose), halfWidth);
    ctx.closePath();
  } else {
    ctx.rect(-half, -halfWidth, half * 2, halfWidth * 2);
  }
}

function roundedRect(ctx, x, y, width, height, radius) {
  const r = Math.min(radius, height / 2, width / 2);
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.arcTo(x + width, y, x + width, y + r, r);
  ctx.lineTo(x + width, y + height - r);
  ctx.arcTo(x + width, y + height, x + width - r, y + height, r);
  ctx.lineTo(x + r, y + height);
  ctx.arcTo(x, y + height, x, y + height - r, r);
  ctx.lineTo(x, y + r);
  ctx.arcTo(x, y, x + r, y, r);
}

/** A stop: white circle, dark outline. Rail stations are larger. */
export function drawStop(ctx, x, y, mode, selected = false, radius = RENDER.STOP_RADIUS_PX[mode] ?? 4) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fillStyle = COLORS.stopFill;
  ctx.fill();
  ctx.lineWidth = selected ? 2.5 : 1.6;
  ctx.strokeStyle = selected ? COLORS.passenger : COLORS.stopStroke;
  ctx.stroke();
  ctx.restore();
}

/**
 * A station intercity trains call at: a second, dashed ring outside it, in the
 * stop's own ink — the main-line station on a Mini Metro map.
 */
export function drawIntercityMark(ctx, x, y, mode) {
  const radius = (RENDER.STOP_RADIUS_PX[mode] ?? 4) + 3.5;
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.setLineDash([3, 2]);
  ctx.lineWidth = 1.6;
  ctx.strokeStyle = COLORS.stopStroke;
  ctx.stroke();
  ctx.restore();
}

/**
 * Small white chevrons along a bus or tram line, pointing the way it runs,
 * as Cities: Skylines draws its lines: the two directions of a line along
 * one street then read apart at a glance, and on a one-way street they
 * point the way it flows.
 */
export function drawDirectionArrows(ctx, points, width, spacing) {
  const size = width * 0.32;
  ctx.save();
  ctx.strokeStyle = 'rgba(255,255,255,0.9)';
  ctx.lineWidth = Math.max(1.2, width * 0.22);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  let carry = spacing / 2;
  for (let i = 1; i < points.length; i++) {
    const [x1, y1] = points[i - 1];
    const dx = points[i][0] - x1;
    const dy = points[i][1] - y1;
    const length = Math.hypot(dx, dy);
    if (length === 0) continue;
    const ux = dx / length;
    const uy = dy / length;
    for (let d = carry; d < length; d += spacing) {
      const x = x1 + ux * d;
      const y = y1 + uy * d;
      ctx.beginPath();
      ctx.moveTo(x - ux * size - uy * size, y - uy * size + ux * size);
      ctx.lineTo(x, y);
      ctx.lineTo(x - ux * size + uy * size, y - uy * size - ux * size);
      ctx.stroke();
    }
    carry = (carry - length) % spacing;
    if (carry < 0) carry += spacing;
  }
  ctx.restore();
}

/**
 * Where a dragged stop would land: a dashed tether from where it stands and
 * a hollow ring at the target, red where it cannot go.
 */
export function drawStopGhost(ctx, x, y, gx, gy, mode, valid) {
  const radius = RENDER.STOP_RADIUS_PX[mode] ?? 4;
  const color = valid ? COLORS.stopStroke : COLORS.blocked;
  ctx.save();
  ctx.setLineDash([4, 3]);
  ctx.lineWidth = 1.4;
  ctx.strokeStyle = color;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(gx, gy);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(gx, gy, radius + 1, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

/** A thin line joining two stops a passenger can walk between. */
export function drawInterchangeLink(ctx, [ax, ay], [bx, by]) {
  ctx.save();
  ctx.strokeStyle = COLORS.interchangeLink;
  ctx.lineWidth = 1.5;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(ax, ay);
  ctx.lineTo(bx, by);
  ctx.stroke();
  ctx.restore();
}

/**
 * Passengers waiting beside a stop: small dark dots in a tidy cluster. Past
 * MAX_PASSENGER_DOTS the cluster stops growing and a "+N" takes over, so a
 * busy stop stays readable instead of turning into a blob.
 */
export function drawWaiting(ctx, x, y, count, radius) {
  if (count <= 0) return;
  const shown = Math.min(count, RENDER.MAX_PASSENGER_DOTS);
  const dotRadius = 1.8;
  const gap = 5;
  const perRow = 4;

  ctx.save();
  ctx.fillStyle = COLORS.passenger;
  for (let i = 0; i < shown; i++) {
    const col = i % perRow;
    const row = Math.floor(i / perRow);
    ctx.beginPath();
    ctx.arc(x + radius + 5 + col * gap, y - radius - 2 + row * gap, dotRadius, 0, Math.PI * 2);
    ctx.fill();
  }

  if (count > shown) {
    ctx.font = "700 9px 'Sansation', system-ui, sans-serif";
    ctx.textBaseline = 'middle';
    ctx.fillText(`+${count - shown}`,
      x + radius + 5 + perRow * gap, y - radius - 2 + gap);
  }
  ctx.restore();
}

/**
 * The waiting timer: a thin arc around a stop that fills as its oldest
 * passenger runs out of patience. It only appears past the halfway mark, so a
 * healthy stop stays quiet and a struggling one draws the eye.
 *
 * @param {number} fraction 0..1 of patience used by the oldest passenger
 */
export function drawWaitRing(ctx, x, y, radius, fraction) {
  if (fraction < RENDER.WAIT_RING_AT) return;
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, radius + 3.5, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.min(1, fraction));
  ctx.strokeStyle = fraction > 0.85 ? '#E4463C' : COLORS.stopStroke;
  ctx.lineWidth = 1.8;
  ctx.lineCap = 'round';
  ctx.stroke();
  ctx.restore();
}

/**
 * Offset a polyline sideways by `offset` screen pixels, so lines sharing a
 * road sit beside each other rather than on top, as in Mini Metro.
 *
 * This offsets each vertex along the average of its two adjacent edge normals.
 * It is not a true mitred offset and will pinch on very sharp corners, which
 * at these widths is invisible — and far less code than doing it properly.
 */
export function offsetPolyline(points, offset) {
  if (offset === 0 || points.length < 2) return points;
  const out = [];

  for (let i = 0; i < points.length; i++) {
    const previous = points[i - 1];
    const next = points[i + 1];
    const [x, y] = points[i];

    let nx = 0;
    let ny = 0;
    if (previous) {
      const dx = x - previous[0];
      const dy = y - previous[1];
      const length = Math.hypot(dx, dy) || 1;
      nx += -dy / length; ny += dx / length;
    }
    if (next) {
      const dx = next[0] - x;
      const dy = next[1] - y;
      const length = Math.hypot(dx, dy) || 1;
      nx += -dy / length; ny += dx / length;
    }
    const length = Math.hypot(nx, ny) || 1;
    out.push([x + (nx / length) * offset, y + (ny / length) * offset]);
  }
  return out;
}

/**
 * Draw an off-road track segment coloured by structure.
 *
 * The spec's rule is that the player never chooses where a tunnel or a bridge
 * goes — the terrain decides — so the drawing has to make that decision
 * legible without a legend:
 *
 *   - **tunnel** — the line darkens toward black (`RENDER.TUNNEL_DARKEN`) and
 *     thins, because it is under the ground the player is looking at.
 *   - **bridge** — a pale casing is laid under the line, so it reads as a deck
 *     carrying the track over whatever is below.
 *   - **at grade** — the plain line.
 *
 * **Metro is the inverse**, as the spec asks: underground is a metro's normal
 * state, so its tunnels are drawn in the plain colour and anything overground
 * — at grade or on a bridge — is brightened toward white
 * (`RENDER.METRO_SURFACE_LIGHTEN`). A metro line surfacing across a valley
 * therefore lights up exactly where it leaves the ground.
 *
 * `points` and `kinds` are parallel: the grade rule samples every
 * `BUILD.SAMPLE_M`, and each sample carries its own classification.
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {Array<[number,number]>} points screen coordinates
 * @param {string[]} kinds one of 'atGrade' | 'tunnel' | 'bridge' per point
 * @param {string} color the line colour
 * @param {number} width
 * @param {string} [mode] the line's mode; 'metro' inverts the colouring
 */
export function drawTrackStructure(ctx, points, kinds, color, width, mode = null) {
  if (points.length < 2) return;
  if (!kinds || kinds.length !== points.length) {
    strokePath(ctx, points, color, width);
    return;
  }

  // Bridge casings go down first, as one pass under everything, so a deck
  // never paints over the track of the run next to it.
  ctx.save();
  for (const run of contiguousRuns(kinds)) {
    if (run.kind !== 'bridge') continue;
    const slice = points.slice(run.start, run.end + 2);
    strokePath(ctx, slice, shade(color, 0.72), width * 2.1);
    strokePath(ctx, slice, '#FFFFFF', width * 1.5);
  }

  for (const run of contiguousRuns(kinds)) {
    // Overlap by one point so consecutive runs join without a seam.
    const slice = points.slice(run.start, run.end + 2);
    if (mode === 'metro') {
      strokePath(ctx, slice, run.kind === 'tunnel'
        ? color : shade(color, RENDER.METRO_SURFACE_LIGHTEN), width);
    } else if (run.kind === 'tunnel') {
      ctx.globalAlpha = 0.55;
      strokePath(ctx, slice, shade(color, -RENDER.TUNNEL_DARKEN), width * 0.8);
      ctx.globalAlpha = 1;
    } else {
      strokePath(ctx, slice, color, width);
    }
  }
  ctx.restore();
}

/** Contiguous runs of equal values, as {kind, start, end} inclusive. */
function contiguousRuns(kinds) {
  const runs = [];
  for (let i = 0; i < kinds.length; i++) {
    if (i === 0 || kinds[i] !== kinds[i - 1]) runs.push({ kind: kinds[i], start: i, end: i });
    else runs.at(-1).end = i;
  }
  return runs;
}

/**
 * Bare track: built, whether or not a line runs on it. Thin grey, as the spec
 * asks; train track carries sleeper ticks and metro track is plain, so the
 * two kinds read apart before any line is drawn on them.
 *
 * Tunnels are drawn dashed and faint — the track is there, but under the
 * ground — and bridges get a thin casing so a viaduct reads as one.
 *
 * @param {Array<[number,number]>} points screen coordinates
 * @param {string[]} kinds per-point structure
 * @param {'metro'|'train'} mode
 * @param {number} width
 */
export function drawBareTrack(ctx, points, kinds, mode, width) {
  if (points.length < 2) return;
  ctx.save();
  for (const run of contiguousRuns(kinds)) {
    const slice = points.slice(run.start, run.end + 2);
    if (run.kind === 'tunnel') {
      ctx.setLineDash([width * 2.5, width * 2]);
      ctx.globalAlpha = 0.6;
      strokePath(ctx, slice, COLORS.bareTrack, width);
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
      continue;
    }
    if (run.kind === 'bridge') strokePath(ctx, slice, COLORS.sleeper, width * 2.6);
    if (run.kind === 'bridge') strokePath(ctx, slice, '#FFFFFF', width * 1.6);
    strokePath(ctx, slice, COLORS.bareTrack, width);
    if (mode === 'train') drawSleepers(ctx, slice, width * 2.2);
  }
  ctx.restore();
}

/** Short ticks across a polyline at a fixed screen spacing. */
function drawSleepers(ctx, points, length) {
  ctx.save();
  ctx.strokeStyle = COLORS.sleeper;
  ctx.lineWidth = 1;
  ctx.beginPath();
  let carry = RENDER.SLEEPER_SPACING_PX / 2;
  for (let i = 1; i < points.length; i++) {
    const [x1, y1] = points[i - 1];
    const [x2, y2] = points[i];
    const dx = x2 - x1;
    const dy = y2 - y1;
    const span = Math.hypot(dx, dy);
    if (span === 0) continue;
    const nx = (-dy / span) * length / 2;
    const ny = (dx / span) * length / 2;
    for (let d = carry; d < span; d += RENDER.SLEEPER_SPACING_PX) {
      const x = x1 + dx * (d / span);
      const y = y1 + dy * (d / span);
      ctx.moveTo(x - nx, y - ny);
      ctx.lineTo(x + nx, y + ny);
    }
    carry = (carry - span) % RENDER.SLEEPER_SPACING_PX;
    if (carry < 0) carry += RENDER.SLEEPER_SPACING_PX;
  }
  ctx.stroke();
  ctx.restore();
}

/**
 * A level crossing: a small striped bar laid across the road, like the
 * barrier it stands for. Drawn along the road, so it sits across the track.
 *
 * @param {number} angle the road's direction on screen, radians
 */
export function drawLevelCrossing(ctx, x, y, angle, size) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  const length = size * 2.4;
  const height = size * 0.9;
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(-length / 2, -height / 2, length, height);
  ctx.fillStyle = COLORS.blocked;
  const stripes = 4;
  for (let i = 0; i < stripes; i += 2) {
    ctx.fillRect(-length / 2 + (length / stripes) * i, -height / 2, length / stripes, height);
  }
  ctx.strokeStyle = COLORS.stopStroke;
  ctx.lineWidth = 0.8;
  ctx.strokeRect(-length / 2, -height / 2, length, height);
  ctx.restore();
}

/**
 * Track being drawn with the Build track tool, coloured by structure — at
 * grade, tunnel, bridge — with anything blocked in red, as the spec asks.
 * Nothing about it is built yet, so it is dashed like every other preview.
 *
 * @param {Array<[number,number]>} points screen coordinates
 * @param {string[]} kinds per-point structure, may be empty when refused outright
 * @param {Set<number>} blocked indices of blocked samples
 * @param {number} width
 */
export function drawTrackPreview(ctx, points, kinds, blocked, width) {
  if (points.length < 2) return;
  ctx.save();
  ctx.setLineDash([width * 1.6, width * 1.0]);
  if (!kinds || kinds.length !== points.length) {
    strokePath(ctx, points, COLORS.blocked, width);
    ctx.restore();
    return;
  }
  // Paint by run of (structure, blocked), so a blocked stretch inside a bridge
  // still shows red.
  const keys = kinds.map((kind, i) => (blocked.has(i) ? 'blocked' : kind));
  for (const run of contiguousRuns(keys)) {
    const slice = points.slice(run.start, run.end + 2);
    const color = run.kind === 'blocked' ? COLORS.blocked : COLORS.structure[run.kind];
    if (run.kind === 'bridge') {
      ctx.setLineDash([]);
      strokePath(ctx, slice, '#FFFFFF', width * 1.9);
      ctx.setLineDash([width * 1.6, width * 1.0]);
    }
    strokePath(ctx, slice, color, run.kind === 'tunnel' ? width * 0.8 : width);
  }
  ctx.restore();
}

/** A waypoint of track being drawn: a small hollow square, not a stop. */
export function drawWaypoint(ctx, x, y, joined = false) {
  ctx.save();
  ctx.fillStyle = joined ? COLORS.stopStroke : '#FFFFFF';
  ctx.strokeStyle = COLORS.stopStroke;
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.rect(x - 3.5, y - 3.5, 7, 7);
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

/**
 * The live preview of a segment being dragged, before it is paid for.
 *
 * Drawn dashed so it reads as provisional, and red wherever it is blocked —
 * which is the spec's requirement that a blocked stretch shows red and cannot
 * be confirmed until the player reroutes it.
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {Array<[number,number]>} points screen coordinates
 * @param {string} color
 * @param {number} width
 * @param {boolean} blocked
 */
export function drawDragPreview(ctx, points, color, width, blocked) {
  if (points.length < 2) return;
  ctx.save();
  ctx.setLineDash([width * 1.6, width * 1.2]);
  strokePath(ctx, points, blocked ? '#D14A3F' : color, width);
  ctx.restore();
}
