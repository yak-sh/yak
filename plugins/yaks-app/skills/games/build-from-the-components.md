## Build from the components

A game imports its parts from the toolkit's packages; it never copies them.
Declare each package as a `"platform"` dependency in package.json (see
[Platform dependencies](platform-dependencies-and-vocabulary.md#platform-dependencies-and-vocabulary)).
The game's own files hold its world, its rules and its interface.

- **`@yaks/stage/scene`**: `followScene(canvas, world, actor, {blocked, sky})`
  is a lit Three.js scene around your world and actor meshes, with a camera that
  follows the player. `draw(pose, intent, dt, elapsed)` places the actor at its
  `{x, y, z, yaw}` pose, steers the camera, and on slow frames sheds pixels and
  then shadows. `pick(x, y)` answers the ground point under a tap, for moving by
  tapping where to go. `dispose()` frees its meshes.
- **`@yaks/stage/pace`**: `pageLoop(frame, dispose)` calls
  `frame(now, dt,
  elapsed)` every animation frame, rests while the page is
  hidden, and runs `dispose` when the page is left.
- **`@yaks/game/page`**: `page({words})` opens the app's vocabulary in a graph
  in the page, with the page-only words you pass.
- **`@yaks/game/screen`**: the full-viewport game screen and the fullscreen
  button ([Fullscreen play](fullscreen-play.md#fullscreen-play)).
- **`@yaks/game/controls`**: keyboard, mouse, touch stick and gamepad input as
  actions you name
  ([Input controls](input-controls-and-the-hud.md#input-controls-and-the-hud)).
- **`@yaks/game`**: rules over values: `fixedStep` for a frame-driven game,
  `blow` and `hpOf` for fights, `aStar` for paths, and more
  ([Game rules](game-rules-with-yaksgame.md#game-rules-with-yaksgame)).
- **`@yaks/game/hud`**: `Party` (a health bar for each player or foe), `Stats`,
  `Grid` and `Stick`, painted from values you supply.
- **`@yaks/game/party`**: `partyPanel(watch, lists)` paints `Party` lists into
  the HUD's `#party` from a live watch on every change, adding `#party` when the
  page has none.
- **`@yaks/game/rooms`**: `rooms(rules)` is the app worker's `fetch` for live
  rooms: invitation-only rooms of four seats unless your rules' `seats` says
  another number, each seat bound to the browser that took it, and an action
  written only when your rules accept it.
- **`@yaks/game/room`**: the page's side of a room: `hostRoom()`,
  `joinRoom(room, invite)`, `linkedRoom()` for the room and invitation in the
  page's address, `inviteLink(member)`, and `connectRoom(seat, line)` for the
  room's watch.
- **`@yaks/voxel/three`**: voxel meshes from boxes
  ([Rendering](rendering-with-yaksstage-and-yaksvoxel.md#rendering-with-yaksstage-and-yaksvoxel)).

Use the 3D scene by default. Use voxels for a voxel game, and a 2D canvas or SVG
on the same screen for card games, puzzle grids or a requested 2D view.

### The page's graph and the game loop

`page` gives the page a graph. Use `ent(eid)` for indexed reads, `watch` for
projections and `mutate` for batches. Declare page-only components, such as the
player's pose, as `sync: none` and use local watches with `{remote: false}`.
Apply a frame simulation batch per `fixedStep` step or a turn batch per accepted
action. A solo 3D game is these parts joined:

```ts ignore
import { fixedStep } from '@yaks/game'
import { listen } from '@yaks/game/controls'
import { page } from '@yaks/game/page'
import { fullscreenButton, screenStyle } from '@yaks/game/screen'
import { pageLoop } from '@yaks/stage/pace'
import { followScene } from '@yaks/stage/scene'
import { field, hero } from './world.ts' // the game's meshes
import { move, words } from './rules.ts' // the game's pose and how it moves

screenStyle(document)
let stop = fullscreenButton(document.querySelector('#fullscreen'), reportError)
let canvas = document.querySelector('canvas')
let front = await page({ words })
let scene = followScene(canvas, field(), hero())
let player = { eid: crypto.randomUUID() }
let controls = { eid: crypto.randomUUID() }
await front.mutate([
  { entity: player, Pose: { x: 0, y: 0, z: 0, yaw: 0 } },
  { entity: controls, Controls: {} },
])
let hands = listen(canvas, canvas, () => false, {
  axes: { KeyW: [0, 1], KeyS: [0, -1], KeyA: [-1, 0], KeyD: [1, 0] },
  turns: {},
  keys: {},
  cursor: (x, y) => [x, y],
  get: () => front.ent(controls.eid),
  onChange: (bundle) => void front.mutate([bundle]),
})
let remainder = 0
pageLoop((_now, dt, elapsed) => {
  let intent = hands.read(dt)
  let plan = fixedStep(elapsed * 1000, remainder)
  remainder = plan.remainder
  for (let i = 0; i < plan.steps; i++) {
    let pose = move(front.ent(player.eid).Pose, intent.move, plan.dt / 1000)
    void front.mutate([{ entity: player, Pose: pose }])
  }
  scene.draw(
    front.ent(player.eid).Pose,
    { ...intent, snap: false },
    dt,
    elapsed,
  )
}, () => {
  stop()
  hands.dispose()
  front.close()
  scene.dispose()
})
```

### Live rooms

For multiplayer, create the app with `access: 'private'`. The app's worker
serves its rooms, with your rules, and the page joins one:

```ts ignore
// worker.ts, beside a wrangler.json, with rules.ts shared with the page
import { rooms } from '@yaks/game/rooms'
import { act, line, open, relay, seat } from './rules.ts'

export default { fetch: rooms({ line, open, seat, act, relay }) }
```

- `line(room)` is the query for the rows the room shows its seats, the same on
  the page and in the worker. Keep every row of a room pointing at the room,
  such as `play_pawn{room}`. Never name `game_room` in it: that row, which
  `@yaks/game` declares, holds the invitation's digest and the seats.
- `open(member)` answers the rows a new room starts with, such as its first
  turn; `seat(member, order)` the rows a seat brings, such as its piece.
- `act(member, seats, rows, action, random)` answers the batch an action writes,
  or throws `RoomRefused` with words for the player. Guard the turn with `$was`,
  so of two answers to one turn only the first lands.
- `relay(member, bundle)` passes on a seat's peer component, such as where it
  points, rebuilt from its seat. Use peer components for frequent motion, with
  an appropriate `pace`.
- `seats` is how many seats a room has, 4 when left out.

The worker answers `room`, the address an invitation opens, with `room.html`
(set `ROOM_PAGE` in wrangler.json's `vars` for another page), and serves the
manifest and icons to a signed-out guest. The app's other files stay private, so
list each stylesheet, picture, sound and `copy.json` the room page loads in
`assets.public`; its scripts load without being listed:

```json
{ "assets": { "public": ["theme.css", "copy.json", "art/"] } }
```

Anyone with a listed file's address can read it, so list only what a stranger
may see. Only an owner of the app or an editor hosts. On the page, join the room
the address names or host one, then watch it:

```ts ignore
import {
  connectRoom,
  hostRoom,
  joinRoom,
  linkedRoom,
  rememberRoom,
} from '@yaks/game/room'
import { partyPanel } from '@yaks/game/party'
import { line, party } from './rules.ts'

let { room, invite } = linkedRoom()
let member = room ? await joinRoom(room, invite) : await hostRoom()
rememberRoom(member.room)
let { front, watch } = await connectRoom(member, line(member.room))
partyPanel(watch, (rows) => party(rows, member))
```

Keep the watch as the source of room state. It delivers the room as it is,
accepted turns, and the whole room again on every reconnect. Use `watch.ready`
to enable turn controls after the first rows arrive and `watch.refused` to show
a refusal. Room reads on a timer or after each action are unnecessary. Send an
action with `postRoom(roomPath(member.room) + 'action', action)`. The host's
**Copy invite** copies `inviteLink(member)`; **Invite a friend** sends the same
link with `friends` ([Inviting friends](inviting-friends.md#inviting-friends)).
A host who comes back gets a new link, and the ones already shared keep working.
To shut those out, `postRoom(roomPath(member.room) + 'invite')` answers a new
`invite`; set `member.invite` to it, or `inviteLink` keeps copying the old link.

In a fight, show every player's and foe's health with `partyPanel`, and let a
player move by tapping where to go, strike a foe beside them, and revive a
knocked-out ally; never add arrow buttons. Keep health as a ledger: a row per
hit, summed by `hpOf`, and a revive starts a new life, so health is never
stored.

`app_preview` draws a 3D game's WebGL, so read its screenshot to see the scene.
It draws on the CPU there: give a scene that appears late a `{wait}` step, and
read no frame rate off it.

Use `app_preview({app, steps: [{tap: '#host'}]})` to try the host button in the
draft. Use the selector from your page. Draft actions stay on the preview
branch. After releasing, use `app_preview({app, released: true, steps: [...]})`
when you need the private host view. The browser is signed in as you and the
actions use live data. For a signed-out guest, open the game invitation in a
fresh Playwright context in the sandbox. For a direct sandbox check of a draft,
use the link from `app_preview({app, screenshot: false})` as returned, including
its `~` segment. Every browser that opens a draft's link is the same player, the
host, so try a second seat after releasing, with a signed-out context for each
guest.

With two players, disconnect the guest while the host takes a turn. The guest
should see the new turn on the same seat when the socket reconnects. If a
sandbox browser stays on Connecting, check the first subscription frame in a
regular browser or with a WebSocket client. A socket URL shows the attempted
handshake.
