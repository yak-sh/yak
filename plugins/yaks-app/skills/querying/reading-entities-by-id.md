## Reading entities by id

    await readOnce(`id=${eid}`)
    graph_query(q: '.entity.eid=#3b5bc70420')

Use the `entity.eid` from a result, a `#` handle, or a human id such as `T-12`
in a store that assigns them. `id=<eid>` is the page form of
`.entity.eid=<eid>`. To find an entity by its title, use a filter such as
`.doc.title~="Lemon drizzle"` or search with bare words, then copy `entity.eid`
from the result.

A filter by id alone returns the whole bundle, including the stamps. To read
several entities, use a comma-separated list.

    await readOnce(`id=${a},${b}`)

With a component named beside it, the ordinary rule applies: `id=<eid>&?doc`
returns only that entity's doc. Anything the store minted an eid for can be read
this way, including a blob you uploaded.
