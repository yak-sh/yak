## Schema refusals and `graph_schema`

`graph_schema` reports components, properties and types. When signed in, pass
`space` to read the vocabulary of the apps you can reach in that space. Omit
`space` to read across all reachable apps. A component that only your draft's
`vocab.json` declares is described too, with a note that it isn't released yet
and the `app_deploy` call that releases it. If several of your apps have never
been released, pass `app` to say which draft you mean. When signed out, use
`app: '<space>/<app>'` for an app anyone with the link can read. `graph_apply`
takes bundles such as `{entity: {eid}}` with components, and the store checks
their properties against its vocabulary.

`.deploy` is a word of the platform's directory, not of an app's store. Use
`app_versions(app: '<space>/<app>')` for the live version and release history,
or `app_list()` if you need the app slug.

A write or query naming a property that does not exist is refused, and the
refusal lists the whole component, with each property's type as its schema
declared it. Page requests to `./api/` endpoints and an agent's tools get the
same refusal, so one read answers the question:

    unknown property: recipe.calories — recipe has title (string),
      serves (number), minutes (number)

A write or query naming a component nobody declared is refused with an
explanation of how a new component is declared, never with what some other store
has:

    unknown component: dayline — the app's vocab.json does not declare it
      (it declares .recipe). To add it, edit vocab.json with app_files and
      release it with app_deploy. Call graph_schema() to list the components
      and their properties. Example vocab.json:
      {"$defs": {"recipe": {"properties": {"serves": {"type": "number"}}}}}
      · how to declare one: call guide with page components, or
      https://yaks.app/docs.md

A write to a property that exists but is set by the server (`created.at`,
`completed.via`) is refused too, naming the property, and nothing in the batch
is written. A row you read includes those stamps, so write back only the
properties you mean to change:

    created.at is server-owned (stamped); only trusted writers may write it

The identity is the exception: a row's `entity` is its address, so a write may
include the identity it read, `{entity: row.entity, …}`. Its `entity.archetype`
is set by the store, and a value sent for it is dropped.
