## The `wake` component

    await apply({
      entity: { eid: '$fern' },
      doc: { title: 'Fern' },
      plant: { window: 'north' },
      wake: { at: '2026-09-20T09:00:00Z', note: 'water me' },
    })

That one write is the whole request. `wake` has five properties and every one is
optional except the time:

- **`at`**: when it is due, as an instant. When absent, nothing is due: a
  one-shot wake that has already fired, or a schedule someone paused.
- **`every`**: how it repeats, if it does. See below.
- **`while`**: how it repeats only while a condition holds. See
  [conditional schedules with `while`](advancing-an-idle-game-world-offline.md#conditional-schedules-with-while).
- **`note`**: a line of text for whoever handles the firing, saying why the wake
  was set.
- **`target`**: another entity this wake is about, when it is not about the one
  carrying it.

Any entity may carry one: a plant, a lease, an invoice, a draft nobody has sent.
The wake goes on the entity itself, so there is no separate table of jobs to
keep in sync with your data.
