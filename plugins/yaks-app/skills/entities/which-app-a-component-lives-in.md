## Which app a component lives in

A component is stored in the app that declares it, so no app has to decide where
it goes. `book` is the reading list's component wherever it is written; `loan`
is the lending app's. A write is split up by component and each part is sent to
the app that owns that component.

The platform's shared components (`doc`, `comment`, `task`, `image`, `archived`,
`event`, `form`, `question` and the rest of the reserved names) belong to no
app, even one that declared the name before the platform did, so each one goes
to the first of these that applies:

1. the app the bundle names, where it sets `"$app": "<slug>"`;
2. the app where that entity already has that component;
3. the app whose own component is in the same bundle: a title written beside a
   recipe goes with the recipe, which is what lets a new entity be written in
   one call.

A space's tasks and goals are in no app: they are in the space's own store. A
write that only patches tasks or goals by id goes there without naming an app.
Where an id such as `T-12` could mean a task in more than one of your spaces,
the write is refused with those spaces named; pass `space` to choose.

`$app` is set on the bundle, beside the other `$` words. One write names one
app, and naming it on any bundle aims the whole write there; two bundles naming
two apps are refused. Where two spaces each have an app by that slug, write
`"$app": "<space>/<slug>"`. When none of the three rules decides, the write is
refused instead of guessed:

    which app should doc go in? name it on the bundle, as "$app": "reading-list" — reading-list, lending

Every part is checked in its own store before any of them commits, so a refusal
in one leaves the others unwritten. A `$alias` is minted once, when the write
arrives, so a bundle split across two stores is written under one eid.

    graph_apply { entities: [
      { entity: { eid: '4f3c…' },
        doc: { title: 'Piranesi (2020)' },   → reading-list, which has its doc
        loan: { to: 'Bo' } } ] }             → lending, which declares loan
