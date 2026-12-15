/**
 * The player's sound switches — sound effects and music, each on or off —
 * remembered in this browser. Shared by the in-game cog menu, the main
 * menu's Settings, the sound effects and the music.
 */

const KEY = 'otomig.audio';

/** The switches as last set. Storage can be missing or throw; then both are on. */
export function loadAudioSettings() {
  try {
    return { muted: false, musicMuted: false, ...JSON.parse(localStorage.getItem(KEY) || '{}') };
  } catch {
    return { muted: false, musicMuted: false };
  }
}

/** Remember the switches, merging `changes` into what is saved. */
export function saveAudioSettings(changes) {
  const settings = { ...loadAudioSettings(), ...changes };
  try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* not remembered */ }
  return settings;
}
