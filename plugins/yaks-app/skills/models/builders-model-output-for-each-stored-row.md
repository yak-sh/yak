## Builders: model output for each stored row

A `builder` selects rows from this app's store with a query. Its `content.body`
is the `$var` template; `doc.body` documents the builder. `builder.to` names a
registered tool. The built-in model tool opens a session in the same store, and
its answer becomes `built` rows:

    import { modelToolEid } from '@yaks/builders/model'

    await apply({
      entity: { eid: '$summaries' },
      doc: { title: 'Summaries' },
      content: { body: 'Summarize $body.' },
      using: { model: 'luna' },
      builder: {
        query: '$note .note, doc.body=$body',
        to: modelToolEid(),
      },
    })

Each outer query match gets a durable `build` and a fresh tool `call` when its
key changes. The model returns named slots with components and the selected
input ids each used. A `$var` whose value is an image artifact is also sent to
the model as that image: a page's art builder whose query reads the book's
character sheet as `.built.artifact=$sheet` and whose template says "keep to the
character sheet $sheet" draws from the sheet's pixels. Each call keeps its own
take in a slot; its citations are `cites` edges. Query
`.build.builder=<builder-id>&*`, then `.built.build=<build-id>&*` to find the
outputs; what was built for one row now is
`.built.build.build.for=<row-id>&.built.current=true&*`. When a row stops
matching, its build becomes stale, and the build and its outputs are kept as
history. Changing `builder.floor` to a time in the past checks every match
again. A `wake` can check it later, and `builder.immediate: true` also checks
changed inputs. Only app editors may write a builder, since model turns spend
the space's budget.

`builder.per` makes one build for each distinct value instead of each row. It
lists query variables without the `$`: with
`query: '$m .module, module.source=$source'` and `per: ['source']`, two rows
holding the same source share one build, and a source changed and changed back
is not built again. The check is made before the tool is called. Name everything
the answer depends on, since a change to any other variable starts nothing. Use
it for expensive work on repeated input, such as a compile
([shell jobs](../code/shell-jobs.md#shell-jobs)).

`builder.to` may instead name one of the app's own `worker` commands, so each
matched row runs the app's code and the worker answers the outputs: see
[Backend Code](../code/SKILL.md), handling each text, email or webhook with the
app's own code.

A builder written with `staged: {}` builds nothing by itself, so a new prompt
can be tried on a few rows first. `store_builder_build` builds it now: `only`
names the rows to build for, `limit` takes the first few, and a `template`,
`provider` or `model` tried in place of its own builds a shadow variant that
nothing else selects. Remove the mark (`staged: null`) to build the rest; a row
already built with the same prompt is not asked again.
