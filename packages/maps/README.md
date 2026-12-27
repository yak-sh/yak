# @yaks/maps

Maps of OpenStreetMap data in an app's own colours. Every provider is a row of
data rather than code: the tiles a map is drawn from, and the geocoder that
finds where a place is. Switching a host's provider changes which row it names,
and no app.

## Terms

A **provider** is a row of data naming an outside map service. A **tile
provider** supplies the map that is drawn, and a **geocoder** answers where a
place is.

A **tile** is one square of the map at a zoom level, named `z/x/y`. An
**archive** is a PMTiles file holding all of a provider's tiles. The **tile
door** is the request handler that serves an archive from a bucket. A **theme**
is the handful of colours a map is drawn in, and a **lookup** is one question to
a geocoder.

```ts
import { equal } from '@yaks/testing'
import { TILES, TILES_DEFAULT } from '@yaks/maps/providers'
import { PLAIN, style } from '@yaks/maps/style'

equal(Object.keys(TILES), ['protomaps', 'openfreemap'])
let made = style(TILES_DEFAULT, PLAIN, 'https://yaks.app/maps')
equal(
  typeof made == 'string' ? made : made.glyphs,
  'https://yaks.app/maps/fonts/{fontstack}/{range}.pbf',
)
// A provider with a `style` address is drawn as that site styles it.
equal(
  style(TILES.openfreemap, PLAIN, ''),
  'https://tiles.openfreemap.org/styles/liberty',
)
```

## Providers

A **tile provider** is
`map_tiles{name, title, archive, glyphs, style,
attribution, max_zoom, builds}`.
One with `archive` is a PMTiles file in the host's bucket, which the host serves
with the door below; `glyphs` is the key prefix of its label fonts, and `builds`
where a fresh build is downloaded from. One with `style` is a MapLibre style
another site hosts and serves tiles for. The package ships two as JSON
(`TILES`):

- `protomaps` (`TILES_DEFAULT`): Protomaps' daily planet build, about 140 GB,
  zoom 0 to 15, served by yaks.app from its own bucket.
- `openfreemap`: OpenFreeMap's public Liberty style, drawn in their look.

A **geocoder** is `geocoder{name, title, search, interval, attribution}`: the
address it is asked at, with `{query}` and `{lang}`, the fewest milliseconds
between two calls, and the credit owed with its answers. `GEOCODERS.nominatim`
is OpenStreetMap's. Its usage policy allows one request a second for a whole
application and asks that results be kept, so a lookup is made once, while an
app is written, and never by a page.

## The tile door

`serve(req, path, door)` from `@yaks/maps/tiles` answers a path under the door's
mount: `/tiles.json` (TileJSON), `/{z}/{x}/{y}.mvt` (one tile, 204 where the
archive has none) and `/fonts/{fontstack}/{range}.pbf`. The host hands it the
provider, a bucket (@yaks/blob's `get`, which an R2 bucket answers), the address
it is mounted at, and where it has them a cache (the Cache API's `match` and
`put`) and a way to finish the cache write after answering. Every answer allows
any origin. The archive's header and directories are kept for the isolate as
values, never promises, and for an hour at most, so a refreshed archive is read
again.

`mapsDoor(req, env)` from `@yaks/maps/door` is that door for a Worker: mounted
at `/maps`, over its `MAPS` bucket and the zone's cache.

`@yaks/maps/testing` makes an archive and a bucket in memory:

```ts
import { equal } from '@yaks/testing'
import { TILES_DEFAULT } from '@yaks/maps/providers'
import { archive, bucket, unique } from '@yaks/maps/testing'
import { serve } from '@yaks/maps/tiles'

let key = unique('planet')
let files = bucket()
files.put(key, archive({ '0/0/0': 'earth' }))
let door = {
  provider: { ...TILES_DEFAULT, archive: key },
  bucket: files,
  base: 'https://example.org/maps',
}
let ask = (path: string) =>
  serve(new Request(`${door.base}${path}`), path, door)

let tile = await ask('/0/0/0.mvt')
equal([tile.status, await tile.text()], [200, 'earth'])
equal((await ask('/1/0/0.mvt')).status, 204)
```

A door answers 503 until the archive is in the bucket.

yaks.app mounts it at `https://yaks.app/maps` (workers/yak/maps.ts).

## Styles and themes

`style(provider, theme, base, lang?)` from `@yaks/maps/style` is the MapLibre
style for an archive provider in a theme, its tiles and fonts read from the door
at `base`, or the style address of a provider another site hosts. A `Theme` is
the kit theme's colours resolved: `bg`, `surface`, `border`, `text`, `muted`,
`accent`, and `font`. `flavor(theme)` makes the Protomaps flavor: land is `bg`,
water and parks are tints of it toward blue and green, roads are `border`, place
names `text` and `muted` over a halo of `bg`. The style draws no icons, since
Protomaps' sprites are coloured per flavor: points of interest are left out, and
a shield or a town's dot is drawn as its words.

`themeOf(el)` from `@yaks/maps/theme` reads the theme in force at an element of
a page, each custom property resolved to `#rrggbb` as the page draws it, so
`light-dark()` and `oklch()` arrive as the colour the person sees.

```ts
import { equal } from '@yaks/testing'
import { hex, mix, rgb } from '@yaks/maps/color'

equal(rgb('rgb(255, 0, 0)'), [255, 0, 0])
equal(hex([255, 0, 0]), '#ff0000')
equal(mix('#000000', '#ffffff', 0.5), '#808080')
```

`@yaks/maps/color` is the colour arithmetic a flavor is made with.

## Drawing

`<Place at label zoom directions>` (`@yaks/maps/Place`) is one place on a still
map, with a pin in the accent colour, its label, the credits behind an ⓘ in the
map's corner that opens on tap, and a directions link to OpenStreetMap's
planner. `<Map center zoom pins title>` (`@yaks/maps/Map`) is a map a person
moves, with a pin for each `{at, label}` given; it moves with two fingers or a
modifier key, so a page scrolls past it. Both hand the MapLibre map to `onMap`
once drawn. `at` and `center` are `[longitude, latitude]`. `draw(el, drawing)`
from `@yaks/maps/draw` is what both are made of. MapLibre is imported only when
a page draws its first map, and the few rules it needs are put in the page then,
with the frame's, as one `<style>`.

Apps name it `"@yaks/maps": "platform"` in package.json; yaks.app's guide page
is plugins/yaks-app/public/docs/maps.md.

`directions(at)` is the directions link `<Place>` shows:

```ts
import { equal } from '@yaks/testing'
import { directions } from '@yaks/maps/draw'

equal(
  directions([32.58, 0.43]).startsWith('https://www.openstreetmap.org/'),
  true,
)
```

The components take their props as below. A page needs a DOM and MapLibre to
draw them, so this example is not run:

```ts ignore
import { createElement as h } from 'react'
import { Map } from '@yaks/maps/Map'
import { Place } from '@yaks/maps/Place'

h(Place, { at: [32.58, 0.43], label: 'Masooli', zoom: 14 })
h(Map, { center: [32.58, 0.43], pins: [{ at: [32.58, 0.43] }] })
```

## Lookups

`lookup(geocoder, words, host, lang?)` from `@yaks/maps/lookup` answers where
the words are: the kept answer when there is one, else the geocoder's, kept
before it is answered, nothing found included. An answer is
`geocode{provider, query, lat, lng, address, at}`, its eid derived from the
provider and the words as `queryOf` writes them (`geocodeEid`). The host lends
`read`, `keep` and `fetch`, and may lend a `clock` and an `observe`
([@yaks/outside](../outside/README.md)). Calls to a geocoder from one isolate
are paced by its `interval`, and one it fails on its own side is asked again, up
to twice. yaks.app keeps the answers in its directory and asks through the
`place_find` tool (`@yaks/maps/tools`), whose host lends the graph answers are
kept in.

The second lookup of the same words reads the kept answer:

```ts
import { equal } from '@yaks/testing'
import { type Geocode, lookup } from '@yaks/maps/lookup'
import { GEOCODERS } from '@yaks/maps/providers'

let kept = new Map<string, Geocode>()
let calls = 0
let host = {
  read: async (provider: string, query: string) =>
    kept.get(`${provider} ${query}`) ?? null,
  keep: async (answer: Geocode) => {
    kept.set(`${answer.provider} ${answer.query}`, answer)
  },
  fetch: async () => {
    calls++
    return Response.json([
      { lat: '0.43', lon: '32.58', display_name: 'Masooli' },
    ])
  },
}

let first = await lookup(GEOCODERS.nominatim, ' Masooli,  Uganda', host)
equal([first.query, first.lat, first.lng], ['masooli, uganda', 0.43, 32.58])
await lookup(GEOCODERS.nominatim, 'masooli, uganda', host)
equal(calls, 1)
```

## Refreshing the archive

```sh
deno run -A packages/maps/refresh.ts [provider] [--date YYYYMMDD] [--fonts-only]
```

copies the label fonts from protomaps/basemaps-assets and the provider's newest
build (today's, or the newest of the week before) into the `yak-maps` bucket
with rclone. The archive is a multipart upload that replaces the object only
once it is whole. The S3 credentials are yak.sh's vault secrets
`MAPS_R2_ACCESS_KEY_ID` and `MAPS_R2_SECRET_ACCESS_KEY`, a token for that bucket
alone, handed to rclone in its environment.

## Record maps, year slider and explorer

For record maps, pass `points={[{id, at}]}` and `onPoint(id)` to `Map`. Changing
the points refreshes the layer without moving the map. Pass
`overlay={{url, corners, opacity}}` to place an image below those points. Supply
its four corners as longitude/latitude pairs, starting at top left and
proceeding clockwise. Opacity runs from zero to one.

`<YearSlider range year initial onYear>` from `@yaks/maps/YearSlider` lets a
person scrub across an inclusive year range, enter a year directly, or choose
all years. The app applies the selected year to its own records.

`@yaks/maps/MapExplorer` combines clickable pins, named place layers, the year
slider, a place list and registered image overlays. Pass `fill: true` in a sized
pane such as `AppShell.Main` with `mod="canvas"`. The map fills the pane and its
controls float over it. Embedded maps have their own height and allow the page
to scroll over them. Give it dated place groups, the available layers and
images, the initial settings, and a renderer for the selected place.

## People's routes

Pass an `events(groups)` function to `MapExplorer` to offer dated routes
alongside the place list. Each event names a person and a place, with a year,
label and coordinates. In a route view the year shows the events up through that
year. `tracksThrough` groups and sorts the events, and `trackLayers` draws them
on a map with a label, hover details and a selection callback.

```ts
import { equal } from '@yaks/testing'
import { tracksThrough } from '@yaks/maps/tracks'

let event = { person: 'ada', name: 'Ada', label: '', place: '', placeId: '' }
let events = [
  { ...event, id: 'b', year: 1902, at: [1, 1] as [number, number] },
  { ...event, id: 'a', year: 1890, at: [0, 0] as [number, number] },
]
equal(tracksThrough(events, 1895)[0].events.map((e) => e.year), [1890])
equal(tracksThrough(events, null)[0].events.map((e) => e.year), [1890, 1902])
```
