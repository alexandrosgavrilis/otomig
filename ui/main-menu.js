/**
 * The main menu: the title screen the game opens on, and comes back to.
 *
 * After Alex's sketch (Oct 18 2026): a live sample network on a street grid
 * across the screen (render/menu-scene.js), the logo at the top, and in the
 * bottom-right corner — a triangle a third of the screen, edged in black —
 * PLAY, LOAD and SETTINGS. PLAY goes on to choosing a place; LOAD and
 * SETTINGS open small cards in the corner. The menu music plays here.
 */

import { STRINGS } from './strings.js';
import { mountMenuScene } from '../render/menu-scene.js';
import { listSaveSlots, loadGame, importSaveFile, deleteSaveSlot } from '../model/save.js';
import { formatDate } from '../sim/clock.js';
import { formatMoney } from '../sim/economy.js';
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
        <ul class="mm-saves" id="mm-continue"></ul>
        <p class="mm-muted" id="mm-no-saves" hidden>${words.noSaves}</p>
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

  // ─── Load: saves in this browser, or a save file from anywhere ──────────
  const status = (message) => { $('mm-status').hidden = !message; $('mm-status').textContent = message || ''; };
  async function resume(loading) {
    status(STRINGS.newGame.loadingSave);
    const result = await loading;
    if (result.error) { status(STRINGS.saves[result.error] || result.error); return; }
    onResume(result);
  }
  /** A bin: the first click arms it, the second throws the save away. */
  const BIN = `<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path fill="currentColor"
    d="M6 1h4l.5 1H14v2H2V2h3.5zM3 5h10l-.8 10H3.8zm3 2v6h1V7zm3 0v6h1V7z"/></svg>`;

  function listSaves() {
    listSaveSlots().then((saves) => {
      const list = $('mm-continue');
      list.innerHTML = '';
      $('mm-no-saves').hidden = saves.length > 0;
      for (const save of saves.slice(0, 8)) {
        const item = document.createElement('li');
        const date = save.date
          ? formatDate({ dayOfMonth: save.date.day, month: save.date.month, year: save.date.year }) : '';
        item.innerHTML = '<b></b><span></span>';
        item.querySelector('b').textContent = save.regionName || STRINGS.newGame.unnamed;
        item.querySelector('span').textContent = [
          date,
          Number.isFinite(save.balance) ? formatMoney(save.balance) : '',
          save.auto ? STRINGS.newGame.autosave : '',
        ].filter(Boolean).join(' · ');
        item.addEventListener('click', () => resume(loadGame(save.slot)));

        const bin = document.createElement('button');
        bin.type = 'button';
        bin.className = 'mm-bin';
        bin.innerHTML = BIN;
        bin.title = bin.ariaLabel = words.deleteSave;
        bin.addEventListener('click', (event) => {
          event.stopPropagation(); // Not a click on the save, which loads it.
          if (!bin.classList.contains('armed')) {
            bin.classList.add('armed');
            bin.title = bin.ariaLabel = words.confirmDelete;
            return;
          }
          deleteSaveSlot(save.slot).then(listSaves)
            .catch((error) => console.warn('deleting a save failed:', error));
        });
        item.appendChild(bin);
        list.appendChild(item);
      }
    }).catch((error) => console.warn('listing saves failed:', error));
  }

  $('mm-load').addEventListener('click', () => {
    show('load');
    status('');
    listSaves();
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
