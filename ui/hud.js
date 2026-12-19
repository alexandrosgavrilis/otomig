/**
 * The top bar: balance, date, speed, the difficulty, and the two headline
 * numbers.
 *
 * The spec's headline numbers are passengers transported (cumulative, in
 * whatever unit it has reached — k, M, B) and passengers on the network right now. The first is scaled to a
 * daily total; the second never is. Keeping them side by side makes the
 * difference between "how much work has this network done" and "how busy is it
 * this second" legible without any explanation.
 */

import { CLOCK, DIFFICULTY } from '../config.js';
import { Clock } from '../sim/clock.js';
import { formatMoney, formatCount } from '../sim/economy.js';
import { formatDate } from '../sim/clock.js';
import { STRINGS } from './strings.js';

/** A stock ticker's arrows: up for a gain, down for a loss. */
const ARROWS = {
  up: '<svg class="trend-arrow" viewBox="0 0 10 10" width="9" height="9" aria-hidden="true"><path d="M5 1L9.5 9H.5z" fill="currentColor"/></svg>',
  down: '<svg class="trend-arrow" viewBox="0 0 10 10" width="9" height="9" aria-hidden="true"><path d="M.5 1h9L5 9z" fill="currentColor"/></svg>',
};

/**
 * Money as a stock ticker shows it: a green ▲ for a gain, a red ▼ for a
 * loss, a dash for nothing yet (Alex, Dec 16 2026 — so a player sees at a
 * glance how the network is doing, and why the music is where it is).
 * Rewritten only when what it shows changes, since it runs every frame.
 */
export function renderTrend(element, amount) {
  const trend = amount > 0 ? 'up' : amount < 0 ? 'down' : 'flat';
  const text = trend === 'flat' || !Number.isFinite(amount) ? '—' : formatMoney(amount);
  if (element.dataset.shown === `${trend}${text}`) return;
  element.dataset.shown = `${trend}${text}`;
  element.dataset.trend = trend;
  // Plain text after the arrow: the top bar styles a stat's spans as its caption.
  element.innerHTML = ARROWS[trend] ?? '';
  element.append(text);
}

/**
 * The balance's colour, outside Creative: red while it is below the money
 * the game began with; otherwise green when last month beat the month
 * before, red when it fell short, and plain until two months have closed.
 * @param {object} stats `Game.stats`
 * @returns {'up'|'down'|'flat'}
 */
export function balanceTrend(stats) {
  if (!Number.isFinite(stats.balance)) return 'flat';
  if (stats.balance < stats.startingCapital) return 'down';
  if (stats.previousMonthNet === null || stats.lastMonthNet === stats.previousMonthNet) return 'flat';
  return stats.lastMonthNet > stats.previousMonthNet ? 'up' : 'down';
}

/**
 * @param {HTMLElement} root
 * @param {import('../sim/game.js').Game} game
 * @param {{ticker?: HTMLElement}} [options] `ticker`: beside Finances, this month's net so far
 */
export function mountHud(root, game, { ticker } = {}) {
  root.innerHTML = `
    <div class="topbar">
      <div class="stat" id="hud-balance-wrap" title="${STRINGS.hud.balanceTrend}">
        <b id="hud-balance">—</b><span>${STRINGS.hud.balance}</span>
      </div>
      <div class="stat" title="${STRINGS.hud.dayProgress(CLOCK.REAL_SECONDS_PER_DAY)}">
        <b id="hud-date">—</b><span id="hud-season">—</span>
        <div class="day-bar"><i id="hud-day"></i></div>
      </div>
      <div class="speeds" id="hud-speeds">
        ${CLOCK.SPEEDS.map((speed, index) => `
          <button type="button" data-speed="${index}" class="${index === 0 ? 'on' : ''}"
            title="${speed === 0 ? STRINGS.hud.paused : `${speed}×`}">
            ${speed === 0 ? '❙❙' : `${speed}×`}
          </button>`).join('')}
      </div>
      <div class="spacer"></div>
      <div class="stat difficulty" id="hud-difficulty-wrap">
        <b id="hud-difficulty">—</b><span>${STRINGS.hud.difficulty}</span>
      </div>
      <div class="spacer"></div>
      <div class="stat" title="${STRINGS.clocks.perDay}">
        <b id="hud-transported">0</b><span>${STRINGS.hud.transported}</span>
      </div>
      <div class="stat" title="${STRINGS.clocks.live}">
        <b id="hud-onnetwork">0</b><span>${STRINGS.hud.onNetwork}</span>
      </div>
      <div class="stat" id="hud-lastmonth-wrap">
        <b class="trend" id="hud-lastmonth">—</b><span>${STRINGS.hud.lastMonth}</span>
      </div>
    </div>
  `;

  const $ = (id) => root.querySelector(`#${id}`);
  const speeds = $('hud-speeds');

  speeds.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-speed]');
    if (!button) return;
    game.clock.setSpeedIndex(Number(button.dataset.speed));
    syncSpeedButtons();
    if (game.clock.paused) game.emit('pausedByPlayer');
  });

  const speedButtons = [...speeds.querySelectorAll('button')];
  function syncSpeedButtons() {
    for (const button of speedButtons) {
      const on = Number(button.dataset.speed) === game.clock.speedIndex;
      if (button.classList.contains('on') !== on) button.classList.toggle('on', on);
    }
  }

  // Looked up once. Every write below happens only when the text changes:
  // the HUD updates every frame, and a write of the same text is still a
  // change to the page the browser has to lay out again.
  const el = Object.fromEntries(['hud-balance', 'hud-balance-wrap', 'hud-date', 'hud-day', 'hud-season',
    'hud-difficulty', 'hud-difficulty-wrap', 'hud-transported', 'hud-onnetwork', 'hud-lastmonth']
    .map((id) => [id, $(id)]));
  const balanceCaption = el['hud-balance-wrap'].querySelector('span');
  const set = (element, text) => { if (element.textContent !== text) element.textContent = text; };

  function update() {
    const stats = game.stats;

    set(el['hud-balance'], formatMoney(stats.balance));
    const trend = balanceTrend(stats);
    if (el['hud-balance-wrap'].dataset.trend !== trend) el['hud-balance-wrap'].dataset.trend = trend;
    // Hard's game-over countdown beside it while negative.
    const negative = Number.isFinite(stats.balance) && stats.balance < 0;
    const limit = game.economy.rules.gameOverMonths;
    set(balanceCaption, negative && limit
      ? `${STRINGS.hud.balance} · ${limit - stats.negativeMonths} ${STRINGS.hud.monthsLeft}`
      : STRINGS.hud.balance);

    set(el['hud-date'], formatDate(game.clock));
    // How far through today, so a paused or slow game still shows time moving.
    const day = `${((game.clock.days % 1) * 100).toFixed(1)}%`;
    if (el['hud-day'].style.width !== day) el['hud-day'].style.width = day;
    set(el['hud-season'], STRINGS.seasons[game.region.meta.season] || '');
    const difficulty = DIFFICULTY[game.difficulty]?.label ?? game.difficulty;
    if (el['hud-difficulty'].textContent !== difficulty) {
      el['hud-difficulty'].textContent = difficulty;
      el['hud-difficulty-wrap'].title = STRINGS.difficultyHints[game.difficulty] || '';
    }

    set(el['hud-transported'], formatCount(stats.transported));
    set(el['hud-onnetwork'], stats.onNetwork.toLocaleString());

    renderTrend(el['hud-lastmonth'], stats.lastMonthNet);
    if (ticker) renderTrend(ticker, stats.monthNet);

    syncSpeedButtons();
  }

  update();
  return { update, syncSpeedButtons };
}

/**
 * The legend, bottom left: what one dot is worth in this game, and which of
 * the two clocks the numbers on screen run on. The dot size is fixed for the
 * whole game, so the first line never changes; the Flows line shows only
 * while that layer is on.
 */
export function mountLegend(root, game) {
  const people = game.passengersPerDot;
  const sampleMinutes = Math.round(Clock.simSecondsPerDay / 60);
  root.innerHTML = `
    <div class="legend">
      <div class="legend-row"><span class="legend-dot"></span>
        <b>= ${people} ${people === 1 ? STRINGS.legend.person : STRINGS.legend.people}</b></div>
      <div class="legend-row legend-flows" hidden><span class="legend-arc"></span>
        <span>${STRINGS.legend.flows}</span></div>
      <div class="legend-clocks">${STRINGS.legend.clocks(sampleMinutes, CLOCK.SERVICE_HOURS_PER_DAY)}</div>
    </div>
  `;
  const flows = root.querySelector('.legend-flows');
  function update() {
    if (flows.hidden === game.showFlows) flows.hidden = !game.showFlows;
  }
  update();
  return { update };
}
