## Rendering with `@yaks/stage` and `@yaks/voxel`

`@yaks/stage` supplies Three.js presentation: `/render` for a renderer and frame
scheduling, `/cam` for camera intent, `/aim` for picking, and `/ears`, `/sound`,
`/samples` and `/bus` for positional sound and volume, and `/sky` for a sky with
a sun, stars, daylight and haze that follow a time of day. It knows no voxels or
graph. You supply geometry, collision callbacks, clip URLs and camera values.

`@yaks/voxel` turns grids and boxes into packed quads. Its root and geometry
subpaths are safe in a worker. **`@yaks/voxel/three`** renders voxels with
Three.js: `geometry` adapts packed quads to Three.js, `soft` supplies voxel
material, box-part helpers assemble rigs, and `puppet` animates a supplied rig.
Those rendering imports belong in the page, not a worker mesher.

`@yaks/voxel/walker` walks a body over voxel ground: give `walk` or `stride` a
`Ground` that answers your game's floors, walls and water, and keep the body it
returns in the page graph.

Holdfast's **look**, `look.ts`, is the module that draws and picks the
battlefield. It imports `renderer` from `@yaks/stage/render`, `geometry`, `soft`
and `puppet` from `@yaks/voxel/three`, and ordinary Three.js from `three`.
`createLook(canvas)` returns `draw`, `pick`, `sound` and `dispose`. `main.ts`
hands `draw` a graph snapshot, run id, selected site, shared time and camera
values. The look holds GPU and audio handles; it keeps no copy of the game
state. Replacing it should leave `rules.ts`, spending receipts and saved runs
unchanged. Dispose its resources and the controls when the page leaves.

`followScene` from `@yaks/stage/scene` is the lit scene and following camera for
a game that has no look of its own: hand it the game's world and actor meshes
and draw the player's pose from the page graph each frame. It lowers quality on
slow frames.

For voxels, build each mesh from boxes the app authors:
`cuboids(out(), boxes, size)` and `pack` from `@yaks/voxel`, then
`geometry(packed)` and the `soft(...)` material from `@yaks/voxel/three`. Give
those meshes to the scene. The compiler shares the same Three.js module across
the scene and these packages.

### Memory on a phone

A phone ends a page that holds too much memory, and the page gets no error to
report. Stream music with `song(ctx, into)` from `@yaks/stage/song`: three
minutes of stereo decoded whole is about 65 MB. In a streamed voxel world, give
a phone one worker (`size: 1` on `pool`), a shorter sight and nearer `rings` on
`streamer`, so fewer chunks are held at the finest detail.

`loading({ say })` from `@yaks/game/loading` tells you about a page that died
this way: call it first, call what it returns once the player can move, and the
next open says `died` with the seconds the last one had loaded for.
