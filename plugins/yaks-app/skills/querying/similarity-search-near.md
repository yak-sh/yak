## Similarity search (`.near`)

Every text the store searches is also compared by meaning. `.near=<eid>` selects
the eight entities closest in meaning to that one, among what the rest of the
filter selects, and `.order=similar` puts the closest first:

    await readOnce(`.near=${eid}&.recipe&.order=similar`)   // recipes like this one

A text just written is found this way shortly after, once its embedding has been
computed; an entity with no text has no neighbours.
