/**
 * How quickly the game plays: the measurement probe of HANDOFF_cleanup.md §2.
 *
 * Opens a game in real Chromium — the fixture with a network built here, or
 * a save file — and times what a player waits on:
 *
 *   frame   the overlay's painters, at street level and zoomed out, with the
 *           camera still and moving, and one painter at a time
 *   tick    Game.tick at 4×, and Game.advance for a 60 Hz frame (the tick
 *           plus every listener: HUD, panels, overlay)
 *   hover   what a mouse move costs with a line selected
 *   edit    finishing a new line, and the tick that rebuilds after it
 *   load    opening the save file, to the map's first `load`
 *   memory  the JS heap after a collection
 *
 * plus the functions that took the most CPU over the frame and tick runs.
 *
 * Run: node tools/probe-perf.js [save.otomig ...] [--profile] [--json out.json]
 *
 * Headless Chromium draws MapLibre in software, so only the game's own
 * JavaScript is timed here, never MapLibre's WebGL. Read figures as
 * medians of many runs on one machine: compare before and after, not
 * against another computer.
 */

import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { basename, dirname, join, resolve } from 'node:path';

const PORT = 4003;
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const BASE = `http://localhost:${PORT}`;

const args = process.argv.slice(2);
const profile = args.includes('--profile');
const jsonAt = args.indexOf('--json');
const jsonOut = jsonAt >= 0 ? args[jsonAt + 1] : null;
const files = args.filter((arg, i) => !arg.startsWith('--') && !(jsonAt >= 0 && i === jsonAt + 1))
  .map((file) => resolve(file));

async function serve() {
  const server = spawn(process.execPath, [join(ROOT, 'tools', 'serve.js'), String(PORT)],
    { cwd: ROOT, stdio: 'ignore' });
  for (let i = 0; i < 50; i++) {
    try { if ((await fetch(BASE)).ok) return server; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  server.kill();
  throw new Error(`server did not start on ${PORT}`);
}

/** Open a game: the fixture (with a network built on it) or a save file. */
async function open(page, file) {
  await page.goto(BASE, { waitUntil: 'load' });
  await page.waitForSelector('#mm-play');
  const started = Date.now();
  if (file) {
    await page.click('#mm-load');
    await page.setInputFiles('#mm-file', file);
  } else {
    await page.click('#mm-play');
    await page.waitForSelector('#ng-fixture');
    await page.click('#ng-fixture');
  }
  await page.waitForFunction(() => window.otomig?.map?.loaded?.(), null, { timeout: 120000 });
  const loadMs = Date.now() - started;
  if (!file) await page.evaluate(buildNetwork);
  return loadMs;
}

/** A network on the fixture: a grid of bus lines and two trams, several vehicles each. */
function buildNetwork() {
  const { game, frame } = window.otomig;
  game.economy.balance = 1e12;
  const lines = [];
  const draw = (mode, points) => {
    const line = game.startLine(mode);
    for (const [x, y] of points) game.extendDraft(...frame.toLonLat(x, y));
    game.finishDraft();
    if (line.stops.length >= 2) lines.push(line);
  };
  for (let i = 0; i < 8; i++) {
    const y = 1200 + i * 500;
    draw('bus', [700, 1500, 2300, 3100, 3900, 4700, 5300].map((x) => [x, y]));
    const x = 1200 + i * 550;
    draw('bus', [900, 1700, 2500, 3300, 4100, 4900].map((yy) => [x, yy]));
  }
  draw('tram', [[1500, 1500], [2500, 2500], [3500, 3500], [4500, 4500]]);
  draw('tram', [[1500, 4500], [2500, 3500], [3500, 2500], [4500, 1500]]);
  for (const line of lines) for (let i = 0; i < 4; i++) game.addVehicle(line);
  game.tick(0.05);
}

/** Everything timed inside the page. */
async function measure(page) {
  return page.evaluate(async () => {
    const { game, map, overlay, region } = window.otomig;
    const stats = (samples) => {
      const sorted = [...samples].sort((a, b) => a - b);
      const at = (q) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
      return { median: +at(0.5).toFixed(3), p95: +at(0.95).toFixed(3) };
    };
    const time = (fn, runs) => {
      fn(0); // Warm.
      const samples = [];
      for (let i = 0; i < runs; i++) {
        const t = performance.now();
        fn(i);
        samples.push(performance.now() - t);
      }
      return stats(samples);
    };
    const lines = [...game.network.lines.values()];
    const stops = [...game.network.stops.values()];
    const points = lines.reduce((sum, line) => sum + line.segments.reduce((s, seg) => s + seg.points.length, 0), 0);
    const vehicles = lines.reduce((sum, line) => sum + line.vehicles.length, 0);

    // Run the game a little, so stops have people waiting and vehicles are spread.
    game.clock.setSpeedIndex(3);
    for (let i = 0; i < 600; i++) game.tick(0.05);
    const waiting = stops.reduce((sum, stop) => sum + stop.waiting.length, 0);

    // The busiest place: the stops' centroid.
    const centre = [stops.reduce((s, x) => s + x.lon, 0) / stops.length,
      stops.reduce((s, x) => s + x.lat, 0) / stops.length];
    const views = {
      street: { center: centre, zoom: 15 },
      region: { center: region.meta.center, zoom: 12.6 },
    };
    const PAINTERS = ['boundary', 'flows', 'tracks', 'lines', 'levelCrossings', 'interchanges',
      'stops', 'draft', 'trackDraft', 'vehicles'];
    const out = { lines: lines.length, stops: stops.length, vehicles, points, waiting, views: {} };
    for (const [name, view] of Object.entries(views)) {
      map.jumpTo(view);
      const still = time(() => overlay.draw(), 120);
      const moving = time((i) => { map.jumpTo({ center: [view.center[0] + (i % 2) * 1e-4, view.center[1]], zoom: view.zoom }); overlay.draw(); }, 120);
      const painters = {};
      // As inside a frame, with the camera's projection worked out once.
      overlay.affine = overlay.calibrate?.() ?? null;
      overlay.painters.forEach((painter, i) => {
        painters[PAINTERS[i] ?? i] = time(() => painter(overlay.ctx, overlay), 60).median;
      });
      overlay.affine = null;
      out.views[name] = { still, moving, painters };
    }
    map.jumpTo(views.street);

    out.tick = time(() => game.tick(0.05), 400);
    out.advance = time(() => game.advance(1 / 60), 240);

    // A mouse move with a line selected: the insertion hit test.
    const line = lines.find((l) => l.mode === 'bus' || l.mode === 'tram') ?? lines[0];
    game.selection = line;
    const seg = line.segments[Math.floor(line.segments.length / 2)];
    const at = seg.points[Math.floor(seg.points.length / 2)];
    out.hover = time((i) => {
      game.insertionAt(line, at[0] + (i % 7) * 2e-5, at[1], 20);
      game.network.stopNear(at[0], at[1], 25);
    }, 200);
    game.selection = null;

    // An edit: a new four-stop bus line by the busiest stop, then the rebuild.
    const near = stops.find((s) => s.mode === 'bus') ?? stops[0];
    const [x0, y0] = game.frame.toLocal(near.lon, near.lat);
    let t = performance.now();
    const draft = game.startLine('bus');
    for (let k = 0; k < 4; k++) game.extendDraft(...game.frame.toLonLat(x0 + 150 + k * 350, y0 + 120));
    game.finishDraft();
    const finish = performance.now() - t;
    if (draft.stops.length >= 2) game.addVehicle(draft);
    t = performance.now();
    game.tick(0.05);
    out.edit = { finishLine: +finish.toFixed(2), rebuildTick: +(performance.now() - t).toFixed(2), stopsPlaced: draft.stops.length };
    t = performance.now();
    game.bulldoze(draft);
    game.tick(0.05);
    out.edit.bulldozeAndTick = +(performance.now() - t).toFixed(2);
    game.clock.setSpeedIndex(0);
    return out;
  });
}

/** CPU self time by function over a stretch of play, top entries. */
async function cpuProfile(page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Profiler.enable');
  await cdp.send('Profiler.setSamplingInterval', { interval: 100 });
  await cdp.send('Profiler.start');
  await page.evaluate(() => {
    const { game, overlay, map, region } = window.otomig;
    game.clock.setSpeedIndex(3);
    map.jumpTo({ center: region.meta.center, zoom: 14 });
    for (let i = 0; i < 300; i++) { game.advance(1 / 60); overlay.draw(); }
    game.clock.setSpeedIndex(0);
  });
  const { profile } = await cdp.send('Profiler.stop');
  const self = new Map();
  const dt = profile.timeDeltas;
  const byId = new Map(profile.nodes.map((n) => [n.id, n]));
  const hits = new Map();
  profile.samples.forEach((id, i) => hits.set(id, (hits.get(id) || 0) + (dt[i] || 0)));
  let total = 0;
  for (const [id, us] of hits) {
    const { functionName, url, lineNumber } = byId.get(id).callFrame;
    const key = `${functionName || '(anon)'} ${basename(url || '')}:${lineNumber + 1}`;
    self.set(key, (self.get(key) || 0) + us);
    total += us;
  }
  return [...self.entries()].sort((a, b) => b[1] - a[1]).slice(0, 25)
    .map(([key, us]) => `${(us / 1000).toFixed(1).padStart(8)} ms ${(100 * us / total).toFixed(1).padStart(5)}%  ${key}`);
}

const server = await serve();
const browser = await chromium.launch({ args: ['--enable-precise-memory-info', '--js-flags=--expose-gc'] });
const results = {};
try {
  for (const file of [null, ...files]) {
    const name = file ? basename(file) : 'fixture';
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    page.on('pageerror', (error) => console.error(`  page error: ${error}`));
    // No soundtrack needed; keep the probe offline.
    await page.route(/otomig-music|music\/soundtrack/, (route) => route.abort());
    const loadMs = await open(page, file);
    const result = await measure(page);
    result.loadMs = loadMs;
    result.heapMB = await page.evaluate(() => { window.gc?.(); return +(performance.memory.usedJSHeapSize / 1e6).toFixed(1); });
    if (profile) result.profile = await cpuProfile(page);
    results[name] = result;
    print(name, result);
    await page.close();
  }
} finally {
  await browser.close();
  server.kill();
}
if (jsonOut) writeFileSync(jsonOut, JSON.stringify(results, null, 1));

function print(name, r) {
  const ms = (s) => `${s.median} ms (p95 ${s.p95})`;
  console.log(`\n${name}: ${r.lines} lines, ${r.stops} stops, ${r.vehicles} vehicles, ${r.points} route points, ${r.waiting} dots waiting`);
  console.log(`  load            ${r.loadMs} ms    heap ${r.heapMB} MB`);
  for (const [view, v] of Object.entries(r.views)) {
    console.log(`  draw ${view.padEnd(7)} still ${ms(v.still)}   moving ${ms(v.moving)}`);
    console.log(`    ${Object.entries(v.painters).map(([k, x]) => `${k} ${x}`).join(' · ')}`);
  }
  console.log(`  tick (4×)       ${ms(r.tick)}`);
  console.log(`  advance (frame) ${ms(r.advance)}`);
  console.log(`  hover           ${ms(r.hover)}`);
  console.log(`  edit            finish ${r.edit.finishLine} ms, rebuild tick ${r.edit.rebuildTick} ms, bulldoze+tick ${r.edit.bulldozeAndTick} ms (${r.edit.stopsPlaced} stops)`);
  if (r.profile) console.log(`  CPU, self time:\n    ${r.profile.join('\n    ')}`);
}
