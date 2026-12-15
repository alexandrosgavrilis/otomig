/**
 * The soundtrack's logic (HANDOFF.md §36): the share of the region's trips the
 * network serves, the tier the music plays in for it, and the song picked.
 * Playing the music needs a browser; tests/browser.js covers that.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { AUDIO, DEMAND } from '../config.js';
import { reviveRegion } from '../model/region.js';
import { Game } from '../sim/game.js';
import { readout } from '../sim/tuning.js';
import { musicTier, pickSong } from '../ui/soundtrack.js';
import { STRINGS } from '../ui/strings.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const fixtureText = readFileSync(join(ROOT, 'fixtures', 'test-region.json'), 'utf8');

function newGame(scaleResidents = 1) {
  const region = reviveRegion(JSON.parse(fixtureText));
  region.meta.difficulty = 'creative';
  region.meta.season = 'urban';
  region.demand.residents = region.demand.residents.map((value) => value * scaleResidents);
  return new Game(region);
}

function buildLine(game, points) {
  game.startLine('bus');
  for (const [x, y] of points) game.extendDraft(...game.frame.toLonLat(x, y));
  return game.finishDraft();
}

const share = (game) => {
  game.demand.refreshIfNeeded(game.clock, game.economy.fareMultiplier);
  return game.demand.servedShare();
};

export function runMusicTests(check, near) {
  // ─── The served share ───────────────────────────────────────────────────
  {
    const game = newGame();
    check('with no line the network serves none of the region\'s trips', share(game) === 0);
    buildLine(game, [[1600, 2800], [2600, 2800], [3400, 2800]]);
    const one = share(game);
    check('a running line serves some of them', one > 0, `${one}`);
    check('…no more than the share of residents it reaches', one <= game.demand.coverageFraction(),
      `${one} against coverage ${game.demand.coverageFraction()}`);
    near('…and the same figure as the tuning panel\'s trips a day, over every resident\'s',
      one, readout(game).tripsPerDay / (game.demand.residentsTotal * DEMAND.TRIPS_PER_RESIDENT), 1e-9);
    buildLine(game, [[2600, 2800], [2600, 3600], [2600, 4400]]);
    check('a second line joined to the first serves more', share(game) > one, `${one} → ${share(game)}`);

    // Per head: twice the people everywhere, the same network, the same share.
    const crowded = newGame(2);
    buildLine(crowded, [[1600, 2800], [2600, 2800], [3400, 2800]]);
    near('the share is per head: twice the residents, same network, same share', share(crowded), one, 1e-9);
  }

  // ─── The tier ───────────────────────────────────────────────────────────
  {
    const two = AUDIO.MUSIC_INSTRUMENTS_AT;
    const three = AUDIO.MUSIC_FULL_AT;
    const down = AUDIO.MUSIC_STEP_DOWN;
    check('the thresholds rise: instruments before the full tracks', two > 0 && three > two && down > 0 && down < 1);
    check('no share, no music', musicTier(0) === 0 && musicTier(0, 3) === 0);
    check('any share at all is a bassline', musicTier(1e-6) === 1);
    check('the instruments come in at their threshold', musicTier(two) === 2 && musicTier(two * 0.99) === 1);
    check('the full tracks come in at theirs', musicTier(three) === 3 && musicTier(three * 0.99) === 2);
    check('falling just under a threshold keeps the tier', musicTier(three * (down + 0.01), 3) === 3
      && musicTier(two * (down + 0.01), 2) === 2);
    check('…falling well under drops it', musicTier(three * (down - 0.01), 3) === 2
      && musicTier(two * (down - 0.01), 2) === 1);
    check('…and rising just past a lower tier\'s step-down line does not reach it', musicTier(two * (down + 0.01), 1) === 1);
    check('a crash from the top goes straight to where the share is', musicTier(two * 0.5, 3) === 1);
  }

  // ─── Picking a song ─────────────────────────────────────────────────────
  {
    const songs = [
      { id: 1, tiers: { 1: 'a', 2: 'b', 3: 'c' } },
      { id: 2, tiers: { 1: 'd', 2: 'e', 3: 'f' } },
      { id: 3, tiers: { 2: 'g' } },
      { id: 4, tiers: { 3: 'h' } },
      { id: 5, tiers: { 1: 'i', 2: 'j', 3: 'k' } },
    ];
    const draws = (tier, recent) => new Set(Array.from({ length: 50 }, (_, i) =>
      pickSong(songs, tier, recent, () => i / 50).id));
    const sameSet = (a, b) => a.size === b.size && [...a].every((x) => b.has(x));
    check('a bassline is only picked from songs that have one', sameSet(draws(1, []), new Set([1, 2, 5])));
    check('a song kept for the top tier plays only there',
      !draws(1, []).has(4) && !draws(2, []).has(4) && draws(3, []).has(4));
    check('a whole track in the middle tier plays only there', draws(2, []).has(3) && !draws(3, []).has(3));
    check('the songs just played are not picked again', !draws(1, [1, 2]).has(1) && !draws(1, [1, 2]).has(2));
    check('…but a tier with one song still plays it', pickSong([songs[3]], 3, [4])?.id === 4);
    check('a tier with no songs picks none', pickSong([songs[2]], 1, []) === null);
  }

  // ─── The panel and the credits ──────────────────────────────────────────
  {
    for (const path of ['AUDIO.MUSIC_INSTRUMENTS_AT', 'AUDIO.MUSIC_FULL_AT', 'AUDIO.MUSIC']) {
      check(`${path} has a label on the tuning panel`, Boolean(STRINGS.tuning.labels[path]));
    }
    check('the tuning panel shows the served share', Boolean(STRINGS.tuning.readout.servedShare));

    const catalogue = JSON.parse(readFileSync(join(ROOT, 'music', 'soundtrack.json'), 'utf8')).songs;
    const LICENCES = ['BY', 'BY-SA', 'BY-NC', 'BY-ND', 'BY-NC-SA', 'BY-NC-ND'];
    check('every soundtrack song has an artist, a title and a known licence',
      catalogue.every((song) => song.artist && song.title && LICENCES.includes(song.licence)));
    check('…and its own Newgrounds id', new Set(catalogue.map((song) => song.id)).size === catalogue.length
      && catalogue.every((song) => Number.isInteger(song.id)));
  }
}
