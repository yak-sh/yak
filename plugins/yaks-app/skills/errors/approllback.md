## app_rollback

    app_rollback(app, version?, space?)

Makes an earlier version live again. Leave `version` out for the deploy before
the live one: when the person says "that change broke it", they almost always
mean the version before the newest. Name one from `app_versions` for anything
else.

What changes: the live pointer selects the kept release's immutable files and
worker. Its vocabulary and commands are selected together under the store's
additive schema rules. A legacy version without its own source is prepared from
pinned bytes before switching; its deploy record stays unchanged.

What never changes: the app's data, meaning every row, every upload, everything
else the store holds, and what is in the app's own buckets, databases and
indexes. Only the release (files, worker, vocabulary and commands) changes.

A rollback moves the live pointer to a kept version. It creates no new version
and leaves every stored deploy unchanged, including copies older rollbacks
created. Each pointer move records its source and target deploy, time, actor and
session (when identifiable). `app_versions` shows these moves and marks the
version now live. To undo, name the version you left in another `app_rollback`.
Errors and reload notices name the version whose bytes run.

    put yourname/recipes back to v2, live now:
    https://yourname.yaks.app/recipes/ — changed index.html

Two refusals: an app with one deploy or none has nothing earlier to go back to,
and a version number the app no longer keeps is refused, with the ones it does
keep listed in the message. Pruning past the last 20 deletes only bytes no kept
version names, so the oldest rollback an app still offers always has its files.
