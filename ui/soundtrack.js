/**
 * The soundtrack in a game: music that grows with the network (Alex, Dec 15
 * 2026). Silent until a line serves anyone, then a bassline, then the
 * instruments, then the full tracks, by the rules in sim/music.js: the share
 * of the region's trips the network serves — per head, so a small island town
 * gets there sooner than Athens — and, for the full tracks, more besides.
 *
 * The songs come from the soundtrack site (tools/build-music.js, HANDOFF.md
 * §36), one at a time: a song plays in each tier it has a file for, and
 * some play only in the top tier. Rising steps up mid-song where the song
 * has a fuller version, blended in at the same point — its versions are
 * aligned to the sample, so the bass carries on and the rest joins it.
 * Falling waits a little (MUSIC_STEP_DOWN_AFTER_S), so a passing dip does
 * not jolt it, then steps the song down the same way. A song with no
 * version for the tier wanted, either way, fades into another song of that
 * tier; with nothing running it fades to silence. Falling used to wait for
 * the song to end, and a network bulldozed to nothing kept its full tracks
 * for minutes (Alex, Dec 17 2026). See `transition`.
 *
 * Web Audio rather than an <audio> element like the menu's, because only
 * decoded buffers start on the exact sample a step up needs. It costs memory
 * — about 70 MB for a three-minute song, twice that for the two seconds of a
 * blend — so only the song playing is ever decoded; the next is fetched
 * ahead as its few compressed megabytes.
 *
 * Nothing starts while the clock is stopped: a game begins paused, and its
 * first line is heard once it runs, not when it is drawn (Alex, Dec 16).
 *
 * The Mute music switch silences it, as it does the menu's. The pause
 * screen fades it out and holds the song where it was until the game
 * carries on (Alex, Dec 16 2026).
 */

import { AUDIO } from '../config.js';
import { musicMeasures, musicTier } from '../sim/music.js';
import { loadAudioSettings, onAudioSettings } from './audio-settings.js';

/**
 * What the playing song does when the tier wanted is not the one it is in:
 *   { stay: true }        it is already there
 *   { blend: n }          into its own version for tier n, at the same point
 *   { crossfade: true }   into another song of the tier wanted, from its
 *                         start — a song with no version there (Alex, Dec 17
 *                         2026: it fades into a bassline or the instruments,
 *                         rather than playing on or stopping)
 *   { fadeOut: true }     to silence: no line serves anyone
 * Rising takes the fullest version the tier allows; falling the leanest one
 * that is not above it.
 * @param {{tiers: object}} song
 * @param {number} version the tier of the version playing
 * @param {number} tier the tier wanted
 */
export function transition(song, version, tier) {
  if (tier === version) return { stay: true };
  if (tier === 0) return { fadeOut: true };
  const steps = tier > version ? [3, 2].filter((step) => step > version) : [3, 2, 1].filter((step) => step < version);
  const blend = steps.find((step) => step <= tier && song.tiers[step]);
  return blend ? { blend } : { crossfade: true };
}

/**
 * Pick a song for a tier at random — but not from the half of that tier
 * heard most recently, so the order stays random and nothing comes round
 * again soon. `recent` is kept in this browser across games, so a new game
 * or a loaded one never opens with what was just playing (Alex, Dec 16
 * 2026: it seemed to open with the same song every time).
 * @param {object[]} songs the manifest's songs
 * @param {number} tier
 * @param {number[]} recent ids, most recent last
 * @param {() => number} [random]
 */
export function pickSong(songs, tier, recent, random = Math.random) {
  const choices = songs.filter((song) => song.tiers[tier]);
  if (!choices.length) return null;
  const inTier = new Set(choices.map((song) => song.id));
  const hold = Math.floor(choices.length / 2); // Never the whole tier.
  const held = new Set();
  for (let i = recent.length - 1; i >= 0 && held.size < hold; i--) {
    if (inTier.has(recent[i])) held.add(recent[i]);
  }
  const fresh = choices.filter((song) => !held.has(song.id));
  return fresh[Math.floor(random() * fresh.length)];
}

const RECENT_KEY = 'otomig.recentSongs';

/** The songs heard lately in this browser, oldest first. Storage can be missing or throw. */
function loadRecent() {
  try {
    const list = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
    return Array.isArray(list) ? list.filter(Number.isInteger) : [];
  } catch {
    return [];
  }
}

function saveRecent(recent) {
  try { localStorage.setItem(RECENT_KEY, JSON.stringify(recent)); } catch { /* not remembered */ }
}

/**
 * Play the soundtrack for `game` until `signal` aborts. Returns a read-only
 * view of what it is doing, which the browser tests read.
 * @param {import('../sim/game.js').Game} game
 * @param {{signal?: AbortSignal}} [options]
 */
export function mountSoundtrack(game, { signal } = {}) {
  let context = null;
  let master = null;
  /** The manifest, and the address its files are relative to. */
  let manifest = null;
  let base = '';
  let tier = 0;
  let muted = loadAudioSettings().musicMuted;
  /** On the pause screen: faded out, then the whole context suspended. */
  let paused = false;
  let suspendTimer = 0;
  /**
   * The song playing: { song, tier, source, gain, origin, duration, held } —
   * `origin` is the context time of its first sample, and `held` stops it
   * trying to step up again once a try has failed or come too late.
   */
  let current = null;
  /** The next song, being fetched ahead: { song, tier, bytes }. */
  let next = null;
  /** A song or a step up being fetched and decoded. */
  let busy = false;
  /** Context time after which a new song may start. */
  let quietUntil = 0;
  /** Context time since which the tier wanted has been below the song's; null when it is not. */
  let lowerSince = null;
  const recent = loadRecent();

  /** The song's own gain, bringing it to the loudness of the rest. */
  const level = (song) => 10 ** (song.gainDb / 20);
  /** The music volume, read live so the tuning panel's slider acts at once. */
  const volume = () => (muted || paused ? 0 : AUDIO.MUSIC);
  let lastVolume = null;

  /** The first address in AUDIO.SOUNDTRACK_URLS that serves a manifest. */
  async function loadManifest() {
    for (const url of AUDIO.SOUNDTRACK_URLS) {
      try {
        const response = await fetch(`${url}manifest.json`);
        if (!response.ok) continue;
        manifest = await response.json();
        base = url;
        return;
      } catch { /* offline, or not there: the next address */ }
    }
  }

  /** Start as browsers require: on a touch, or now if the page has had one. */
  function wake() {
    if (!context) {
      context = new AudioContext();
      master = context.createGain();
      lastVolume = volume();
      master.gain.value = lastVolume;
      master.connect(context.destination);
      loadManifest();
    }
    if (context.state === 'suspended' && !document.hidden && !paused) context.resume().catch(() => {});
  }
  wake();
  for (const type of ['pointerdown', 'keydown']) {
    window.addEventListener(type, wake, { capture: true, signal });
  }
  document.addEventListener('visibilitychange', () => {
    if (!context) return;
    if (document.hidden) context.suspend(); else if (!paused) context.resume().catch(() => {});
  }, { signal });
  signal?.addEventListener('abort', () => {
    clearTimeout(suspendTimer);
    context?.close();
    context = null;
    current = null;
  });

  const fetchBytes = (song, songTier) => fetch(`${base}${song.tiers[songTier]}`)
    .then((response) => {
      if (!response.ok) throw new Error(`${response.status} ${song.tiers[songTier]}`);
      return response.arrayBuffer();
    });

  /** Play `buffer` from `offset` seconds, starting at context time `when`. */
  function voice(buffer, when, offset, startLevel) {
    const source = context.createBufferSource();
    source.buffer = buffer;
    const gain = context.createGain();
    gain.gain.setValueAtTime(startLevel, when);
    source.connect(gain).connect(master);
    source.start(when, offset);
    return { source, gain };
  }

  /** The song to play next in `forTier`: the one fetched ahead if it is for it, else a fresh pick. */
  function choose(forTier) {
    let choice = next?.tier === forTier ? next : null;
    next = null;
    if (!choice) {
      const song = pickSong(manifest.songs, forTier, recent);
      if (!song) return null;
      choice = { song, tier: forTier, bytes: fetchBytes(song, forTier) };
    }
    return choice;
  }

  /** Make a decoded song the one playing, from its start at `when`, at `startLevel`. */
  function begin(choice, buffer, when, startLevel) {
    const { source, gain } = voice(buffer, when, 0, startLevel);
    const playing = { song: choice.song, tier: choice.tier, source, gain, origin: when, duration: buffer.duration };
    source.onended = () => {
      if (current !== playing) return;
      current = null;
      quietUntil = context ? context.currentTime + AUDIO.MUSIC_GAP_S : 0;
    };
    current = playing;
    recent.push(choice.song.id);
    recent.splice(0, Math.max(0, recent.length - 24));
    saveRecent(recent);
    return playing;
  }

  /** Begin a new song from its start. */
  async function startSong(choice) {
    busy = true;
    try {
      const buffer = await context.decodeAudioData(await choice.bytes);
      if (!context || muted) return;
      begin(choice, buffer, context.currentTime + 0.05, level(choice.song));
    } catch {
      // A song that will not load: try another in a while, not at once.
      if (context) quietUntil = context.currentTime + 30;
    } finally {
      busy = false;
    }
  }

  /**
   * Fade the song playing into another, from its start. The one playing goes
   * on until the next is ready, so a download never leaves a silence.
   */
  async function crossfadeTo(choice) {
    const from = current;
    busy = true;
    try {
      const buffer = await context.decodeAudioData(await choice.bytes);
      if (!context || current !== from || muted) return;
      const when = context.currentTime + 0.05;
      const fade = AUDIO.MUSIC_FADE_OUT_S;
      from.gain.gain.setValueAtTime(from.gain.gain.value, when);
      from.gain.gain.linearRampToValueAtTime(0, when + fade);
      from.source.stop(when + fade + 0.05);
      const { gain } = begin(choice, buffer, when, 0);
      gain.gain.linearRampToValueAtTime(level(choice.song), when + fade);
    } catch {
      // The next song would not load: this one plays on to its end.
      if (current === from) from.held = true;
    } finally {
      busy = false;
    }
  }

  /** Blend the playing song into its version for `toTier`, up or down, at the same point. */
  async function stepTo(toTier) {
    const from = current;
    busy = true;
    try {
      const buffer = await context.decodeAudioData(await fetchBytes(from.song, toTier));
      if (!context || current !== from) return;
      const when = context.currentTime + 0.05;
      const offset = when - from.origin;
      if (offset >= buffer.duration - AUDIO.MUSIC_CROSSFADE_S) { from.held = true; return; } // Nearly over anyway.
      const fade = AUDIO.MUSIC_CROSSFADE_S;
      const target = level(from.song);
      const { source, gain } = voice(buffer, when, offset, 0);
      gain.gain.linearRampToValueAtTime(target, when + fade);
      from.gain.gain.setValueAtTime(from.gain.gain.value, when);
      from.gain.gain.linearRampToValueAtTime(0, when + fade);
      from.source.stop(when + fade + 0.05);
      const playing = { ...from, tier: toTier, source, gain };
      source.onended = () => {
        if (current !== playing) return;
        current = null;
        quietUntil = context ? context.currentTime + AUDIO.MUSIC_GAP_S : 0;
      };
      current = playing;
    } catch {
      // The fuller version would not load: the song plays on as it is.
      from.held = true;
    } finally {
      busy = false;
    }
  }

  /** Let the playing song go over a few seconds, to silence. */
  function fadeOut() {
    const { source, gain } = current;
    const now = context.currentTime;
    gain.gain.setValueAtTime(gain.gain.value, now);
    gain.gain.linearRampToValueAtTime(0, now + AUDIO.MUSIC_FADE_OUT_S);
    source.stop(now + AUDIO.MUSIC_FADE_OUT_S + 0.05);
    current = null;
    quietUntil = now + AUDIO.MUSIC_FADE_OUT_S + AUDIO.MUSIC_GAP_S;
  }

  /** Stop everything at once, as when muted; nothing is kept. */
  function silence() {
    current?.source.stop(context.currentTime + 0.5);
    current = null;
    next = null;
  }

  onAudioSettings((settings) => {
    if (settings.musicMuted === muted) return;
    muted = settings.musicMuted;
    if (!context) return;
    if (muted) silence(); else quietUntil = 0;
  }, { signal });

  game.onTick(() => {
    tier = musicTier(musicMeasures(game), tier);
    if (!context || context.state !== 'running') return;
    if (volume() !== lastVolume) {
      lastVolume = volume();
      master.gain.setTargetAtTime(lastVolume, context.currentTime, 0.1);
    }
    if (!manifest || muted || busy || game.clock.paused) return;
    const now = context.currentTime;

    if (current) {
      // Rising goes at once; falling once the lower tier has held a while.
      const move = transition(current.song, current.tier, tier);
      const due = tier > current.tier
        || (tier < current.tier && now - (lowerSince ??= now) >= AUDIO.MUSIC_STEP_DOWN_AFTER_S);
      if (tier >= current.tier) lowerSince = null;
      if (due && !current.held) {
        lowerSince = null;
        if (move.blend) { stepTo(move.blend); return; }
        if (move.fadeOut) { fadeOut(); return; }
        const choice = move.crossfade && choose(tier);
        if (choice) { crossfadeTo(choice); return; }
      } else if (due && tier < current.tier) {
        // Held — a step that failed, or a song nearly over — and falling: out.
        lowerSince = null;
        fadeOut();
        return;
      }
      // Nearly over: fetch the next one now, so it starts on time.
      const left = current.duration - (now - current.origin);
      if (!next && tier > 0 && left < AUDIO.MUSIC_PREFETCH_S) {
        const song = pickSong(manifest.songs, tier, recent);
        if (song) next = { song, tier, bytes: fetchBytes(song, tier) };
        next?.bytes.catch(() => {}); // Seen again when it is played.
      }
      return;
    }

    // Before the first line: fetch a bassline now, so the first line opens
    // to music rather than to a download.
    if (tier === 0 && !next) {
      const song = pickSong(manifest.songs, 1, recent);
      if (song) next = { song, tier: 1, bytes: fetchBytes(song, 1) };
      next?.bytes.catch(() => {});
    }
    if (tier === 0 || now < quietUntil) return;
    // What was fetched ahead, unless the tier has moved since.
    const choice = choose(tier);
    if (choice) startSong(choice);
  });

  /**
   * The pause screen: fade out, then suspend, so the song stops on the spot;
   * or resume and fade back in.
   */
  function setPaused(value) {
    if (value === paused) return;
    paused = value;
    if (!context) return;
    clearTimeout(suspendTimer);
    const now = context.currentTime;
    const fade = AUDIO.MUSIC_PAUSE_FADE_S;
    master.gain.cancelScheduledValues(now);
    master.gain.setValueAtTime(master.gain.value, now);
    master.gain.linearRampToValueAtTime(volume(), now + fade);
    lastVolume = volume();
    if (paused) {
      suspendTimer = setTimeout(() => { if (paused && context) context.suspend(); }, fade * 1000 + 50);
    } else if (!document.hidden) {
      context.resume().catch(() => {});
    }
  }

  return {
    setPaused,
    /** What is playing, for the tests and for curiosity. */
    get state() {
      return {
        tier,
        share: game.demand.servedShare(),
        context: context?.state ?? 'asleep',
        paused,
        manifest: Boolean(manifest),
        song: current?.song.id ?? null,
        title: current?.song.title ?? null,
        version: current?.tier ?? 0,
        position: current && context ? context.currentTime - current.origin : 0,
        recent: [...recent],
      };
    },
  };
}
