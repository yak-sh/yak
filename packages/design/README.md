# @yaks/design

Components and tools for design proposals, their reviews, and accepted
architecture descriptions.

## Terms

A **design** is a proposal written down so it can be argued with: `design{}`
beside a `doc{title, body}` ([@yaks/doc](../doc/README.md)) on the same
[entity](../graph/README.md#data-model). A **review** is one person's assessment
of a design, and its **verdict** is `approved`, `rejected` or
`changes_requested`. A **decision** settles the design: `approved` or
`declined`. An **architecture** is a description of the system as it stands.

Who proposed a design and who decided it are
[@yaks/kernel](../kernel/README.md)'s `proposed` and `decided` components, since
anything can be proposed.

## The components

- `design{}` marks a proposal. A `design` written by any route gets `proposed`,
  and reads as the kind `design` (a `D-` id).
- `review{verdict}` sits on a comment on the design, its words in `doc`.
- `architecture{}` marks a description of the current architecture. It declares
  `governed: true`, so [@yaks/project](../project/README.md)'s health check
  reports one that no project can reach through filing or containment.

```ts
import { designDoc } from '@yaks/design'
import { docDoc } from '@yaks/doc/vocab'
import { graph, mint } from '@yaks/graph'
import { kernelDoc } from '@yaks/kernel/vocab'
import { ram } from '@yaks/ram'
import { equal } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'

let vocab = loadVocab([designDoc, docDoc, kernelDoc])
let g = graph({ vocab, storage: ram(vocab) })
let ada = mint(), log = mint()
await g.apply([{ entity: { eid: ada }, doc: { title: 'Ada' } }])
let [design] = await g.apply([{
  entity: { eid: log },
  design: {},
  doc: { title: 'Use an append-only audit log' },
  $actor: { by: ada },
}])
equal((design.proposed as { by: string }).by, ada)
equal(vocab.kindOf(design), 'design')
```

## Tools

`@yaks/design/tools` exports `runs()`, which implements the two tools the
vocabulary declares. Each returns bundles for its host to apply.

- `design new <title> [body]` writes a design and its words. `project` files it,
  and `from` links the memories of a person's words it comes from.
- `design decide <design> [verdict]` writes `decided{verdict}`, `approved` by
  default. It does not add `architecture`.

```ts
import { runs } from '@yaks/design/tools'
import type { Graph } from '@yaks/graph'
import { equal } from '@yaks/testing'

let { design_new, design_decide } = runs()
let call = (args: Record<string, unknown>) =>
  [{ entity: { eid: 'c1' }, call: { args } }, {} as Graph] as const

equal(await design_new!(...call({ title: 'One shape', body: 'Why.' })), [{
  entity: { eid: '$design' },
  design: {},
  doc: { title: 'One shape', body: 'Why.' },
}])
equal(
  await design_decide!(...call({ design: 'd1', verdict: 'declined' })),
  [{ entity: { eid: 'd1' }, decided: { verdict: 'declined' } }],
)
```

The caller is the decider by default. Pass `by` to record a person's explicit
decision; the caller remains the writer used for authorization and the journal,
and `decided.via` keeps the calling session.

For the commands, use a [yak configuration](../cli/README.md) that loads
`@yaks/design`, `@yaks/doc`, `@yaks/kernel` and `@yaks/alias`, and
`@yaks/project` to file a proposal under a project:

```sh
yak design new 'Use an append-only audit log' 'Record each committed change.'
# The first command prints the design's id.
yak design decide D-12 approved --by Ada
```

The MCP tool takes the same arguments:

```json
{ "design": "D-12", "verdict": "approved", "by": "Ada" }
```

## Exports

| Export               | What it offers          |
| -------------------- | ----------------------- |
| `@yaks/design`       | `designDoc`             |
| `@yaks/design/vocab` | `designDoc`, `docs`     |
| `@yaks/design/tools` | `runs()`, the two tools |

The package declares a vocabulary and two tools; it has no database and no
background work.
