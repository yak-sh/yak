# @yaks/goal

The graph components for long-term objectives, the links recording which work
served them, and the tools that set and list them.

A **goal** is an [entity](../graph/README.md#data-model) marked
`goal{scope, measure}`: a standing purpose with no status and no completion. A
**satisfies link** is a [link](../edge/README.md) from a piece of work to a goal
it served; the links are how a goal's progress is read.

- `scope` references the goal's project; without it the goal holds everywhere.
- `measure` says in a line how to tell where the goal stands. A persona running
  the project carries each of its goals' title and measure
  ([@yaks/persona](../persona)).

A goal's words are [@yaks/doc](../doc)'s `doc{title, body}`.

## Setting and listing goals

`runs()` from `@yaks/goal/tools` implements the tools ./vocab.json declares.
Each takes a [call](../tools/README.md) and the graph, and returns bundles:
`goal_new` and `goal_update` return the patches for its host to apply.

- `goal_new{title, body, scope, measure, satisfied_by}` sets a goal, with a
  satisfies link from each id in `satisfied_by`.
- `goal_list{query, limit}` returns whole goals, narrowed by `.goal`. Without a
  query it returns every goal.
- `goal_update{goal, title, body, scope, measure, satisfied_by}` patches what it
  names (`null` clears) and links more work.

```ts
import { goalDoc } from '@yaks/goal'
import { runs } from '@yaks/goal/tools'
import { docDoc } from '@yaks/doc'
import { edgeDoc, edgeKeywords, edges } from '@yaks/edge'
import { loadVocab } from '@yaks/vocab'
import { type Bundle, graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { equal } from '@yaks/testing'

let vocab = loadVocab([docDoc, edgeDoc, goalDoc], [edgeKeywords])
let g = graph({ vocab, storage: ram(vocab), plugins: [edges(vocab)] })
let tools = runs()
let call = async (name: string, args: Record<string, unknown>) =>
  await tools[name]!({ entity: { eid: 'c' }, call: { args } }, g) as Bundle[]

await g.apply([{ entity: { eid: 'fix' }, doc: { title: 'Cache the pages' } }])
let [made] = await g.apply(
  await call('goal_new', {
    title: 'Keep response times low',
    measure: 'p95 of /, lower is better',
    satisfied_by: ['fix'],
  }),
)
let goal = made.entity.eid

await g.apply(await call('goal_update', { goal, measure: 'p99 of /' }))
equal((await call('goal_list', {})).map((b) => b.goal), [{
  measure: 'p99 of /',
}])

// The work that served the goal.
let served = await g.read(`.satisfies&.edge.to=${goal}`)
equal(served.map((b) => (b.edge as { from: string }).from), ['fix'])
```

## Exports

| Import             | What it offers                                                                              |
| ------------------ | ------------------------------------------------------------------------------------------- |
| `@yaks/goal`       | `goalDoc`, the vocabulary declaring `goal` and `satisfies`                                  |
| `@yaks/goal/vocab` | `goalDoc`, and `docs: [goalDoc]` for plugin loaders                                         |
| `@yaks/goal/tools` | `runs()`, the tool implementations, and `listing(query, limit)`, the query `goal_list` runs |

Load [@yaks/edge](../edge) with the vocabulary to create and follow satisfies
links.

## Limits

The package stores nothing of its own, registers no effects and runs no duties.
A goal cannot be completed: work that can be is a task ([@yaks/task](../task)).
The root and `./vocab` run in Deno, Node and browsers.
