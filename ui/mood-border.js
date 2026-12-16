/**
 * A soft frame round the map in the colour of how the network is doing
 * (Alex, Dec 16 2026): green while what it earns covers what running it
 * costs this month, gold near break-even, red when it loses. It is the same
 * money the music listens to — a red frame now is the full tracks gone next
 * month (sim/music.js). It never takes a click and fades slowly between
 * colours; the look is in style.css.
 */

import { RENDER } from '../config.js';
import { costRecovery } from '../sim/economy.js';

/**
 * 'good', 'fair', 'poor', or 'none' with nothing running.
 * @param {number|null} recovery what the network earns over what running it costs
 */
export function moodOf(recovery) {
  if (recovery === null) return 'none';
  if (recovery >= 1) return 'good';
  return recovery >= RENDER.MOOD_FAIR_FROM ? 'fair' : 'poor';
}

/**
 * @param {HTMLElement} root the game screen
 * @param {import('../sim/game.js').Game} game
 */
export function mountMoodBorder(root, game) {
  const frame = document.createElement('div');
  frame.className = 'mood-border';
  frame.dataset.mood = 'none';
  root.appendChild(frame);

  function update() {
    const { economy } = game;
    // This month so far — or, on a month's first day before anything is
    // booked, the month just closed.
    const mood = moodOf(costRecovery(economy.month) ?? costRecovery(economy.lastMonth));
    if (frame.dataset.mood !== mood) frame.dataset.mood = mood;
  }

  update();
  return { update };
}
