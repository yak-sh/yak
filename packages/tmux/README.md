# @yaks/tmux

Declares the graph component that records which tmux terminal pane shows an
entity's output. Loading the vocabulary lets a graph store that record. It
doesn't start or control tmux.

A **tmux pane** is one terminal pane of tmux. Its **target** is the string tmux
accepts to name it: a pane id like `%42`, or `session:window.pane`.
[Entity and component](../graph/README.md#data-model) are @yaks/graph's terms.

## The `tmux` component

`tmux{of, pane}` records what runs in a pane: `of` references the entity whose
output the pane shows, and `pane` holds the target, stored as given. `of` is
declared `death: keep`, so deleting what ran in a pane leaves the record: the
pane is still open.

```ts
import { tmuxDoc } from '@yaks/tmux'
import { loadVocab } from '@yaks/vocab'
import { graph, mint } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { equal } from '@yaks/testing'

let vocab = loadVocab([tmuxDoc])
let g = graph({ vocab, storage: ram(vocab) })
let job = mint()
await g.apply([
  { entity: { eid: 'terminal' }, tmux: { of: job, pane: '%42' } },
])
let [shown] = await g.read(`.tmux.of=${job}`)
equal(shown.tmux, { of: job, pane: '%42' })
```

The graph only stores the target: writing `%42` creates no pane.

A session stores a transcript and a process record identifies a running program.
Neither implies a visible terminal, so the pane is a component of its own,
loaded only by an application that has terminals.

## Component name

The component is `tmux`, not `pane`, because component names share one namespace
and [@yaks/canvas](../canvas/README.md) declares `pane`, a region of a layout.
`loadVocab` rejects a component declared twice.

## Exports

`@yaks/tmux` and `@yaks/tmux/vocab` export `tmuxDoc` (the vocabulary), `docs`
(`[tmuxDoc]`) and `TMUX` (the component name, `'tmux'`).

## Limits

The package declares a vocabulary and nothing else. Sending keys to a pane,
finding the pane a session runs in and attaching to one are the application's,
with `tmux` on its path.

## Compatibility

Deno, Node and the browser: a JSON document with no runtime calls.
