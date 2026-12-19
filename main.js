/**
 * Entry point: the main menu, choosing a place, then the game screen and its loop.
 *
 * The loop is a plain requestAnimationFrame driving Game.advance with real
 * elapsed time. The Game does its own fixed-step subdivision, so a dropped
 * frame slows nothing down and a fast monitor speeds nothing up.
 */

import { ATTRIBUTION, PLAYABLE_MODES } from './config.js';
import { reviveRegion } from './model/region.js';
import { regionKey as makeRegionKey } from './data/cache.js';
import { createMap, setLayerVisible, setHeatMapData } from './render/basemap.js';
import {
  Overlay, regionBoundaryPainter, linesPainter, interchangesPainter,
  stopsPainter, vehiclesPainter, draftPainter, tracksPainter, trackDraftPainter,
  levelCrossingsPainter, flowsPainter,
} from './render/overlay.js';
import { mountProfile } from './render/profile.js';
import { Game } from './sim/game.js';
import { exportSaveFile, importSaveFile } from './model/save.js';
import { mountNewGame } from './ui/new-game.js';
import { mountHud, mountLegend } from './ui/hud.js';
import { mountToolbar, wireMapInteraction } from './ui/toolbar.js';
import { mountPanels } from './ui/panels.js';
import { mountTuning } from './ui/tuning.js';
import { mountSound } from './ui/sound.js';
import { mountSoundtrack } from './ui/soundtrack.js';
import { mountMoodBorder } from './ui/mood-border.js';
import { currentTheme, toggleTheme } from './ui/theme.js';
import { playMenuMusic, stopMenuMusic, setMusicMuted } from './ui/music.js';
import { loadAudioSettings } from './ui/audio-settings.js';
import { mountMainMenu } from './ui/main-menu.js';
import { applyOverrides, loadSaved } from './sim/tuning.js';
import { STRINGS } from './ui/strings.js';

const app = document.getElementById('app');
/** Shuts the running game screen down, before another replaces it. */
let stopCurrent = null;
showMainMenu();

/** The main menu: PLAY goes on to choosing a place; LOAD opens a save file. */
function showMainMenu() {
  stopCurrent?.();
  const leave = new AbortController();
  stopCurrent = () => leave.abort();
  mountMainMenu(app, {
    onPlay: showSetup,
    onResume: ({ game }) => startGame(game.region, game),
    signal: leave.signal,
  });
}

/** Choosing a place to play — the screen before a new game — with the menu music still on. */
function showSetup() {
  stopCurrent?.();
  stopCurrent = null;
  playMenuMusic();
  mountNewGame(app, (region) => startGame(region), { onBack: showMainMenu });
}

/**
 * Show the game screen: a new game on a region, or a loaded one.
 *
 * Until Oct 17 2026 Load and Import file passed only the loaded game's REGION
 * here, and a fresh game was made on it — so loading always showed an empty
 * network and the starting money, and nothing ever seemed to have been saved.
 *
 * @param {import('./model/region.js').Region} region
 * @param {Game} [loaded] a game rebuilt from a save
 */
function startGame(region, loaded = null) {
  // A load replaces the screen. Without stopping the old one, its frame loop
  // and keyboard handlers all kept running: Space paused twice (doing nothing).
  stopCurrent?.();
  stopMenuMusic();
  const shutdown = new AbortController();
  reviveRegion(region);
  // Play-testing overrides from the tuning panel, kept from the last session.
  // Applied before the game exists, so its first demand table uses them.
  applyOverrides(null, loadSaved());
  const game = loaded ?? new Game(region);
  const regionKey = makeRegionKey(region.meta.center[0], region.meta.center[1], region.meta.sizeKm);

  app.innerHTML = `
    <div class="game">
      <div id="map"></div>
      <canvas id="overlay"></canvas>
      <div id="hud"></div>
      <div id="toolbar"></div>
      <div id="panels"></div>
      <div id="profile"></div>
      <div id="tuning"></div>
      <div id="legend"></div>
      <div class="pause-screen" id="pause" hidden><span>${STRINGS.menu.paused}</span></div>
      <div class="saves" id="saves">
        <span class="trend ticker" id="s-ticker" title="${STRINGS.hud.thisMonth}">—</span>
        <button type="button" id="s-finances">${STRINGS.toolbar.finances}</button>
        <button type="button" id="s-menu" class="cog" title="${STRINGS.menu.title}"
          aria-label="${STRINGS.menu.title}" aria-haspopup="true" aria-expanded="false">${COG_ICON}</button>
        <div class="game-menu" id="game-menu" role="menu" hidden>
          <button type="button" id="s-continue" hidden>${STRINGS.menu.continue}</button>
          <hr id="s-continue-rule" hidden />
          <button type="button" id="s-save">${STRINGS.saves.save}</button>
          <button type="button" id="s-load">${STRINGS.saves.load}</button>
          <hr />
          <button type="button" id="s-audio"></button>
          <button type="button" id="s-music"></button>
          <button type="button" id="s-theme"></button>
          <hr />
          <button type="button" id="s-main-menu" class="danger">${STRINGS.menu.mainMenu}</button>
        </div>
        <input type="file" id="s-file" accept=".otomig,.json,.gz,application/json,application/gzip" hidden />
      </div>
      <div class="attribution">${ATTRIBUTION.osm} · ${ATTRIBUTION.terrain}${
        region.meta.buildingSources?.overture > 0 ? ` · ${ATTRIBUTION.overture}` : ''}</div>
    </div>
  `;

  const map = createMap(document.getElementById('map'), region, game.frame);
  const hud = mountHud(document.getElementById('hud'), game, { ticker: document.getElementById('s-ticker') });
  const mood = mountMoodBorder(app.querySelector('.game'), game);
  const sound = mountSound(game, { signal: shutdown.signal });
  const soundtrack = mountSoundtrack(game, { signal: shutdown.signal });
  const legend = mountLegend(document.getElementById('legend'), game);
  const panels = mountPanels(document.getElementById('panels'), game, {
    onChange: () => hud.update(),
    // A stop named in a panel, clicked: glide to it, at street level at least,
    // in the middle of what the panel leaves of the map — so the camera's
    // centre goes half a panel to the stop's right. The map never rotates, so
    // that is a shift in longitude, halving with each zoom level. Worked out
    // here: MapLibre ignored easeTo's `offset`, and its `padding` would stay
    // on the map. Right by the region's edge its bounds stop the camera short.
    onFocus: (stop, panelWidth) => {
      const zoom = Math.max(map.getZoom(), 15);
      const at = map.project([stop.lon, stop.lat]);
      const shift = (map.unproject([at.x + panelWidth / 2, at.y]).lng - stop.lon) * 2 ** (map.getZoom() - zoom);
      map.easeTo({ center: [stop.lon + shift, stop.lat], zoom, duration: 700 });
    },
  });

  const tuning = mountTuning(document.getElementById('tuning'),
    document.getElementById('saves'), game);

  const profile = mountProfile(document.getElementById('profile'), game);
  game.onTick(() => profile.update());

  const toolbar = mountToolbar(document.getElementById('toolbar'), game, {
    onChange: () => { game.selection = null; panels.render(); },
    onToggleLayer: (layers, visible) => {
      for (const layer of layers) setLayerVisible(map, layer, visible);
      if (layers.includes('heat') && visible) {
        setHeatMapData(map, region, game.demand.unserved);
      }
    },
  });

  // The drawing bar only ever reports a refusal.
  toolbar.onFeedback = (message) => showFeedback(message, undefined, { refused: true });
  wireMapInteraction(map, game, toolbar, {
    onFeedback: (message, point, options) => showFeedback(message, point, options),
    onSelect: () => panels.render(),
  });

  let overlay = null;
  map.on('load', () => {
    overlay = new Overlay(document.getElementById('overlay'), map);
    overlay.painters.push(
      regionBoundaryPainter(region.meta.bbox),
      flowsPainter(game),
      tracksPainter(game),
      linesPainter(game),
      levelCrossingsPainter(game),
      interchangesPainter(game),
      stopsPainter(game),
      draftPainter(game),
      trackDraftPainter(game),
      vehiclesPainter(game),
    );
    overlay.draw();

    // The overlay redraws on MapLibre's render event, which does not fire
    // while the map is still. Draw each frame too, so vehicles move even
    // when the player is not panning.
    game.onTick(() => overlay.drawForTick(game));

    window.otomig = { game, region, map, overlay, sound, soundtrack, frame: game.frame };
  });

  const unsaved = trackUnsaved(game, shutdown.signal);
  wireSaveButtons(game, regionKey, panels, unsaved);
  const menu = wireGameMenu(game, sound, unsaved, shutdown.signal);
  const pause = wirePauseScreen(game, hud, menu, soundtrack, shutdown.signal);
  wireKeyboard(game, toolbar, panels, hud, tuning, pause, (message) => showFeedback(message), shutdown.signal);

  // Keep the heat map honest as coverage changes.
  let lastHeatVersion = -1;
  game.onTick(() => {
    if (game.network.version === lastHeatVersion) return;
    lastHeatVersion = game.network.version;
    if (map.getLayer('heat')) setHeatMapData(map, region, game.demand.unserved);
  });

  // The panel follows the game every tick: a selection re-renders, the
  // finances rewrite their figures, and a selection that went away — however
  // it went: bulldozed from the map, Esc, or deleted from its own panel —
  // hides the panel. Without that a bulldozed stop stayed on screen in a
  // panel of its own.
  game.onTick(() => {
    hud.update();
    mood.update();
    legend.update();
    toolbar.update();
    panels.update();
    tuning.update();
    if (game.economy.gameOver) showGameOver(game);
  });

  // ─── The loop ─────────────────────────────────────────────────────────────
  let previous = performance.now();
  function frame(now) {
    if (shutdown.signal.aborted) return;
    const realSeconds = Math.min(0.25, (now - previous) / 1000);
    previous = now;
    game.advance(realSeconds);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  stopCurrent = () => {
    shutdown.abort();
    // The debugging handle pointed at this game; it must not outlive it.
    if (window.otomig?.game === game) window.otomig = null;
    game.listeners.clear();
    // Its window listeners, which would outlive the screen otherwise.
    overlay?.destroy();
    map.remove();
  };
}

/**
 * 1–4 pick modes, Space pauses, Esc cancels, Delete removes the selection,
 * Enter finishes. While track is being drawn, Backspace takes back the last
 * waypoint instead — the only way to reroute around something blocking it
 * without starting again. ` opens the play-testing panel. On the pause
 * screen only Space and Esc (carry on) and ` do anything.
 */
function wireKeyboard(game, toolbar, panels, hud, tuning, pause, feedback, signal) {
  window.addEventListener('keydown', (event) => {
    if (event.target instanceof HTMLInputElement) return;
    if (event.target instanceof HTMLTextAreaElement) return;

    if (pause.shown) {
      if (event.code === 'Space' || event.key === 'Escape') {
        event.preventDefault();
        pause.resume();
      } else if (event.code === 'Backquote') {
        tuning.toggle();
      }
      return;
    }

    if (event.code === 'Backquote') {
      tuning.toggle();
    } else if (/^[1-9]$/.test(event.key) && Number(event.key) <= PLAYABLE_MODES.length) {
      toolbar.setMode(PLAYABLE_MODES[Number(event.key) - 1]);
    } else if (event.code === 'Space') {
      event.preventDefault();
      game.clock.togglePause();
      hud.syncSpeedButtons();
      if (game.clock.paused) game.emit('pausedByPlayer');
    } else if (event.key === 'Escape') {
      toolbar.cancelDraft();
      game.selection = null;
      panels.render();
    } else if (event.key === 'Delete' || event.key === 'Backspace') {
      // While drawing, Backspace takes back the last step — a waypoint, or a
      // stop. Otherwise it removes the selection, like Delete.
      if (game.trackDraft) { game.removeTrackPoint(); return; }
      if (game.draft && event.key === 'Backspace') {
        const result = game.undoDraftStop();
        if (result.error) feedback(STRINGS.errors[result.error] || result.error);
        hud.update();
        return;
      }
      if (game.selection) {
        const result = game.bulldoze(game.selection);
        if (result?.error) feedback(STRINGS.errors[result.error] || result.error);
        panels.render(); hud.update();
      }
    } else if (event.key === 'Enter') {
      if (game.trackDraft) {
        const result = game.finishTrack();
        if (result.error) feedback(STRINGS.errors[result.error] || result.error);
        hud.update();
      } else if (game.draft) game.finishDraft();
    }
  }, { signal });
}

/** A cog: a toothed ring round a hole, drawn so it is crisp at any size. */
const COG_ICON = `<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
  <circle cx="12" cy="12" r="7.6" fill="none" stroke="currentColor" stroke-width="3.6" stroke-dasharray="2.98 2.99"/>
  <circle cx="12" cy="12" r="5.4" fill="none" stroke="currentColor" stroke-width="2.4"/></svg>`;

/**
 * The cog's menu: saving and loading, the sound switches, and back to the
 * start screen (Alex, Oct 18 2026). It closes on a choice, a click anywhere
 * else, or Esc — except a first click on a way out of an unsaved game, which
 * keeps it open to ask (see `trackUnsaved`).
 */
function wireGameMenu(game, sound, unsaved, signal) {
  const $ = (id) => document.getElementById(id);
  const cog = $('s-menu');
  const menu = $('game-menu');
  const setOpen = (open) => {
    // Closing puts back a way out that was asking about unsaved changes.
    if (!open) unsaved.disarm();
    menu.hidden = !open;
    cog.setAttribute('aria-expanded', String(open));
    cog.classList.toggle('on', open);
  };
  const labels = () => {
    $('s-audio').textContent = sound.muted ? STRINGS.menu.unmuteAudio : STRINGS.menu.muteAudio;
    $('s-music').textContent = loadAudioSettings().musicMuted ? STRINGS.menu.unmuteMusic : STRINGS.menu.muteMusic;
    $('s-theme').textContent = currentTheme() === 'dark' ? STRINGS.menu.lightMode : STRINGS.menu.darkMode;
  };
  labels();

  cog.addEventListener('click', () => setOpen(menu.hidden));
  // Any choice closes it, the switches relabelling first — except on the
  // pause screen, which the menu belongs to while it is up.
  let pauseMode = false;
  menu.addEventListener('click', (event) => {
    const button = event.target.closest('button');
    if (button && !pauseMode && !button.classList.contains('armed')) setOpen(false);
  });
  window.addEventListener('pointerdown', (event) => {
    if (!menu.hidden && !event.target.closest('#game-menu, #s-menu')) setOpen(false);
  }, { signal });
  window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !menu.hidden) setOpen(false);
  }, { signal, capture: true });

  $('s-audio').addEventListener('click', () => { sound.setMuted(!sound.muted); labels(); });
  $('s-music').addEventListener('click', () => { setMusicMuted(!loadAudioSettings().musicMuted); labels(); });
  $('s-theme').addEventListener('click', () => { toggleTheme(); labels(); });
  $('s-main-menu').addEventListener('click', (event) => {
    if (unsaved.confirm(event.currentTarget, STRINGS.saves.leaveUnsaved)) showMainMenu();
  });

  return {
    /** The pause screen: the menu open with Continue at its top, or back as it was. */
    setPauseMode(on) {
      pauseMode = on;
      $('s-continue').hidden = !on;
      $('s-continue-rule').hidden = !on;
      setOpen(on);
    },
  };
}

/**
 * The pause screen (Alex, Dec 16 2026): the player pausing — Space or the ❙❙
 * button — dims the game under PAUSED and opens the cog's menu over it,
 * where it always is. The map waits; a click on the dim, Space, Esc or the
 * menu's Continue carries on. The music fades out with it and back in after.
 *
 * Only the player's pause shows it. A game starts paused, and a loaded one
 * comes back paused, so the player can look around and draw the first
 * lines (Alex's choice); a pause made from code shows nothing either.
 */
function wirePauseScreen(game, hud, menu, soundtrack, signal) {
  const screen = document.getElementById('pause');
  let shown = false;

  function set(on) {
    if (on === shown) return;
    shown = on;
    screen.hidden = !on;
    screen.closest('.game').classList.toggle('paused', on);
    menu.setPauseMode(on);
    soundtrack.setPaused(on);
  }

  function resume() {
    if (game.clock.paused) game.clock.togglePause();
    hud.syncSpeedButtons();
    set(false);
  }

  game.on('pausedByPlayer', () => { if (!game.economy.gameOver) set(true); });
  // However the clock starts again, the screen goes with it.
  game.onTick(() => { if (shown && !game.clock.paused) set(false); });
  screen.addEventListener('click', resume, { signal });
  document.getElementById('s-continue').addEventListener('click', resume, { signal });

  return { get shown() { return shown; }, resume };
}

/**
 * Whether the game has changed since it was last saved, started or opened
 * (Alex, Dec 19 2026: with no autosave, warn before leaving a game with
 * unsaved changes). Changed means its save would differ: the network, the
 * money, the calendar. Compared only when the player tries to leave.
 *
 * A way out of an unsaved game — Load, Main menu — asks as a bin does: the
 * first click turns it red and says what would be lost, a second goes. Closing
 * or reloading the tab asks through the browser's own dialog.
 */
function trackUnsaved(game, signal) {
  const snapshot = () => JSON.stringify(game.toJSON(''));
  // Taken after the first tick: one tick of a paused game settles state
  // that no player did anything to.
  let saved = null;
  const settle = game.onTick(() => { saved = snapshot(); settle(); });
  const changed = () => !game.economy.gameOver && saved !== null && snapshot() !== saved;
  const armed = new Map();

  window.addEventListener('beforeunload', (event) => {
    if (changed()) event.preventDefault();
  }, { signal });

  return {
    /** The game as it is now has been saved. */
    markSaved() { saved = snapshot(); },
    /**
     * Whether to go ahead with leaving through `button`: yes when nothing is
     * unsaved or the button was already asked; otherwise arm it.
     */
    confirm(button, question) {
      if (armed.has(button) || !changed()) {
        this.disarm();
        return true;
      }
      armed.set(button, button.textContent);
      button.classList.add('armed', 'danger');
      button.textContent = question;
      return false;
    },
    /** Put armed buttons back as they were. */
    disarm() {
      for (const [button, text] of armed) {
        button.textContent = text;
        button.classList.remove('armed');
        if (button.id !== 's-main-menu') button.classList.remove('danger');
      }
      armed.clear();
    },
  };
}

function wireSaveButtons(game, regionKey, panels, unsaved) {
  const $ = (id) => document.getElementById(id);
  const toast = (message) => showFeedback(message, { x: window.innerWidth - 150, y: window.innerHeight - 70 });

  $('s-finances').addEventListener('click', () => panels.showFinances());

  // Save: the whole game — network, money and the map — as one file.
  $('s-save').addEventListener('click', async () => {
    toast(STRINGS.saves.saving);
    try {
      await exportSaveFile(game, regionKey);
      unsaved.markSaved();
    } catch (error) {
      toast(`${STRINGS.saves.failed} ${error.message}`);
    }
  });

  // Load: open a save file, in place of this game.
  $('s-load').addEventListener('click', (event) => {
    if (unsaved.confirm(event.currentTarget, STRINGS.saves.loadUnsaved)) $('s-file').click();
  });
  $('s-file').addEventListener('change', async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    const result = await importSaveFile(file);
    if (result.error) { toast(STRINGS.saves[result.error] || result.error); return; }
    // Reloading rebuilds the whole screen, which is simpler and less
    // error-prone than swapping a live Game out from under the renderer.
    startGame(result.game.region, result.game);
    toast(STRINGS.saves.loaded);
  });
}

/** A short message near the cursor, with Mini Metro's refusal shake. */
function showFeedback(message, point, { refused = false } = {}) {
  const existing = document.querySelector('.feedback');
  if (existing) existing.remove();

  const element = document.createElement('div');
  // A refusal in the logo's red; news that something was built in ink.
  element.className = refused ? 'feedback refused' : 'feedback';
  element.textContent = message;
  element.style.left = `${point?.x ?? window.innerWidth / 2}px`;
  element.style.top = `${point?.y ?? window.innerHeight / 2}px`;
  document.querySelector('.game')?.appendChild(element);
  setTimeout(() => element.remove(), 1800);
}

/** Hard's twelve negative months. Calm, as the spec asks. */
function showGameOver(game) {
  if (document.querySelector('.gameover')) return;
  const element = document.createElement('div');
  element.className = 'gameover';
  element.innerHTML = `
    <h2>${STRINGS.gameOver.title}</h2>
    <p>${STRINGS.gameOver.body}</p>
    <button type="button" onclick="location.reload()">${STRINGS.gameOver.again}</button>
  `;
  document.querySelector('.game')?.appendChild(element);
}
