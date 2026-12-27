# @yaks/chart

A chart of days drawn as a PNG, for a letter. A mail client draws no SVG and
fetches what it shows, so a chart here is an image drawn from its address alone:
the door that serves it reads nothing and needs no sign-in.

A chart has a few bars a day, one line in a band of its own above them, and each
series' headline number in place of a dense axis. It is drawn on a clear ground
in colours that read on a light page and a dark one, at three pixels a unit for
a phone's screen. A last day that is not over is `unfinished`: its bars are
outlined and marked "today, so far", and the line stops the day before.

A series' colour says what it is, the same in every chart (`COLOURS`): work that
came `in`, work `done`, what was set `aside`, and the `line`.

```ts
import { address, read, serve } from '@yaks/chart'
import { equal } from '@yaks/testing'

let plot = {
  title: 'Tasks',
  from: '2026-12-26',
  bars: [
    { name: 'Filed', role: 'in' as const, values: [3, 1], head: '4' },
    { name: 'Done', role: 'done' as const, values: [2, 0], head: '2' },
  ],
  line: {
    name: 'Open now',
    role: 'line' as const,
    values: [9, 10],
    head: '10',
  },
  unfinished: true,
}
equal(read(new URLSearchParams(address(plot))), plot)
let image = await serve(new URL(`https://c.test/chart.png?${address(plot)}`))
equal(image.headers.get('content-type'), 'image/png')
```

| Export      | What it is                                                                    |
| ----------- | ----------------------------------------------------------------------------- |
| `.`         | `draw`, `image` and `serve`, with everything `./address` has                  |
| `./address` | `Plot`, `address`, `read`, `day` and `said`: a chart as data, drawing nothing |
| `./raster`  | A canvas of pixels that fills outlines with smooth edges                      |
| `./type`    | Words on a canvas, set in Inter                                               |

A package that computes a chart imports `./address` alone, as
[@yaks/task](../task)'s burn-down does; the door that draws it imports `.`, as
[@yaks/tracker](../tracker)'s `/chart.png` does.

The letters are Inter's outlines (inter.json), Copyright (c) 2016 The Inter
Project Authors, under the SIL Open Font License 1.1 (INTER-LICENSE.txt).
