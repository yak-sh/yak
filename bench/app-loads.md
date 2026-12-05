# App cold-load timing

How long a first visit to an app's page takes to fetch what its scripts need
before they run, on yaks.app: a page released as hashed modules (D-499, the
checks space) against the same app bundled by the compile container.

```sh
RUNS=5 deno run -A bin/app-load-time.ts https://yourname.yaks.app/vale/ https://checks.yaks.app/<app>/
```

`bin/app-load-time.ts` fetches the page, then everything it names at once
(module scripts, modulepreloads, stylesheets), then each later round of what
those import that nothing fetched yet, over HTTP/2 with new connections each
run. Scripts are not run, so this is the network's part of a cold load. The
hashed pages are kept bench pushes (`KEEP=1 bin/app-push-time.ts`); the bundled
ones are the same apps in the yourname space, which is not hashed.

## 2026-12-05, from the fleet box

Median and p95 of five cold visits, after 4eb2fc5bd (a public app's compiled
modules answer from the Files cache).

| app            | released as | files in round 1 | later rounds | KB (raw) | page → last file |
| -------------- | ----------- | ---------------: | -----------: | -------: | ---------------: |
| vale           | bundled     |                4 |     39 (CSS) |     2090 |     0.98 s (2.8) |
| vale           | hashed      |              445 |     39 (CSS) |     3165 |      3.3 s (4.5) |
| church-website | bundled     |                4 |            1 |      687 |     0.49 s (1.0) |
| church-website | hashed      |              195 |            0 |      848 |      2.1 s (2.4) |

- **Preloads work.** Every module a hashed page reaches is fetched in the first
  round (T-132707). The later rounds are a stylesheet's `@import`s, the same
  bundled or not.
- **A single module is fast; hundreds at once are not.** One of Vale's app
  modules answers in 50 to 120 ms (`site_module` 4 ms from the cache). Asked for
  together, 190 app modules and 252 package modules take a median 1 to 1.5 s
  each to their first byte. The time goes on the number of requests, not on
  reading them.
- **Packages are most of the files.** Vale reaches 252 package modules and 190
  of its own; church-website reaches about 190 package modules and 2 of its own.
  A package entry imports the package's other entries, so a package is many
  modules, not one. Packing an app's own modules (D-499's fallback) would leave
  church-website's page as slow as it is.
- Before 4eb2fc5bd, hashed Vale took 3.7 to 5.4 s: each app module was read from
  the bucket on every request, 0.5 to 1 s apiece under load.

## Where hundreds of modules at once wait, 2026-12-05 (T-5738)

One visit's modules fetched together over one HTTP/2 connection, each timed to
its first byte, with its `cf-cache-status` and `Server-Timing`.

- **Not the client, not a cold cache.** In the same visit, over the same
  connection, Site's cache hits for the app's own modules answered in 60 to 200
  ms, while church-website's 190 package modules took a median 1.4 s. All 190
  were edge hits (`cf-cache-status: HIT`), and a second visit was no faster.
- **The kernel hop.** A `/__m/` module went front → kernel → Files. One at a
  time the front spent 10 to 15 ms on it; 190 at once, 1.3 s each, against 0.15
  s in the gateway. A `/__packages/` pack never took that hop: the front answers
  it from Site's cache (front.ts `shared`). Since a1814039e, `packagePath` names
  `/__m/` modules too, so they are answered the same way.

| app            | package modules' first byte, median (before → after) | page → last file, median (p95), bundled | hashed, after |
| -------------- | ---------------------------------------------------: | --------------------------------------: | ------------: |
| church-website |                                      1.39 s → 0.31 s |                            0.81 s (1.5) |  0.89 s (1.6) |
| vale           |                                      0.80 s → 0.30 s |                            0.85 s (1.7) |   4.1 s (4.8) |

Church-website, 190 package modules and 2 of its own, now loads hashed as fast
as bundled. Vale's 252 package modules do too; its 190 own modules are what is
left:

- Site keeps an app's answers `SHORT` (30 s, @yaks/platform/kept), so a purge an
  access change missed is brief. A visit more than 30 s after the last finds
  every one of Vale's modules `EXPIRED` or `MISS`.
- Each is drawn again in 220 ms of Site's own time (`site_total`), but 190 at
  once wait 0.7 to 1.4 s at the binding (`site_binding`) before Site's work
  begins. When they were hits, before Site's entries expired, the same 190
  answered in a median 385 ms.
- So an app with many modules of its own is slower unbundled however its
  packages are served. That is D-499's case for packing an app's own modules
  after it goes live; packages need no pack.

## Packed after live, 2026-12-05 (T-5738)

Since efdcdb50a, 6192bf35e and e48906dff, a hashed page loads its modules on the
first visit after a release, and its own modules are packed behind it
(@yaks/esbuild/pack); later visits load the pack. Vale packs into one file (1.0
MB raw, 300 KB brotli), church-website into one a page script. Packages stay
modules at `/__m/`. Three rounds of five cold visits, median (p95), from the
fleet box; the bundled pages are the yourname space's.

| app            | released as             | files in round 1 | page → last file, three rounds       |
| -------------- | ----------------------- | ---------------: | ------------------------------------ |
| vale           | bundled                 |                4 | 1.95 (2.5), 1.75 (2.3), 0.70 (2.1)   |
| vale           | hashed, before its pack |              445 | 4.5 (6.2), one round                 |
| vale           | hashed, packed          |              256 | 1.29 (3.1), 2.55 (3.4), 2.45 (2.7)   |
| church-website | bundled                 |                4 | 1.22 (2.1), 0.84 (1.1), 0.62 (0.69)  |
| church-website | hashed, packed          |              195 | 0.57 (0.62), 0.44 (1.3), 0.45 (0.60) |

- **church-website is faster packed than bundled.** Its 190 package modules
  answer from Site's cache, and its own two scripts are two files.
- **Vale takes about half as long as before its pack, and still longer than its
  bundle.** Fetched together over one connection, its 252 package modules
  arrived by 0.45 s and its pack last, at 0.99 s, though alone the pack answers
  in 0.15 to 0.3 s. Its round 1 is 2.8 MB raw against the bundle's 2.1 MB.
- A module that imports a path it computes is not packed. Vale's four
  `import(new URL('api/client.js', document.baseURI).href)` make a whole URL, so
  they pack (e48906dff); until then Vale's pack was refused.

## Packages packed too, 2026-12-05 (T-5647)

Since 94644eae9, a7393bbf7 and c451c5eaf, a page's pack also takes in the
package modules its import map names, tree-shaken and minified as a bundle was.
Vale packs into one file of 1.84 MB raw, and church-website into one file per
page script plus a shared chunk. Three rounds of five cold visits from the fleet
box, median (p95) in seconds:

| app            | released as    | files in round 1 | page → last file, three rounds        |
| -------------- | -------------- | ---------------: | ------------------------------------- |
| vale           | bundled        |                4 | 1.78 (1.98), 2.03 (2.43), 1.79 (2.10) |
| vale           | hashed, packed |                2 | 0.71 (2.55), 0.44 (0.66), 0.62 (0.65) |
| church-website | bundled        |                4 | 0.96 (1.74), 0.76 (1.07), 0.49 (0.70) |
| church-website | hashed, packed |                5 | 0.53 (2.22), 0.29 (0.52), 0.42 (0.49) |

A hashed page loads faster than a bundled one once its pack is kept, so every
space's apps release their scripts as hashed modules
(`HASHED_MODULES_SPACES =
"*"`). The first cold visit after a release loads the
modules while the pack is made (4.5 s for Vale, above).
