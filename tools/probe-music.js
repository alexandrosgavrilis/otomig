/**
 * What the music does as a town's buses grow: line after line radiating from
 * the densest spot, as a player builds them, two months of play after each,
 * then the figures sim/music.js listens to and the tier they earn. The tool
 * behind HANDOFF.md §37's thresholds.
 *
 * A crude network on purpose, like probe-balance.js's — real players' lines
 * run longer and serve more, so a tier comes about a line sooner in play.
 *
 * Run: node tools/probe-music.js <region.json> <lines> <stopsPerLine> [difficulty] [season]
 *      node tools/probe-music.js /tmp/lefkada.json 5 9 normal urban
 *
 * Offline; the region is a snapshot from tools/import-region.js, or the fixture.
 */

import { readFileSync } from 'node:fs';
import { CLOCK, baselineResidents } from '../config.js';
import { reviveRegion } from '../model/region.js';
import { Game } from '../sim/game.js';
import { musicMeasures, musicTier, fullTracksNeed } from '../sim/music.js';

const [file, maxLines, stopsPerLine, difficulty = 'normal', season = 'urban'] = process.argv.slice(2);
if (!stopsPerLine) {
  console.error('usage: node tools/probe-music.js <region.json> <lines> <stopsPerLine> [difficulty] [season]');
  process.exit(2);
}

const region = reviveRegion(JSON.parse(readFileSync(file, 'utf8')));
region.meta.difficulty = difficulty;
region.meta.season = season;
const game = new Game(region);

// Candidate stops: the densest cells, at least 450 m apart. The densest is the hub.
const { cols, cellM } = region.demand;
const cells = [...game.demand.residents.keys()]
  .sort((a, b) => game.demand.residents[b] - game.demand.residents[a]);
const picks = [];
for (const i of cells) {
  const point = [(i % cols + 0.5) * cellM, (Math.floor(i / cols) + 0.5) * cellM];
  if (picks.every((other) => distance(other, point) >= 450)) picks.push(point);
  if (picks.length >= 80) break;
}
const hub = picks.shift();

function distance(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

/** Stand a stop on the nearest road, as a player would. */
function place(point) {
  const [lon, lat] = game.frame.toLonLat(point[0], point[1]);
  const road = game.roadIndex.snap(lon, lat, 'bus', 150);
  return road ? !game.extendDraft(road.lon, road.lat).error : false;
}

/** Near the last stop, and further along the way the line is heading. */
function cost(point, last, heading) {
  const away = distance(point, last) || 1;
  const onward = heading ? ((point[0] - last[0]) * heading[0] + (point[1] - last[1]) * heading[1]) / away : 0;
  return away - 300 * onward;
}

function playMonths(months) {
  game.clock.setSpeedIndex(3);
  const step = CLOCK.TICK_MS / 1000;
  let month = game.clock.month;
  for (let left = months; left > 0;) {
    game.tick(step);
    if (game.clock.month !== month) { month = game.clock.month; left--; }
  }
}

const TIERS = ['silence', 'bassline', 'instruments', 'FULL'];
console.log(`${file.split('/').pop()}: ${Math.round(baselineResidents(region.meta))} year-round residents, ${difficulty}`);
for (let n = 1; n <= Number(maxLines); n++) {
  game.startLine('bus');
  place(hub);
  let last = hub;
  let heading = null;
  while (game.draft.line.stops.length < Number(stopsPerLine) && picks.length) {
    const ranked = [...picks].sort((a, b) => cost(a, last, heading) - cost(b, last, heading));
    const next = ranked.slice(0, 6).find(place);
    if (!next) break;
    picks.splice(picks.indexOf(next), 1);
    const step = distance(next, last) || 1;
    heading = [(next[0] - last[0]) / step, (next[1] - last[1]) / step];
    last = next;
  }
  const line = game.finishDraft();
  if (line) game.addVehicle(line);

  // Two months, so a month of books has closed.
  playMonths(2);
  game.demand.refreshIfNeeded(game.clock, game.economy.fareMultiplier);
  const figures = musicMeasures(game);
  const tier = musicTier(figures);
  console.log(`  ${n} line${n > 1 ? 's' : ' '} (${line?.stops.length ?? 0} stops): `
    + `served ${(figures.share * 100).toFixed(1).padStart(4)}%  covered ${(figures.coverage * 100).toFixed(0).padStart(3)}%  `
    + `result €${Math.round(figures.result / 1000)}k over the year${figures.moneyMatters ? '' : ' (not counted)'}  → ${TIERS[tier]}`
    + (tier < 3 ? `  (full needs ${fullTracksNeed(figures).join(', ')})` : ''));
}
