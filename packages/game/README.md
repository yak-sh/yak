# @yaks/game

Game rules, a full-viewport screen, browser controls, HUD parts and live rooms,
for a game to import. It holds no game world: each game reads its graph, passes
values, and writes the result in its own batch.

## Terms

- The **rules** are the pure functions the root and `@yaks/game/rules` export:
  no DOM, graph or timers, so they are safe in a browser or a Worker.
- A **status** is a lasting effect on one target (`Status`); an **area** is one
  planted on the ground that pulses (`Area`).
- An **anchor** is one owner's mark on the ground, such as a trap or a decoy,
  that the owner's later move uses (`Anchor`).
- A **room** is an invitation-only live game; a **seat** is one browser's place
  in it, and the room's **host** holds the first seat.
- **Room rules** are what an app says about its rooms (`RoomRules`).
- The **HUD** is what is drawn over the game.
- `Controls` is the page-only [component](../graph/README.md#data-model) holding
  input state.

The one component it stores is a room's `game_room{invite, also, seats}`.

## Randomness, levels and motion

```ts
import { hashOf, need, stream, uuidOf } from '@yaks/game'
import { equal } from '@yaks/testing'

let random = stream(hashOf('my-run'))
equal(random(), stream(hashOf('my-run'))())
equal(need(1), 0)
equal(uuidOf('my-run/tower/1'), uuidOf('my-run/tower/1'))
```

`hash`, `rand`, `hashOf`, `uuidOf` and `stream` produce the same values on every
page. `noise` and `fbm` grow smooth fields; `smooth`, `lerp` and `clamp` blend
values. `need`, `maxHp` and `power` provide an optional level curve.

`follow(previous, motion, now, dt)` predicts a peer between packets and eases
corrections. Motion and `now` use milliseconds; `dt` uses seconds. The caller
keeps the returned `Remote` value. Prediction stops after 0.8 seconds without an
update; a teleport over 20 metres starts a new trail. No timers, subscriptions
or mutable game state are hidden in the package.

```ts
import { follow } from '@yaks/game'
import { equal } from '@yaks/testing'

let heard = {
  x: 1,
  y: 0,
  z: 2,
  yaw: 0,
  vx: 0,
  vz: 0,
  vy: 0,
  gait: 'idle',
  at: 0,
}
let peer = follow(null, heard, 1000, 0.016)
equal([peer.x, peer.z], [1, 2])
```

## In an app

Declare `"@yaks/game": "platform"` in package.json dependencies. The hosted
compiler supplies the current package.

## Page graph

`page` from `@yaks/game/page` loads the app's `./api/vocab.json` and composes
the page-only `Controls` component and any vocabulary passed as `words`. It
returns the `@yaks/client` client. Use `ent(eid)` for indexed reads and
`watch(query, { remote: false })` for a compiled local watch. Apply one bundle
batch per simulation step with `mutate`. Components declared as `sync: none`
stay in RAM. Stored components go through the app store.

A 3D game passes input and the current pose to its movement rule, then draws
from a local watch on its pose, such as `Pose{x, y, z, yaw}`, with `followScene`
from `@yaks/stage/scene`. A turn-based game uses the same client to apply a
batch on each action.

In a hosted app `await page()` is enough. Here `fetch` stands in for the app's
`./api/`:

```ts
import { page } from '@yaks/game/page'
import { equal } from '@yaks/testing'

let number = { type: 'number' }
let sent: unknown[] = []
let front = await page({
  api: 'https://game.example/api/',
  fetch: async (request) => {
    if (request.url.endsWith('vocab.json')) {
      return Response.json([{
        $defs: { trail: { component: true, properties: { x: number } } },
      }])
    }
    sent.push(await request.json())
    return Response.json(sent.at(-1))
  },
  words: [{
    $defs: {
      Pose: { component: true, sync: 'none', properties: { x: number } },
    },
  }],
})
let entity = { eid: crypto.randomUUID() }
await front.mutate([{ entity, Pose: { x: 4 }, Controls: { strafe: true } }])
equal(front.watch('.Pose', { remote: false }).value.map((r) => r.Pose), [
  { x: 4 },
])
equal(front.ent(entity.eid)?.Controls, { strafe: true })
equal(sent, []) // neither component leaves the page

await front.mutate([{ entity, trail: { x: 9 } }], { optimistic: false })
equal(sent, [[{ entity, trail: { x: 9 } }]])
front.close()
```

## Loading

A phone ends a page that holds too much memory, and the page gets no error to
report. `loading({ say })` from `@yaks/game/loading`, called before anything
large is made, keeps the seconds loaded so far in the browser's storage and
nothing else. Call what it returns once the player can move: it clears that mark
and says `ready` with the seconds. An open that finds a mark says `died` with
the seconds the last one had reached. Leaving or hiding the page clears it. The
game decides where `say` sends them.

## Friends

A player's yaks.app friends, and inviting one, are every app's:
`@yaks/store/friends-at`, which a page's `./api/client.js` offers as `friends`.
`@yaks/game/friends` re-exports it for games that import it there.

`friendsOver(doors, allow)` takes the app's `query` and `apply`, stand-ins here:

```ts
import { friendsOver } from '@yaks/game/friends'
import { equal } from '@yaks/testing'

let applied: unknown[] = []
let friends = friendsOver({
  query: async (line) =>
    line == '.app_friends'
      ? [{
        entity: { eid: 'me' },
        app_friends: { signed_in: true, allowed: true },
      }]
      : [{
        entity: { eid: 'bea' },
        app_friend: { name: 'Bea', avatar: '', presence: 'online' },
      }],
  apply: async (bundles) => applied.push(...bundles),
}, '/api/allow?at=friends')

let found = await friends.list()
equal(found.kind == 'friends' && found.friends.map((f) => f.name), ['Bea'])
await friends.invite('bea', 'room?room=1', 'invite-1')
equal(applied, [{
  entity: { eid: 'invite-1' },
  friend_invite: { to: 'bea', path: 'room?room=1' },
}])
```

## Live rooms

`rooms(rules)` from `@yaks/game/rooms` is an app worker's `fetch` for
invitation-only rooms. Deploy the app with private access. The app's owner or an
editor hosts a room; a guest joins with the invitation, which the host can
replace, and comes back to the same seat. Each seat is bound to the browser that
took it, reads only the rows `rules.line(room)` names through the room's own
query and socket, and relays only what `rules.relay` passes on. An action writes
the batch `rules.act` answers, or a refusal when it throws `RoomRefused`.
`rules.open` and `rules.seat` give the rows a room and a seat start with. The
room's invitation digests and seats live in `game_room`, which only the worker
reads. A host who comes back gets another invitation from `inviteLink`, and the
links already shared keep working; `postRoom(roomPath(room) + 'invite')` gives
one that shuts the earlier ones out. Set the host's `member.invite` to the
`invite` it returns, or `inviteLink` keeps giving the old link.

`@yaks/game/room` is the page's side: `hostRoom`, `joinRoom`, `linkedRoom` (the
`?room=` and `#invite=` an invitation opens), `rememberRoom`, `inviteLink` and
`connectRoom(seat, line)`, which answers the room's page graph and its watch.
Both modules export `Seat`, `roomPath`, `roomId` and `RoomRefused`, so a rules
module the page and the worker share throws the one refusal both catch.

Here `fetch`, the page's address and its history are stand-ins for a browser's
and the room worker's:

```ts
import { inviteLink, joinRoom, linkedRoom, rememberRoom } from '@yaks/game/room'
import { equal, lend } from '@yaks/testing'

let room = 'a3f19c02-4b00-4000-8000-000000000001'
let page = 'https://game.example/room?room=' + room + '#invite=abc'
let address = ''
let back = [
  lend('document', { baseURI: 'https://game.example/' }),
  lend('location', { href: page }),
  lend('history', {
    replaceState: (_: unknown, __: string, url: URL) => address = url.href,
  }),
  lend(
    'fetch',
    async () =>
      Response.json({ room, seat: 'guest', host: false, invite: 'abc' }),
  ),
]
try {
  let linked = linkedRoom()
  equal(linked, { room, invite: 'abc' })
  let joined = await joinRoom(linked.room!, linked.invite)
  equal([joined.seat, joined.host], ['guest', false])
  rememberRoom(joined.room)
  equal(address, 'https://game.example/room?room=' + room)
  equal((await inviteLink(joined)).href, page)
} finally {
  back.forEach((restore) => restore())
}
```

A room's socket passes on only the frames its seat may send, which `roomFrames`
decides:

```ts
import { roomFrames, seatOf } from '@yaks/game/rooms'
import { equal } from '@yaks/testing'

let rules = {
  line: (room: string) => `.turn.room=${room}`,
  act: () => [],
}
let room = 'a3f19c02-4b00-4000-8000-000000000001'
let seat = seatOf(room, 'browser-1')
equal(seatOf(room, 'browser-1'), seat)

let forward = roomFrames(rules, seat)
let asked = JSON.stringify({ id: 'w', subscribe: rules.line(room) })
equal(JSON.parse(forward(asked)!).acks, true)
equal(forward(JSON.stringify({ id: 'w', subscribe: '.game_room' })), undefined)
```

`partyPanel(watch, lists)` from `@yaks/game/party` paints `Party` lists (a
health bar for each player and foe) into the HUD's `#party` from a live watch,
now and on every change, adding `#party` when the page has none. It answers the
function that stops it and takes the lists down.

```ts
import { partyPanel } from '@yaks/game/party'
import type { Bundle } from '@yaks/graph'
import { equal, lend } from '@yaks/testing'
import { parseHTML } from 'linkedom'

let { document } = parseHTML(
  '<html><head></head><body><div class="GameScreen_Hud"></div></body></html>',
)
// The rows of a watch, such as the one `connectRoom` answers.
let changed = () => {}
let watch = {
  ready: true,
  value: [] as Bundle[],
  subscribe: (fn: () => void) => {
    changed = fn
    return () => {}
  },
}
let back = lend('document', document)
try {
  let stop = partyPanel(watch, (rows) => [{
    members: rows.map((r) =>
      r.hero as { name: string; hp: number; most: number }
    ),
  }], { doc: document })
  watch.value = [{
    entity: { eid: 'ana' },
    hero: { name: 'Ana', hp: 4, most: 20 },
  }]
  changed()
  equal(document.querySelector('#party .Party_Hp')?.textContent, '4/20')
  stop()
  equal(document.querySelector('#party .Party_Hp'), null)
} finally {
  back()
}
```

## Paths

`aStar` accepts nodes, stable keys, neighbours with costs, a goal and a
heuristic; it returns both endpoints or null. Keep a heuristic admissible for
shortest paths and supply a pop limit when the search must be bounded. `along`
samples a nonempty 3D path by distance. `advance` spends a horizontal movement
budget and returns the new position and remaining path, without mutating either
input.

```ts
import { advance, along, aStar, course, nearCourse } from '@yaks/game'
import { equal } from '@yaks/testing'

let found = aStar<number, number>({
  from: 0,
  key: (n) => n,
  goal: (n) => n == 3,
  neighbours: (n) => [{ node: n + 1, cost: 1 }],
  heuristic: (n) => 3 - n,
})
equal(found, [0, 1, 2, 3])
equal(along([[0, 0, 0], [10, 0, 0]], 4), [4, 0, 0])

// One second at 5 metres a second, around a corner.
let step = advance([0, 0, 0], [[3, 0, 0], [3, 0, 4]], 1, 5)
equal([step.at, step.path], [[3, 0, 2], [[3, 0, 4]]])

let road = course([0, 0], [10, 0])
equal([nearCourse(road, 5, 1, 2), nearCourse(road, 5, 20, 2)], [true, false])
```

`course` samples a 2D chord with a caller-supplied perpendicular offset.
`courseOf` makes a course from samples already taken, such as stored ones.
`partCourse`, `nearCourse`, `clearOfCourse`, `alongCourse` and `offCourse`
operate on those samples. Road materials, noise policy, standing tests,
collision, and route caches belong to the game.

## Effects and combat

`Status<K, S>`, `Lasting<K, S>` and `Effect<K>` leave effect kinds and stat
names open. A game supplies amounts, modifier signs and which kinds are
periodic. `applied`, `elapsed`, `factor` and `refreshed` use absolute
millisecond deadlines; `carries` validates saved effects with the game's kind
predicate. `Area<E, C>` adds caller-defined cast context to arbitrary effect
values. `planted`, `within`, `pulse`, `following` and `received` place and
advance pulsing areas.

```ts
import {
  applied,
  elapsed,
  factor,
  following,
  planted,
  pulse,
  refreshed,
  within,
} from '@yaks/game'
import { equal } from '@yaks/testing'

let burn = applied(
  { kind: 'burn', ms: 3000, amount: 2 },
  'wolf',
  1,
  'Burn',
  0,
  'burn-1',
)
equal(elapsed(burn, 2500), { amount: 4, next: 3000 })
let [again] = refreshed([burn], { ...burn, until: 6000 }, () => true)
equal([again.until, again.next], [6000, 1000])

let slow = applied(
  { kind: 'slow', ms: 5000, stat: 'pace', share: 0.4 },
  'wolf',
  1,
  'Slow',
  0,
  'slow-1',
)
equal(factor([slow], 'wolf', 'pace', 100, 1, () => -1, 0.1), 0.6)

let embers = planted(
  { kind: 'field', ms: 4000, radius: 3, effects: [{ kind: 'burn' }] },
  'ana',
  'level-1',
  'Embers',
  { x: 0, y: 0, z: 0 },
  0,
  {},
)
equal(within(embers, { x: 2, z: 2 }), true)
equal([pulse(embers, 500), pulse(embers, 1000)], [false, true])
equal(following(embers, 2500), 3000)
```

`blow` accepts critical-hit/spread rules, `through` accepts armour scaling and a
damage floor. `fallOf` collapses duplicate falls in a respawn window; `hpOf`
sums only damage to the requested target and life. The game owns the ledger and
supplies its rows; no graph is read here.

A **token** is one charge its holder may spend before it expires (`Token`).
`countered` earns one when a bite lands inside a raised guard, and `spent` uses
it on the next hit of the same kind. One guard earns one token however many
bites land, and tokens of a kind do not stack. One cast spends one token and
every victim of that cast gets it, so pass the same `cast` for each. Call
`spent` only for victims hit: a miss leaves the token ready. Times are when the
bite or hit landed, not when the frame saw it.

```ts
import { countered, spent } from '@yaks/game'
import { equal } from '@yaks/testing'

let guard = { id: 'brace-1', holder: 'ana', life: 0, from: 1000, until: 1500 }
let bite = { holder: 'ana', life: 0, at: 1200 }
let held = countered([], guard, bite, 'counter', 1600)
let hit = { holder: 'ana', life: 0, kind: 'counter', cast: 'bell-1', at: 1800 }
let wolf = spent(held, hit)
let boar = spent(wolf.held, hit)
equal([wolf.token?.id, boar.token?.id], ['brace-1', 'brace-1'])
equal(spent(boar.held, { ...hit, cast: 'bell-2' }).token, undefined)
```

```ts
import { blow, fallOf, hpOf, through } from '@yaks/game'
import { equal } from '@yaks/testing'

let rules = {
  sure: false,
  luck: 0,
  greatAt: 0.9,
  greatScale: 2,
  spread: 0.1,
}
equal(blow(10, 0.25, rules), { dmg: 10, great: false })
equal(blow(10, 0.25, { ...rules, sure: true }), { dmg: 20, great: true })
equal(through(20, 50, 1, 1), 13)
// Two reports of one fall, with a ten-second respawn.
equal(fallOf([{ at: 1000 }, { at: 1500 }], 10, 5000), {
  down: true,
  fell: 1000,
})
equal(
  hpOf('wolf', 30, 1, [
    { foe: 'wolf', life: 1, dmg: 12 },
    { foe: 'wolf', life: 0, dmg: 30 },
  ]),
  18,
)
```

`aimOf` selects a target with hysteresis. `takenBy` covers one target, arcs,
rings and bursts. Both take target sizes from the caller. A game supplies its
weapon, attack shape and eligible targets; these helpers never load designs.

```ts
import { aimOf, takenBy } from '@yaks/game'
import { equal } from '@yaks/testing'

let mob = (eid: string, z: number) => ({
  eid,
  down: false,
  near: Math.abs(z),
  body: { x: 0, z },
})
let mobs = [mob('ahead', 2), mob('behind', -1)]
let me = { x: 0, z: 0, yaw: 0 }
let kit = { reach: 2, arc: 1 }
let size = () => 1
equal(aimOf(mobs, me, kit, size)?.eid, 'ahead')
equal(
  takenBy({ shape: 'ring', far: 3 }, mobs, me, kit, size, null)
    .map((m) => m.eid),
  ['ahead', 'behind'],
)
```

### Anchors and movement

`anchored` plants an anchor and keeps its owner's newest few of that kind.
`reclaimed` takes up the owner's standing anchors; another player's, an earlier
life's or another level's stay. `lureOf` finds the decoy that draws a creature,
whoever planted it. `anchors` decodes saved ones.

`dashed`, `pulled` and `slid` move a body in a straight line and stop at the
last place it fits. The game supplies `stride`, one short move through its own
collision that returns null where the body is stopped. A return to an anchor is
`slid(body, anchor, stride)`.

A **zone** is the ground within some metres of a line (`Zone`). `crossed` finds
the targets a cast's zones strike, each once. For a dash or return, end the line
where the body stopped, not where it was aimed. The game's `open` says whether
the blow reaches a target or a wall is between.

```ts
import { anchored, crossed, dashed, reclaimed, slid } from '@yaks/game'
import { equal } from '@yaks/testing'

type Body = { x: number; z: number; yaw: number }
// A wall stands at x = 6.
let stride = (at: Body, to: { x: number; z: number }) =>
  to.x < 6 ? { ...at, ...to } : null
let ana = { owner: 'ana', life: 0, level: 'pass', kind: 'thread' }
let me = { x: 0, z: 0, yaw: Math.PI / 2 }
let held = anchored(
  [],
  { ...ana, id: 'slip-1', x: 0, y: 0, z: 0, from: 0, until: 5000 },
  1,
)
let there = dashed(me, 4, stride)
equal(Math.round(there.x), 4)

equal(reclaimed(held, { ...ana, owner: 'bo' }, 900).used, [])
let { used: [thread] } = reclaimed(held, ana, 900)
let back = slid(there, thread, stride)
let wolf = { eid: 'wolf', down: false, near: 2, body: { x: 2, z: 1 } }
let hits = crossed(
  [{ from: there, to: back, wide: 1 }],
  [wolf],
  () => 1,
  () => true,
)
equal(hits.map((m) => m.eid), ['wolf'])
```

## Multiplayer and simulation

`shotFlight` computes flight duration and scattered visual shots from supplied
positions, speed and a random source. `arrivals` partitions scheduled hits into
due and pending values. Damage, impact eligibility and graph writes remain in
the game.

`ownerOf` elects the smallest eligible player id from supplied positions and an
awake flag. The game decides who is awake, nearby, or even eligible to own a
simulation. No connection or ownership state is hidden here.

`fixedStep(elapsed, remainder, hz, maxSteps)` plans bounded simulation steps
(default 20 Hz, at most five steps per frame). Time is in milliseconds. Keep its
returned remainder in the game's graph and draw using `alpha`. Whole steps
beyond the bound are reported as `dropped`; the caller chooses how to handle a
long suspension.

```ts
import { arrivals, fixedStep, ownerOf, shotFlight } from '@yaks/game'
import { equal, ok } from '@yaks/testing'

let flight = shotFlight([0, 0, 0], [10, 0, 0], 20)
ok(flight.ms > 0 && flight.shots.length == 1)
equal(arrivals([{ lands: 100 }, { lands: 300 }], 200), {
  due: [{ lands: 100 }],
  pending: [{ lands: 300 }],
})
equal(
  ownerOf(
    [
      ['bea', { x: 1, z: 0, awake: true }],
      ['ana', { x: 2, z: 0, awake: true }],
    ],
    { x: 0, z: 0 },
    10,
  ),
  'ana',
)
// Steps of 50 ms (`dt`): two fit in 120 ms, and 20 ms carry over.
equal(fixedStep(120), {
  steps: 2,
  dt: 50,
  remainder: 20,
  alpha: 0.4,
  dropped: 0,
})
```

## Game screen

`@yaks/game/screen` supplies the edge-to-edge viewport for both canvas and SVG
games. Call `screenStyle(document)` and give the body `GameScreen`, the canvas
or SVG `GameScreen_Surface`, and the overlay `GameScreen_Hud`. Use
`viewport-fit=cover` in the viewport meta tag. The HUD pads to the device's safe
areas, with `--game-gutter` as its minimum inset. Give an interactive HUD
element `GameScreen_Control` so it can receive pointer events.

```ts
import { screenStyle } from '@yaks/game/screen'
import { parseHTML } from 'linkedom'
import { ok } from '@yaks/testing'

let { document } = parseHTML('<html><head></head><body></body></html>')
screenStyle(document)
ok(document.head.innerHTML.includes('screen.css'))
```

`fullscreenButton(button, refused)` wires a native button, follows browser
fullscreen changes, and returns a function that removes its listeners. For a
custom control, use `fullscreen(document, refused, changed)` and draw from the
returned `on` and `busy` values. Give an installable game a web app manifest
with `"display": "fullscreen"` to launch in that mode where supported.

Here linkedom is the page, with a stand-in for the browser's Fullscreen API:

```ts
import { fullscreenButton } from '@yaks/game/screen'
import { equal } from '@yaks/testing'
import { parseHTML } from 'linkedom'

let { document, window } = parseHTML('<button hidden></button>')
let full = (element: Element | null) => {
  Object.assign(document, { fullscreenElement: element })
  document.dispatchEvent(new window.Event('fullscreenchange'))
}
Object.assign(document, {
  fullscreenEnabled: true,
  exitFullscreen: async () => full(null),
})
document.documentElement.requestFullscreen = async () =>
  full(document.documentElement)

let button = document.querySelector('button')!
let remove = fullscreenButton(button, reportError)
equal([button.hidden, button.textContent], [false, 'Enter fullscreen'])
button.dispatchEvent(new window.Event('click'))
equal(button.textContent, 'Exit fullscreen')
remove()
```

`fitting(boxes, fit)` runs `fit` in the next frame whenever one of `boxes`
resizes, the window resizes or fullscreen changes, and once at the start, and
returns a function that stops it. Observe the layout boxes the surface is fitted
to, and size the canvas or set the SVG's `viewBox` in `fit`: a fit run inside a
`ResizeObserver` callback that changes an observed box makes the browser raise
"ResizeObserver loop completed with undelivered notifications".

## Browser controls

`@yaks/game/controls` owns keyboard movement, two-button mouse walking,
pointer-lock and captured drag looking, a left-hand touch stick, right-hand
taps, wheel zoom and browser gamepads. It names no game actions: `keys`, `tap`
and `gamepad.buttons` map physical inputs to strings the consumer owns. Movement
key vectors, turn keys and rates are values too. `read(dt)` returns one
normalized movement, turn, look delta, held actions and edge-triggered actions
for every input device. Gamepad axes have a radial dead zone; missing,
disconnected or browser-denied pads supply no input.

`listen(stage, glass, busy, options)` installs browser resources. Options
include `get()` returning `{entity: {eid}, Controls}` and `onChange(bundle)`
applying its next value. The consumer names that entity, composes `docs` from
`@yaks/game/vocab` into its page vocabulary, and supplies its graph's read/write
doors. Every gesture, held key, pending action and preference belongs to that
single page-only `Controls` component. A remount with the same entity reads
those values; the package holds no graph. `busy()` gives keys and gamepads to
another control while typing. Screen buttons use `press(action)`. Call
`dispose()` to remove listeners, release pointer lock, cancel gestures and
unmount the stick. `cursor(x, y, locked)` belongs to the consumer's screen
projection. Accepted primary mouse, touch and pen taps return that press
position as `pick`; the app projects it onto its world. There is no world
picking in the package.

`touchStick` defaults to `true`: touches in the left 45% of the stage move the
touch stick, while touches elsewhere tap or drag to look. A point-and-build game
passes `touchStick: false` so taps and look drags work across the whole stage.
For example, the browser attachment for a game that has no movement stick is:

Here linkedom is the page, and a key press is dispatched to it:

```ts
import { listen } from '@yaks/game/controls'
import { equal, lend } from '@yaks/testing'
import { parseHTML } from 'linkedom'

let { document } = parseHTML(
  '<html><body><main></main><div></div></body></html>',
)
let back = lend('document', document)
try {
  let row = { entity: { eid: 'pilot-controls' } }
  let hands = listen(
    document.querySelector<HTMLElement>('main')!,
    document.querySelector<HTMLElement>('div')!,
    () => false,
    {
      get: () => row,
      onChange: (next) => row = next,
      axes: { KeyW: [0, 1] },
      turns: {},
      keys: { Space: 'jump' },
      tap: { 0: 'select' },
      touchStick: false,
      poll: () => [],
      cursor: (x, y) => [x, y],
    },
  )
  for (let code of ['KeyW', 'Space']) {
    dispatchEvent(Object.assign(new Event('keydown'), { code }))
  }
  let { move, actions } = hands.read()
  equal([move, actions], [[0, 1], ['jump']])
  hands.dispose()
} finally {
  back()
}
```

The root and `/rules` never import the browser controls or HUD. A worker can
continue to use the rules with no DOM, Preact or UI dependency.

## HUD kit

`@yaks/game/hud` exports `Grid`, `Party`, `Stats` and `Stick`, plus their `kit`
of CSS, terminal sheets and specimens. `Party` lists a party or its foes a line
each: name, a health bar and health, marking whose turn it is, low health and
the knocked out. `@yaks/game/ui` contributes that kit to the style guide. These
are paint only: the consumer supplies inventory cells, character values and
stick position, and owns all action handlers. Grid's cells include game
equipment/rarity marks, while Stats gives combat quantities their reading order.
General meters, key faces and panels belong to the general kits, not here. A
terminal hides the decorative touch stick, keeping the same Grid and Stats tree
readable through their sheets.

```ts
import { Party } from '@yaks/game/hud'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ok } from '@yaks/testing'

let html = renderToStaticMarkup(
  h(Party, { members: [{ name: 'Ana', hp: 4, most: 20, turn: true }] }),
)
ok(html.includes('Ana') && html.includes('4/20'))
```

## Limits

The package holds no world, designs or content: the game owns them, and its
vocabulary. It writes to no graph from the rules, and terminal views draw no
touch stick.
