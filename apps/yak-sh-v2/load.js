// Loading yak: ./yak.js opened once, and the graph it opens with (two tasks
// and the edge between them).
import { open } from './yak.js'

// The graph every example starts from: a task that requires another, so
// `task list`, `graph show T-1` and a claim on T-1 answer something on the
// first try. Written in one batch, so the tasks are T-1 and T-2.
let seed = (yak) =>
  yak.g.apply([
    {
      entity: { eid: '$yak' },
      doc: { title: 'Shave the yak' },
      task: {},
      filed: { priority: 1 },
    },
    {
      entity: { eid: '$clippers' },
      doc: { title: 'Find the clippers' },
      task: {},
    },
    {
      entity: { eid: '$needs' },
      edge: { from: '$yak', to: '$clippers' },
      requires: {},
    },
  ])

let loading

/** yak, opened once and seeded: what ./yak.js `open` answers, and `seeded`,
 * the bundles its graph opened with. */
export let yak = () =>
  loading ??= open().then(async (y) => ({
    ...y,
    seeded: await seed(y),
  }))
