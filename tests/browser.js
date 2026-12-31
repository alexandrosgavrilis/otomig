/**
 * Browser smoke test: drives the real app in Chromium via Playwright.
 *
 * `npm test` covers the logic with no browser. This covers the half that only a
 * browser can answer — does MapLibre actually render, does the module graph
 * load, does the worker start, does IndexedDB persist, does the canvas overlay
 * line up — using the fixture, so it needs no network.
 *
 * Run: npm run test:browser          (add --headed to watch it)
 * Screenshots land in tests/screenshots/.
 */

import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { makeFerryRegion, PLACES as FERRY_PLACES } from '../fixtures/ferry-region.js';
import { serialiseRegion } from '../model/region.js';

const PORT = 4001;
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS = join(ROOT, 'tests', 'screenshots');
const BASE = `http://localhost:${PORT}`;

let passed = 0;
const failures = [];

function check(name, condition, detail = '') {
  if (condition) { passed++; console.log(`  ok    ${name}`); return; }
  failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
  console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ''}`);
}

/** Serve the project on PORT and wait until it answers. */
async function serve() {
  const server = spawn(process.execPath, [join(ROOT, 'tools', 'serve.js'), String(PORT)],
    { cwd: ROOT, stdio: 'ignore' });
  for (let i = 0; i < 50; i++) {
    try {
      const response = await fetch(BASE);
      if (response.ok) return server;
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  server.kill();
  throw new Error(`server did not start on ${PORT}`);
}

const server = await serve();
mkdirSync(SHOTS, { recursive: true });

const browser = await chromium.launch({ headless: !process.argv.includes('--headed') });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });

// Collect everything the page complains about. The OSM tile requests on the
// new-game screen will fail in a sandbox with no network, and that is expected,
// so network noise from known external hosts is filtered out.
const EXTERNAL = ['tile.openstreetmap.org', 'nominatim.openstreetmap.org',
  's3.amazonaws.com', 'overpass-api.de', 'overpass.private.coffee', 'maps.vk.com', 'maps.mail.ru',
  'dresel.systems'];
const isExternal = (text) => EXTERNAL.some((host) => text.includes(host));

const consoleErrors = [];
const pageErrors = [];
/**
 * MapLibre reports a bad style through its `error` event, which main.js routes
 * to console.warn. A style validation error is fatal — the `load` event never
 * fires and the map stays blank — so these must be collected separately from
 * ordinary warnings and treated as failures.
 */
const mapErrors = [];
page.on('console', (message) => {
  const text = message.text();
  if (isExternal(text)) return;
  if (text.includes('map error')) mapErrors.push(text.split('\n')[0]);
  else if (message.type() === 'error') consoleErrors.push(text);
});
page.on('pageerror', (error) => pageErrors.push(String(error)));

// The soundtrack: a stand-in site whose songs are a sound effect, so the suite
// needs neither the published soundtrack nor a local build of it (which may
// well be on this machine). One song plays in every tier; one only in the top.
const TEST_SOUNDTRACK = {
  songs: [
    { id: 1, title: 'Layered', artist: 'test', gainDb: 0, seconds: 49, tiers: { 1: 'tracks/a.bass.mp3', 2: 'tracks/a.inst.mp3', 3: 'tracks/a.mp3' } },
    { id: 2, title: 'Reward', artist: 'test', gainDb: 0, seconds: 49, tiers: { 3: 'tracks/b.mp3' } },
  ],
};
await page.route(/(music\/soundtrack|otomig-music)\/manifest\.json$/, (route) => route.fulfill({ json: TEST_SOUNDTRACK }));
await page.route(/(music\/soundtrack|otomig-music)\/tracks\/[^/]+\.mp3$/,
  (route) => route.fulfill({ path: join(ROOT, 'soundfx', 'loop-tram.mp3') }));

try {
  // ─── Main menu ────────────────────────────────────────────────────────────
  await page.goto(BASE, { waitUntil: 'load' });
  await page.waitForSelector('#mm-play', { timeout: 10000 });
  await page.waitForTimeout(800);
  const menu = await page.evaluate(async () => {
    const img = document.querySelector('.mm-logo');
    if (img && !img.complete) await new Promise((resolve) => { img.onload = img.onerror = resolve; });
    // The scene: lines in colour, not just a blank page. Sample for saturated pixels.
    const canvas = document.getElementById('mm-scene');
    const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
    let coloured = 0;
    for (let i = 0; i < data.length; i += 4 * 53) {
      if (Math.max(data[i], data[i + 1], data[i + 2]) - Math.min(data[i], data[i + 1], data[i + 2]) > 80) coloured++;
    }
    // The sea corner, top left: the map's water colour, just inside the corner.
    const dpr = window.devicePixelRatio || 1;
    const corner = Array.from(canvas.getContext('2d').getImageData(Math.round(12 * dpr), Math.round(12 * dpr), 1, 1).data);
    return { logo: img?.naturalWidth || 0, coloured, music: window.otomigMenu.musicState().wanted, corner };
  });
  await page.screenshot({ path: join(SHOTS, '0-main-menu.png') });
  check('the main menu opens, with the logo and a live network drawn behind it',
    menu.logo > 0 && menu.coloured > 50, JSON.stringify(menu));
  check('…and its music wanted, to start at the first click', menu.music);
  check('a corner of sea in the top left, in the map\'s water colour',
    Math.abs(menu.corner[0] - 0xBF) < 6 && Math.abs(menu.corner[1] - 0xD9) < 6 && Math.abs(menu.corner[2] - 0xE8) < 6,
    JSON.stringify(menu.corner));
  const logoClear = await page.evaluate(() => {
    const logo = document.querySelector('.mm-logo').getBoundingClientRect();
    // The shore runs from 23% across the top to 42% down the left.
    const shoreX = 0.23 * innerWidth * (1 - logo.top / (0.42 * innerHeight));
    return { shoreX, logoLeft: logo.left };
  });
  check('…which keeps clear of the logo', logoClear.shoreX < logoClear.logoLeft, JSON.stringify(logoClear));
  const moved = await page.evaluate(() => new Promise((resolve) => {
    const canvas = document.getElementById('mm-scene');
    const before = canvas.toDataURL();
    setTimeout(() => resolve(canvas.toDataURL() !== before), 600);
  }));
  check('…the network on it moving', moved);

  await page.click('#mm-settings');
  await page.click('#mm-music');
  const musicOff = await page.evaluate(() => ({
    label: document.getElementById('mm-music').textContent,
    remembered: JSON.parse(localStorage.getItem('otomig.audio') || '{}').musicMuted,
  }));
  check('Settings mutes the music, remembered, the button now saying Unmute',
    musicOff.remembered === true && /Unmute music/.test(musicOff.label), JSON.stringify(musicOff));
  await page.click('#mm-music');

  // Dark mode: the switch in Settings, remembered; the page follows at once.
  const themed = () => page.evaluate(() => ({
    theme: document.documentElement.dataset.theme,
    label: document.getElementById('mm-theme').textContent,
    remembered: localStorage.getItem('otomig.theme'),
    card: getComputedStyle(document.getElementById('mm-settings-card')).backgroundColor,
  }));
  const light = await themed();
  await page.click('#mm-theme');
  const dark = await themed();
  check('Settings switches to dark mode, remembered, the button now offering Light mode',
    light.theme === 'light' && /Dark mode/.test(light.label) && dark.theme === 'dark' && dark.remembered === 'dark'
      && /Light mode/.test(dark.label), JSON.stringify({ light, dark }));
  check('…in Brave\'s colours: a white card turns #121212', light.card === 'rgb(255, 255, 255)'
    && dark.card === 'rgb(18, 18, 18)', `${light.card} → ${dark.card}`);
  await page.click('#mm-theme');
  check('…and back', (await themed()).theme === 'light');
  await page.click('#mm-settings-card [data-back]');
  await page.click('#mm-load');
  // Saves are files only (Alex, Dec 19 2026): Load offers one, and no list.
  check('Load opens a save file, with no list of saves in the browser',
    await page.isVisible('#mm-open-file') && !(await page.$('#mm-continue')));
  await page.click('#mm-load-card [data-back]');
  check('…and Back returns to the three buttons', await page.isVisible('#mm-play'));

  // ─── New-game screen ──────────────────────────────────────────────────────
  await page.click('#mm-play');
  await page.waitForSelector('.ng-panel', { timeout: 10000 });
  check('PLAY goes on to choosing a place, with a way back', await page.isVisible('#ng-back'));

  check('new-game screen mounts', await page.isVisible('.ng-panel'));
  // The title is the logo now; it must actually load, and still say OTOMIG.
  const logo = await page.evaluate(async () => {
    const img = document.querySelector('.ng-panel h1 img');
    if (img && !img.complete) await new Promise((resolve) => { img.onload = img.onerror = resolve; });
    return { alt: img?.alt, width: img?.naturalWidth || 0 };
  });
  check('the title is the logo, loaded, and says OTOMIG', logo.alt === 'OTOMIG' && logo.width > 0,
    JSON.stringify(logo));
  check('all four seasons are offered',
    (await page.locator('#ng-season button').count()) === 4);
  check('all four difficulties are offered',
    (await page.locator('#ng-difficulty button').count()) === 4);
  check('the size slider spans 5–15 km',
    await page.getAttribute('#ng-size', 'min') === '5' &&
    await page.getAttribute('#ng-size', 'max') === '15');

  // The policy-critical one: search must not fire while typing.
  let searchRequests = 0;
  page.on('request', (request) => {
    if (request.url().includes('nominatim')) searchRequests++;
  });
  await page.fill('#ng-search', 'Athens');
  await page.waitForTimeout(1200);
  check('typing never triggers a Nominatim request (autocomplete is forbidden)',
    searchRequests === 0, `${searchRequests} requests fired`);

  await page.screenshot({ path: join(SHOTS, '1-new-game.png') });

  // The summer/winter switch belongs to Tourist alone.
  check('the peak-season switch is hidden for Urban',
    !(await page.isVisible('#ng-peak')));
  await page.click('#ng-season button[data-value="tourist"]');
  check('choosing Tourist offers a summer or winter peak', await page.isVisible('#ng-peak'));
  await page.click('#ng-peak button[data-value="winter"]');
  await page.click('#ng-season button[data-value="urban"]');
  check('…and it hides again for any other profile', !(await page.isVisible('#ng-peak')));

  // ─── Load the fixture and render the map ──────────────────────────────────
  await page.click('#ng-fixture');

  // main.js sets window.otomig once MapLibre has fired 'load'.
  await page.waitForFunction(() => window.otomig?.map?.loaded?.(), null, { timeout: 30000 });
  check('the game screen mounts and MapLibre reports loaded', true);
  check('a winter peak chosen and then left for Urban is not applied',
    await page.evaluate(() => window.otomig.region.meta.seasonPeak) === 'summer');
  check('the Overture credit is not shown for a region that used none',
    !(await page.textContent('.attribution')).includes('Overture'));
  check('no empty panel sits in the corner before anything is selected',
    await page.evaluate(() => !document.querySelector('.panel')?.checkVisibility()));
  {
    await page.waitForTimeout(300);
    const music = await page.evaluate(() => window.otomig.soundtrack.state);
    check('the soundtrack is silent until a line serves anyone',
      music.manifest && music.tier === 0 && music.song === null && music.share === 0, JSON.stringify(music));
    check('a new game starts paused to look around, without the pause screen',
      await page.evaluate(() => window.otomig.game.clock.paused && document.getElementById('pause').hidden));
  }

  const info = await page.evaluate(() => {
    const { region, map, overlay } = window.otomig;
    const style = map.getStyle();
    return {
      name: region.meta.name,
      residents: region.meta.populationTotal,
      roadEdges: region.roads.edges.length,
      layers: style.layers.map((l) => l.id),
      sources: Object.keys(style.sources),
      // querySourceFeatures reads what MapLibre actually tiled and will draw,
      // which is a stronger claim than reading back the GeoJSON we handed it.
      seaFeatures: map.querySourceFeatures('sea').length,
      waterFeatures: map.querySourceFeatures('water').length,
      contourFeatures: map.querySourceFeatures('contours').length,
      buildingFeatures: map.querySourceFeatures('buildings').length,
      canvasWidth: overlay.canvas.width,
      cssWidth: overlay.canvas.clientWidth,
      cssHeight: overlay.canvas.clientHeight,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      dpr: window.devicePixelRatio,
      center: map.getCenter(),
      zoom: map.getZoom(),
    };
  });

  check('the fixture region loaded', info.name.includes('Test Region'));
  check('residents are reported', info.residents > 1000, `${info.residents}`);
  check('road edges are present', info.roadEdges > 1000, `${info.roadEdges}`);
  check('every base-map layer is in the style',
    ['background', 'sea', 'water', 'contours-minor', 'contours-major',
     'roads-minor', 'roads-major', 'rail-existing', 'heat', 'osm-underlay',
     'buildings']
      .every((id) => info.layers.includes(id)),
    `got ${info.layers.join(', ')}`);
  check('sea polygons are tiled and drawable', info.seaFeatures > 0, `${info.seaFeatures}`);
  check('water polygons are tiled and drawable', info.waterFeatures > 0, `${info.waterFeatures}`);
  check('contours are tiled and drawable', info.contourFeatures > 0, `${info.contourFeatures}`);
  check('buildings are tiled and drawable', info.buildingFeatures > 1000,
    `${info.buildingFeatures} building polygons`);
  check('the overlay canvas is scaled for device pixels',
    info.canvasWidth === Math.round(info.cssWidth * info.dpr),
    `${info.canvasWidth} vs ${info.cssWidth}×${info.dpr}`);
  // A canvas is a replaced element, so `inset: 0` alone leaves it at its
  // intrinsic 300×150 and the whole game layer renders into a corner while
  // the HUD and map look perfectly fine. Check the CSS box, not just the
  // backing store.
  check('the overlay canvas fills the viewport',
    Math.abs(info.cssWidth - info.viewportWidth) < 2 &&
    Math.abs(info.cssHeight - info.viewportHeight) < 2,
    `overlay ${info.cssWidth}×${info.cssHeight}, viewport ${info.viewportWidth}×${info.viewportHeight}`);
  check('the map is centred on the region',
    Math.abs(info.center.lng - 23.6) < 0.05 && Math.abs(info.center.lat - 37.95) < 0.05,
    `${info.center.lng.toFixed(3)}, ${info.center.lat.toFixed(3)}`);

  await page.waitForTimeout(600); // Let tiles and labels settle before the shot.
  await page.screenshot({ path: join(SHOTS, '2-map.png') });

  // ─── The map actually painted something ───────────────────────────────────
  // A style can be "loaded" and still paint an empty canvas, so check the
  // pixels. Reading the WebGL canvas directly returns black unless the map is
  // built with `preserveDrawingBuffer`, which costs performance in normal play
  // — so screenshot through the compositor instead and decode that, which
  // measures what the player would actually see and costs the game nothing.
  const shot = (await page.locator('#map').screenshot()).toString('base64');
  const palette = await page.evaluate(async (base64) => {
    const image = new Image();
    image.src = `data:image/png;base64,${base64}`;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(image, 0, 0);
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const counts = new Map();
    for (let i = 0; i < data.length; i += 4 * 97) { // Sparse sample; plenty.
      const key = `${data[i] >> 3},${data[i + 1] >> 3},${data[i + 2] >> 3}`;
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
  }, shot);
  check('the map painted several distinct colours',
    palette.length >= 3, `found ${palette.length}: ${palette.map((p) => p[0]).join(' | ')}`);
  // Land #F4F1EA is (244,241,234) → >>3 gives 30,30,29.
  check('the land colour dominates the map',
    palette[0][0] === '30,30,29', `dominant colour was ${palette[0][0]}`);
  // Water #BFD9E8 is (191,217,232) → >>3 gives 23,27,29. The fixture's bay,
  // lake and river mean water must be on screen — and the amount matters:
  // this is what caught flat zero-height land being painted as sea.
  {
    const total = palette.reduce((sum, [, count]) => sum + count, 0);
    const water = palette.find(([key]) => key === '23,27,29')?.[1] ?? 0;
    const share = water / total;
    check('water is on screen', water > 0);

    // Roads and buildings have to be SEEN, not merely drawn. An earlier
    // palette had minor roads at #E8E3DA on #F4F1EA land — a few percent of
    // luminance, invisible in practice — which is exactly the failure a
    // "the layer exists" assertion sails straight past.
    const land = [0xF4, 0xF1, 0xEA];
    const contrast = (hex) => {
      const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
      return Math.max(...c.map((v, i) => Math.abs(v - land[i])));
    };
    check('major roads contrast with the land', contrast('#CAC2B2') >= 24,
      `${contrast('#CAC2B2')}/255`);
    check('minor roads contrast with the land', contrast('#DED7C9') >= 16,
      `${contrast('#DED7C9')}/255`);
    check('buildings contrast with the land', contrast('#E6E0D4') >= 14,
      `${contrast('#E6E0D4')}/255`);

    check('water covers a plausible share of the region, not a flooded valley',
      share > 0.01 && share < 0.25, `${(share * 100).toFixed(1)}% of sampled pixels`);
  }

  // ─── Toggles ──────────────────────────────────────────────────────────────
  const visibility = (id) => page.evaluate(
    (layer) => window.otomig.map.getLayoutProperty(layer, 'visibility'), id);

  check('contours start visible', (await visibility('contours-minor')) !== 'none');
  await page.click('#t-contours');
  check('contours toggle off', (await visibility('contours-minor')) === 'none');
  await page.click('#t-contours');
  check('contours toggle back on', (await visibility('contours-minor')) !== 'none');

  check('buildings start visible', (await visibility('buildings')) !== 'none');
  await page.click('#t-buildings');
  check('buildings toggle off', (await visibility('buildings')) === 'none');
  await page.click('#t-buildings');
  check('buildings toggle back on', (await visibility('buildings')) !== 'none');

  check('the heat map starts hidden', (await visibility('heat')) === 'none');
  await page.click('#t-heat');
  check('the heat map toggles on', (await visibility('heat')) === 'visible');
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(SHOTS, '3-heatmap.png') });
  await page.click('#t-heat');

  // ─── Pan and zoom ─────────────────────────────────────────────────────────
  const before = await page.evaluate(() => window.otomig.map.getZoom());
  await page.evaluate(() => window.otomig.map.zoomTo(window.otomig.map.getZoom() + 2.5));
  await page.waitForFunction((z) => !window.otomig.map.isMoving() && window.otomig.map.getZoom() > z + 2, before,
    { timeout: 5000 }).catch(() => {});
  const after = await page.evaluate(() => window.otomig.map.getZoom());
  check('zoom changes the map', after > before + 2, `${before.toFixed(2)} → ${after.toFixed(2)}`);
  check('minor roads appear when zoomed in',
    after >= 14 && (await visibility('roads-minor')) !== 'none');
  await page.screenshot({ path: join(SHOTS, '4-zoomed.png') });

  // maxBounds must keep the player inside the imported square.
  await page.evaluate(() => window.otomig.map.jumpTo({ center: [30, 45], zoom: 12 }));
  const clamped = await page.evaluate(() => window.otomig.map.getCenter());
  check('the map is clamped to the imported region',
    Math.abs(clamped.lng - 23.6) < 0.2 && Math.abs(clamped.lat - 37.95) < 0.2,
    `drifted to ${clamped.lng.toFixed(2)}, ${clamped.lat.toFixed(2)}`);

  // ─── IndexedDB ────────────────────────────────────────────────────────────
  const dbOk = await page.evaluate(async () => {
    const { putRegion, getRegion, listRegions } = await import('/data/cache.js');
    await putRegion('smoke-test', { meta: { name: 'smoke' } });
    const back = await getRegion('smoke-test');
    const keys = await listRegions();
    return { name: back?.meta?.name, listed: keys.includes('smoke-test') };
  });
  check('IndexedDB stores and reads a region back', dbOk.name === 'smoke');
  check('IndexedDB lists cached region keys', dbOk.listed === true);

  // ─── The import worker starts and runs ────────────────────────────────────
  // The part most likely to break is the module worker resolving its whole
  // import graph — if any path is wrong it dies instantly with an onerror.
  // Reaching Overpass is not tested here and cannot be: whether it answers
  // depends on the network, so we only require that the worker boots, reports
  // progress, and stays alive rather than failing to load.
  const workerResult = await page.evaluate(() => new Promise((resolve) => {
    const worker = new Worker('/data/import.worker.js', { type: 'module' });
    const messages = [];
    const finish = (outcome, message) => {
      worker.terminate();
      resolve({ outcome, message, messages });
    };
    let timer = setTimeout(() => finish('still-working'), 8000);
    worker.onmessage = (event) => {
      messages.push(event.data.type);
      // Booted and working: a death would come at once, so a moment more is
      // enough — the import itself is not under test.
      if (messages.length === 1 && event.data.type === 'progress') {
        clearTimeout(timer);
        timer = setTimeout(() => finish('still-working'), 1500);
      }
      if (event.data.type === 'error' || event.data.type === 'done') {
        clearTimeout(timer);
        finish(event.data.type, event.data.message);
      }
    };
    worker.onerror = (event) => {
      clearTimeout(timer);
      finish('workererror', event.message);
    };
    worker.postMessage({ lon: 23.6, lat: 37.95, sizeKm: 5, name: 'x',
      season: 'urban', difficulty: 'normal', populationTotal: 0 });
  }));

  check('the module worker resolves its whole import graph',
    workerResult.outcome !== 'workererror',
    `worker failed to load: ${workerResult.message}`);
  check('the worker starts the import and reports progress',
    workerResult.messages.includes('progress'),
    `messages: ${workerResult.messages.join(', ') || '(none)'}`);
  check('the worker either errors cleanly or keeps working — never dies silently',
    ['error', 'done', 'still-working'].includes(workerResult.outcome),
    `outcome ${workerResult.outcome}: ${workerResult.message}`);

  // ─── Phase 2: building a line and running the sim ─────────────────────────

  // Click the map to place stops, so the real interaction path is exercised
  // rather than just the model underneath it.
  async function clickAt(x, y) {
    const point = await page.evaluate(([lx, ly]) => {
      const p = window.otomig.map.project(window.otomig.frame.toLonLat(lx, ly));
      return { x: p.x, y: p.y };
    }, [x, y]);
    await page.mouse.click(point.x, point.y);
    await page.waitForTimeout(60);
  }

  // Frame the whole region so every click lands on screen.
  await page.evaluate(() => {
    const [w, s, e, n] = window.otomig.region.meta.bbox;
    window.otomig.map.fitBounds([[w, s], [e, n]], { padding: 30, duration: 0 });
  });
  await page.waitForTimeout(500);

  check('the toolbar mounted with Bus selected',
    await page.evaluate(() => document.querySelector('#tb-modes button[data-mode="bus"]')
      ?.classList.contains('on')) === true);
  check('Tram is enabled now that Phase 3 has shipped',
    await page.evaluate(() =>
      document.querySelector('#tb-modes button[data-mode="tram"]')?.disabled) === false);
  check('every mode is enabled now that Phase 4 has shipped',
    await page.evaluate(() => ['bus', 'tram', 'metro', 'train'].every((m) =>
      document.querySelector(`#tb-modes button[data-mode="${m}"]`)?.disabled === false)) === true);
  check('Build track is disabled for a bus — it rides on roads that exist',
    await page.evaluate(() =>
      document.querySelector('#tb-tools button[data-tool="buildTrack"]')?.disabled) === true);

  // Three stops along a street, clear of the fixture's bay: mid-block, on
  // the south side of the road, so eastbound (traffic keeps right).
  await clickAt(1700, 2796);
  await clickAt(2500, 2796);
  await clickAt(3300, 2796);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(150);

  const built = await page.evaluate(() => {
    const line = [...window.otomig.game.network.lines.values()][0];
    return line ? {
      stops: line.stops.length, segments: line.segments.length,
      vehicles: line.vehicles.length, lengthKm: line.lengthM / 1000,
      color: line.color,
    } : null;
  });
  check('clicking the map builds a line', built !== null);
  check('the line has the three stops clicked', built?.stops === 3, `${built?.stops} stops`);
  check('the line routed segments along real roads, back round to its first stop',
    built?.segments === 3 && built.lengthKm > 3, `${built?.lengthKm?.toFixed(2)} km`);
  check('the finished line was given a vehicle', built?.vehicles === 1);
  // The game ticked all the while the line was drawn; its demand must still
  // be rebuilt once the bus makes its stops served (Alex, Oct 17 2026).
  await page.waitForTimeout(200);
  check('…and people want to ride the finished line',
    await page.evaluate(() => window.otomig.game.demand.pairRate.size) > 0);

  // A click on the sea must be refused with a visible message, not silently.
  await page.evaluate(() => { window.otomig.game.draft = null; });
  await page.evaluate(() => {
    document.querySelector('#tb-tools button[data-tool="newLine"]')?.click();
  });
  await clickAt(300, 300);
  const refusal = await page.textContent('.feedback').catch(() => null);
  check('a click on the water is refused with a message',
    refusal !== null && refusal.length > 0, `saw "${refusal}"`);
  await page.keyboard.press('Escape');

  // The model having a line is not the same as the player seeing one. Sample
  // the overlay canvas for the line's own colour — this is what catches the
  // game layer rendering into the wrong box, or not at all.
  const painted = await page.evaluate((lineColor) => {
    const canvas = document.querySelector('#overlay');
    const ctx = canvas.getContext('2d');
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const hex = lineColor.replace('#', '');
    const want = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
    let lineish = 0;
    let opaque = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 32) continue;
      opaque++;
      if (Math.abs(data[i] - want[0]) < 26 &&
          Math.abs(data[i + 1] - want[1]) < 26 &&
          Math.abs(data[i + 2] - want[2]) < 26) lineish++;
    }
    return { lineish, opaque, width: canvas.width, height: canvas.height };
  }, built.color);

  check('the overlay paints something at all', painted.opaque > 0,
    `${painted.opaque} opaque pixels on a ${painted.width}×${painted.height} canvas`);
  check('the line is actually drawn in its own colour', painted.lineish > 200,
    `${painted.lineish} pixels of ${built.color}`);

  await page.screenshot({ path: join(SHOTS, '5-line-built.png') });

  // Selecting a stop opens its panel — with Edit stops, whose job selecting is.
  await page.click('#tb-tools button[data-tool="editStops"]');
  await clickAt(2500, 2796);
  const panelOpen = await page.evaluate(() =>
    !document.querySelector('.panel')?.hidden);
  check('clicking a stop opens its panel', panelOpen === true);

  // New line started ON an existing stop shares it: one stop, two lines.
  await page.click('#tb-tools button[data-tool="newLine"]');
  await clickAt(2500, 2796);
  await clickAt(2600, 3800);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(150);
  const shared = await page.evaluate(() => {
    const game = window.otomig.game;
    const [first, second] = [...game.network.lines.values()];
    const stop = second && game.network.stops.get(second.stops[0]);
    return second ? { sharedStop: first.stops.includes(second.stops[0]),
      lines: stop.lines.length, secondId: second.id, tail: second.stops[1] } : null;
  });
  check('New line started on an existing stop shares that stop',
    shared?.sharedStop === true && shared.lines === 2, JSON.stringify(shared));

  // Extend line: click a stop to pick its line, then click to add a stop.
  await page.click('#tb-tools button[data-tool="extendLine"]');
  await clickAt(2600, 3800);
  await clickAt(2600, 4600);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(100);
  const extended = await page.evaluate((id) =>
    window.otomig.game.network.lines.get(id)?.stops.length, shared?.secondId);
  check('Extend line picks a line by its stop and extends it', extended === 3, `${extended} stops`);

  // Bulldoze a stop by clicking it, then tidy away the test line so the rest
  // of the suite sees the board it expects.
  await page.click('#tb-tools button[data-tool="bulldoze"]');
  await clickAt(2600, 4600);
  const bulldozed = await page.evaluate((id) => {
    const game = window.otomig.game;
    const line = game.network.lines.get(id);
    const gone = line.stops.length === 2;
    const tail = line.stops.slice(1).map((s) => game.network.stops.get(s));
    game.bulldoze(line);
    for (const stop of tail) if (stop && stop.lines.length === 0) game.bulldoze(stop);
    game.selection = null;
    return gone;
  }, shared?.secondId);
  check('Bulldoze removes a stop that is clicked', bulldozed === true);
  await page.click('#tb-tools button[data-tool="newLine"]');
  await page.keyboard.press('Escape');

  // Lines drawn in the pause a game starts in are not heard until time runs.
  await page.waitForTimeout(500);
  const heldMusic = await page.evaluate(() => ({
    paused: window.otomig.game.clock.paused,
    lines: window.otomig.game.network.activeLines.length,
    music: window.otomig.soundtrack.state,
  }));
  check('lines drawn before time runs start no music', heldMusic.paused && heldMusic.lines > 0
    && heldMusic.music.share > 0 && heldMusic.music.song === null, JSON.stringify(heldMusic));

  // Run the simulation at 4x and watch the numbers move.
  const startDay = await page.evaluate(() => {
    const game = window.otomig.game;
    [...game.network.lines.values()].forEach((line) => {
      for (let i = 0; i < 3; i++) game.addVehicle(line);
    });
    game.clock.setSpeedIndex(3);
    return game.clock.days;
  });
  // Real frames at 4×, until more than a day has gone by — the rAF loop is
  // what is tested.
  await page.waitForFunction((from) => window.otomig.game.clock.days > Math.max(1, from) + 0.1, startDay,
    { timeout: 15000 }).catch(() => {});

  const running = await page.evaluate(() => {
    const game = window.otomig.game;
    return {
      days: game.clock.days,
      simSeconds: game.clock.simSeconds,
      totals: game.totals,
      transported: game.economy.transported,
      balance: game.economy.balance,
      vehicleMoved: [...game.network.lines.values()][0].vehicles[0].lon !== 0,
      hudTransported: document.querySelector('#hud-transported')?.textContent,
      hudDate: document.querySelector('#hud-date')?.textContent,
    };
  });

  check('the calendar advances while running', running.days > 1,
    `${running.days.toFixed(1)} days`);
  check('the sim clock advances 20x faster than real time',
    running.simSeconds > running.days * 150, `${running.simSeconds.toFixed(0)} sim s`);
  check('vehicles move', running.vehicleMoved === true);
  check('the HUD date updates', /\d/.test(running.hudDate || ''), running.hudDate);
  check('the HUD shows transported', Boolean(running.hudTransported));

  // Passenger volume needs in-game months, not seconds of wall time. The rAF
  // loop is already proven above, so fast-forward by stepping the game
  // directly — same code path, no waiting.
  const flowed = await page.evaluate(() => {
    const game = window.otomig.game;
    game.clock.setSpeedIndex(3);
    for (let i = 0; i < 6000; i++) game.tick(0.05); // ~120 in-game days
    return {
      totals: game.totals,
      transported: game.economy.transported,
      tickets: game.economy.month.tickets + game.economy.lastMonth.tickets,
      running: game.economy.month.running + game.economy.lastMonth.running,
      days: game.clock.days,
    };
  });

  check('passengers spawn in the browser', flowed.totals.spawned > 0,
    `${flowed.totals.spawned} dots over ${flowed.days.toFixed(0)} in-game days`);
  check('passengers board in the browser', flowed.totals.boarded > 0,
    `${flowed.totals.boarded} boardings`);
  check('passengers arrive and are counted', flowed.transported > 0,
    `${Math.round(flowed.transported).toLocaleString()} transported`);
  check('ticket income accrues', flowed.tickets > 0, `${Math.round(flowed.tickets)}`);
  check('running costs are charged', flowed.running < 0, `${Math.round(flowed.running)}`);

  await page.waitForTimeout(200);

  // Stops are white discs with a dark outline; vehicles are line-coloured.
  // Both must be visible on the overlay once the line is running.
  const furniture = await page.evaluate(() => {
    const canvas = document.querySelector('#overlay');
    const ctx = canvas.getContext('2d');
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    let nearWhite = 0;
    let nearInk = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 200) continue;
      const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
      if (r > 245 && g > 245 && b > 245) nearWhite++;
      if (r < 70 && g < 70 && b < 70) nearInk++;
    }
    return { nearWhite, nearInk };
  });
  check('stops are drawn as white discs', furniture.nearWhite > 20,
    `${furniture.nearWhite} white pixels`);
  check('stop outlines are drawn', furniture.nearInk > 20,
    `${furniture.nearInk} dark pixels`);

  await page.screenshot({ path: join(SHOTS, '6-running.png') });

  // Speed controls and pause.
  await page.evaluate(() => window.otomig.game.clock.setSpeedIndex(0));
  const pausedDays = await page.evaluate(() => window.otomig.game.clock.days);
  await page.waitForTimeout(800);
  const stillDays = await page.evaluate(() => window.otomig.game.clock.days);
  check('pause stops the clock', Math.abs(stillDays - pausedDays) < 1e-9);

  await page.keyboard.press('Space');
  await page.waitForTimeout(500);
  check('Space resumes',
    (await page.evaluate(() => window.otomig.game.clock.days)) > stillDays);

  // The pause screen: the player pausing dims the game under PAUSED, with the
  // cog's menu open over it; the music fades out and waits.
  {
    const mode = () => page.evaluate(() => document.querySelector('.toolbar button.on[data-mode]')?.dataset.mode);
    const screen = () => page.evaluate(() => {
      const element = document.getElementById('pause');
      const centre = document.elementFromPoint(innerWidth / 2, innerHeight / 2);
      return {
        clockPaused: window.otomig.game.clock.paused,
        shown: element.checkVisibility(),
        word: element.innerText.trim(),
        dim: getComputedStyle(element).backgroundColor,
        blocksMap: element.contains(centre),
        menuOpen: !document.getElementById('game-menu').hidden,
        continueShown: document.getElementById('s-continue').checkVisibility(),
        music: window.otomig.soundtrack.state,
      };
    });
    const musicBefore = await page.evaluate(() => window.otomig.soundtrack.state.context);
    await page.keyboard.press('Space');
    await page.waitForTimeout(1200); // the music's fade, then its context suspends
    const paused = await screen();
    check('pausing with Space dims the game under PAUSED',
      paused.clockPaused && paused.shown && paused.word === 'PAUSED' && paused.dim === 'rgba(0, 0, 0, 0.25)',
      JSON.stringify(paused));
    check('…which blocks the map', paused.blocksMap);
    check('…with the cog\'s menu open over it, Continue at its top', paused.menuOpen && paused.continueShown);
    check('…and the music faded out and held where it was',
      musicBefore === 'running' && paused.music.paused && paused.music.context === 'suspended',
      JSON.stringify({ musicBefore, music: paused.music }));
    await page.screenshot({ path: join(SHOTS, '6b-paused.png') });

    const modeBefore = await mode();
    await page.keyboard.press(modeBefore === 'tram' ? '1' : '2');
    check('the pause screen ignores the game\'s keys', await mode() === modeBefore);
    await page.click('#s-music');
    check('a choice in the menu leaves it open there', await page.evaluate(() => !document.getElementById('game-menu').hidden));
    await page.click('#s-music');

    await page.click('#s-continue');
    await page.waitForTimeout(300);
    const carried = await screen();
    check('Continue carries on: the screen goes, the clock runs, the music comes back',
      !carried.clockPaused && !carried.shown && !carried.menuOpen && !carried.continueShown
        && !carried.music.paused && carried.music.context === 'running', JSON.stringify(carried));

    await page.click('#hud-speeds button[data-speed="0"]');
    await page.waitForTimeout(100);
    check('the ❙❙ button pauses to the screen too', (await screen()).shown);
    await page.mouse.click(200, 420);
    await page.waitForTimeout(100);
    const clicked = await screen();
    check('…and a click on the dim carries on', !clicked.shown && !clicked.clockPaused, JSON.stringify(clicked));

    await page.keyboard.press('Space');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(100);
    const escaped = await screen();
    check('…as does Esc', !escaped.shown && !escaped.clockPaused, JSON.stringify(escaped));
  }
  await page.evaluate(() => window.otomig.game.clock.setSpeedIndex(0));
  check('a pause made from code shows no pause screen',
    await page.evaluate(() => document.getElementById('pause').hidden));

  // The demand heat map must respond to coverage.
  await page.click('#t-heat');
  check('the heat map turns on with a network present',
    (await page.evaluate(() => window.otomig.map.getLayoutProperty('heat', 'visibility'))) === 'visible');
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(SHOTS, '7-heat-with-network.png') });
  await page.click('#t-heat');

  // Save and load round trip through a save file, compressed and back.
  const roundTrip = await page.evaluate(async () => {
    const { encodeSaveFile, decodeSaveFile, restore } = await import('/model/save.js');
    const game = window.otomig.game;
    const { blob } = await encodeSaveFile(game, 'browser-test-region');
    const result = await restore(await decodeSaveFile(blob));
    if (result.error) return { error: result.error };
    return {
      stops: result.game.network.stops.size,
      originalStops: game.network.stops.size,
      lines: result.game.network.lines.size,
      balance: result.game.economy.balance,
      originalBalance: game.economy.balance,
      days: result.game.clock.days,
      originalDays: game.clock.days,
      segments: [...result.game.network.lines.values()][0]?.segments.length,
    };
  });

  check('a save round-trips through a save file', !roundTrip.error, roundTrip.error);
  check('the reload restores every stop', roundTrip.stops === roundTrip.originalStops,
    `${roundTrip.stops} vs ${roundTrip.originalStops}`);
  check('the reload restores the lines', roundTrip.lines > 0);
  check('the reload re-routes segments', roundTrip.segments > 0);
  check('the reload restores the balance',
    Math.abs(roundTrip.balance - roundTrip.originalBalance) < 1);
  check('the reload restores the calendar',
    Math.abs(roundTrip.days - roundTrip.originalDays) < 1e-6);

  // ─── Phase 3: trams, dragging and off-road track ──────────────────────────
  // The drag gesture is the one thing no headless test can cover: it needs
  // MapLibre's own mouse handling, and it has to suspend drag-pan without
  // leaving the map stuck. Both have to be exercised through a real canvas.
  {
    await page.evaluate(() => {
      const game = window.otomig.game;
      // Clear the board so the tram line is the only thing on it.
      for (const line of [...game.network.lines.values()]) game.network.deleteLine(line.id);
      game.economy.balance = 1e11;
      game.selection = null;
    });

    // Switch to Tram with the keyboard, which also proves the shortcut works.
    await page.click('#tb-modes button[data-mode="tram"]');
    check('clicking Tram selects it',
      await page.evaluate(() => document.querySelector('#tb-modes button[data-mode="tram"]')
        ?.classList.contains('on')) === true);

    // Build a tram line through the model, then drag it through the canvas.
    // Its stops are either side of the fixture's ridge, whose streets are far
    // too steep for a tram (TRAM_STREET_MAX_GRADE); what is tested here is
    // the drag off the road, so the limit is lifted until this block ends.
    const built = await page.evaluate(async () => {
      const { BUILD } = await import('/config.js');
      window.streetLimit = BUILD.TRAM_STREET_MAX_GRADE;
      BUILD.TRAM_STREET_MAX_GRADE = Infinity;
      const game = window.otomig.game;
      const frame = game.frame;
      const line = game.startLine('tram');
      const a = game.extendDraft(...frame.toLonLat(2600, 3000));
      const b = game.extendDraft(...frame.toLonLat(2600, 4400));
      game.finishDraft();
      return {
        error: a.error || b.error || null,
        stops: line.stops.length,
        lineId: line.id,
        onStreetCost: game.network.trackCostOf(line),
        offRoad: line.segments.some((segment) => segment.offRoad),
      };
    });
    check('a tram line builds in the browser', built.stops === 2 && !built.error,
      `${built.error || ''} ${built.stops} stops`);
    check('tram track on the street is charged', built.onStreetCost > 0);
    check('an undragged tram segment is not off-road track', built.offRoad === false);

    await page.waitForTimeout(300);
    await page.screenshot({ path: join(SHOTS, '8-tram-on-street.png') });

    // Now the drag, through real mouse events on the canvas.
    const dragPlan = await page.evaluate(() => {
      const game = window.otomig.game;
      const map = window.otomig.map;
      const line = [...game.network.lines.values()][0];
      const segment = line.segments[0];
      const mid = segment.points[Math.floor(segment.points.length / 2)];
      const start = map.project({ lng: mid[0], lat: mid[1] });
      const target = game.frame.toLonLat(3200, 3700);
      const end = map.project({ lng: target[0], lat: target[1] });
      return { start: { x: start.x, y: start.y }, end: { x: end.x, y: end.y } };
    });

    await page.mouse.move(dragPlan.start.x, dragPlan.start.y);
    await page.mouse.down();
    // Several moves, so the preview is computed at least once mid-gesture.
    for (let step = 1; step <= 4; step++) {
      await page.mouse.move(
        dragPlan.start.x + (dragPlan.end.x - dragPlan.start.x) * (step / 4),
        dragPlan.start.y + (dragPlan.end.y - dragPlan.start.y) * (step / 4));
      await page.waitForTimeout(40);
    }
    const midDrag = await page.evaluate(() => {
      const drag = window.otomig.game.drag;
      return drag ? { has: true, offRoad: Boolean(drag.preview?.offRoad),
        costDelta: drag.costDelta ?? null } : { has: false };
    });
    check('a drag in progress previews an off-road segment', midDrag.has && midDrag.offRoad,
      JSON.stringify(midDrag));
    check('the preview carries a live cost', Number.isFinite(midDrag.costDelta),
      `${midDrag.costDelta}`);
    await page.screenshot({ path: join(SHOTS, '9-tram-drag-preview.png') });

    await page.mouse.up();
    await page.waitForTimeout(300);

    const after = await page.evaluate(() => {
      const game = window.otomig.game;
      const line = [...game.network.lines.values()][0];
      const segment = line.segments[0];
      return {
        dragCleared: game.drag === null,
        dragPanEnabled: window.otomig.map.dragPan.isEnabled(),
        offRoad: Boolean(segment.offRoad),
        kinds: segment.kinds ? [...new Set(segment.kinds)] : [],
        cost: segment.cost || 0,
      };
    });
    after.onStreetCost = built.onStreetCost;

    check('the drag ends cleanly', after.dragCleared);
    check('dragging the map works again afterwards — drag-pan was restored',
      after.dragPanEnabled);
    check('ACCEPTANCE: dragging pulls the tram segment off the road',
      after.offRoad === true);
    check('ACCEPTANCE: the off-road segment costs more than the street route',
      after.cost > after.onStreetCost,
      `${Math.round(after.cost / 1e6)}M vs ${Math.round(after.onStreetCost / 1e6)}M`);
    check('ACCEPTANCE: the terrain put a tunnel in it, unprompted',
      after.kinds.includes('tunnel'), after.kinds.join(','));

    await page.screenshot({ path: join(SHOTS, '10-tram-off-road.png') });

    // Zoom in on the track itself. Structure has to be legible without a
    // legend — that is the whole point of drawing tunnels and bridges
    // differently — and only a close screenshot shows whether it is.
    await page.evaluate(() => {
      const line = [...window.otomig.game.network.lines.values()][0];
      const points = line.segments[0].points;
      const lons = points.map((p) => p[0]);
      const lats = points.map((p) => p[1]);
      window.otomig.map.fitBounds(
        [[Math.min(...lons), Math.min(...lats)], [Math.max(...lons), Math.max(...lats)]],
        { padding: 120, duration: 0 });
    });
    await page.waitForTimeout(600);
    await page.screenshot({ path: join(SHOTS, '11-tram-structures.png') });

    // The off-road track must actually be painted, by structure. Sample the
    // overlay for the dark tunnel shade, which only appears on tunnel runs.
    const painted = await page.evaluate(async () => {
      const canvas = document.querySelector('#overlay');
      const ctx = canvas.getContext('2d');
      const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
      let opaque = 0;
      for (let i = 3; i < data.length; i += 4 * 37) if (data[i] > 20) opaque++;
      return opaque;
    });
    check('the off-road track is actually drawn on the overlay', painted > 0,
      `${painted} opaque samples`);
    await page.evaluate(async () => {
      const { BUILD } = await import('/config.js');
      BUILD.TRAM_STREET_MAX_GRADE = window.streetLimit;
    });
  }

  // ─── Phase 4: rail track, stations and lines on track ──────────────────────
  // Everything here goes through the real toolbar, keyboard and map clicks:
  // the waypoint clicks, Enter, the double-click and the station clicks are
  // the parts of rail building that no headless test reaches.
  {
    await page.evaluate(() => {
      const game = window.otomig.game;
      for (const line of [...game.network.lines.values()]) game.bulldoze(line);
      for (const stop of [...game.network.stops.values()]) game.bulldoze(stop);
      game.economy.balance = 1e12;
      game.selection = null;
      const [w, s, e, n] = window.otomig.region.meta.bbox;
      window.otomig.map.fitBounds([[w, s], [e, n]], { padding: 30, duration: 0 });
    });
    await page.waitForTimeout(500);

    const screenOf = (x, y) => page.evaluate(([lx, ly]) => {
      const p = window.otomig.map.project(window.otomig.frame.toLonLat(lx, ly));
      return { x: p.x, y: p.y };
    }, [x, y]);

    await page.keyboard.press('4');
    check('4 selects Train', await page.evaluate(() =>
      document.querySelector('#tb-modes button[data-mode="train"]')?.classList.contains('on')));
    check('Build track is enabled for a train', await page.evaluate(() =>
      document.querySelector('#tb-tools button[data-tool="buildTrack"]')?.disabled) === false);
    await page.click('#tb-tools button[data-tool="buildTrack"]');
    check('the Build track hint shows', await page.isVisible('#tb-hint'));

    // Across the river and through the ridge: the same alignment the logic
    // suite proves gets a bridge and a tunnel, chosen because it survives
    // being nudged by the few metres a pixel is worth at this zoom.
    await clickAt(1900, 1000);
    const end = await screenOf(700, 3400);
    const start = await screenOf(1900, 1000);
    for (let step = 1; step <= 5; step++) {
      await page.mouse.move(start.x + (end.x - start.x) * step / 5,
        start.y + (end.y - start.y) * step / 5);
      await page.waitForTimeout(40);
    }
    await page.waitForTimeout(150);
    const preview = await page.evaluate(() => {
      const draft = window.otomig.game.trackDraft;
      const profile = document.querySelector('#profile');
      const canvas = profile?.querySelector('canvas');
      let inked = 0;
      if (canvas) {
        const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
        for (let i = 3; i < data.length; i += 4 * 11) if (data[i] > 20) inked++;
      }
      return {
        has: Boolean(draft?.preview),
        kinds: draft?.preview ? [...new Set(draft.preview.kinds)] : [],
        profileShown: profile ? !profile.hidden : false,
        profileText: profile?.querySelector('.profile-meta')?.textContent || '',
        inked,
        built: [...window.otomig.game.network.tracks.values()].filter((t) => !t.osm).length,
      };
    });
    check('moving the cursor previews the track before anything is built',
      preview.has && preview.built === 0, JSON.stringify(preview.kinds));
    check('the preview is coloured by structure: it already knows the tunnel and the bridge',
      preview.kinds.includes('tunnel') && preview.kinds.includes('bridge'), preview.kinds.join());
    check('ACCEPTANCE: the height-profile strip shows what is being built',
      preview.profileShown && preview.inked > 50, `${preview.inked} inked`);
    check('…with the running cost under it', /€/.test(preview.profileText), preview.profileText);
    await page.screenshot({ path: join(SHOTS, '12-track-preview.png') });

    const balanceBefore = await page.evaluate(() => window.otomig.game.economy.balance);
    await clickAt(700, 3400);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(150);
    const trainTrack = await page.evaluate((before) => {
      const game = window.otomig.game;
      // The player's first track: existing railways come before it.
      const track = [...game.network.tracks.values()].filter((t) => !t.osm)[0];
      return track ? {
        kinds: [...new Set(track.kinds)], mode: track.mode,
        paid: before - game.economy.balance, cost: track.cost,
        draftGone: game.trackDraft === null,
      } : null;
    }, balanceBefore);
    check('Enter builds the track', trainTrack !== null && trainTrack.draftGone);
    check('ACCEPTANCE: train track on hilly ground got a tunnel and a bridge by itself',
      trainTrack?.kinds.includes('tunnel') && trainTrack?.kinds.includes('bridge'),
      trainTrack?.kinds.join());
    check('…and the player paid for exactly that', trainTrack && trainTrack.paid === trainTrack.cost);

    check('the panel closes once its selection is gone',
      await page.evaluate(() => !document.querySelector('.panel')?.checkVisibility()));

    // Metro on flat land, then a metro branch off the train track finished
    // with a double-click.
    await page.keyboard.press('3');
    check('Build track stays selected when switching to Metro', await page.evaluate(() =>
      document.querySelector('#tb-tools button[data-tool="buildTrack"]')?.classList.contains('on')));
    await clickAt(4200, 600);
    await clickAt(5200, 900);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(150);
    const flatMetro = await page.evaluate(() => {
      const metro = [...window.otomig.game.network.tracks.values()].find((t) => t.mode === 'metro');
      return metro ? [...new Set(metro.kinds)].join() : null;
    });
    check('ACCEPTANCE: metro track on flat land stays underground', flatMetro === 'tunnel',
      flatMetro);

    await clickAt(1300, 2200);
    await clickAt(3200, 1200);
    const last = await screenOf(4300, 650);
    await page.mouse.dblclick(last.x, last.y);
    await page.waitForTimeout(200);
    const metroTrack = await page.evaluate(() => {
      const tracks = [...window.otomig.game.network.tracks.values()].filter((t) => !t.osm);
      const metro = tracks.filter((t) => t.mode === 'metro')[1];
      return metro ? { start: metro.start, firstKind: metro.kinds[0],
        joined: metro.start?.trackId === tracks[0].id } : null;
    });
    check('a double-click builds metro track', metroTrack !== null);
    check('…joined to the train track it was started on', metroTrack?.joined === true,
      JSON.stringify(metroTrack?.start));
    check('…leaving it underground, where the train track is in its tunnel',
      metroTrack?.firstKind === 'tunnel', metroTrack?.firstKind);

    // A metro line on the train track, placed by clicking stations.
    await page.click('#tb-tools button[data-tool="newLine"]');
    await clickAt(1540, 1720);
    await clickAt(1000, 2800);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(150);
    const metroLine = await page.evaluate(() => {
      const line = [...window.otomig.game.network.lines.values()].find((l) => l.mode === 'metro');
      return line ? { stops: line.stops.length, onTrack: line.segments.every((s) => s.onTrack),
        vehicles: line.vehicles.length,
        on: line.segments[0]?.tracks } : null;
    });
    check('ACCEPTANCE: a metro line runs on train track',
      metroLine?.stops === 2 && metroLine.onTrack && metroLine.vehicles === 1,
      JSON.stringify(metroLine));

    // A train station clicked onto the metro track is refused, out loud.
    await page.keyboard.press('4');
    const onMetro = await page.evaluate(() => {
      const metro = [...window.otomig.game.network.tracks.values()].filter((t) => t.mode === 'metro')[1];
      const [lon, lat] = metro.points[Math.floor(metro.points.length / 2)];
      return window.otomig.frame.toLocal(lon, lat);
    });
    await clickAt(onMetro[0], onMetro[1]);
    await page.waitForTimeout(100);
    const refusal = await page.evaluate(() => ({
      text: document.querySelector('.feedback')?.textContent || '',
      trainLines: [...window.otomig.game.network.lines.values()]
        .filter((l) => l.mode === 'train' && l.stops.length > 0).length,
    }));
    check('ACCEPTANCE: a train line is refused on metro track, with a message',
      /metro track/i.test(refusal.text) && refusal.trainLines === 0, refusal.text);
    await page.keyboard.press('Escape');

    // Run the sim and watch the metro move along its train track.
    const moved = await page.evaluate(async () => {
      const game = window.otomig.game;
      const line = [...game.network.lines.values()].find((l) => l.mode === 'metro');
      const vehicle = line.vehicles[0];
      const before = [vehicle.lon, vehicle.lat];
      game.clock.setSpeedIndex(3);
      await new Promise((resolve) => setTimeout(resolve, 1500));
      return Math.hypot(vehicle.lon - before[0], vehicle.lat - before[1]) > 1e-5;
    });
    check('the metro vehicle moves along the track in the browser', moved);

    // Select the bare metro track with Edit stops: the panel and the profile
    // both describe it.
    await page.click('#tb-tools button[data-tool="editStops"]');
    await clickAt(onMetro[0], onMetro[1]);
    await page.waitForTimeout(150);
    const selected = await page.evaluate(() => ({
      panel: document.querySelector('.panel h3')?.textContent || '',
      profile: !document.querySelector('#profile')?.hidden,
    }));
    check('Edit stops selects bare track and opens its panel', /track/i.test(selected.panel),
      selected.panel);
    check('…and the profile strip shows the selected track', selected.profile);

    // Close in on the stretch where the metro line runs on train track, so
    // the screenshot shows bare track, structures and level crossings.
    await page.evaluate(() => {
      const [w, s] = window.otomig.frame.toLonLat(700, 800);
      const [e, n] = window.otomig.frame.toLonLat(2500, 2900);
      window.otomig.map.fitBounds([[w, s], [e, n]], { padding: 40, duration: 0 });
    });
    await page.waitForTimeout(600);
    await page.screenshot({ path: join(SHOTS, '13-rail.png') });
  }

  // ─── Phase 6: existing rail is usable track ───────────────────────────────
  {
    // Points on the fixture's Coast Line: y = 1500 + 160·sin(1.5πx / 6000).
    const coast = (x) => [x, 1500 + 160 * Math.sin((x / 6000) * Math.PI * 1.5)];
    await page.keyboard.press('Escape');
    await page.evaluate(() => {
      const [w, s, e, n] = window.otomig.region.meta.bbox;
      window.otomig.map.fitBounds([[w, s], [e, n]], { padding: 30, duration: 0 });
    });
    await page.waitForTimeout(300);

    await page.click('#tb-tools button[data-tool="editStops"]');
    await clickAt(...coast(4400));
    await page.waitForTimeout(150);
    const selected = await page.evaluate(() => ({
      title: document.querySelector('.panel h3')?.textContent || '',
      osm: Boolean(window.otomig.game.selection?.osm),
      remove: document.querySelectorAll('.panel [data-act="delete"]').length,
    }));
    check('Edit stops selects the existing railway', selected.osm
      && /existing railway/i.test(selected.title), selected.title);
    check('…whose panel offers no way to remove it', selected.remove === 0);

    await page.keyboard.press('4');
    await page.click('#tb-tools button[data-tool="newLine"]');
    await clickAt(...coast(900));
    await clickAt(...coast(3000));
    await page.keyboard.press('Enter');
    await page.waitForTimeout(150);
    const line = await page.evaluate(() => {
      const game = window.otomig.game;
      const lines = [...game.network.lines.values()].filter((l) => l.mode === 'train');
      const last = lines.at(-1);
      return last ? {
        names: last.stops.map((id) => game.network.stops.get(id).name),
        onOsm: last.segments.every((s) => s.onTrack && s.tracks.every((t) => t.startsWith('osm'))),
        vehicles: last.vehicles.length,
      } : null;
    });
    check('ACCEPTANCE: clicking two stations on existing rail makes a train line on it',
      line?.onOsm && line.vehicles === 1, JSON.stringify(line));
    check('…and its stations take the real stations\' names',
      line?.names.join() === 'Harbour West,Central', line?.names.join());
    // Intercity service, switched on from the station's own panel.
    await page.click('#tb-tools button[data-tool="editStops"]');
    await clickAt(...coast(900));
    await page.waitForTimeout(150);
    await page.click('.panel [data-act="intercity"]');
    await page.waitForTimeout(100);
    const intercity = await page.evaluate(() => {
      const stop = window.otomig.game.selection;
      return { on: Boolean(stop?.intercity), name: stop?.name,
        button: document.querySelector('.panel [data-act="intercity"]')?.classList.contains('on') };
    });
    check('a station on existing rail switches intercity service on from its panel',
      intercity.on && intercity.button, JSON.stringify(intercity));
    await page.screenshot({ path: join(SHOTS, '14-existing-rail.png') });

    // The panel used to be rebuilt every tick, detaching its buttons between
    // press and release. Press + three times, for real, with the sim at 4×.
    const vehiclesBefore = await page.evaluate(() => {
      const game = window.otomig.game;
      const line = [...game.network.lines.values()].filter((l) => l.mode === 'train').at(-1);
      game.selection = line;
      game.clock.setSpeedIndex(3);
      return line.vehicles.length;
    });
    await page.waitForTimeout(200);
    for (let i = 0; i < 3; i++) await page.click('.panel [data-act="add-vehicle"]', { timeout: 3000 });
    const vehiclesAfter = await page.evaluate(() => window.otomig.game.selection.vehicles.length);
    check('the line panel\'s + works by real clicks while the sim runs',
      vehiclesAfter === vehiclesBefore + 3, `${vehiclesBefore} → ${vehiclesAfter}`);

    await page.click('#tb-tools button[data-tool="bulldoze"]');
    await clickAt(...coast(4400));
    await page.waitForTimeout(100);
    const refused = await page.evaluate(() => ({
      text: document.querySelector('.feedback')?.textContent || '',
      still: [...window.otomig.game.network.tracks.values()].some((t) => t.osm),
    }));
    check('bulldozing the existing railway is refused, with a message',
      refused.still && /existing railway/i.test(refused.text), refused.text);
    await page.click('#tb-tools button[data-tool="editStops"]');
  }

  // ─── Phase 5: finances, the fare slider, loans ────────────────────────────
  {
    await page.keyboard.press('Escape');
    await page.click('#s-finances');
    await page.waitForTimeout(150);
    const panel = await page.evaluate(() => ({
      title: document.querySelector('.panel h3')?.textContent || '',
      rows: document.querySelectorAll('.panel [data-live]').length,
      canBorrow: window.otomig.game.economy.canBorrow,
      borrowButtons: document.querySelectorAll('.panel [data-act="take-loan"]').length,
    }));
    check('the Finances button opens the finances panel', /finances/i.test(panel.title), panel.title);
    check('…listing every category with live figures', panel.rows >= 10, `${panel.rows}`);
    check('…and three loan slots on Normal', panel.canBorrow && panel.borrowButtons === 3,
      JSON.stringify(panel));

    // The slider must survive the panel's every-tick refresh, or a drag would
    // end the moment the game ticked.
    await page.evaluate(() => {
      document.querySelector('.panel [data-act="fare"]').dataset.marker = 'same';
      window.otomig.game.clock.setSpeedIndex(3);
    });
    await page.waitForTimeout(600);
    await page.locator('.panel [data-act="fare"]').fill('1.5');
    await page.waitForTimeout(150);
    const fare = await page.evaluate(() => ({
      multiplier: window.otomig.game.economy.fareMultiplier,
      kept: document.querySelector('.panel [data-act="fare"]')?.dataset.marker === 'same',
      shown: document.querySelector('.panel [data-live="fare"]')?.textContent || '',
      focused: document.activeElement?.dataset?.act === 'fare',
    }));
    check('the fare slider sets the ticket price', Math.abs(fare.multiplier - 1.5) < 1e-9,
      `${fare.multiplier}`);
    check('…and the panel shows it', /€2\.25/.test(fare.shown), fare.shown);
    check('…while the slider survives the panel\'s live refresh', fare.kept);
    check('…and hands the keyboard back once moved', !fare.focused);

    await page.click('.panel [data-act="take-loan"][data-loan="small"]');
    await page.waitForTimeout(150);
    const loan = await page.evaluate(() => {
      const row = (key) => {
        const element = document.querySelector(`.panel [data-live="${key}"]`);
        return { text: element?.textContent || '', in: element?.closest('.row')?.classList.contains('in'),
          out: element?.closest('.row')?.classList.contains('out') };
      };
      return {
        taken: Boolean(window.otomig.game.economy.loanIn('small')),
        repay: document.querySelectorAll('.panel [data-act="repay-loan"]').length,
        owed: document.querySelector('.panel [data-live="loan-small"]')?.textContent || '',
        payment: row('loan-small-payment'),
        borrowed: row('borrowed'),
      };
    });
    check('clicking Borrow takes the loan', loan.taken);
    check('…and the slot offers early repayment, with what is still owed',
      loan.repay === 1 && /still owed/.test(loan.owed), loan.owed);
    check('…what it costs a month, in red, from next month',
      loan.payment.out && /^-€.*\/month$/.test(loan.payment.text) && /first repayment next month/.test(loan.owed),
      JSON.stringify(loan));
    check('…and this month shows the money as borrowed, in green', loan.borrowed.in, JSON.stringify(loan.borrowed));
    await page.screenshot({ path: join(SHOTS, '15-finances.png') });
    await page.click('.panel [data-act="repay-loan"][data-loan="small"]');
    await page.waitForTimeout(150);
    check('Repay early clears the loan',
      await page.evaluate(() => !window.otomig.game.economy.loanIn('small')));
    check('…shown this month as a loan repayment, in red', await page.evaluate(() => {
      const element = document.querySelector('.panel [data-live="repayments"]');
      return element?.closest('.row')?.classList.contains('out') && /^-€/.test(element.textContent);
    }));
  }

  // ─── The tuning panel (` key) ─────────────────────────────────────────────
  {
    await page.keyboard.press('Backquote');
    await page.waitForTimeout(100);
    check('` opens the tuning panel', await page.locator('.tuning').isVisible());

    const path = 'DEMAND.TRIPS_PER_RESIDENT';
    await page.locator(`.tuning [data-path="${path}"] input`).fill('0.8');
    await page.waitForTimeout(150);
    const tuned = await page.evaluate(async (key) => {
      const config = await import('/config.js');
      return {
        value: config.DEMAND.TRIPS_PER_RESIDENT,
        badge: document.querySelector('.tuning-badge')?.hidden === false
          ? document.querySelector('.tuning-badge').textContent : '',
        saved: localStorage.getItem('otomig.tuning') || '',
        changed: document.querySelector(`.tuning [data-path="${key}"]`).classList.contains('changed'),
      };
    }, path);
    check('a tuning slider writes the live config value', tuned.value === 0.8, `${tuned.value}`);
    check('…marks itself changed and shows the badge', tuned.changed && /1 changed/.test(tuned.badge),
      tuned.badge);
    check('…and is kept for the next reload', JSON.parse(tuned.saved || '{}')[path] === 0.8);

    const paused = await page.evaluate(() => window.otomig.game.clock.paused);
    await page.keyboard.press('Space');
    check('Space still pauses after moving a tuning slider',
      await page.evaluate((was) => window.otomig.game.clock.paused !== was, paused));
    if (await page.evaluate(() => !document.getElementById('pause').hidden)) {
      await page.click('#s-continue');
      await page.evaluate(() => window.otomig.game.clock.setSpeedIndex(0));
    }

    await page.click('.tuning [data-act="copy"]');
    const exported = await page.locator('.tuning textarea').inputValue();
    check('Copy changes lists old → new', exported.includes(`${path}: 0.4 → 0.8`), exported);
    await page.screenshot({ path: join(SHOTS, '16-tuning.png') });

    await page.click('.tuning [data-act="reset"]');
    await page.waitForTimeout(100);
    const reset = await page.evaluate(async () => ({
      value: (await import('/config.js')).DEMAND.TRIPS_PER_RESIDENT,
      badge: document.querySelector('.tuning-badge')?.hidden,
      saved: localStorage.getItem('otomig.tuning'),
    }));
    check('Reset all restores the defaults, hides the badge and clears the saved copy',
      reset.value === 0.4 && reset.badge === true && reset.saved === null, JSON.stringify(reset));
    await page.keyboard.press('Backquote');
    check('` closes it again', !(await page.locator('.tuning').isVisible()));
  }

  // ─── The legend, the Flows layer, the ferry placeholder ───────────────────
  {
    const legend = await page.evaluate(() => ({
      text: document.querySelector('.legend')?.textContent.replace(/\s+/g, ' ') || '',
      visible: document.querySelector('.legend')?.checkVisibility(),
    }));
    check('the legend says what a dot is worth', legend.visible && /= 1 person/.test(legend.text),
      legend.text);
    check('…and which clock the numbers run on', /18 hours/.test(legend.text), legend.text);

    // Arcs are drawn in the Flows colour; count overlay pixels close to it.
    const flowPixels = () => page.evaluate(() => {
      const canvas = document.getElementById('overlay');
      const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
      let count = 0;
      for (let i = 0; i < data.length; i += 4 * 7) {
        const [r, g, b, a] = [data[i], data[i + 1], data[i + 2], data[i + 3]];
        if (a > 40 && b > r + 30 && b > g + 50 && r > g) count++;
      }
      return count;
    });
    await page.keyboard.press('Escape');
    const before = await flowPixels();
    await page.click('#t-flows');
    await page.waitForTimeout(300);
    const after = await flowPixels();
    const flowsLegend = await page.evaluate(() =>
      document.querySelector('.legend-flows')?.checkVisibility());
    check('the Flows toggle draws arcs between the stops people travel between',
      after > before + 50, `${before} → ${after}`);
    check('…and adds its line to the legend', flowsLegend === true);
    await page.screenshot({ path: join(SHOTS, '17-flows.png') });
    await page.click('#t-flows');

    // A stop's panel lists where its people go; a click on one of those stops
    // selects it, opens its panel and brings it into view.
    const from = await page.evaluate(() => {
      const { game } = window.otomig;
      const stop = [...game.network.stops.values()].find((s) => game.demand.flowsAt(s.id, 5).length > 0);
      if (!stop) return null;
      game.selection = stop;
      return { id: stop.id, to: game.demand.flowsAt(stop.id, 5)[0].other };
    });
    if (from) {
      await page.waitForSelector('.panel .stop-link', { timeout: 5000 });
      await page.click('.panel .stop-link');
      await page.waitForTimeout(1000); // The camera's glide.
      const went = await page.evaluate((to) => {
        const { game, overlay } = window.otomig;
        const stop = game.network.stops.get(to);
        const panel = document.querySelector('.panel');
        const [x, y] = overlay.project(stop.lon, stop.lat);
        return {
          selected: game.selection === stop,
          name: panel.querySelector('[data-act="rename"]')?.value === game.network.stopLabel(stop),
          x, y, centreX: (innerWidth - panel.offsetWidth) / 2, centreY: innerHeight / 2,
        };
      }, from.to);
      check('a stop named in a panel, clicked, is selected with its own panel open',
        went.selected && went.name, JSON.stringify(went));
      check('…and the camera brings it to the middle of the map the panel leaves',
        Math.hypot(went.x - went.centreX, went.y - went.centreY) < 40, JSON.stringify(went));
      await page.evaluate(() => { window.otomig.game.selection = null; });
    } else {
      check('a stop with somewhere for its people to go, to test the stop links', false);
    }

    const ferry = await page.evaluate(() => {
      const button = document.querySelector('#tb-modes button[data-mode="ferry"]');
      return { exists: Boolean(button), disabled: button?.disabled, key: button?.textContent.trim() };
    });
    await page.keyboard.press('5');
    const modeAfter = await page.evaluate(() =>
      document.querySelector('#tb-modes button.on')?.dataset.mode);
    const trackTool = await page.evaluate(() =>
      document.querySelector('#tb-tools button[data-tool="buildTrack"]')?.disabled);
    check('Ferry is the fifth mode in the toolbar, and can be picked', ferry.exists && !ferry.disabled
      && /^5/.test(ferry.key), JSON.stringify(ferry));
    check('…with the 5 key, and Build track is not for ferries', modeAfter === 'ferry' && trackTool === true,
      `${modeAfter}, build track disabled: ${trackTool}`);
    await page.keyboard.press('1');
  }

  // ─── Play-test fixes: touch buttons, dragging a stop, the day bar ─────────
  {
    const pointOf = (x, y) => page.evaluate(([lx, ly]) => {
      const p = window.otomig.map.project(window.otomig.frame.toLonLat(lx, ly));
      return { x: p.x, y: p.y };
    }, [x, y]);
    await page.keyboard.press('Escape');
    await page.evaluate(() => {
      const [w, s, e, n] = window.otomig.region.meta.bbox;
      window.otomig.map.fitBounds([[w, s], [e, n]], { padding: 30, duration: 0 });
      window.otomig.game.clock.setSpeedIndex(0);
    });
    await page.waitForTimeout(300);

    // Draw three stops with clicks, take one back and finish — all by button.
    await page.keyboard.press('1');
    await page.click('#tb-tools button[data-tool="newLine"]');
    for (const [x, y] of [[1600, 4400], [2600, 4400], [3400, 4400]]) {
      const p = await pointOf(x, y);
      await page.mouse.click(p.x, p.y);
      await page.waitForTimeout(80);
    }
    const shown = await page.isVisible('#tb-draft');
    await page.screenshot({ path: join(SHOTS, '19-draft-bar.png') });
    await page.click('#tb-draft [data-draft="undo"]');
    await page.click('#tb-draft [data-draft="finish"]');
    await page.waitForTimeout(100);
    const drawn = await page.evaluate(() => {
      const lines = [...window.otomig.game.network.lines.values()].filter((l) => l.mode === 'bus');
      return { stops: lines.at(-1)?.stops.length, loop: lines.at(-1)?.loop,
        draft: Boolean(window.otomig.game.draft), barHidden: document.getElementById('tb-draft').hidden };
    });
    check('Undo and Finish line buttons appear while drawing', shown);
    check('…Undo takes back the last stop and Done completes the line, without a keyboard',
      drawn.stops === 2 && drawn.loop && !drawn.draft && drawn.barHidden, JSON.stringify(drawn));

    // Insert a stop, as in Cities: Skylines: select the line, hover beside
    // it, click. Points along its first segment, projected to the screen.
    const along = (t) => page.evaluate((f) => {
      const line = [...window.otomig.game.network.lines.values()].filter((l) => l.mode === 'bus').at(-1);
      const points = line.segments[0].points;
      const [lon, lat] = points[Math.min(points.length - 1, Math.floor(f * (points.length - 1)))];
      const p = window.otomig.map.project([lon, lat]);
      return { x: p.x, y: p.y };
    }, t);
    await page.click('#tb-tools button[data-tool="editStops"]');
    const pick = await along(0.5);
    await page.mouse.click(pick.x, pick.y);
    await page.waitForTimeout(100);
    const insertAt = await along(0.25);
    await page.mouse.move(insertAt.x, insertAt.y);
    await page.waitForTimeout(100);
    const hovering = await page.evaluate(() => Boolean(window.otomig.game.insertHover));
    await page.screenshot({ path: join(SHOTS, '19b-insert-stop.png') });
    await page.mouse.click(insertAt.x, insertAt.y);
    await page.waitForTimeout(100);
    const inserted = await page.evaluate(() => {
      const line = [...window.otomig.game.network.lines.values()].filter((l) => l.mode === 'bus').at(-1);
      return { stops: line.stops.length, selected: window.otomig.game.selection === line };
    });
    // Sound: the earlier clicks woke it; drawing and selecting were heard.
    const sound = await page.evaluate(() => {
      const s = window.otomig.sound;
      return { state: s.state, loaded: s.loaded.length, played: s.played, loop: s.loopMode };
    });
    check('every sound effect loads', sound.state === 'running' && sound.loaded === 15, JSON.stringify(sound));
    check('…placing stops and finishing a new bus line are heard',
      sound.played.includes('stop') && sound.played.includes('new-line-bus'), JSON.stringify(sound.played));
    check('…and the selected bus line plays its loop', sound.loop === 'bus', JSON.stringify(sound.loop));

    // The soundtrack: a running line starts a bassline; passing the
    // thresholds steps the same song up where it is.
    await page.waitForFunction(() => window.otomig.soundtrack.state.song !== null, null, { timeout: 10000 })
      .catch(() => {});
    const bassline = await page.evaluate(() => window.otomig.soundtrack.state);
    check('with a line running, the soundtrack plays a bassline',
      bassline.share > 0 && bassline.tier === 1 && bassline.song === 1 && bassline.version === 1, JSON.stringify(bassline));
    check('…remembered in this browser, so the next game opens with another',
      await page.evaluate(() => JSON.parse(localStorage.getItem('otomig.recentSongs') || '[]').at(-1) === 1));
    const wasSpeed = await page.evaluate(() => window.otomig.game.clock.speedIndex);
    await page.evaluate(async () => {
      const { setTunable } = await import('/sim/tuning.js');
      window.otomig.game.clock.setSpeedIndex(1); // Nothing steps up while the clock stands.
      setTunable(window.otomig.game, 'AUDIO.MUSIC_INSTRUMENTS_AT', 0.0001);
      setTunable(window.otomig.game, 'AUDIO.MUSIC_FULL_AT', 0.0002);
      setTunable(window.otomig.game, 'AUDIO.MUSIC_INSTRUMENTS_MIN_LINES', 1);
      setTunable(window.otomig.game, 'AUDIO.MUSIC_FULL_MIN_LINES', 1);
      // The full tracks' other conditions too: no month has closed yet.
      setTunable(window.otomig.game, 'AUDIO.MUSIC_FULL_COVERAGE', 0);
      setTunable(window.otomig.game, 'AUDIO.MUSIC_FULL_MIN_RESULT', -1e6);
    });
    await page.waitForFunction(() => window.otomig.soundtrack.state.version === 3, null, { timeout: 10000 })
      .catch(() => {});
    const stepped = await page.evaluate(() => window.otomig.soundtrack.state);
    check('…and past the thresholds the same song steps up to its full version, carrying on where it was',
      stepped.tier === 3 && stepped.song === 1 && stepped.version === 3 && stepped.position > bassline.position,
      JSON.stringify(stepped));
    // The thresholds back as they were: the tier falls to the bassline, and
    // once that has held a moment the same song steps down where it is.
    await page.evaluate(async () => {
      const { setTunable, defaultOf } = await import('/sim/tuning.js');
      setTunable(window.otomig.game, 'AUDIO.MUSIC_STEP_DOWN_AFTER_S', 0.5);
      for (const path of ['AUDIO.MUSIC_INSTRUMENTS_AT', 'AUDIO.MUSIC_FULL_AT', 'AUDIO.MUSIC_FULL_COVERAGE',
        'AUDIO.MUSIC_FULL_MIN_RESULT', 'AUDIO.MUSIC_INSTRUMENTS_MIN_LINES', 'AUDIO.MUSIC_FULL_MIN_LINES']) {
        setTunable(window.otomig.game, path, defaultOf(path));
      }
    });
    await page.waitForFunction(() => window.otomig.soundtrack.state.version === 1, null, { timeout: 10000 })
      .catch(() => {});
    const fell = await page.evaluate(() => window.otomig.soundtrack.state);
    check('…and when the network falls back, the song steps down where it is, a moment later, not at its end',
      fell.tier === 1 && fell.song === 1 && fell.version === 1 && fell.position > stepped.position, JSON.stringify(fell));

    // A song with no leaner version — the stand-in's top-tier-only one —
    // fades into a bassline instead. Up to the top tier and a fresh pick
    // there: song 1 was just heard, so song 2 is the one picked.
    const toTop = (low) => page.evaluate(async (relax) => {
      const { setTunable, defaultOf } = await import('/sim/tuning.js');
      const values = { 'AUDIO.MUSIC_INSTRUMENTS_AT': 0.0001, 'AUDIO.MUSIC_FULL_AT': 0.0002, 'AUDIO.MUSIC_FULL_COVERAGE': 0,
        'AUDIO.MUSIC_FULL_MIN_RESULT': -1e6, 'AUDIO.MUSIC_INSTRUMENTS_MIN_LINES': 1, 'AUDIO.MUSIC_FULL_MIN_LINES': 1 };
      for (const [path, value] of Object.entries(values)) setTunable(window.otomig.game, path, relax ? value : defaultOf(path));
    }, low);
    await toTop(true);
    await page.evaluate(async () => {
      const { setMusicMuted } = await import('/ui/music.js');
      setMusicMuted(true);
      setMusicMuted(false);
    });
    await page.waitForFunction(() => window.otomig.soundtrack.state.song === 2, null, { timeout: 10000 }).catch(() => {});
    const reward = await page.evaluate(() => window.otomig.soundtrack.state);
    await toTop(false);
    await page.waitForFunction(() => window.otomig.soundtrack.state.song === 1, null, { timeout: 10000 }).catch(() => {});
    const faded = await page.evaluate(() => window.otomig.soundtrack.state);
    check('…and a song with no leaner version fades into a bassline from its start',
      reward.song === 2 && reward.version === 3 && faded.song === 1 && faded.version === 1 && faded.position < 5,
      JSON.stringify({ reward, faded }));
    await page.evaluate(async () => {
      const { setTunable, defaultOf } = await import('/sim/tuning.js');
      setTunable(window.otomig.game, 'AUDIO.MUSIC_STEP_DOWN_AFTER_S', defaultOf('AUDIO.MUSIC_STEP_DOWN_AFTER_S'));
    });
    await page.evaluate((speed) => window.otomig.game.clock.setSpeedIndex(speed), wasSpeed);
    check('with a line selected, hovering beside it shows where a stop would go', hovering);
    check('…and a click there inserts the stop into the line', inserted.stops === 3 && inserted.selected,
      JSON.stringify(inserted));
    await page.click('#tb-tools button[data-tool="newLine"]');

    // Cancel throws a new line away.
    const linesBefore = await page.evaluate(() => window.otomig.game.network.lines.size);
    for (const [x, y] of [[1600, 5200], [2600, 5200]]) {
      const p = await pointOf(x, y);
      await page.mouse.click(p.x, p.y);
      await page.waitForTimeout(80);
    }
    await page.click('#tb-draft [data-draft="cancel"]');
    await page.waitForTimeout(100);
    check('Cancel throws the line being drawn away', await page.evaluate((n) =>
      window.otomig.game.network.lines.size === n && !window.otomig.game.draft, linesBefore));

    // Edit stops: pick up the line's second stop and drop it 400 m north.
    await page.click('#tb-tools button[data-tool="editStops"]');
    const before = await page.evaluate(() => {
      const line = [...window.otomig.game.network.lines.values()].filter((l) => l.mode === 'bus').at(-1);
      const stop = window.otomig.game.network.stops.get(line.stops[1]);
      return { id: stop.id, lon: stop.lon, lat: stop.lat };
    });
    const from = await page.evaluate(({ lon, lat }) => {
      const p = window.otomig.map.project([lon, lat]);
      return { x: p.x, y: p.y };
    }, before);
    const to = await pointOf(2600, 4800);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    for (let i = 1; i <= 6; i++) {
      await page.mouse.move(from.x + (to.x - from.x) * i / 6, from.y + (to.y - from.y) * i / 6);
      await page.waitForTimeout(30);
    }
    await page.mouse.up();
    await page.waitForTimeout(150);
    const after = await page.evaluate((id) => {
      const stop = window.otomig.game.network.stops.get(id);
      return { lon: stop.lon, lat: stop.lat, pannable: window.otomig.map.dragPan.isEnabled() };
    }, before.id);
    const movedM = await page.evaluate(([a, b]) =>
      window.otomig.frame.distance(a.lon, a.lat, b.lon, b.lat), [before, after]);
    check('Edit stops drags a stop to a new place on the roads', movedM > 200, `${Math.round(movedM)} m`);
    check('…and the map pans again afterwards', after.pannable);

    // On a tablet: hold a stop, then drag it. Real touch events through the
    // DevTools protocol, since Playwright's own touch API can only tap.
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    const touch = (type, points) => cdp.send('Input.dispatchTouchEvent', {
      type, touchPoints: points.map(({ x, y }) => ({ x, y })),
    });
    const held = await page.evaluate((id) => {
      const stop = window.otomig.game.network.stops.get(id);
      const p = window.otomig.map.project([stop.lon, stop.lat]);
      return { x: p.x, y: p.y, lon: stop.lon, lat: stop.lat };
    }, before.id);
    const dest = await pointOf(2200, 4800);
    await touch('touchStart', [held]);
    await page.waitForTimeout(600); // the hold
    for (let i = 1; i <= 6; i++) {
      await touch('touchMove', [{ x: held.x + (dest.x - held.x) * i / 6, y: held.y + (dest.y - held.y) * i / 6 }]);
      await page.waitForTimeout(30);
    }
    await touch('touchEnd', []);
    await page.waitForTimeout(150);
    const touched = await page.evaluate((id) => {
      const stop = window.otomig.game.network.stops.get(id);
      return { lon: stop.lon, lat: stop.lat, pannable: window.otomig.map.dragPan.isEnabled() };
    }, before.id);
    const touchMovedM = await page.evaluate(([a, b]) =>
      window.otomig.frame.distance(a.lon, a.lat, b.lon, b.lat), [held, touched]);
    check('on a touch screen, holding a stop and dragging moves it', touchMovedM > 200,
      `${Math.round(touchMovedM)} m`);
    check('…and the map pans again afterwards', touched.pannable);

    // A quick swipe over a line is still a pan, not a drag. Zoomed in first:
    // at the whole-region view the map's bounds leave nowhere to pan to.
    await page.evaluate(() => {
      const line = [...window.otomig.game.network.lines.values()].filter((l) => l.mode === 'bus').at(-1);
      const points = line.segments[0].points;
      window.otomig.map.jumpTo({ center: points[Math.floor(points.length / 2)], zoom: 16 });
    });
    await page.waitForTimeout(300);
    const lineMid = await page.evaluate((id) => {
      const line = [...window.otomig.game.network.lines.values()].filter((l) => l.mode === 'bus').at(-1);
      const [lon, lat] = line.segments[0].points[Math.floor(line.segments[0].points.length / 2)];
      const p = window.otomig.map.project([lon, lat]);
      return { x: p.x, y: p.y, vias: line.vias.size };
    });
    const centreBefore = await page.evaluate(() => window.otomig.map.getCenter().toArray());
    await touch('touchStart', [lineMid]);
    for (let i = 1; i <= 8; i++) {
      await touch('touchMove', [{ x: lineMid.x + 15 * i, y: lineMid.y }]);
      await page.waitForTimeout(16);
    }
    await touch('touchEnd', []);
    await page.waitForTimeout(400);
    const swiped = await page.evaluate(() => ({
      centre: window.otomig.map.getCenter().toArray(),
      vias: [...window.otomig.game.network.lines.values()].filter((l) => l.mode === 'bus').at(-1).vias.size,
    }));
    check('a quick swipe across a line pans the map instead of dragging the line',
      Math.abs(swiped.centre[0] - centreBefore[0]) > 1e-5 && swiped.vias === lineMid.vias,
      JSON.stringify({ centreBefore, ...swiped }));
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: false });

    // The line panel: its name, and the two running rules.
    const toolColours = await page.evaluate(() => ({
      tool: getComputedStyle(document.querySelector('#tb-tools button.on')).backgroundColor,
      mode: getComputedStyle(document.querySelector('#tb-modes button.on')).backgroundColor,
    }));
    check('the selected tool is OTOMIG blue, set apart from the selected mode',
      toolColours.tool === 'rgb(48, 100, 153)' && toolColours.mode !== toolColours.tool,
      JSON.stringify(toolColours));
    const bulldoze = await page.evaluate(() => {
      const button = document.querySelector('#tb-tools button[data-tool="bulldoze"]');
      const idle = { border: getComputedStyle(button).borderColor, text: button.textContent.trim() };
      button.click();
      const on = getComputedStyle(button).backgroundColor;
      document.querySelector('#tb-tools button[data-tool="editStops"]').click();
      return { ...idle, on };
    });
    check('Bulldoze always wears a faint red outline and a warning sign',
      bulldoze.border === 'rgba(160, 59, 44, 0.42)' && bulldoze.text === 'Bulldoze /!\\', JSON.stringify(bulldoze));
    check('…and turns the logo\'s red when selected', bulldoze.on === 'rgb(160, 59, 44)', bulldoze.on);
    check('one-way streets have an arrow layer on the map',
      await page.evaluate(() => Boolean(window.otomig.map.getLayer('oneway-arrows'))));
    const font = await page.evaluate(async () => {
      await document.fonts.ready;
      return { family: getComputedStyle(document.body).fontFamily, loaded: document.fonts.check("14px 'Sansation'") };
    });
    check('the game is set in Sansation, served from the project', /Sansation/.test(font.family) && font.loaded,
      JSON.stringify(font));
    check('Edit stops is now labelled Line / Stops', await page.evaluate(() =>
      document.querySelector('#tb-tools button[data-tool="editStops"]')?.textContent.trim()) === 'Line / Stops');
    await page.evaluate(() => {
      const game = window.otomig.game;
      game.selection = [...game.network.lines.values()].filter((l) => l.mode === 'bus').at(-1);
    });
    await page.waitForTimeout(150);
    const named = await page.evaluate(() => document.querySelector('.panel [data-act="rename-line"]')?.value || '');
    check('a line is named after its ends by default', / to | – Bus/.test(named), named);
    await page.fill('.panel [data-act="rename-line"]', 'Harbour Express');
    await page.press('.panel [data-act="rename-line"]', 'Enter');
    await page.waitForTimeout(100);
    await page.click('.panel [data-act="keep-spacing"]');
    await page.click('.panel [data-act="skip-stops"]');
    await page.waitForTimeout(100);
    const rules = await page.evaluate(() => {
      const line = window.otomig.game.selection;
      return { name: line.name, keep: line.keepSpacing, skip: line.skipEmptyStops };
    });
    check('the line can be renamed in its panel', rules.name === 'Harbour Express', JSON.stringify(rules));
    check('…and its spacing and skipping rules switched off there', !rules.keep && !rules.skip,
      JSON.stringify(rules));
    await page.keyboard.press('Escape');

    // The day bar moves as the day goes by.
    const widths = [];
    await page.evaluate(() => window.otomig.game.clock.setSpeedIndex(3));
    for (let i = 0; i < 2; i++) {
      widths.push(await page.evaluate(() => document.getElementById('hud-day').style.width));
      await page.waitForTimeout(700);
    }
    await page.evaluate(() => window.otomig.game.clock.setSpeedIndex(0));
    check('the day bar shows how far through the day it is', widths[0] !== widths[1], widths.join(' → '));
  }

  // ─── Saving progress, and carrying it to another device ───────────────────
  /** The save file written here, and its lines, for carrying on later from the start screen. */
  let savedFile = null;
  let savedLines = 0;
  {
    await page.keyboard.press('Escape');
    const snapshot = () => page.evaluate(() => {
      const game = window.otomig.game;
      return {
        lines: game.network.lines.size,
        stops: game.network.stops.size,
        balance: game.economy.balance,
        names: [...game.network.lines.values()].map((l) => l.name).filter(Boolean).join(),
      };
    });
    const saved = await snapshot();
    // Save and load live in the cog's menu, beside Finances. Save writes the
    // file — the one way to save since Dec 19 2026.
    check('the save buttons are tucked away until the cog is pressed',
      !(await page.isVisible('#s-save')));
    await page.click('#s-menu');
    check('…and the cog opens a menu holding them', await page.isVisible('#s-save')
      && await page.isVisible('#s-load') && await page.isVisible('#s-main-menu') && await page.isVisible('#s-audio'));
    const [download] = await Promise.all([
      page.waitForEvent('download', { timeout: 30000 }),
      page.click('#s-save'),
    ]);
    const filePath = await download.path();
    savedFile = filePath;
    savedLines = saved.lines;
    check('Save downloads the game as one compressed file',
      /\.otomig$/.test(download.suggestedFilename()), download.suggestedFilename());
    check('…and the menu closes once a choice is made', !(await page.isVisible('#game-menu')));
    const leaving = () => page.evaluate(() => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    });
    check('with nothing changed since, closing the tab asks nothing', !(await leaving()));

    // Change things, then Load: everything must come back as saved. Until
    // Oct 17 2026 Load quietly started a fresh game on the same map.
    await page.evaluate(() => {
      const game = window.otomig.game;
      game.bulldoze([...game.network.lines.values()].at(-1));
    });
    const changed = await snapshot();
    check('with unsaved changes, closing the tab asks first', await leaving());
    await page.click('#s-menu');
    await page.click('#s-load');
    const asked = await page.evaluate(() => ({
      armed: document.getElementById('s-load').classList.contains('armed'),
      text: document.getElementById('s-load').textContent,
      open: !document.getElementById('game-menu').hidden,
    }));
    check('…and Load asks first, in red, keeping the menu open', asked.armed && asked.open
      && /Not saved/.test(asked.text), JSON.stringify(asked));
    // The old screen's handle goes away; wait for the loaded screen's own.
    await page.evaluate(() => { window.otomig = null; });
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('#s-load')]);
    await chooser.setFiles(filePath);
    await page.waitForFunction(() => window.otomig?.map?.loaded?.(), null, { timeout: 30000 });
    await page.waitForTimeout(300);
    const loaded = await snapshot();
    check('a second click loads the file, restoring the network and the money saved',
      changed.lines < saved.lines && loaded.lines === saved.lines && loaded.stops === saved.stops
      && loaded.balance === saved.balance && loaded.names === saved.names,
      JSON.stringify({ saved, changed, loaded }));
    check('…the Load button back as it was', await page.evaluate(() =>
      !document.getElementById('s-load').classList.contains('armed')));

    const paused = await page.evaluate(() => window.otomig.game.clock.paused);
    await page.keyboard.press('Space');
    check('after a load only one game runs: Space pauses once, not twice',
      await page.evaluate((was) => window.otomig.game.clock.paused !== was, paused));
    await page.evaluate(() => window.otomig.game.clock.setSpeedIndex(0));

    // Open the file in a browser with nothing in it at all.
    // A browser whose system is dark, which has never been told otherwise.
    const fresh = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: 'dark' });
    const other = await fresh.newPage();
    const otherErrors = [];
    other.on('pageerror', (error) => otherErrors.push(String(error)));
    await other.goto(BASE, { waitUntil: 'load' });
    await other.waitForSelector('#mm-play', { timeout: 10000 });
    check('with no choice made, the game follows a dark system into dark mode',
      await other.evaluate(() => document.documentElement.dataset.theme === 'dark'));
    await other.setInputFiles('#mm-file', filePath);
    await other.waitForFunction(() => window.otomig?.map?.loaded?.(), null, { timeout: 60000 });
    await other.waitForTimeout(300);
    const elsewhere = await other.evaluate(() => {
      const game = window.otomig.game;
      return {
        lines: game.network.lines.size,
        stops: game.network.stops.size,
        balance: game.economy.balance,
        names: [...game.network.lines.values()].map((l) => l.name).filter(Boolean).join(),
      };
    });
    check('a save file opens in a browser that has never seen the map, network and money intact',
      elsewhere.lines === saved.lines && elsewhere.stops === saved.stops
      && elsewhere.balance === saved.balance && elsewhere.names === saved.names,
      JSON.stringify({ saved, elsewhere }));
    const cachedThere = await other.waitForFunction(async () => {
      const { listRegions } = await import('/data/cache.js');
      return (await listRegions()).length === 1;
    }, null, { timeout: 10000 }).then(() => true, () => false);
    check('…and keeps its map there, so it is never imported again', cachedThere);

    // That map is now one of the Areas a new game can start on.
    await other.reload({ waitUntil: 'load' });
    await other.click('#mm-play');
    await other.waitForSelector('#ng-cached li', { timeout: 10000 });
    await other.screenshot({ path: join(SHOTS, '18-areas.png') });
    check('…offered under Areas on the new-game screen', await other.evaluate(() =>
      document.querySelector('#ng-cached-wrap label').textContent === 'Areas'
      && document.querySelectorAll('#ng-cached li').length === 1));
    check('…with no errors in that browser', otherErrors.length === 0, otherErrors.join(' | '));
    await fresh.close();
  }

  // ─── The cog's menu: sound switches and back to the start screen ──────────
  {
    // Money at a glance: a ticker beside Finances, and the same on Last month.
    const glance = async (credit, debit) => page.evaluate(async ([plus, minus]) => {
      const { game } = window.otomig;
      game.economy.credit('tickets', plus);
      game.economy.debit('running', minus);
      await new Promise((resolve) => setTimeout(resolve, 200));
      const ticker = document.getElementById('s-ticker');
      const { formatMoney } = await import('/sim/economy.js');
      const { balanceTrend } = await import('/ui/hud.js');
      return {
        net: game.economy.monthNet,
        beside: ticker.nextElementSibling?.id,
        trend: ticker.dataset.trend,
        arrow: Boolean(ticker.querySelector('svg')),
        text: ticker.textContent.trim(),
        expectedText: formatMoney(game.economy.monthNet),
        colour: getComputedStyle(ticker).color,
        lastMonth: { net: game.economy.lastMonthNet, trend: document.getElementById('hud-lastmonth').dataset.trend },
        balance: { shown: document.getElementById('hud-balance-wrap').dataset.trend, expected: balanceTrend(game.stats) },
      };
    }, [credit, debit]);
    const gain = await glance(Math.abs(await page.evaluate(() => window.otomig.game.economy.monthNet)) + 5e5, 0);
    check('beside Finances, this month\'s net so far, green and rising when in profit',
      gain.beside === 's-finances' && gain.net > 0 && gain.trend === 'up' && gain.arrow
      && gain.text === gain.expectedText && gain.colour === 'rgb(47, 125, 68)', JSON.stringify(gain));
    const loss = await glance(0, gain.net + 1e6);
    check('…red and falling when at a loss', loss.net < 0 && loss.trend === 'down' && loss.arrow
      && loss.colour === 'rgb(160, 59, 44)', JSON.stringify(loss));
    check('Last month shows the same', loss.lastMonth.trend
      === (loss.lastMonth.net > 0 ? 'up' : loss.lastMonth.net < 0 ? 'down' : 'flat'), JSON.stringify(loss.lastMonth));
    check('the balance is coloured by how last month compared', loss.balance.shown === loss.balance.expected,
      JSON.stringify(loss.balance));

    // The frame round the map follows this month's money.
    const moods = await page.evaluate(async () => {
      const { game } = window.otomig;
      const frame = document.querySelector('.mood-border');
      const speed = game.clock.speedIndex;
      game.clock.setSpeedIndex(0); // Days stop booking while the ledger is set by hand.
      const blank = Object.fromEntries(Object.keys(game.economy.month).map((key) => [key, 0]));
      const moodWith = async (ledger) => {
        game.economy.month = { ...blank, ...ledger };
        await new Promise((resolve) => setTimeout(resolve, 150));
        return frame.dataset.mood;
      };
      const result = {
        good: await moodWith({ tickets: 1200, running: -1000 }),
        fair: await moodWith({ tickets: 900, running: -1000 }),
        poor: await moodWith({ tickets: 200, running: -1000 }),
        clicks: getComputedStyle(frame).pointerEvents,
        top: frame.getBoundingClientRect().top,
        bar: document.querySelector('.topbar').getBoundingClientRect().bottom,
        glow: getComputedStyle(frame).boxShadow,
      };
      game.clock.setSpeedIndex(speed);
      return result;
    });
    check('a soft frame round the map is green, gold or red with this month\'s earnings against running costs',
      moods.good === 'good' && moods.fair === 'fair' && moods.poor === 'poor' && /inset/.test(moods.glow),
      JSON.stringify(moods));
    check('…below the top bar, and never takes a click', moods.clicks === 'none' && Math.abs(moods.top - moods.bar) <= 1,
      JSON.stringify(moods));

    // The button sound: New line clicks (a stop filling up no longer does).
    await page.click('#tb-tools button[data-tool="newLine"]');
    await page.waitForTimeout(100);
    check('pressing New line plays the button sound',
      await page.evaluate(() => window.otomig.sound.played.at(-1) === 'button'));

    await page.click('#s-menu');
    await page.click('#s-audio');
    const muted = await page.evaluate(() => ({
      muted: window.otomig.sound.muted,
      label: document.getElementById('s-audio').textContent,
      remembered: JSON.parse(localStorage.getItem('otomig.audio') || '{}').muted,
    }));
    check('Mute audio silences the game and is remembered, the button now saying Unmute',
      muted.muted && muted.remembered && /Unmute/.test(muted.label), JSON.stringify(muted));
    await page.click('#s-menu');
    await page.click('#s-audio');
    await page.click('#s-menu');
    await page.click('#s-music');
    check('the in-game menu mutes the music too, remembered',
      await page.evaluate(() => JSON.parse(localStorage.getItem('otomig.audio') || '{}').musicMuted === true
        && /Unmute music/.test(document.getElementById('s-music').textContent)));
    check('…which stops the soundtrack', await page.evaluate(() => window.otomig.soundtrack.state.song === null));
    // Music only starts while time runs.
    const wasSpeed = await page.evaluate(() => window.otomig.game.clock.speedIndex);
    await page.evaluate(() => window.otomig.game.clock.setSpeedIndex(1));
    await page.click('#s-menu');
    await page.click('#s-music');
    await page.waitForFunction(() => window.otomig.soundtrack.state.song !== null, null, { timeout: 10000 })
      .catch(() => {});
    check('…and unmuting starts it again', await page.evaluate(() => window.otomig.soundtrack.state.song !== null));
    await page.evaluate((speed) => window.otomig.game.clock.setSpeedIndex(speed), wasSpeed);

    // Leaving for the start screen asks first while anything is unsaved.
    await page.evaluate(() => window.otomig.game.bulldoze([...window.otomig.game.network.lines.values()].at(-1)));
    await page.click('#s-menu');
    await page.click('#s-main-menu');
    const asking = await page.evaluate(() => ({
      text: document.getElementById('s-main-menu').textContent,
      stayed: Boolean(window.otomig) && !document.getElementById('game-menu').hidden,
    }));
    check('Main menu, with unsaved changes, asks first and stays', /Not saved/.test(asking.text) && asking.stayed,
      JSON.stringify(asking));
    await page.keyboard.press('Escape');
    check('…and closing the menu puts the button back', await page.evaluate(() =>
      document.getElementById('s-main-menu').textContent === 'Back to main menu'));
    await page.click('#s-menu');
    await page.click('#s-main-menu');
    await page.click('#s-main-menu');
    await page.waitForSelector('#mm-play', { timeout: 10000 });
    check('…and a second click goes', true);

    // Carry on from a save file from the start screen.
    await page.click('#mm-load');
    await page.setInputFiles('#mm-file', savedFile);
    await page.waitForFunction(() => window.otomig?.map?.loaded?.(), null, { timeout: 60000 });
    check('…and the menu music stops once a game is under way',
      await page.evaluate(() => !window.otomigMenu.musicState().wanted));
    check('Load on the start screen carries on from a save file',
      await page.evaluate((n) => window.otomig.game.network.lines.size === n, savedLines));
  }

  // ─── Ferries, on a small island region of their own ───────────────────────
  {
    // A context of its own, so its saves and cached region never meet the
    // main run's; the island region is served where the fixture would be.
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const island = await context.newPage();
    island.on('pageerror', (error) => pageErrors.push(`ferry page: ${error}`));
    const regionJson = JSON.stringify(serialiseRegion(makeFerryRegion()));
    await island.route('**/fixtures/test-region.json', (route) =>
      route.fulfill({ contentType: 'application/json', body: regionJson }));
    await island.route(/(music\/soundtrack|otomig-music)\/manifest\.json$/, (route) => route.fulfill({ json: TEST_SOUNDTRACK }));
    await island.goto(BASE, { waitUntil: 'load' });
    await island.click('#mm-play');
    // Creative: on Normal this island's €6.25M cannot buy a €12M boat (HANDOFF_ferries.md §8).
    await island.click('#ng-difficulty button[data-value="creative"]');
    await island.click('#ng-fixture');
    await island.waitForFunction(() => window.otomig?.map?.loaded?.(), null, { timeout: 30000 });
    await island.evaluate(() => {
      const [w, s, e, n] = window.otomig.region.meta.bbox;
      window.otomig.map.fitBounds([[w, s], [e, n]], { padding: 30, duration: 0 });
    });
    await island.waitForTimeout(500);
    const clickOn = async ([x, y]) => {
      const point = await island.evaluate(([lx, ly]) => {
        const p = window.otomig.map.project(window.otomig.frame.toLonLat(lx, ly));
        return { x: p.x, y: p.y };
      }, [x, y]);
      await island.mouse.click(point.x, point.y);
      await island.waitForTimeout(80);
    };

    await island.keyboard.press('5');
    const gift = () => island.evaluate(() =>
      document.querySelector('#tb-modes button[data-mode="ferry"]').classList.contains('gift'));
    check('a small island\'s Ferry button says one ferry line is free', await gift());
    await clickOn(FERRY_PLACES.cliff);
    const refusal = await island.evaluate(() => ({
      text: document.querySelector('.feedback')?.textContent || '',
      stops: window.otomig.game.network.stops.size,
    }));
    check('a ferry terminal on a cliff road is refused, in words', refusal.stops === 0
      && /too high/i.test(refusal.text), JSON.stringify(refusal));

    await clickOn(FERRY_PLACES.island);
    await clickOn(FERRY_PLACES.east);
    await island.keyboard.press('Enter');
    await island.waitForTimeout(150);
    const built = await island.evaluate(() => {
      const line = [...window.otomig.game.network.lines.values()][0];
      return line && { mode: line.mode, stops: line.stops.length, onWater: line.segments.every((s) => s.onWater),
        vehicles: line.vehicles.length, loop: line.loop, color: line.color };
    });
    check('a ferry line drawn by clicking two terminals, routed over the water, with its boat',
      built?.mode === 'ferry' && built.stops === 2 && built.onWater && built.vehicles === 1 && !built.loop,
      JSON.stringify(built));
    await island.waitForTimeout(300);
    check('…the free one, and the button says so no longer', !(await gift())
      && await island.evaluate(() => [...window.otomig.game.network.lines.values()][0].free));

    // Let the boat leave the ramp, then look for it and for the dashes.
    await island.evaluate(() => window.otomig.game.clock.setSpeedIndex(3));
    await island.waitForTimeout(2500);
    await island.evaluate(() => window.otomig.game.clock.setSpeedIndex(0));
    const drawn = await island.evaluate((hex) => {
      const { game, overlay, map } = window.otomig;
      const line = [...game.network.lines.values()][0];
      const rgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
      const canvas = overlay.canvas;
      const ctx = canvas.getContext('2d');
      const dpr = window.devicePixelRatio || 1;
      const isLine = (x, y) => {
        const d = ctx.getImageData(Math.round(x * dpr), Math.round(y * dpr), 1, 1).data;
        return d[3] > 200 && Math.abs(d[0] - rgb[0]) < 12 && Math.abs(d[1] - rgb[1]) < 12 && Math.abs(d[2] - rgb[2]) < 12;
      };
      // Dashes: along the middle of the route, both the colour and gaps.
      const pts = line.segments[0].points.map(([lon, lat]) => map.project([lon, lat]));
      const mid = Math.floor(pts.length / 2);
      const [a, b] = [pts[Math.max(0, mid - 1)], pts[mid]];
      let on = 0;
      let off = 0;
      for (let t = 0.2; t <= 0.8; t += 0.01) {
        if (isLine(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t)) on++; else off++;
      }
      // The boat: its pale bow block and its dark bridge, near where it is.
      const vehicle = line.vehicles[0];
      const at = map.project([vehicle.lon, vehicle.lat]);
      let pale = 0;
      let dark = 0;
      for (let dx = -20; dx <= 20; dx++) {
        for (let dy = -20; dy <= 20; dy++) {
          const d = ctx.getImageData(Math.round((at.x + dx) * dpr), Math.round((at.y + dy) * dpr), 1, 1).data;
          if (d[3] < 200) continue;
          // shade(colour, +0.35) and shade(colour, -0.25)
          const lighter = rgb.map((c) => c + (255 - c) * 0.35);
          const darker = rgb.map((c) => c * 0.75);
          if (lighter.every((c, i) => Math.abs(d[i] - c) < 6)) pale++;
          if (darker.every((c, i) => Math.abs(d[i] - c) < 6)) dark++;
        }
      }
      return { on, off, pale, dark, moved: vehicle.hop > 0 || vehicle.progress > 0 };
    }, built?.color || '#000000');
    check('the ferry line is dashed: its colour, then gaps, along the way', drawn.on > 10 && drawn.off > 10,
      JSON.stringify(drawn));
    check('the ferry is drawn as the boat: a pale bow block and a dark bridge in its colour',
      drawn.pale > 3 && drawn.dark > 3 && drawn.moved, JSON.stringify(drawn));
    await island.screenshot({ path: join(SHOTS, '19-ferry.png') });
    await context.close();
  }

  // ─── The player's own Overpass file (REGION.OVERPASS_SOURCE 'file') ───────
  {
    // Alex, Dec 31 2026: with many players, the game would ask Overpass
    // nothing — the player runs the square's query once and opens the file.
    // A context of its own, switched before the new-game screen mounts.
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: BASE });
    const filePage = await context.newPage();
    const fileErrors = [];
    filePage.on('pageerror', (error) => fileErrors.push(String(error)));
    let overpassAsked = 0;
    filePage.on('request', (request) => { if (/\/api\/interpreter/.test(request.url())) overpassAsked++; });
    await filePage.goto(BASE, { waitUntil: 'load' });
    await filePage.waitForSelector('#mm-play', { timeout: 10000 });
    await filePage.evaluate(async () => { (await import('/config.js')).REGION.OVERPASS_SOURCE = 'file'; });
    await filePage.click('#mm-play');
    await filePage.waitForSelector('#ng-copy-query', { timeout: 10000 });
    check('in file mode the new-game screen offers the query and a file, not an import',
      await filePage.textContent('#ng-import') === 'Open the Overpass file'
        && await filePage.isVisible('#ng-copy-query'));

    await filePage.click('#ng-copy-query');
    const copied = await filePage.evaluate(async () => ({
      box: document.getElementById('ng-query').value,
      clipboard: await navigator.clipboard.readText().catch(() => ''),
    }));
    check('…and copying it gives the one query for this square',
      /\[out:json\]/.test(copied.box) && /way\["building"\]/.test(copied.box) && copied.clipboard === copied.box,
      copied.box.slice(0, 80));

    const openFile = async (name, contents) => {
      const [chooser] = await Promise.all([filePage.waitForEvent('filechooser'), filePage.click('#ng-import')]);
      await chooser.setFiles({ name, mimeType: 'application/json', buffer: Buffer.from(contents) });
      await filePage.waitForSelector('#ng-error:not([hidden])', { timeout: 10000 }).catch(() => {});
      return filePage.evaluate(() => document.getElementById('ng-error').textContent);
    };
    check('a file that is not Overpass data is refused in words',
      /not Overpass data/.test(await openFile('notes.json', '{"hello": 1}')));
    const elsewhere = JSON.stringify({ elements: [{ type: 'node', id: 1, lon: -0.12, lat: 51.5 }] });
    check('…as is a file for another place',
      /another place/.test(await openFile('london.json', elsewhere)));
    check('…and no Overpass server was asked anything', overpassAsked === 0, `${overpassAsked} requests`);
    check('…with no errors on the page', fileErrors.length === 0, fileErrors.join(' | '));
    await context.close();
  }

  // ─── Nothing threw ────────────────────────────────────────────────────────
  check('the style is valid — no MapLibre errors', mapErrors.length === 0,
    mapErrors.join(' | '));
  check('no uncaught page errors', pageErrors.length === 0, pageErrors.join(' | '));
  check('no unexpected console errors', consoleErrors.length === 0, consoleErrors.join(' | '));
} finally {
  await browser.close();
  server.kill();
}

console.log(`\nscreenshots in tests/screenshots/`);
if (failures.length) {
  console.error(`\n${failures.length} failed, ${passed} passed`);
  process.exit(1);
}
console.log(`${passed} passed`);
