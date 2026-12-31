## Game rules with `@yaks/game`

`@yaks/game` and `@yaks/game/rules` export the same pure rules API. They need no
DOM, graph or renderer. Use path following (`along`, `advance`, `aStar`),
targeting (`aimOf`, `takenBy`), combat (`through`, `blow`), scheduled hits
(`shotFlight`, `arrivals`), ownership (`ownerOf`) and bounded stepping
(`fixedStep`) where they fit your rules. You supply designs and eligible values;
the package does not fetch them.

Holdfast's `rules.ts` reads snapshots supplied by `main.ts`. Its `build`,
`upgrade`, `sell` and `startWave` return bundles. Its
`step(rows, runId, now, dt)` advances the game state and returns a batch. Each
simulation step applies its batch before reading the next snapshot. A shot
decides its hit when released and carries a shared-clock `lands` deadline; the
owner applies it when due.

### Owner election with `ownerOf`

The **owner rule** chooses the lexically first eligible page id. `ownerOf`
accepts `[id, {x, z, awake}]` values, an entity's home and a horizontal radius;
it returns that id or `''` if nobody qualifies. Every page uses the same rule
and only the chosen page advances that entity. Other pages draw relayed values,
optionally predicting between updates with `follow`.

This runnable example shows owner election and a 20 Hz fixed-step plan:

```ts
import { fixedStep, ownerOf } from '@yaks/game'
import { equal } from '@yaks/testing'

let pages = [
  ['page-b', { x: 0, z: 0, awake: true }],
  ['page-a', { x: 1, z: 0, awake: true }],
] as const
let home = { x: 0, z: 0 }
equal(ownerOf(pages, home, 5), 'page-a')
equal(ownerOf(pages.slice(0, 1), home, 5), 'page-b')
let plan = fixedStep(120, 0, 20, 5)
equal(plan.steps, 2)
equal(plan.remainder, 20)
```

Mossvale elects among awake players near each creature's home. Holdfast elects
one **conductor**, the page advancing the entire run, including every creep and
shot. It uses `defender` heartbeats less than 3500 ms old, places all those
candidates at the same election point, and compares the returned id to this
page's defender id. Defender ids are per page, not a signed-in person's id.

Holdfast gives live battle components a five-second lifetime and refreshes the
active simulation as it advances. When its conductor disappears, another awake
defender can take over the last relayed wave before those values expire. If
everyone leaves, live battle values expire; stored towers and cleared waves
remain, and that wave can start again. A reload is not a durable save of every
creep.

Each page computes owner election on its own; it is not a server lease or an
anti-cheat boundary. Pages can briefly disagree about presence. Keep durable
spending protected by store guards even when you expect only one conductor.

### Shared clock and fixed-step timing

`@yaks/sync` supplies the **shared clock**, an estimate of epoch milliseconds on
the store's clock, through `front.wire.now()` on a server-connected
`@yaks/client` client. Holdfast uses it for heartbeats, wave starts and hit
deadlines. Do not compare a timestamp from another player's wall clock with
`Date.now()` on your page.

Use `performance.now()` for local elapsed animation time. Pass elapsed
milliseconds and the previous remainder to `fixedStep`; keep the returned
remainder in `Simulation`. At 20 Hz, a step is 50 ms and the rule's `dt` is
`0.05` seconds. Bound catch-up steps after a suspended page instead of running
an unlimited backlog. Holdfast allows five steps per frame and draws at 30 Hz.

The shared clock calibrates over the existing socket. Before its first reply it
uses the local epoch; while disconnected it keeps the last offset and calibrates
again on reconnect. Corrections can move either way. It is neither a
subscription-readiness signal nor a security authority; wait for the run's
subscriptions to be ready separately.
