# @yaks/stage

Three.js presentation primitives over values: draw ordinary geometry, orbit a
camera, pick ground and objects, and play positional sound. A stage knows
neither a graph nor a game's world. The app reads its graph and hands it
geometry, animation, collision callbacks, clip URLs and volume values.

## A frame and a camera

```ts
import { pace } from '@yaks/stage'
import { groundRay } from '@yaks/stage/aim'

let draw = pace()
console.log([0, 8, 17, 25, 34].filter((t) => draw(t, 60))) // [0, 17, 34]
let point = groundRay(
  { x: 0, y: 4, z: 0 },
  { x: 0, y: -0.5, z: 0.5 },
  () => 0,
)
console.log(point) // { x: 0, y: 0, z: 4 }
```

`/render` creates a WebGL renderer. `frameLoop` (in `/pace`, which imports no
Three.js) schedules the next frame and supplies both elapsed seconds and a
simulation step capped at 50 ms; the page decides when to start it.
`pageLoop(frame, dispose)` starts it for a page: it rests while the page is
hidden, so the first frame back is not one long frame, and runs `dispose` once
when the page is left for good. `keepUp(quality(renderer, sun, scene, density))`
lowers pixel density and then shadows over successive slow windows. Call it only
while the app wants frame performance measured.

`/scene` is a lit scene with a camera that follows the player:
`followScene(canvas, world, actor, {blocked, sky})` adds the caller's world and
actor meshes under a sky and a sun. `draw(pose, intent, dt, elapsed)` places the
actor at a `{x, y, z, yaw}` pose, steers the camera by a camera intent, and
lowers quality on slow frames. `pick(x, y)` answers the ground point under a
screen position, for tapping where to go. `dispose()` frees every mesh it holds
and the renderer.

`/cam` takes a camera state and a small camera intent, not an input controller.
`aim` takes a `blocked(point)` callback and an optional minimum pitch. The app
owns terrain, walls and indoor policy. `/aim` intersects a ray with a supplied
heightfield or a collection of bounding spheres.

## A sky

`/sky` puts an open sky over a scene: `skyOf(scene, {looks, ground, haze})` adds
a dome with the sun and, at night, stars, the sun that casts the shadows, the
light the sky and ground give back, and the haze the distance fades into. Each
frame `tick(time, focus, tint)` moves it all to a time of day from 0, midnight,
through 0.5, noon, and answers the sun's direction, colour and strength and how
dark it is. `haze(density)` draws the haze in and `dispose()` takes the sky out
of the scene. The colours through the day are data (`Daylight`, `DAYLIGHT` by
default); `lightAt` and `darkness` read them without a scene.

## Geometry and animation

- `/instances`: batches of repeated ordinary `THREE.BufferGeometry`, keyed by a
  model-key function the caller supplies. Templates return a promise of owned
  geometry; stage retains it while prepared or drawn placements need it,
  disposes it after the last placement leaves. Attribute arrays and upload
  callbacks remain the caller’s policy. A template finishing after disposal is
  disposed too.
- `/fx`, `/air`, `/halo`, `/flames`: particles, projected labels, glow,
  instanced air and flames. The app supplies colors, textures and motion.

## Sound

`/ears` spatializes audio relative to a camera. `/sound` manages sources that
follow their emitters. `/samples` loads clips by URL, plays one-shots and loops,
and falls back to a supplied voice when a clip is unavailable. `/bus` controls
volume by kind from supplied settings and an optional change callback; it never
chooses where settings are persisted.

Three.js is an ordinary npm dependency shared by the page and stage. Stage has
no voxel, graph or application dependencies. Points are plain `[x, y, z]`
values. Voxel materials, packed-quad geometry, box rigs and puppets live in
`@yaks/voxel/three`, and baked lamp light in `@yaks/voxel/light`. The platform
compiler serves the exports declared for the browser in `package.json`. An app
opts in with `"@yaks/stage": "platform"` in its `package.json` dependencies.

Mossvale (`apps/vale`) is a consumer. Its vocabulary, saved heroes, world,
procedural voices and design subscriptions remain in the app, as do its water
and chunk streaming.
