## Version pinning

An installed copy is **pinned** to the version it installed. Publishing again
does not update any copy: the installer's copy keeps serving exactly the same
files until someone calls `app_update`. That is the purpose of pinning: a
publisher cannot change an app that people rely on, and the app does not change
unless someone in their space updates it.

`app_published` shows the version on offer; the copy's own `app_versions` shows
the version it is at.
