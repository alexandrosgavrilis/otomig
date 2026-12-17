/**
 * Build the in-game soundtrack: encode music/originals/OSTfunky/ into the
 * soundtrack site, a separate public repository served by GitHub Pages
 * (alexandrosgavrilis/otomig-music), checked out at music/soundtrack/ and
 * kept out of this repository. See HANDOFF.md §36.
 *
 * The originals sit in three folders, one per intensity tier — bassline-only
 * (1), bassline+instruments (2) and full (3) — and a file's tier is the
 * folder it is in. Its song is the Newgrounds id its name starts with, and
 * music/soundtrack.json credits every id. A song can have a version in each
 * tier (stems split from the full mix, sample-aligned with it, so the game
 * can step up mid-song) or in one tier only.
 *
 * Every file becomes a 128 kbps constant-bitrate mp3: constant so that a
 * time in one version is the same time in the others. Nothing is levelled
 * in the file. Each song's loudness is measured on its fullest version and
 * written to the manifest as one gain the game applies to all its versions,
 * so a bassline stays quieter than its full mix, as it is, and a track that
 * allows no derivatives leaves here re-encoded but otherwise untouched.
 *
 * Writes tracks/, manifest.json, ATTRIBUTION.md, README.md and .nojekyll.
 * Encodes only what changed, and deletes tracks no longer in the manifest.
 *
 * Run: npm run music                 # build into music/soundtrack/
 *      npm run music -- --publish    # ...then commit and push the site
 */

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const run = promisify(execFile);
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE = join(ROOT, 'music', 'originals', 'OSTfunky');
const CATALOGUE = join(ROOT, 'music', 'soundtrack.json');
const OUT = join(ROOT, 'music', 'soundtrack');
const SITE_URL = 'https://alexandrosgavrilis.github.io/otomig-music/';
const GAME_URL = 'https://github.com/alexandrosgavrilis/otomig';

/** The folder each tier's originals are in. */
const FOLDERS = { 1: 'bassline-only', 2: 'bassline+instruments', 3: 'full' };
/** What the game's menu track is levelled to, so the two sit together. */
const LOUDNESS_TARGET = -20;
const BITRATE = '128k';

const LICENCE_NAMES = {
  'BY': 'Attribution', 'BY-SA': 'Attribution-ShareAlike', 'BY-NC': 'Attribution-NonCommercial',
  'BY-ND': 'Attribution-NoDerivs', 'BY-NC-SA': 'Attribution-NonCommercial-ShareAlike',
  'BY-NC-ND': 'Attribution-NonCommercial-NoDerivs',
};
const licenceUrl = (code) => `https://creativecommons.org/licenses/${code.toLowerCase()}/3.0/`;
const slug = (title) => title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** Run `work` over `items`, a few at a time. */
async function pool(items, work) {
  const queue = [...items];
  const workers = Array.from({ length: Math.min(6, availableParallelism()) }, async () => {
    while (queue.length) await work(queue.shift());
  });
  await Promise.all(workers);
}

/** Integrated loudness in LUFS (EBU R128). */
async function loudness(file) {
  const { stderr } = await run('ffmpeg', ['-nostats', '-i', file, '-af', 'ebur128=framelog=quiet', '-f', 'null', '-'],
    { maxBuffer: 1 << 24 });
  const matches = [...stderr.matchAll(/I:\s+(-?[\d.]+) LUFS/g)];
  if (!matches.length) throw new Error(`no loudness measured for ${file}`);
  return Number(matches.at(-1)[1]);
}

/** A file's own title, artist and comment tags, as encoded. */
async function tagsOf(file) {
  const { stdout } = await run('ffprobe', ['-v', 'error', '-show_entries', 'format_tags=title,artist,comment',
    '-of', 'json', file]);
  const tags = JSON.parse(stdout).format?.tags ?? {};
  return { title: tags.title, artist: tags.artist, comment: tags.comment };
}

async function seconds(file) {
  const { stdout } = await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]);
  return Math.round(Number(stdout) * 100) / 100;
}

// The catalogue, and the originals grouped into songs.
const catalogue = new Map(JSON.parse(readFileSync(CATALOGUE, 'utf8')).songs.map((song) => [song.id, song]));
const songs = new Map();
for (const [tier, folder] of Object.entries(FOLDERS)) {
  for (const name of readdirSync(join(SOURCE, folder)).sort()) {
    const id = Number(name.match(/^(\d+)_/)?.[1]);
    if (!id) throw new Error(`${folder}/${name}: the name should start with the Newgrounds id`);
    const entry = catalogue.get(id);
    if (!entry) throw new Error(`${folder}/${name}: id ${id} has no entry in music/soundtrack.json`);
    if (!LICENCE_NAMES[entry.licence]) throw new Error(`${id}: unknown licence ${entry.licence}`);
    if (!songs.has(id)) songs.set(id, { ...entry, slug: slug(entry.title), originals: {} });
    songs.get(id).originals[tier] = join(SOURCE, folder, name);
  }
}
for (const id of catalogue.keys()) {
  if (!songs.has(id)) console.warn(`music/soundtrack.json lists ${id}, which has no file: left out`);
}

// File names: the song's slug, with .bass or .inst for a stem.
for (const song of songs.values()) {
  const tiers = Object.keys(song.originals);
  song.stems = tiers.length > 1;
  song.files = {};
  for (const tier of tiers) {
    const suffix = song.stems && tier === '1' ? '.bass' : song.stems && tier === '2' ? '.inst' : '';
    song.files[tier] = `tracks/${song.slug}${suffix}.mp3`;
  }
  if (song.stems && song.licence.includes('ND')) {
    throw new Error(`${song.title} allows no derivatives (${song.licence}), so it cannot have stems`);
  }
}

mkdirSync(join(OUT, 'tracks'), { recursive: true });

// Measure, and encode what changed.
const jobs = [];
for (const song of songs.values()) {
  for (const [tier, original] of Object.entries(song.originals)) jobs.push({ song, tier, original });
}
await pool(jobs, async ({ song, tier, original }) => {
  const out = join(OUT, song.files[tier]);
  const levels = song.levels ??= {};
  levels[tier] = await loudness(original);
  const version = !song.stems ? '' : tier === '1' ? ' (bassline)' : tier === '2' ? ' (bassline and instruments)' : '';
  const tags = {
    title: `${song.title}${version}`,
    artist: song.artist,
    comment: `CC ${song.licence} 3.0, ${licenceUrl(song.licence)} - https://www.newgrounds.com/audio/listen/${song.id}`,
  };
  // Encoded already, from this original, with these credits: left alone. (A
  // song added to the catalogue used to re-encode every file, its date being
  // newer than all of them — identically, but a minute each time.)
  if (existsSync(out) && statSync(out).mtimeMs > statSync(original).mtimeMs
    && JSON.stringify(await tagsOf(out)) === JSON.stringify(tags)) return;
  await run('ffmpeg', ['-y', '-v', 'error', '-i', original, '-map', '0:a:0', '-map_metadata', '-1',
    '-ac', '2', '-ar', '44100', '-c:a', 'libmp3lame', '-b:a', BITRATE, '-id3v2_version', '3',
    '-metadata', `title=${tags.title}`, '-metadata', `artist=${tags.artist}`, '-metadata', `comment=${tags.comment}`,
    out]);
  console.log(`encoded ${song.files[tier]}`);
});

const ordered = [...songs.values()].sort((a, b) => a.title.localeCompare(b.title));
const manifest = {
  comment: `Generated by tools/build-music.js in ${GAME_URL} — do not edit. Each song plays in the tiers it has a file for; gainDb brings its fullest version to ${LOUDNESS_TARGET} LUFS and applies to all its versions.`,
  loudnessTarget: LOUDNESS_TARGET,
  songs: [],
};
for (const song of ordered) {
  const reference = song.levels[Math.max(...Object.keys(song.levels))];
  manifest.songs.push({
    id: song.id,
    title: song.title,
    artist: song.artist,
    licence: `CC ${song.licence} 3.0`,
    licenceUrl: licenceUrl(song.licence),
    source: `https://www.newgrounds.com/audio/listen/${song.id}`,
    gainDb: Math.round((LOUDNESS_TARGET - reference) * 10) / 10,
    seconds: await seconds(join(OUT, Object.values(song.files)[0])),
    tiers: song.files,
  });
}
writeFileSync(join(OUT, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);

// Tracks no longer in the manifest go.
const wanted = new Set(ordered.flatMap((song) => Object.values(song.files)));
for (const name of readdirSync(join(OUT, 'tracks'))) {
  if (!wanted.has(`tracks/${name}`)) { unlinkSync(join(OUT, 'tracks', name)); console.log(`removed tracks/${name}`); }
}

const tierWords = { 1: 'bassline', 2: 'bassline + instruments', 3: 'full' };
const credits = ordered.map((song) => {
  const versions = Object.keys(song.files).map((tier) => `[${tierWords[tier]}](${song.files[tier]})`).join(', ');
  const changes = song.stems
    ? 'The bassline and bassline + instruments versions were split from the original for the game, and are shared under the same licence. All re-encoded to 128 kbps mp3.'
    : 'Re-encoded to 128 kbps mp3, otherwise as published.';
  return `- **${song.title}** by ${song.artist} — [Newgrounds](https://www.newgrounds.com/audio/listen/${song.id}), `
    + `[CC ${song.licence} 3.0](${licenceUrl(song.licence)}) (${LICENCE_NAMES[song.licence]} 3.0 Unported). `
    + `${versions}. ${changes}`;
}).join('\n');

writeFileSync(join(OUT, 'ATTRIBUTION.md'), `# Credits

The soundtrack of [OTOMIG](${GAME_URL}), all from [Newgrounds](https://www.newgrounds.com). Each track keeps its own Creative Commons licence, linked below. Most are **non-commercial**: the game is free, and these would have to be replaced if it were ever sold.

${credits}
`);

writeFileSync(join(OUT, 'README.md'), `# OTOMIG soundtrack

The music for [OTOMIG](${GAME_URL}), served from ${SITE_URL} so the game's own repository stays small. The game streams one song at a time and chooses it by how much transport the player provides for the size of their region: a bassline for a new network, then the instruments, then the full tracks.

**Generated — do not edit by hand.** Everything here is written by \`tools/build-music.js\` in the game's repository, from the original recordings and \`music/soundtrack.json\` there.

- \`manifest.json\` — every song, its credits, its gain and its file for each tier it plays in.
- \`tracks/\` — the files, 128 kbps constant-bitrate mp3.
- [ATTRIBUTION.md](ATTRIBUTION.md) — who made each track and its licence. **Each file is under its own licence**, not one for the whole repository.
`);
writeFileSync(join(OUT, '.nojekyll'), '');

// A table to see the levels by: each version after the song's gain.
console.log(`\n${'song'.padEnd(36)} ${'LUFS'.padStart(6)} ${'gain'.padStart(6)}   after gain: bass / inst / full`);
for (const song of manifest.songs) {
  const levels = songs.get(song.id).levels;
  const after = [1, 2, 3].map((tier) => (levels[tier] === undefined ? '   –' : (levels[tier] + song.gainDb).toFixed(1).padStart(5)));
  console.log(`${song.title.slice(0, 36).padEnd(36)} ${levels[Math.max(...Object.keys(levels))].toFixed(1).padStart(6)} `
    + `${song.gainDb.toFixed(1).padStart(6)}   ${after.join(' / ')}`);
}
const minutes = manifest.songs.reduce((sum, song) => sum + song.seconds * Object.keys(song.tiers).length, 0) / 60;
console.log(`\n${manifest.songs.length} songs, ${jobs.length} files, ${minutes.toFixed(0)} minutes of audio`);

if (process.argv.includes('--publish')) {
  const git = (...args) => run('git', args, { cwd: OUT });
  await git('add', '-A');
  const { stdout } = await git('status', '--porcelain');
  if (!stdout.trim()) {
    console.log('nothing changed: not published');
  } else {
    await git('commit', '-q', '-m', 'Soundtrack update');
    await git('push', '-q');
    console.log(`published: ${SITE_URL} (GitHub Pages takes a minute or two)`);
  }
}
