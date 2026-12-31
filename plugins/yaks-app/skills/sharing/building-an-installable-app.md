## Building an installable app

Start from the [yaks app standard](https://yaks.app/docs/culture.md). In the
connector, use `guide` with `page: 'culture'`.

A redesign or any other change to an app that is live is a draft of that app,
released as its next version, so its address, its installs and the data people
saved carry over. Build each new app so a copy can run in another space with
that space's own data. Use the person's request, existing app and supplied data
to decide what to build and show. Keep their records and settings in rows in the
app's store. Read names of people, organizations and places from those rows
whenever a page or command needs them. Use the current app's store and relative
URLs for its pages and API, so a copy works at its own address. Follow
[Live data and collaboration](https://yaks.app/docs/store.md#live-data-and-collaboration)
for pages that use the store. For work shared by several people or agents, use
the [shared work queue](../kits/shared-work-queue.md#shared-work-queue) and keep
all collaboration state in the app’s graph so another actor can resume it.

Keep interface text such as headings, labels and instructions editable in
[`copy.json`](https://yaks.app/docs/copy.md). Write personal records, names and
space-specific settings to the app's store with `graph_apply`. Keep them out of
shipped files, including `copy.json` and seed files. Every installed copy gets
the shipped files and runs their seed in its own store, so use a seed for
defaults or sample rows suitable for every installer.

Make the first screen usable with an empty store or only the shipped seed. Give
the installer a way to add or import their own data and set any names the app
displays. Publish only at an owner’s request. Before publishing, check that the
app works at another address with its own store. After `app_publish`, people can
install from **Make your own copy** on the listing or call `app_install`.
