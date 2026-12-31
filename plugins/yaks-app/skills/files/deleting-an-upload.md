## Deleting an upload

To delete an upload, delete its content row, at the upload's eid:

    await apply({ entity: { eid: file.eid }, $delete: true })

A delete can be undone, so the app tells people the photo was removed, not
deleted (Saying what the app does: hidden, or erased, below). To remove one for
good, erase it (Erasing an upload, below).

The same write deletes every attachment that points at the content row by
`blob`. Subsequent requests to its short or versioned address return
`404 no_such_file`. Bytes already downloaded cannot be recalled. The bytes stay
in the app's storage with the deleted rows in recoverable trash. `store_restore`
to a moment before the delete brings the upload back whole within its restore
window; retained trash has no automatic purge. A page listing `.attachment`
deletes `f.attachment.blob`, not the attachment row's own eid: deleting the
attachment row alone removes the name and keeps the bytes.

Delete your own row that points at the upload in the same batch, so the page
never draws a picture that is gone:

    await apply([
      { entity: { eid: p.entity.eid }, $delete: true },   // your photo row
      { entity: { eid: p.photo.blob }, $delete: true },   // the upload
    ])

An attachment that points at the bytes by `artifact`, or the content row written
again by an upload of the same file, keeps them served. Your own properties
holding the eid do not grant serving access, and the platform does not read your
files for `./api/blob/` addresses: delete or change what uses an upload when you
delete it.

Deleted uploads remain in recoverable trash and count toward the space's storage
limit until they are erased (Erasing an upload, below). Replacing a photo or
video removes its old serving rows the same way; its original bytes remain
recoverable until they are erased or the app is erased from the trash.

Whoever may delete an upload's row may delete the upload: an owner or editor any
upload, and on an `open` app, anyone else only what they uploaded. A refused
delete throws like any refused `apply`. The same bytes sent twice are one
upload, so deleting it deletes it for everyone who sent it.

Deleting the app (`app_delete`) puts it in the trash and keeps every byte, so
`app_restore` brings its uploads back with everything else. The app and its
uploads are erased for good 30 days after it was deleted, or sooner if an owner
confirms it on the confirmation page. That has no undo.
