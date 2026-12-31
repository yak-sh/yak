## Merging one app's data into another

`store_merge(from, into)` folds one app's rows and uploads into another app of
the same space, for an owner who wants one app where there were two. `from` is
the source's slug, or its eid from `app_list`'s trash when it is already
deleted.

Start with `store_merge(from, into, check: true)`. It writes nothing and answers
the plan: how many rows move per component, the rows that cannot move and why,
how many uploads and bytes copy, and what stays pointed at the source: monthly
gift subscriptions, wakes still due, its mail address and its connections. A row
cannot move when it names a component or property `into` does not declare (add
it to `into`'s `vocab.json` and deploy), when `into` already holds that eid with
other values, when `into` deleted it, or when it is a letter or text still
waiting to be sent, which `into` would send again.

Without `check`, each row is written under its own eid, with its `created` and
`updated` stamps, so references between rows, edges, and platform-written rows
such as gifts and orders arrive unchanged. Each upload keeps its SHA and its
bytes are copied, so every `./api/blob/<sha>` address resolves in `into`. A row
`into` already holds is never overwritten (a later `updated` stamp there is no
difference), and a wake never moves, since it would fire in both apps.

The merge ends by reading both stores. Its answer gives the counts per component
and every source row or upload that is missing or different in `into`; when
there are none, the source can be retired with `app_delete`. The merge never
deletes or changes the source. Calling it again skips what is already there, so
a merge that stopped part way is finished by calling again.

To undo a merge, `store_restore(app: into, at: ...)` puts `into` back to the
moment the merge's answer names (<https://yaks.app/docs/errors.md>).
