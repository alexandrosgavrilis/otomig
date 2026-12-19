/**
 * Saving: one way, the save file (Alex, Dec 19 2026 — "having two different
 * ways of saving and loading a game feels confusing").
 *
 * A save file carries everything — the game and its region — so it opens on
 * any browser or device with nothing imported there (Alex, Oct 17 2026). It
 * is gzip-compressed where the browser can: a 6 km city is about 8 MB of JSON
 * and roughly 1 MB compressed. Opening one also keeps its region among this
 * browser's Areas, so a new game there needs no import.
 *
 * Until Dec 19 2026 there was also a save and a monthly autosave per region
 * in IndexedDB; they went, with their back-compatibility (`version: 1` files
 * that pointed at a cached region).
 */

import { hasRegion, putRegion } from '../data/cache.js';
import { reviveRegion, serialiseRegion } from './region.js';
import { Game } from '../sim/game.js';

/** What a save file says it is, so any other JSON is refused clearly. */
export const FILE_FORMAT = 'otomig-save';
export const FILE_VERSION = 2;

/**
 * Rebuild a game from a save file's contents. The game is rebuilt on the
 * file's own region, exactly as it was saved.
 * @returns {Promise<{game: Game, regionKey: string}|{error: string}>}
 */
export async function restore(data) {
  if (data?.format !== FILE_FORMAT) return { error: 'badFile' };
  if (data.version !== FILE_VERSION || !data.game || !data.region) return { error: 'badVersion' };
  const key = data.game.regionKey;
  let game;
  try {
    const region = reviveRegion(data.region);
    region.meta = { ...region.meta, ...data.game.regionMeta };
    game = Game.fromJSON(data.game, region);
  } catch (error) {
    // A file in a shape this version no longer reads — from before stops
    // had sides, say (Alex, Dec 19 2026: current files only) — is refused
    // in words, not left to fail silently.
    console.warn('opening the save failed:', error?.message ?? error);
    return { error: 'badVersion' };
  }
  keepArea(key, data.region);
  return { game, regionKey: key };
}

/**
 * Keep a save file's region as one of this browser's Areas, unless one is
 * there under its key already — it may be a newer import of the place. In
 * the background: the game opens without waiting for a write of megabytes,
 * and a full disk, or no storage at all, must not stop it opening.
 */
function keepArea(key, region) {
  hasRegion(key)
    .then((has) => (has ? null : putRegion(key, region)))
    .catch((error) => console.warn('keeping the save file\'s map failed:', error?.message ?? error));
}

// ─── Save files ───────────────────────────────────────────────────────────────

/** Everything needed to play this game anywhere: the game and its region. */
export function bundle(game, regionKey) {
  return {
    format: FILE_FORMAT,
    version: FILE_VERSION,
    savedAt: Date.now(),
    game: game.toJSON(regionKey),
    region: serialiseRegion(game.region),
  };
}

/** The bundle as a file's contents: gzip where the browser can, JSON if not. */
export async function encodeSaveFile(game, regionKey) {
  const text = JSON.stringify(bundle(game, regionKey));
  if (typeof CompressionStream === 'undefined') {
    return { blob: new Blob([text], { type: 'application/json' }), extension: 'json' };
  }
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'));
  const bytes = await new Response(stream).arrayBuffer();
  return { blob: new Blob([bytes], { type: 'application/gzip' }), extension: 'otomig' };
}

/** Read a save file, gzipped or plain, back into an object. */
export async function decodeSaveFile(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let text;
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
    if (typeof DecompressionStream === 'undefined') throw new Error('gzip unsupported');
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    text = await new Response(stream).text();
  } else {
    text = new TextDecoder().decode(bytes);
  }
  return JSON.parse(text);
}

/** Save: download the whole game — network, money and region — as one file. */
export async function exportSaveFile(game, regionKey) {
  const { blob, extension } = await encodeSaveFile(game, regionKey);
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `otomig-${slugify(game.region.meta.name)}-${stamp()}.${extension}`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Revoked later, not at once: some browsers start the download after click returns.
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

/**
 * Load: open a save file the player picked.
 * @param {File} file
 */
export async function importSaveFile(file) {
  let data;
  try {
    data = await decodeSaveFile(file);
  } catch {
    return { error: 'badFile' };
  }
  return restore(data);
}

function slugify(name) {
  // Letters of any alphabet: "Πάτρα" makes a perfectly good file name.
  return String(name || 'region').toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'region';
}

function stamp() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`;
}
