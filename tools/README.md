# tools/

Scripts, not part of the game. Nothing in `data/`, `model/`, `sim/`, `render/`
or `ui/` imports from here, and `npm test` does not run them.

```bash
npm start                          # node tools/serve.js 8000 — the no-cache dev server
node tools/import-region.js 23.47 37.505 6 /tmp/poros.json   # snapshot a real region, once (hits live OSM)
node tools/probe-balance.js /tmp/poros.json tourist hard 2 1 # a year of money, offline
node tools/probe-music.js /tmp/lefkada.json 5 9               # what the music does, line by line, offline
node tools/probe-perf.js [save.otomig …] [--profile]          # how quickly the game plays (HANDOFF.md)
npm run music                      # build the soundtrack site (HISTORY.md §36)
```

`probe-balance.js` and `probe-music.js` are offline and take a snapshot from
`import-region.js`, so they can be run as often as a tuning question needs.
`probe-perf.js` opens the fixture, and any save files given, in headless
Chromium and times frames, ticks, edits and loading; a save file carries its
map, so no import is needed.

The research probes of Phase R and Phase 4 (`probe-payload.sh`,
`probe-tiles.js`, `probe-compare.js` and the rest, with their MVT decoder) were
deleted on Dec 19 2026; their findings are in
[RESEARCH_TILES.md](../RESEARCH_TILES.md), and `git checkout 7212ee1 -- tools/`
brings them back. Two things they taught, for anyone writing another:

**Node's `fetch` lies about transfer size.** Undici decompresses transparently
and still reports `content-encoding: gzip`, so `arrayBuffer().length` is the
*decoded* size. This is what hid the 7.3x gzip ratio and sent Phase R chasing a
payload problem that did not exist. Measure wire bytes with `curl` writing the
raw body to a file.

**Overpass needs a `User-Agent` from Node** or it answers 406, and it 504s
transiently under load — a single failure means nothing. Retry with backoff.
The browser is unaffected: it always sends a `User-Agent`, and the game
identifies itself via `Referer`.
