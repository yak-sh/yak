## Author names on rows: `created.by`

The store stamps every row with who wrote it, and a stamp is a component like
any other: it is returned when the filter names it.

    subscribe('.doc&.created', (rows) => {
      draw(rows.map((row) => ({ row, author: row.created.by?.name })))
    })

`created.at` is when the row was written, and `created.by` is who wrote it.
Where this store knows the person, `created.by` is returned as `{eid, name}`
rather than a bare eid, so one subscription draws a list with its authors'
names, without drawing "someone" and asking again.

This applies to every reference, not only to that stamp: any property that
points at an entity is returned with the name when the store knows that entity
as a person, including a property the app declares.

The name is the one they chose under Settings at yaks.app/manage/settings, or
the one they were invited under, else the part of their email address before the
`@`. An email address is never returned: an app's store records names and keeps
no email addresses, so a `public` app answering `.person` to a stranger gives
out no one's address. A reference the store cannot name is returned as the bare
eid, and a write accepts that eid, so a row read and sent straight back refers
to the same entities:

    let [entry] = await readOnce('.doc.title~=Fig&.created')
    await apply({
      entity: { eid: entry.entity.eid },
      task: {}, filed: { assignee: entry.created.by },   // {eid, name} writes as the eid
    })

### Identifying your rows

In an `open` app, a signed-out browser has no `created.by` on the rows it
creates. Include `created` in the rows you read and compare the row's stamps
with `me()` to decide which rows to offer to edit:

    const who = await me()
    const isMine = (row) => {
      const by = row.created?.by?.eid ?? row.created?.by
      return by
        ? by === who.person
        : Boolean(who.via && row.created?.via === who.via)
    }

This checks the row's authorship, not every write permission. The store checks
permissions independently. A browser ID does not grant access to someone else's
row with a `created.by`. When the browser's guest work is attributed on sign-in,
`created.by` names the account and the row still has the same eid. See
[Signed-out ownership in open apps](../sharing/access-settings.md#signed-out-ownership-in-open-apps).
