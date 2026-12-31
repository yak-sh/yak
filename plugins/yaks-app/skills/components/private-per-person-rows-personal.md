## Private per-person rows: `personal`

In an app shared between members (<https://yaks.app/docs/sharing.md>), every
member reads every row. A component that declares **`personal`** beside its
`properties` is the exception: each of its rows is private to one person, so a
friend can use the same app and never see another person's rows. Owners and the
editors also read only their own. In an `open` app, a signed-out browser can
read its own private rows with `"personal": "by"`, not other browsers' rows.

`personal` takes one of two values.

- **`"personal": "by"`** makes the whole row private to the person a property
  names. That property is a reference to a person, declared with `ref` and
  `death` (a reference is the type `eid`, above). When a write omits it, it is
  set to the person writing.
- **`"personal": "entity"`** makes the component private on a person's own
  entity, the row whose eid is the person's. Only that person writes it, and
  only they read it; the entity's other components are unaffected.

On the row that starts a model transcript, a `personal` component also keeps
every line and reply of the transcript to that person
(<https://yaks.app/docs/models.md>, "Who may call a model").

`app_deploy` refuses a `personal` that names a property that is not a reference,
and says what to declare instead.

A diary where each member keeps their own notes and their own mood:

    { "$defs": {
        "note": {
          "personal": "by",
          "properties": {
            "text": { "type": "string" },
            "by":   { "type": "string", "ref": "entity", "death": "keep" } } },
        "mood": {
          "personal": "entity",
          "properties": { "today": { "type": "string" } } } } }

    let { person } = await me()
    await apply({ entity: { eid: '$n' }, note: { text: 'Psalm 23' } })
    await apply({ entity: { eid: person }, mood: { today: 'calm' } })

    let mine = await query('.note')

Another member running that code in the same app gets their own notes and their
own mood: `query('.note')` returns only the rows whose `by` is them, and a
`mood` written onto somebody else's entity is refused. Share the app
(`member_add`, <https://yaks.app/docs/sharing.md>) and each person starts with
none of the others' rows.

In an `open` app, a signed-out browser can create a `"personal": "by"` row
without the component's owner reference. The row is private to the verified
browser in `created.via`. The person who signs in through that browser can read
and edit the row, and their first write binds the component's owner reference to
their account. This owner reference is separate from `created.by`, which
[sign-in attribution](../sharing/access-settings.md#signed-out-ownership-in-open-apps)
fills in for the row's authorship.

A business keeps things on its customers' private rows that the customer must
not change, such as a quote or its review of an order before it goes to the
printer. Declare such a component with `"floor": "editor"` (or `"owner"`): the
app's editors and its own worker write it on anyone's private row, the customer
reads it, and nobody but the row's person writes the row's own components. The
app's worker (`env.APP`) reads every private row, since it is the app's own code
serving its people; a person, an owner included, never does.

Your components belong to your app. No other app's store has them, and no other
app's rows can conflict with them, unless another app of the same person
declares the same name, which is covered on the next page, Cross-App Data
(<https://yaks.app/docs/entities.md>).
