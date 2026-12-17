/**
 * How much is going on, for the soundtrack (ui/soundtrack.js): the figures
 * the music listens to, and the tier they earn — 0 silence, 1 a bassline,
 * 2 the instruments, 3 the full tracks. No DOM, so the Node suite and the
 * tuning panel's readout use it too.
 *
 * The bassline comes with the first line that serves anyone, the
 * instruments with the share of the region's trips the network serves —
 * per head, so a small town gets there sooner than a city. The full tracks
 * take more than one number (Alex, Dec 16 2026, after one or two bus lines
 * through Lefkas reached them): a higher share, and also most residents
 * near a stop, a network that pays its way, and as many kinds of transport
 * as a place that size calls for — one in a town, more in a city.
 *
 * And lines, wherever the place: a compact town's trips nearly all cross it,
 * so one line joining its halves can serve a quarter of them — which a
 * single two-stop tram line did on Lefkas. The instruments need two lines
 * running and the full tracks three, whatever the share (Alex, Dec 16).
 */

import { AUDIO, baselineResidents } from '../config.js';

/** The ledger rows for running the network: not building it, not loans. */
const RUNNING = ['tickets', 'intercity', 'advertising', 'subsidy', 'running', 'maintenance'];

/** Kinds of transport the full tracks need, for a region of this many year-round residents. */
export function modesNeeded(residents) {
  return 1 + Number(residents >= AUDIO.MUSIC_TWO_MODES_FROM) + Number(residents >= AUDIO.MUSIC_THREE_MODES_FROM);
}

/**
 * The figures the music listens to.
 * @param {import('./game.js').Game} game
 */
export function musicMeasures(game) {
  const ledger = game.economy.lastMonth;
  return {
    /** Of the region's trips, the share the network serves (DemandModel.servedShare). */
    share: game.demand.servedShare(),
    /** Of the region's residents, the share near a served stop. */
    coverage: game.demand.coverageFraction(),
    /** Last month's running result. Before a month has closed its ledger is blank: 0. */
    result: RUNNING.reduce((sum, key) => sum + (ledger[key] ?? 0), 0),
    /** Lines running: two stops or more, and a vehicle. */
    lines: game.network.activeLines.length,
    modes: new Set(game.network.activeLines.map((line) => line.mode)).size,
    modesNeeded: modesNeeded(baselineResidents(game.region.meta)),
  };
}

/**
 * What the full tracks still wait for, as keys: 'lines', 'share',
 * 'coverage', 'result', 'modes'. Empty when nothing. Once they play, the
 * share and the coverage may fall to MUSIC_STEP_DOWN of their thresholds
 * before they stop.
 * @param {ReturnType<typeof musicMeasures>} measures
 * @param {number} [current] the tier the music is in now
 */
export function fullTracksNeed(measures, current = 0) {
  const keep = current >= 3 ? AUDIO.MUSIC_STEP_DOWN : 1;
  const need = [];
  if (measures.lines < AUDIO.MUSIC_FULL_MIN_LINES) need.push('lines');
  if (!(measures.share >= AUDIO.MUSIC_FULL_AT * keep)) need.push('share');
  if (!(measures.coverage >= AUDIO.MUSIC_FULL_COVERAGE * keep)) need.push('coverage');
  if (!(measures.result > AUDIO.MUSIC_FULL_MIN_RESULT)) need.push('result');
  if (measures.modes < measures.modesNeeded) need.push('modes');
  return need;
}

/**
 * The tier the figures earn. Leaving one takes falling below
 * MUSIC_STEP_DOWN of its threshold, so figures hovering at one do not
 * flicker; and the music follows a fall only once it has held a while
 * (AUDIO.MUSIC_STEP_DOWN_AFTER_S, ui/soundtrack.js).
 * @param {ReturnType<typeof musicMeasures>} measures
 * @param {number} [current] the tier the music is in now
 */
export function musicTier(measures, current = 0) {
  if (!(measures.share > 0)) return 0;
  if (fullTracksNeed(measures, current).length === 0) return 3;
  const at = AUDIO.MUSIC_INSTRUMENTS_AT * (current >= 2 ? AUDIO.MUSIC_STEP_DOWN : 1);
  return measures.lines >= AUDIO.MUSIC_INSTRUMENTS_MIN_LINES && measures.share >= at ? 2 : 1;
}
