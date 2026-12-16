/**
 * The soundtrack's logic (HANDOFF.md §36–37): the share of the region's trips
 * the network serves, the tier the music plays in (sim/music.js), and the song
 * picked.
 * Playing the music needs a browser; tests/browser.js covers that.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { AUDIO, DEMAND } from '../config.js';
import { reviveRegion } from '../model/region.js';
import { Game } from '../sim/game.js';
import { readout } from '../sim/tuning.js';
import { musicMeasures, musicTier, fullTracksNeed, modesNeeded } from '../sim/music.js';
import { pickSong, transition } from '../ui/soundtrack.js';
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
    // A network that meets every condition for the full tracks but the share.
    const at = (share, changes = {}) => ({
      share, coverage: 1, result: 1000, lines: 10, modes: 1, modesNeeded: 1, ...changes,
    });
    check('the thresholds rise: instruments before the full tracks', two > 0 && three > two && down > 0 && down < 1);
    check('no share, no music', musicTier(at(0)) === 0 && musicTier(at(0), 3) === 0);
    check('any share at all is a bassline', musicTier(at(1e-6)) === 1);
    check('the instruments come in at their threshold', musicTier(at(two)) === 2 && musicTier(at(two * 0.99)) === 1);
    check('the full tracks come in at theirs', musicTier(at(three)) === 3 && musicTier(at(three * 0.99)) === 2);
    check('falling just under a threshold keeps the tier', musicTier(at(three * (down + 0.01)), 3) === 3
      && musicTier(at(two * (down + 0.01)), 2) === 2);
    check('…falling well under drops it', musicTier(at(three * (down - 0.01)), 3) === 2
      && musicTier(at(two * (down - 0.01)), 2) === 1);
    check('…and rising just past a lower tier\'s step-down line does not reach it',
      musicTier(at(two * (down + 0.01)), 1) === 1);
    check('a crash from the top goes straight to where the share is', musicTier(at(two * 0.5), 3) === 1);

    // The full tracks take more than the share (Alex, Dec 16 2026).
    const coverage = AUDIO.MUSIC_FULL_COVERAGE;
    check('the full tracks need most residents near a stop',
      musicTier(at(1, { coverage: coverage * 0.99 })) === 2
      && fullTracksNeed(at(1, { coverage: coverage * 0.99 })).join() === 'coverage');
    check('…kept while the coverage stays above its step-down line',
      musicTier(at(1, { coverage: coverage * (down + 0.01) }), 3) === 3);
    check('…a month in the green', musicTier(at(1, { result: AUDIO.MUSIC_FULL_MIN_RESULT })) === 2
      && fullTracksNeed(at(1, { result: -5 })).join() === 'result');
    check('…and enough kinds of transport', musicTier(at(1, { modes: 1, modesNeeded: 2 })) === 2
      && fullTracksNeed(at(1, { modes: 2, modesNeeded: 3 })).join() === 'modes');
    check('…and say all they still need', fullTracksNeed(at(0, { lines: 0, coverage: 0, result: 0, modes: 0 })).join()
      === 'lines,share,coverage,result,modes');

    // Lines, wherever the place (Alex, Dec 16 2026): one two-stop tram line on Lefkas
    // reached the instruments.
    check('one line never earns the instruments, however much it serves',
      musicTier(at(1, { lines: 1 })) === 1 && musicTier(at(1, { lines: 1 }), 2) === 1);
    check('…two can', musicTier(at(two, { lines: AUDIO.MUSIC_INSTRUMENTS_MIN_LINES })) === 2);
    check('the full tracks need three', musicTier(at(1, { lines: AUDIO.MUSIC_FULL_MIN_LINES - 1 })) === 2
      && fullTracksNeed(at(1, { lines: AUDIO.MUSIC_FULL_MIN_LINES - 1 })).join() === 'lines'
      && musicTier(at(1, { lines: AUDIO.MUSIC_FULL_MIN_LINES })) === 3);
    check('a town needs one kind of transport, a city more',
      modesNeeded(AUDIO.MUSIC_TWO_MODES_FROM - 1) === 1 && modesNeeded(AUDIO.MUSIC_TWO_MODES_FROM) === 2
      && modesNeeded(AUDIO.MUSIC_THREE_MODES_FROM) === 3);

    // Read off a real game.
    const game = newGame();
    buildLine(game, [[1600, 2800], [2600, 2800], [3400, 2800]]);
    game.demand.refreshIfNeeded(game.clock, game.economy.fareMultiplier);
    const fresh = musicMeasures(game);
    check('a new game has no month in the green yet, so no full tracks', fresh.result === 0
      && fullTracksNeed(fresh).includes('result'), JSON.stringify(fresh));
    check('one bus line is one kind of transport, and one line running', fresh.modes === 1 && fresh.lines === 1,
      JSON.stringify(fresh));
    game.economy.lastMonth = { ...game.economy.lastMonth, tickets: 5000, running: -3000, construction: -1e6, loans: -1e5 };
    near('the running result leaves out building and loans', musicMeasures(game).result, 2000, 1e-9);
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
    // Tier 1 holds songs 1, 2 and 5: one held back; tier 3 holds 1, 2, 4 and 5: two.
    check('the most recently heard half of a tier is held back',
      !draws(1, [5, 1, 2]).has(2) && draws(1, [5, 1, 2]).size === 2
      && sameSet(draws(3, [1, 2, 4]), new Set([1, 5])));
    check('…counting only that tier\'s songs', sameSet(draws(1, [3, 3, 3]), new Set([1, 2, 5])));
    check('…but a tier with one song still plays it', pickSong([songs[3]], 3, [4])?.id === 4);
    check('a tier with no songs picks none', pickSong([songs[2]], 1, []) === null);
  }

  // ─── Where the playing song goes (Alex, Dec 17 2026) ──────────────────────
  {
    const stems = { tiers: { 1: 'a', 2: 'b', 3: 'c' } };
    const whole = { tiers: { 3: 'w' } };
    const middle = { tiers: { 2: 'm' } };
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    check('a song already in the tier wanted stays', same(transition(stems, 2, 2), { stay: true }));
    check('rising, a song blends into the fullest version the tier allows',
      same(transition(stems, 1, 3), { blend: 3 }) && same(transition(stems, 1, 2), { blend: 2 }));
    check('falling, a song with stems steps down into the leaner version',
      same(transition(stems, 3, 2), { blend: 2 }) && same(transition(stems, 3, 1), { blend: 1 }));
    check('a song with no version for the tier wanted fades into another song of it, falling or rising',
      same(transition(whole, 3, 2), { crossfade: true }) && same(transition(whole, 3, 1), { crossfade: true })
      && same(transition(middle, 2, 3), { crossfade: true }));
    check('…and with nothing running, every song fades to silence',
      same(transition(stems, 1, 0), { fadeOut: true }) && same(transition(whole, 3, 0), { fadeOut: true }));
    check('…but only after the lower tier has held a while', AUDIO.MUSIC_STEP_DOWN_AFTER_S > 0
      && AUDIO.MUSIC_STEP_DOWN_AFTER_S <= 30);

    const game = newGame();
    buildLine(game, [[1600, 2800], [2600, 2800], [3400, 2800]]);
    game.demand.refreshIfNeeded(game.clock, game.economy.fareMultiplier);
    const before = musicTier(musicMeasures(game));
    for (const line of [...game.network.lines.values()]) game.bulldoze(line);
    game.demand.refreshIfNeeded(game.clock, game.economy.fareMultiplier);
    check('bulldozing every line calls for silence at once, whatever was playing',
      before > 0 && musicTier(musicMeasures(game), 3) === 0);
  }

  // ─── The panel and the credits ──────────────────────────────────────────
  {
    for (const path of ['AUDIO.MUSIC_INSTRUMENTS_AT', 'AUDIO.MUSIC_FULL_AT', 'AUDIO.MUSIC',
      'AUDIO.MUSIC_INSTRUMENTS_MIN_LINES', 'AUDIO.MUSIC_FULL_MIN_LINES', 'AUDIO.MUSIC_STEP_DOWN_AFTER_S']) {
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
