## What an installed copy shares

An installed copy is an ordinary app in the installer's space, with its own
address, its own store, its own file prefix, its own worker script and its own
version history starting at v1. Its store starts with the app's seed, or, with
`app_install(visit: true)`, with what the installer made as a stranger.
Installation gives the publisher no access to the copy's data, and data is not
synced between them. The publisher can also lend a connection so the copy works
before its owner gets their own key; this grants calls to the outside service,
never access to either app's store.

Only the app's own files are copied: the pages, the stylesheets, the
`vocab.json`, the `worker.js`. What is not copied:

- **Data.** Every row the publisher's copy holds stays there.
- **Uploads.** The photos a visitor sent to the publisher's copy are that app's
  data, not its code, and stay behind.
- **Version history.** The copy's history starts with the release the install
  makes.
- **Keys.** The key stays in the vault. For each connection the app uses, the
  copy either borrows the connection the publisher chose to lend (below) or asks
  for its own. An unmet request appears on the installer's connections page with
  instructions for getting the key, under the binding the app's code reads.
  Opening a connection to anyone is not copied; the installer opens their own.
  `app_update` adds any connection request the new version gained.
- **Members.** The copy belongs to the installer's space and its guest list.
