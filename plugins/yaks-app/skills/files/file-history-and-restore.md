## File history and restore

**No write or delete discards bytes.** Before a write replaces what is at a
path, the previous bytes are kept — addressed by their own sha256, beside the
app — and recorded in that path's history. A file you just overwrote can be
restored with one call, so you do not have to keep your own copy of what it
contained.

    app_files(app, op: 'history', path: 'index.html')
    → index.html in yourname/recipes:
      now — 4213 bytes, sha256 9f2a…
      - until 2026-09-06T14:20:11Z — 3980 bytes, sha256 c41d…, by an owner
      - until 2026-09-04T09:02:47Z — 1204 bytes, sha256 7b19…, by an owner

Each entry means **"the file was these bytes until this time"**: the time and
the name belong to the write that replaced those bytes. So the top entry is the
version before the current one, and `now` is what the app is serving at this
moment.

**`op: restore` restores a version.** With only a `path`, it restores the newest
entry, which undoes the last write:

    app_files(app, op: 'restore', path: 'index.html')

`sha` picks one entry from the history by its hash. `at` picks a time:
`at: '2026-09-05T00:00:00Z'` restores the file the app was serving then. Use
`at` when you know _when_ the file was still right but not _what_ it contained.

A restore is **itself a write**, so the bytes it replaces are kept in turn, and
another restore can undo it. Nothing rewrites the history.

**With no `path`, `op: restore` goes back one write.** Every file the app's
newest write changed returns to what that write replaced, together, and a file
the write made is removed. This is what to do when someone says "go back".
Asking again goes back one more write, rather than putting back the one just
undone:

    app_files(app, op: 'restore')

Active file history keeps **30 days**, and always at least the last 20 versions
of a file, whichever reaches further back. Older history moves into recoverable
trash and its bytes stay. Time passing never purges them. Bytes a kept deploy
names remain available, so `app_rollback` works for every version `app_versions`
still lists.

File history restores one file, or one write. The other restore tools:
`app_rollback` restores every file of a whole deploy at once, `store_restore`
restores saved app data while keeping orders, refunds, buyer access and sale
receipt delivery status, and `app_restore` restores an app that was deleted.
