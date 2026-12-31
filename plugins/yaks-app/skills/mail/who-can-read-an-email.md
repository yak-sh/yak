## Who can read an email

An email is a row in the app's store, whether the app sent it or received it.
Only the app's owners and editors read it, whatever the app's `access`. A viewer
of a `private` app reads no email, sent or received, and neither does a person
whose only
[app roles](../sharing/inviting-to-one-app-or-to-the-whole-space.md#app-roles-and-abilities)
are viewer-level, nor a visitor to a `public` or `open` app. The app's own
worker and agents read every one. So an app its teams use can receive email at
its own address: it needs no second app to keep the mailbox private.

The recipient row an email names is kept for the app's owners and editors too,
when it is only an address. The platform marks an `email{address}` row that an
email's `deliver.to` names with `recipient{}`, which declares
`"readers":
"editor"`, so a visitor or a viewer of a `public` or `open` app does
not list who was written to, and the email is sent as before:

    await apply([
      { entity: { eid: '$ana' }, email: { address: 'ana@example.com' } },
      { entity: { eid: '$note' },
        doc: { title: 'A new volunteer', body: 'Ana Ruiz, 555-0142.' },
        mail: {},
        deliver: { to: '$ana' } },
    ])

You write nothing for it. A row the app also gave something of its own, such as
a staff row with `individual` or `doc`, is left as you wrote it: it is an
ordinary row, read by whoever can read the app, which suits a contact the page
shows on purpose, such as the office's address. When such a row says something
about a person (who signed up, or where their letter went), keep it to the app's
owners and editors yourself. Declare a component with `"readers": "editor"` in
`vocab.json` (<https://yaks.app/docs/components.md>, "Rows kept to members:
`readers`") and put it on the row when you write it:

    { "$defs": { "volunteer": { "readers": "editor", "floor": "editor",
        "properties": { "shift": { "type": "string" } } } } }

    { entity: { eid: '$ana' },
      email: { address: 'ana@example.com' },
      volunteer: { shift: 'Saturday' } }

**Only the address: `email.private`.** `email: { address, private: true }` keeps
that row's `email` to the app's owners and editors, and everyone who can read
the app still reads the rest of the row, such as its title. `private: false`
says the address is shown on purpose, and the platform then never hides it.

The emails a form sends for a sign-up, and the addresses they go to, are kept by
the platform too. So is an address once a form's `notify` names it: a row that
is only an address is kept whole, and on any other row the platform writes
`private: true` unless you wrote `private: false`
(<https://yaks.app/docs/forms.md>).
