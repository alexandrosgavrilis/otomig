/**
 * Light or dark (Alex, Dec 16 2026): the player's choice, remembered in this
 * browser, or the system's until they make one. index.html applies it before
 * the first paint, so a dark game never flashes white; this keeps it in step
 * afterwards. The look itself is in style.css, `:root[data-theme="dark"]`.
 */

const KEY = 'otomig.theme';
const SYSTEM_DARK = '(prefers-color-scheme: dark)';

/** The player's choice, or null if they never made one. */
function chosen() {
  try { return localStorage.getItem(KEY); } catch { return null; }
}

/** 'dark' or 'light', as the page is now. */
export function currentTheme() {
  return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
}

/** Switch, and remember it in this browser. */
export function toggleTheme() {
  const theme = currentTheme() === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = theme;
  try { localStorage.setItem(KEY, theme); } catch { /* not remembered */ }
  return theme;
}

// Until the player chooses, follow the system as it changes.
globalThis.matchMedia?.(SYSTEM_DARK).addEventListener('change', (event) => {
  if (!chosen()) document.documentElement.dataset.theme = event.matches ? 'dark' : 'light';
});
