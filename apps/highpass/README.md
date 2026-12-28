# Highpass

A co-op journey for one to four friends at `yourname.yaks.app/highpass/`:
couriers carry the last mail sack over the mountains before the snow closes the
passes. `design.md` is the game; this file is how the app is built. The design
behind it is D-478 (T-3718).

## Rooms

A journey is a live room from `@yaks/game/rooms`, served by `worker.ts`. The app
is private: its owner or an editor starts a journey, and anyone holding the
invitation link takes a seat, signed in or not, and comes back to it from the
same browser. The invitation opens `room`, which `wrangler.json` points at
`index.html`, so the link opens the game itself. Its `assets.public` lists the
stylesheet and icon that page loads, which a signed-out guest could not read
otherwise.

## State

A room's story is its log of turns. Every accepted action, every foe's blow and
every roll is one
`trek_turn{room, n, kind, seat, hero, foe, path, target,
targets, skill, item, pips, locked, helped, name, cls}`
row, written once by the worker and never changed. Its entity id comes from its
room and `n`, guarded as new, so of two answers to the same moment only the
first lands. `replay` folds the log into what everyone sees: where each courier
stands, health, the purse, Nerve, fog, the day, the fight. Nothing else is
stored. A turn a later version of the rules refuses is passed over on replay, so
a room always opens.

`trek_here{room, seat, aim}` is a seat's presence while its page is connected,
and the hex it points at, relayed to the other seats.

## Modules

- `world.ts`: the hex valley grown from the room's seed, its sites, and walking
  costs. Pure.
- `rules.ts`: classes, skills, foes and items, `replay`, and `act`, the worker's
  side: it checks an action against the replayed room, rolls its pips, adds the
  foes' answers and the next courier's Pace roll, and returns the rows. Pure,
  shared by the page and the worker.
- `worker.ts`: `rooms({line, act, relay})`.
- `main.ts`: joins or hosts a room, watches its rows, sends actions, and handles
  pointing. A sound and, when allowed, a browser notification say it's your
  turn.
- `ui.ts`: the HUD in Preact, from the replayed room and the page's choices.
- `look.ts`: the valley baked into one flat-shaded three.js mesh, the couriers,
  and the fight arena. Frames are drawn only while something moves.

## Check and deploy

From the repository root:

```sh
deno task check:types apps/highpass/*.ts
deno task test apps/highpass
```

Deploy only from a clean main checkout whose `HEAD` equals `origin/main`:

```sh
yak admin push apps/highpass --space yourname --as admin
yak --host yaks.app app_errors --space yourname --app highpass --as admin
```
