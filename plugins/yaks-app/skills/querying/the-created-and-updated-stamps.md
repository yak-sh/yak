## The `created` and `updated` stamps

Every row the store keeps is stamped with who saved it and when. The stamps are
components of their own, so a filter must name them to get them, and a listing
that does not name them leaves them out:

    .created        who saved it and when
    .created.at      when                (time)
    .created.by      who                 (a reference)
    .updated.at      when it last changed
    .updated.by      who changed it

    await readOnce('.recipe&.created&?doc')

    → [{ kind: 'recipe', entity: {…},
         doc: {title: 'Lemon drizzle', body: '…'},
         created: {by: {eid: 'dc5e…', name: 'Maya'},
                   at: '2026-09-03T12:59:27.876Z', via: null},
         recipe: {serves: 8} }]

A reference to a person this store knows reads back as `{eid, name}`, so one
query returns a list with its bylines. Any other reference stays a bare eid.

`at` and `by` are shared by several components, so write out which one you mean:
`.created.at`, `.updated.by`, `.completed.at`, `.archived.at`. Common filters:

    .doc&.created.by=<who.person>&?doc      what this person saved
    .doc&.updated.at>=today&?doc            what changed today
    .doc&.created.by&?doc                  the rows that have a byline
    .doc&.created.at=last-week&.created     last week's, with the stamp
