## Upload and read permissions

Uploading is a write and reading the bytes is a read, so the app's `access`
decides both, exactly as it decides `apply` and `query`: on `public` anyone with
the link reads and an owner or editor uploads; on `open` anyone with the link
does both, so a guest at a party can add their own photo without signing in; on
`private` members read and an owner or editor uploads.

In a `private` app, someone whose only role is a custom
[app role](../sharing/inviting-to-one-app-or-to-the-whole-space.md#teams-that-read-only-their-own-rows-and-files)
reads an upload only where one of the role's abilities selects it, so private
files for one team need no bucket of the app's own and no download route in
`worker.js`.

Check whether the person may upload before they pick a file, not after the
upload fails:

    let who = await me()
    if (!who.writes) {
      show(who.signIn ? `<a href="${who.signIn}">Sign in to add one</a>`
                      : 'Only members of this app can add one.')
    }

A refused upload throws an error carrying the platform's own message:
`sign in to change this app` to a stranger, with `signIn` on it, and, to a
member who is only a viewer,
`you can read this app but not change it — an owner can make you an editor`:

    try { await upload(file) }
    catch (e) { e.signIn ? location = e.signIn : show(e.message) }

An app can keep uploads to fewer people than its `access` lets write, with a
`floor` in its `vocab.json`'s `blob`: `person` (anyone signed in), `viewer`,
`editor` or `owner`, the same levels a component's `floor` takes:

    { "blob": { "floor": "editor" }, "$defs": { … } }

An `open` library that answers anyone's questions keeps its documents to its
editors this way. An upload from below the floor is refused before any bytes are
kept, naming `attachment`, the row an upload writes:

    someone signed out may not write attachment in <app> — editor is the least that may: a grant of editor on the app, which an owner of the app or of its space gives

On an `open` app a signed-out guest's upload has no `created.by` at all. If the
gallery shows who added each photo, ask them for a name and save it in your own
row.
