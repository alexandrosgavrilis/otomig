/**
 * The main menu: the title screen the game opens on, and comes back to.
 *
 * After Alex's sketch (Oct 18 2026): a live sample network on a street grid
 * across the screen (render/menu-scene.js), the logo at the top, and in the
 * bottom-right corner — a triangle a third of the screen, edged in black —
 * PLAY, LOAD and SETTINGS. PLAY goes on to choosing a place; LOAD and
 * SETTINGS open small cards in the corner, LOAD's opening a save file. The
 * menu music plays here.
 */

import { STRINGS } from './strings.js';
import { mountMenuScene } from '../render/menu-scene.js';
import { importSaveFile } from '../model/save.js';
import { loadAudioSettings, saveAudioSettings } from './audio-settings.js';
import { playMenuMusic, setMusicMuted, musicState } from './music.js';
import { currentTheme, toggleTheme } from './theme.js';

/**
 * @param {HTMLElement} root
 * @param {{onPlay: () => void, onResume: (loaded: {game: Object, regionKey: string}) => void,
 *          signal?: AbortSignal}} options `signal` stops the animation when the menu goes
 */
export function mountMainMenu(root, { onPlay, onResume, signal }) {
  const words = STRINGS.mainMenu;
  root.innerHTML = `
    <div class="mm">
      <canvas class="mm-scene" id="mm-scene"></canvas>
      <img class="mm-logo" src="ui/logo.png" alt="${STRINGS.title}" width="1100" height="199" />
      <svg class="mm-corner" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        <polygon points="100,0 100,100 37,100" />
        <line x1="100" y1="0" x2="37" y2="100" vector-effect="non-scaling-stroke" />
      </svg>

      <div class="mm-actions" id="mm-actions">
        <button type="button" class="mm-play" id="mm-play">${words.play}</button>
        <button type="button" id="mm-load">${words.load}</button>
        <button type="button" id="mm-settings">${words.settings}</button>
      </div>

      <div class="mm-card" id="mm-load-card" hidden>
        <h2>${words.load}</h2>
        <button type="button" id="mm-open-file">${STRINGS.newGame.openFile}</button>
        <input type="file" id="mm-file" accept=".otomig,.json,.gz,application/json,application/gzip" hidden />
        <p class="mm-muted">${STRINGS.newGame.openFileHint}</p>
        <p class="mm-status" id="mm-status" hidden></p>
        <button type="button" class="mm-back" data-back>${words.back}</button>
      </div>

      <div class="mm-card" id="mm-settings-card" hidden>
        <h2>${words.settings}</h2>
        <button type="button" id="mm-audio"></button>
        <button type="button" id="mm-music"></button>
        <button type="button" id="mm-theme"></button>
        <button type="button" class="mm-back" data-back>${words.back}</button>
      </div>
    </div>
  `;
  const $ = (id) => root.querySelector(`#${id}`);

  mountMenuScene($('mm-scene'), { signal });
  playMenuMusic();
  // For the browser tests.
  window.otomigMenu = { musicState };

  /** Show the three buttons, or one of the cards in their place. */
  function show(card) {
    $('mm-actions').hidden = Boolean(card);
    $('mm-load-card').hidden = card !== 'load';
    $('mm-settings-card').hidden = card !== 'settings';
  }
  for (const back of root.querySelectorAll('[data-back]')) back.addEventListener('click', () => show(null));

  $('mm-play').addEventListener('click', () => onPlay());

  // ─── Load: a save file, from anywhere ─────────────────────────────────────
  const status = (message) => { $('mm-status').hidden = !message; $('mm-status').textContent = message || ''; };
  async function resume(loading) {
    status(STRINGS.newGame.loadingSave);
    const result = await loading;
    if (result.error) { status(STRINGS.saves[result.error] || result.error); return; }
    onResume(result);
  }

  $('mm-load').addEventListener('click', () => {
    show('load');
    status('');
  });
  $('mm-open-file').addEventListener('click', () => $('mm-file').click());
  $('mm-file').addEventListener('change', (event) => {
    const file = event.target.files?.[0];
    if (file) resume(importSaveFile(file));
  });

  // ─── Settings: the same switches as the in-game cog menu ────────────────
  function labels() {
    const { muted, musicMuted } = loadAudioSettings();
    $('mm-audio').textContent = muted ? STRINGS.menu.unmuteAudio : STRINGS.menu.muteAudio;
    $('mm-music').textContent = musicMuted ? STRINGS.menu.unmuteMusic : STRINGS.menu.muteMusic;
    $('mm-theme').textContent = currentTheme() === 'dark' ? STRINGS.menu.lightMode : STRINGS.menu.darkMode;
  }
  labels();
  $('mm-settings').addEventListener('click', () => { labels(); show('settings'); });
  $('mm-audio').addEventListener('click', () => { saveAudioSettings({ muted: !loadAudioSettings().muted }); labels(); });
  $('mm-music').addEventListener('click', () => { setMusicMuted(!loadAudioSettings().musicMuted); labels(); });
  $('mm-theme').addEventListener('click', () => { toggleTheme(); labels(); });
}
