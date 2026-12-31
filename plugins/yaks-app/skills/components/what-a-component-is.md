## What a component is

A component is one named set of properties describing _one_ aspect of an entity.
An entity is defined only by the components it has: there is no `kind` property,
no table of types, no class to choose at creation. A row with `doc` has text a
person reads; add `task` to the same row and it has a status; add `recipe` too
and it is a recipe. Remove `task` and it is no longer a task, and it is still
everything else it was.

    await apply({
      entity: { eid: '$cake' },
      doc: { title: 'Lemon cake', body: '3 lemons, 200g butter...' },
      recipe: { serves: 8, minutes: 50 },
    })

That is one entity with two components, written in one call. The `kind` on the
row you read back is derived from the components it has (your own component
wins, as the most specific one on the row), and nothing in the store branches on
it. Every component write is a _patch_: send the properties you are changing and
the rest are left unchanged; `prop: null` clears one property; `recipe: null`
removes the whole component; `{entity: {eid}, tombstone: {}}` deletes the
entity.

Never mint or invent a UUID by hand. A `$alias` such as `$cake` creates a new
entity, `alias{name}` names one you can find again, and any other eid is one an
answer gave you.

    await apply({ entity: { eid }, recipe: { minutes: 45 } })   // one property
    await apply({ entity: { eid }, recipe: { source: null } })  // cleared
    await apply({ entity: { eid }, recipe: null })              // not a recipe
