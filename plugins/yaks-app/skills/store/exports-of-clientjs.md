## Exports of `client.js`

`client.js` exports the app’s bound client as its default export. Its named
exports include the same store methods.

- the functions `watch`, `subscribe`, `apply`, `readOnce`, `search`, `upload`,
  `uploads`, `me` and `operatorSend`, and the `outbox` object, each documented
  below. `edit(patch)` is kept for pages written before `apply`: it writes the
  same way and returns `{key, bundles, confirmed}`. New code uses `apply`.
- `issue(eid)` and `syncStatus(element)`, for showing a refused write beside its
  record ([Optimistic writes](optimistic-writes.md#optimistic-writes)).
- `drafts`, which keeps a person's typed input in the store
  ([Realtime Sync and Persistence](../storage/SKILL.md)).
- `publish`, `unpublish` and `publicFiles`, which put a file on the public web
  at a path of the app's address ([Files and Uploads](../files/SKILL.md)).
- `erase(eids)`, which erases uploads and rows for good, bytes and all, with no
  undo ([Files and Uploads](../files/SKILL.md), "Erasing an upload").
- `words()`, which resolves to the store's components by name: each declaration
  from its `vocab.json` and the platform's, such as
  `words().then((w) => w.order.properties)`.
- `friends`, the signed-in person's yaks.app friends once they let the app see
  them: `friends.list()` reads them and `friends.invite(person, path)` sends one
  a link into the app ([Multiplayer Games](../games/SKILL.md), "Inviting
  friends").
- `pay(path, body)`, which calls the store's payment doors under `./api/pay/`:
  with a body it posts it as JSON
  (`pay('refunds', {request, order, amount,
  reason})`), without one it reads
  (`pay('orders/' + eid)`). A refusal throws with its message
  ([Payments](../selling/SKILL.md)).

The module also exports these functions.

- `was(value)`, the hash a compare-and-set write names, documented under
  Compare-and-set with `$was` below.
- `digest(file)`, the SHA-256 of a file, documented below.
- `draftEid(by, place)`, the eid of a person's draft at a place
  ([Components and vocab.json](../components/SKILL.md)).
- `qr(text, label)`, an inline SVG QR code, documented below.
- `morph(el, html)`, which draws HTML into an element in place, documented
  below.
- `store(base)`, described next.
- `mint()`, a fresh entity ID for a record created in the page.
- `router(options)`, the app's view URLs
  ([App navigation](../files/app-navigation.md#app-navigation)).
- `metadata(eid)`, the camera, place, date and other fields scanned from an
  uploaded file ([Files and Uploads](../files/SKILL.md)).
- `modelFamilies`, the model family names `using.model` accepts, for a model
  picker ([Models](../models/SKILL.md)).
- `posterUrl(src, width?)`, the address of a still of an uploaded video at that
  width (640 by default), and `videoCover(src, title, {controls, width}?)`, an
  element showing that still with a play mark, which plays the video in place
  when `controls` is true.

`store(base)` returns the same store interface bound to the address you pass.
Call `close()` when you are done with that client: a read it was still asking
again stops and rejects, and nothing of it is left waiting. Every app in a space
shares one hostname, so a sibling app (another app in the same space) is
addressed by its path, with or without the trailing slash. The sibling answers
according to its own `access` setting, whoever is asking:

    import { store } from './api/client.js'

    let lending = store('/lending/api/')
    lending.subscribe('.loan', drawLoans)

`store(base, {clock})` keeps the store's waits on `clock` instead of the
browser's timers: a read's, the outbox's and an upload's retries, and the
socket's reconnects. `clock.after(ms, fn)` calls `fn` once `ms` milliseconds
have passed and returns a function that cancels it, so a test of a page moves
the store's time itself.
