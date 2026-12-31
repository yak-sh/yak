## Advancing an idle game world offline

An idle game is the most demanding case: a few minutes between ticks, and the
world has to keep advancing while nobody has the page open. It takes one row:
the world entity carries both the call and its schedule:

    let [advance] = await query('.tool.name=advance')

    await apply({
      entity: { eid: '$world' },
      world: { name: 'Eldermoor' },
      call: { to: advance.entity.eid, args: {} },
      wake: { at: new Date().toISOString(), every: '5m' },
    })

`advance` is the app's own command, declared in `vocab.json` like any other:

    "advance": {
      "tool": true,
      "description": "Advance the world to now",
      "apply": { "entity": { "eid": "$tick" }, "tick": {} } }

Every five minutes the store wakes itself, writes the call for that instant and
runs it, with no page open and no client connected.

**A missed stretch is caught up in one firing, not one per missed tick.** Half
an hour with nothing running produces _one_ `advance`, and the schedule
continues from the catch-up: 09:05, then 09:40, then 09:45. That is all catching
up involves, and it is why a five-minute world costs the same whether it was
watched all day or not at all.

The elapsed time is recorded on the rows. The schedule row carries
`fired { at }`, the instant it last fired, and each firing's own call is stamped
with when it was written, so the stretch that just passed is the gap between the
last two calls. What the world earned over that stretch is the elapsed time
multiplied by the amount earned per minute, and the tick cannot compute that: a
rule and a command both write rows, and neither can multiply. Compute it where
code runs: in the page as it draws, or in the app's own `worker.js`. That is the
other reason the catch-up is cheap: one firing, one elapsed span and one
calculation, instead of a thousand replayed minutes.

### Conditional schedules with `while`

A world nobody is playing in does not need to tick at all. `while` repeats a
wake only while a condition holds: a list of conditions in order, each a query
and the interval to use while it matches.

    await apply({
      entity: { eid: '$world' },
      world: { name: 'Mossvale' },
      call: { to: advance.entity.eid, args: {} },
      wake: { while: [
        { match: '.player.seen>=1-minute-ago', every: '30s' },
        { match: '.player.seen>=10-minutes-ago', every: '5m' },
      ] },
    })

The page writes `player: { seen }`, a `date-time` in its `vocab.json`, as
someone plays. At each firing, the first condition whose query matches any rows
sets when the next firing is due: every 30 seconds while somebody played in the
last minute, every five minutes while somebody played in the last ten. When none
matches, that firing is the last: `wake.at` is left empty and the store sets no
alarm, so a world nobody is playing in costs nothing.

A returning player's activity is a write, and after every write the store checks
each `while` to see whether one of its conditions now holds. The world above is
due its next tick 30 seconds after somebody arrives, without a page asking; the
stretch it was paused for is caught up in one firing, like any other. A write
that makes a faster condition hold brings a slower wake forward the same way.

A condition is checked at a firing and after a write, never on a timer alone:
use it for "while somebody is here", and use `at` for "once the sale opens".
When a wake also has an `every`, `while` falls back to it when no condition
holds, and the wake never stops. A condition the store cannot read is refused
when the wake is written, and `wake: null` stops a `while` schedule.

The repeating request is the `call`, not a rule. A declared rule that writes
onto the row it matched has to gate itself (`+!comp` above), and that gate makes
a rule fire once per entity, so "every five minutes" belongs in the schedule,
and a rule is for what one firing does to that row.
