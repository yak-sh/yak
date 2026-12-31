# @yaks/stage

Three.js scenes, skies, effects, instancing, orbit cameras, picking and
positional sound over values the caller supplies. A stage knows neither a graph
nor a game's world: the app reads its own data and hands over geometry,
animation, collision callbacks, clip URLs and volume values.

## Terms

A **camera intent** (`CameraIntent`) is what the person asked of the camera this
frame: orbit, turn, zoom, look, snap. A **camera** (`Cam`) is where it stands:
yaw, pitch, distance and the point it follows. A **template** makes the geometry
for one kind of thing, and a **placement** (`Place`) is one copy of it at a
point. A **voice** is one sound: how long, how loud, and how to play it. The
**ears** (`Ear`) are where a sound is heard from, and a **bus** is one volume
control.

| Export                                   | What it offers                                                |
| ---------------------------------------- | ------------------------------------------------------------- |
| `@yaks/stage`                            | `render`, `pace`, `cam` and `aim` together                    |
| `/pace`                                  | `pace`, `frameLoop`, `pageLoop`                               |
| `/render`                                | `renderer`, `keepUp`, `quality`, `frameLoop`, `paintPortrait` |
| `/scene`                                 | `followScene`                                                 |
| `/sky`                                   | an open sky over a scene                                      |
| `/cam`                                   | the orbit camera                                              |
| `/aim`                                   | rays against a heightfield and spheres                        |
| `/instances`                             | repeated geometry                                             |
| `/fx` `/air` `/halo` `/flames` `/flares` | particles, labels, weather, glow, fire and brief light        |
| `/ears` `/sound`                         | positional sound                                              |
| `/samples` `/bus`                        | recorded clips and volume                                     |

## Frames

`pace()` answers whether to draw this frame at the rate the player chose.
`frameLoop` schedules the next frame and supplies both elapsed seconds and a
simulation step capped at 50 ms. It imports no Three.js.

```ts
import { frameLoop, pace } from '@yaks/stage/pace'
import { equal } from '@yaks/testing'

let draw = pace()
equal([0, 8, 17, 25, 34].filter((t) => draw(t, 60)), [0, 17, 34])

let seen: number[] = []
let loop = frameLoop((_, dt, elapsed) => seen.push(dt, elapsed), 0, () => {})
loop(200)
equal(seen, [0.05, 0.2])
```

`pageLoop(frame, dispose)` starts that loop for a page. It rests while the page
is hidden, so the first frame back is not one long frame, and runs `dispose`
once when the page is left for good. It answers a function that stops it now.

```ts
import { pageLoop } from '@yaks/stage/pace'
import { equal } from '@yaks/testing'

let listener = { addEventListener() {}, removeEventListener() {} }
let done = 0
let leave = pageLoop(() => {}, () => done++, {
  ...listener,
  requestAnimationFrame: () => 1,
  cancelAnimationFrame: () => {},
  document: { ...listener, hidden: false } as unknown as Document,
  performance: { now: () => 0 } as Performance,
})
leave()
equal(done, 1)
```

### What frames cost

`meter()` from `@yaks/stage/meter` keeps the latest frames' lengths: hand
`frame` each painted frame's milliseconds, and `read` answers the mean rate, the
mean length and the length 95 in 100 come in under. `shapeBytes(scene)` adds up
the geometry a scene holds. Clear the meter when the page is hidden.

## A followed scene

`followScene(canvas, world, actor, { blocked, sky })`, from `/scene`, is a lit
scene with a camera that follows the player, under a sky and a sun.
`draw(pose, intent, dt, elapsed)` places the actor at a `{x, y, z, yaw}` pose,
steers the camera, renders, and lowers quality on slow frames. `pick(x, y)`
answers the ground point under a screen position, for tapping where to go.
`dispose()` frees every mesh it holds and the renderer.

```ts ignore
// Needs a canvas and WebGL.
import { followScene } from '@yaks/stage/scene'

let stage = followScene(canvas, world, actor)
stage.draw({ x: 0, y: 0, z: 0, yaw: 0 }, intent, dt, elapsed)
let target = stage.pick(event.clientX, event.clientY)
stage.dispose()
```

`renderer(canvas, width, height, density)`, from `/render`, is the WebGL
renderer it uses. `keepUp(quality(renderer, sun, scene, density))` lowers pixel
density and then shadows, one step for each slow window of frames. Call it only
while the app wants frame performance measured.

```ts
import { keepUp } from '@yaks/stage/render'
import { equal } from '@yaks/testing'

let eased: string[] = []
let keep = keepUp(
  [() => eased.push('pixels'), () => eased.push('shadows')],
  1, // seconds in a window
)
for (let i = 0; i < 4; i++) keep(0.25) // 4 frames a second is slow
equal(eased, ['pixels'])
```

Use `paintPortrait(renderer, scene, camera, canvas)` from `/render` to draw a
portrait into a 2D canvas without a second WebGL context. Call it when the
portrait changes, before drawing the world for that frame. The canvas's CSS size
determines the portrait's size. `paintPortrait` restores the viewport, scissor
and camera aspect, and returns `false` if it cannot draw into the canvas at the
current pixel ratio.

## A sky

`ripples` from `/sky` is a GLSL snippet for water shaders. Mix the water color
toward the reflected sky by `ripple(world.xz, seconds, distanceToCamera)`. Set
the shader's seconds with `loop(now)`, also from `/sky`: a 32-bit float cannot
hold the time since 1970 closely enough to animate from.

`skyOf(scene, { looks, ground, haze })`, from `/sky`, puts an open sky over a
scene: a dome with the sun and, at night, stars, the sun that casts the shadows,
the light the sky and ground give back, and the haze the distance fades into.
Each frame `tick(time, focus, tint)` moves it all to a time of day from 0,
midnight, through 0.5, noon, and answers the sun's direction, color and strength
and how dark it is. `haze(density)` draws the haze in, and `dispose()` takes the
sky out of the scene. The colors through the day are data (`Daylight`,
`DAYLIGHT` by default); `lightAt` and `darkness` read them without a scene.

```ts
import { darkness, DAYLIGHT, lightAt, skyOf } from '@yaks/stage/sky'
import { equal } from '@yaks/testing'
import * as THREE from 'three'

equal([darkness(0), darkness(0.5)], [1, 0])
equal(lightAt(DAYLIGHT, 0.5).lux, 2.7)

let scene = new THREE.Scene()
let sky = skyOf(scene, { haze: [40, 120] })
equal(sky.tick(0.5, new THREE.Vector3()).dark, 0)
sky.haze(2)
equal([sky.fog.near, sky.fog.far], [20, 60])
sky.dispose()
equal([scene.children.length, scene.fog], [0, null])
```

## The camera

`steer` turns the camera by a camera intent, or swings it behind the actor when
asked to `snap`. `aim` puts a Three.js camera where it says, pulling in at once
when `blocked(point)` is true and easing back out. The app owns terrain, walls
and indoor policy.

```ts
import { aim, bearing, type Cam, steer } from '@yaks/stage/cam'
import { equal } from '@yaks/testing'
import * as THREE from 'three'

let cam: Cam = {
  yaw: 0,
  pitch: 0.4,
  dist: 9,
  reach: 9,
  x: 0,
  y: 0,
  z: 0,
  shake: 0,
  snap: false,
  orbiting: false,
  lift: 0,
}
let intent = {
  orbit: [0, 0] as [number, number],
  turn: 0,
  zoom: 0,
  look: false,
  snap: false,
  faceMove: false,
}
steer(cam, { ...intent, orbit: [-Math.PI / 2, 0] }, 0, 1 / 60)
equal(bearing(cam.yaw), 90) // from the west, looking east

let camera = new THREE.PerspectiveCamera()
aim(cam, camera, new THREE.Vector3(), (p) => p.length() > 5, 1 / 60)
equal(cam.reach < 5, true) // a wall 5 m out pulls it in
```

## Picking

`/aim` intersects a ray with a heightfield the caller supplies, or with a
collection of bounding spheres. `pickRay` takes a ray of length 1.

```ts
import { cursor, groundRay, landing, pickRay } from '@yaks/stage/aim'
import { equal } from '@yaks/testing'

equal(cursor(400, 300, 800, 600, false), [0, 0]) // the middle of the screen
let from = { x: 0, y: 4, z: 0 }
let ray = { x: 0, y: -0.5, z: 0.5 }
equal(groundRay(from, ray, () => 0), { x: 0, y: 0, z: 4 })
equal(landing({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 10 }, 4).z, 4)
let marks = [{ eid: 'a', body: { x: 0, y: 2, z: 2 }, radius: 1 }]
let unit = { x: 0, y: -Math.SQRT1_2, z: Math.SQRT1_2 } // length 1
equal(pickRay(marks, from, unit)?.eid, 'a')
```

## Repeated geometry

`instances(scene, material, template, modelKey, family)`, from `/instances`,
draws every placement of one model as one instanced mesh. A template returns a
promise of geometry it hands over: stage keeps it while prepared or drawn
placements need it and disposes it after the last one leaves, or at once if it
finishes after disposal. Attribute arrays and upload callbacks stay the
caller's.

```ts
import { instances } from '@yaks/stage/instances'
import { equal } from '@yaks/testing'
import * as THREE from 'three'

let scene = new THREE.Scene()
let trees = instances(
  scene,
  new THREE.MeshBasicMaterial(),
  () => Promise.resolve(new THREE.BoxGeometry()),
  (kind) => kind,
  (kind) => kind,
)
let held = trees.prepare([
  { kind: 'oak', seed: 0, turn: 0, at: [0, 0, 0] },
  { kind: 'oak', seed: 0, turn: 0, at: [4, 0, 0] },
], true)
await held.ready
held.draw('chunk-0')
equal((scene.children[0] as THREE.InstancedMesh).count, 2)
held.release()
trees.drop('chunk-0')
equal(scene.children.length, 0)
trees.dispose()
```

## Effects

`bits` (`/fx`) is a pool of little cubes that fly and fall, `airOf` (`/air`)
keeps weather drifting round a point, `flames` (`/flames`) burns the fires in
sight, and `halo` (`/halo`) is the soft glow texture. Glowing bits whiten over
bright ground; `bits(scene, false, 100, { solid: true })` keeps their colors.
The app supplies colors, textures and motion.

```ts
import { airOf } from '@yaks/stage/air'
import { flames } from '@yaks/stage/flames'
import { bits } from '@yaks/stage/fx'
import { halo } from '@yaks/stage/halo'
import { equal } from '@yaks/testing'
import * as THREE from 'three'

let scene = new THREE.Scene()
let here = new THREE.Vector3()
let sparks = bits(scene, true, 16)
sparks.emit(here, 0xffaa00, 4)
sparks.tick(0.016)
equal((scene.children[0] as THREE.InstancedMesh).count, 4)

let burn = flames(scene)
burn(0, here, [{ at: [0, 0, 0], size: 1 }])

let weather = airOf(scene, {
  snow: {
    color: 0xffffff,
    rate: 40,
    spread: 5,
    low: 0,
    high: 4,
    speed: 0.2,
    up: 0,
    fall: 1,
    life: 3,
    size: 0.05,
  },
})
weather.tick(here, 0.1, 'snow')
equal(halo(), halo()) // one shared texture
```

`weatherSpecks(scene, phone)` from `/air` draws rain streaks, snow and dust in a
single point field without creating particles as the view moves. Pass
`tick(focus, secondsElapsed, { rain, snow, dust })` with strengths from 0 to 1.
Clear air skips the draw, and phones use fewer points.

```ts
import { weatherSpecks } from '@yaks/stage/air'
import * as THREE from 'three'

let scene = new THREE.Scene()
let weather = weatherSpecks(scene, true)
weather.tick(new THREE.Vector3(), 1 / 30, { rain: 0.6, snow: 0, dust: 0 })
weather.dispose()
```

`flares(scene, lamps)`, from `/flares`, lights what is around a spell or a blow
for a moment. Its lamps stay in the scene unlit, so make it with the scene and
no flare compiles a shader later. The brightest flares get the lamps.

```ts
import { flares } from '@yaks/stage/flares'
import { equal } from '@yaks/testing'
import * as THREE from 'three'

let scene = new THREE.Scene()
let spells = flares(scene, 1)
spells.light({
  at: new THREE.Vector3(0, 1, 0),
  color: 0xff8a32,
  radius: 4,
  power: 10,
  life: 0.4,
})
spells.tick(0.05)
let lamp = scene.children[0] as THREE.PointLight
equal(lamp.intensity, 10)
spells.tick(0.4)
equal(lamp.intensity, 0)
```

`overlay(layer, camera, under?)`, from `/fx`, is the labels in the page's DOM
over the scene: `plate` keeps one over a moving point, `float` sends a number up
to fade, and `tick` places them each frame.

## Sound

`ear(camera, at?)` stands the ears at the listener, turned the way the camera
looks, and `hear` says where a sound is to them and how loud.

```ts
import { ear, hear } from '@yaks/stage/ears'
import { equal } from '@yaks/testing'
import * as THREE from 'three'

let e = ear(new THREE.PerspectiveCamera(), [0, 0, 0]) // looking down -z
let heard = hear(e, [5, 0, 0])
equal([heard.side, heard.ahead], [1, 0])
equal(hear(e, [50, 0, 0]).gain < heard.gain, true)
```

`sources(context, buses, effects)`, from `/sound`, plays voices at moving
emitters: `make` plays one, `keep` holds one going until let go, and `listen`
moves the ears and sources each frame.

```ts ignore
// Needs Web Audio.
import { sources } from '@yaks/stage/sound'

let bank = sources(context, { effects: context.destination }, 'effects')
bank.listen(ear(camera), new Map([['wolf-1', [4, 0, 2]]]))
bank.make('wolf-1', { dur: 0.5, loud: 1, play: (out) => bark(out) })
```

`/samples` loads clips by URL (`clips().load`), plays one-shots and loops
(`recorded`, `oneShots`, `looping`) and falls back to a supplied voice when a
clip is unavailable. `/bus` is a volume control per kind of sound: the app
supplies the setting and, through `save`, persists it.

A clip is decoded whole, about 0.4 MB for each second of stereo, so keep clips
short. `song(ctx, into)` from `/song` streams a long recording instead: `play`
starts one in place of any other, and `wake`, called from a press's handler,
starts one the browser held back.

```ts
import { bus, duckLevel } from '@yaks/stage/bus'
import { audible, blendLoop } from '@yaks/stage/samples'
import { equal } from '@yaks/testing'

let saved: number[] = []
let music = bus(0.5, { save: (level) => saved.push(level) })
music.set(2)
equal([music.level, saved], [1, [1]])
equal(duckLevel(true), 0.22) // under a higher-priority sound

// Silence at both ends is trimmed, and a loop's end is blended into its start.
let data = new Float32Array([0, 0, 1, 1, 0, 0])
let clip = {
  numberOfChannels: 1,
  length: 6,
  sampleRate: 2,
  getChannelData: () => data,
} as unknown as AudioBuffer
equal(audible(clip), { offset: 1, dur: 1 })
equal(blendLoop(data, 2).length, 4)
```

## Where it runs

Three.js is an ordinary npm dependency shared by the page and stage. Stage has
no voxel, graph or application dependencies, and its sound takes points as
`[x, y, z]`. Voxel materials, packed-quad geometry, box rigs, puppets and baked
lamp light are [@yaks/voxel](../voxel/README.md)'s. The platform compiler serves
the exports `package.json` declares for the browser, and an app opts in with
`"@yaks/stage": "platform"` in its `package.json` dependencies.

## Distance fields and repeated scenery

`surfaceNet(field, low, high, steps)` samples a scalar field once on a grid (2
to 128 steps per axis). Negative values are inside. Leave a positive margin on
all six sides. Features smaller than a cell can disappear. Reuse the indexed
geometry across placements rather than evaluating the field per pixel.

`grove(shape, stamps, wash)` draws one batch of positive-scale placements.
Center the shape in a unit cube. `bend` moves the top in metres, `glow` adds
light, and `turn` is an XYZ rotation in radians. Update `wash.clock` in seconds
and mutate its linear colors before drawing. Set `bands` to zero for continuous
shading and `dapple` from zero to one for moving shade. The mesh owns its
geometry copy and material. Dispose both and the mesh when unloading the batch.

```ts
import { Color } from 'three'
import { grove, surfaceNet } from './mod.ts'
import { equal } from '@yaks/testing'
let bud = surfaceNet((x, y, z) => Math.hypot(x, y, z) - .42, [-.5, -.5, -.5], [
  .5,
  .5,
  .5,
], 8)
let patch = grove(bud, [{
  at: [1, 2, 3],
  size: [1, 1, 1],
  color: 'red',
  bend: .1,
}], {
  clock: 0,
  light: new Color('white'),
  shade: new Color('blue'),
  mist: new Color('gray'),
  near: 5,
  far: 60,
  bands: 3,
  dapple: .4,
})
equal(patch.count, 1)
```
