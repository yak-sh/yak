## Components across spaces

Within one space a component has one home. Spaces share no home, so the same
component name may describe two different shapes in two spaces, and the answer
says which space each row comes from. A write that names an app, on the call or
with `$app`, stays in that app's space: no part of it goes to another space,
whatever that space declares or holds.

**When the shapes agree**, the name means one component and the entity comes
back as one bundle. A property only one space declares never conflicts, since a
vocabulary only ever grows.

**When they disagree** (`note.body` is `text` in one space and `number` in
another), the rows are kept apart. The same eid comes back as two bundles, each
naming the space it is answering for:

    graph_query { q: '.note' }
    → [ { kind: 'note', space: 'shelf', entity: {…}, note: { body: 'lovely' } },
        { kind: 'note', space: 'stall', entity: {…}, note: { body: 3 } } ]

A write cannot be split this way, since one bundle cannot be written under two
meanings. It goes to the app where the entity already has the component, else to
the app in your default space that declares it. When neither settles it, the
write is refused and asks you to name the app:

    note has different declarations across spaces; name an app on the bundle,
      as "$app": "shelf/notes" — shelf/notes, stall/notes

Components in apps you cannot read are left out. Another person's private app
can hold a component on the same eid you are reading, and it never appears on
your bundle: the apps in reach are the apps you may read, and nothing else.
