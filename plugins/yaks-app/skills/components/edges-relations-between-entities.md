## Edges: relations between entities

A relation between two entities is not a property on either. It is an edge: an
entity of its own, carrying `edge{from, to, ord}` and the component that names
the relation:

    await apply({ edge: { from: menu, to: recipe }, contains: {} })

    await apply([
      { edge: { from: menu, to: starter, ord: 1 }, contains: {} },
      { edge: { from: menu, to: pudding, ord: 2 }, contains: {} },
    ])

An edge reads `from` first: the menu `contains` the recipe. `ord` is optional,
the edge's place in an ordered list. The edge's eid is derived from its two ends
and its relation, so a bundle needs no `entity` key and writing the same link
twice writes one entity. Both ends must exist, or be minted in the same `apply`
call (a `$alias` works at either end). The relations every app's store declares:

    about  contains  requires  referenced  supersedes  reads  wants
    worked  delegates  supervises  satisfies  recalled  serves  cites

Five of these are useful in an app: `contains` for a whole and its parts (a menu
and its courses), `requires` for one thing that waits on another, `about` for a
note aimed at a subject, `referenced` for a mention, and `supersedes` for a
version replacing the one before it. The rest are used by the platform
internally. A relation is written as a component, so a misspelled one is refused
like any other unknown component, naming it. The old form, an `edges` key on a
bundle, is refused as `unknown component: edges`.

An edge is a row like any other, so a query names its relation and asks for
`edge`. This lists a menu's courses, each row's `edge.to` a course:

    let courses = await readOnce(`.contains&.edge.from=${menu}&?edge`)

Deleting an entity deletes every edge connected to it, and deleting the edge
entity removes only the link.

The whole guide is at <https://yaks.app/docs.md>; two apps writing about one
entity is Cross-App Data, <https://yaks.app/docs/entities.md>, and the full
query syntax is Query Syntax, <https://yaks.app/docs/querying.md>.
