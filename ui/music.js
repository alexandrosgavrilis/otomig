/**
 * The menu music: "Hot Skates" by Dry (Newgrounds, CC BY-NC-SA 3.0; see the
 * README), looping on the main menu and the screens before a game, fading
 * out when a game starts (Alex, Oct 18 2026). The Mute music switch silences
 * it.
 *
 * An <audio> element rather than Web Audio: two minutes of music streams
 * from the file instead of being decoded whole into memory. Browsers refuse
 * to start sound before the player has touched the page, so a refused start
 * is simply tried again at the first click or key.
 */

import { AUDIO } from '../config.js';
import { loadAudioSettings, saveAudioSettings } from './audio-settings.js';

let audio = null;
/** Whether the menu wants music now, whatever the browser has allowed so far. */
let wanted = false;
let fade = 0;

function element() {
  if (!audio) {
    audio = new Audio('music/menu.mp3');
    audio.loop = true;
    audio.volume = 0;
    const retry = () => { if (wanted && audio.paused) start(); };
    for (const type of ['pointerdown', 'keydown']) window.addEventListener(type, retry, { capture: true });
  }
  return audio;
}

/** Ease the volume to `target` over about half a second, then pause at 0. */
function fadeTo(target) {
  clearInterval(fade);
  const step = 0.05 * AUDIO.MUSIC;
  fade = setInterval(() => {
    const now = audio.volume;
    const next = target > now ? Math.min(target, now + step) : Math.max(target, now - step);
    audio.volume = next;
    if (next === target) {
      clearInterval(fade);
      if (target === 0) audio.pause();
    }
  }, 30);
}

function start() {
  const music = element();
  if (loadAudioSettings().musicMuted) return;
  music.play().then(() => fadeTo(AUDIO.MUSIC)).catch(() => { /* waits for a click */ });
}

/** The menu screens: music on, unless muted. */
export function playMenuMusic() {
  wanted = true;
  start();
}

/** A game begins: the music fades away. */
export function stopMenuMusic() {
  wanted = false;
  if (audio && !audio.paused) fadeTo(0);
}

/** Mute or unmute the music, remembered; it stops or resumes at once if the menu is up. */
export function setMusicMuted(muted) {
  saveAudioSettings({ musicMuted: muted });
  if (muted) { if (audio && !audio.paused) fadeTo(0); } else if (wanted) start();
}

/** For the tests: is it playing, and how loud. */
export function musicState() {
  return { wanted, playing: Boolean(audio && !audio.paused), volume: audio?.volume ?? 0 };
}
