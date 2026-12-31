---
doc:
  title: Frontend Data
guide:
  slug: store
  asks:
    - say: 'Make the list redraw when another staff member changes an order, without reloading the page.'
      needs: ['api:./api/client.js']
  brief: live data and collaboration with the app's store client, and signing people in, an app's own customers included
  description: >-
    The @yaks/client frontend data API at ./api/client.js. Live reads with
    useAnswered and Answer, watch and subscribe, shared writes with apply, snapshots with
    readOnce, search, upload, digest, me, the outbox of
    unsaved writes, friends for the person's yaks.app friends and inviting
    one, morph for drawing rows in place, qr for SVG QR codes and store(base)
    for another app's store; the bundle of
    components a write sends;
    patching and deleting; compare-and-set with $was so two writers cannot
    both spend one value; read and write access; signing an app's own
    customers in with yaks.app's emailed or texted code, a passkey, Google or
    Apple, never a passcode the app stores; the created.by author stamp
    on a row; shared work queues for people and agents; seed.json seed data
    and store_load imports; and the HTTP
    endpoints underneath.
---

# Frontend Data

Every app has its own graph of data, the app's **store**. The platform serves
`@yaks/client` at `./api/client.js`, already connected to that store. See
[Query Syntax](./querying.md) for filters.

## Live data and collaboration

On a kit page, read the query the component draws with `useAnswered()` and draw
it through `Answer`. The hook opens and closes the live query as the component
mounts and unmounts; `Answer` says the list is loading until anything is known,
empty only once the store answered nothing (or answered nothing before and the
page is now offline), and why when it refused, and draws the rows otherwise.
Rows from the store's first snapshot show at once; while the live answer is
awaited or the page is offline, a note says so in a corner over the rows, and no
state change moves what is on screen. `useRows()` gives the rows alone.

```ts ignore
import { createElement as h } from 'react'
import { Answer, useAnswered } from '@yaks/ux'

let { default: app } = await import(
  new URL('api/client.js', document.baseURI).href
)

let Recipes = () =>
  h(Answer, {
    answered: useAnswered(app, '.recipe&?doc'),
    empty: 'No recipes yet',
    failed: 'The recipes could not load.',
    children: drawRecipes,
  })
```

On a plain JavaScript page, `subscribe(filter, draw)` gives the view its initial
rows and calls `draw` again when the answer changes. `draw(rows, state)` is also
told what is known: `state.status` is `loading` (nothing yet), `cached` (an
earlier answer, catching up), `live` or `refused`, and `state.offline` says the
page is cut off. Say "none yet" only when the status is not `loading`. Use
`watch(filter)` when you need a live query handle and `readOnce(filter)` when an
operation needs a snapshot.

Save shared changes with `apply()`. The live query updates every open view of
the same data, including another person's page. Keep unsaved input while the
view updates and wait for the write receipt before showing it as saved.

Check collaboration in two views of the same store. Save in one and see the
change appear in the other without refreshing. Check edits and deletes the app
supports as well as new rows.

## Shared work queues

Use the [WorkQueue component](./kits.md#shared-work-queue) from
`@yaks/workflow/queue` when several people or agents work together in an app. It
gives them claimable tasks, attempt history, linked evidence, open questions and
handoff notes. Each item and every change are rows in that app’s store.

An app coordinating agents keeps all its work state in its own graph. Agents
read from the graph when picking up work and write to it as they go. A session
can close at any point, so it cannot be the only place that holds a claim, a
failed attempt, a decision, a source or the next step.

- Read work with `.task&?doc&?claim&?completed&?cancelled`. A claim has
  `claim{by, until, token}`. Once `until` has passed, another actor can take the
  task. Use the actor’s graph eid for `by`.
- Append a `work_attempt{task, scope, query, outcome, source, next}` row with
  `doc{title, body}`. Keep the exact search or procedure and the scope even when
  `outcome` is `negative`. The graph provides `created{by, at, via}`.
- Save findings with `work_evidence{task, source, locator}` and
  `doc{title, body}`. Point `source` at the original’s row in this app.
- Write questions as `comment{target}` with `work_question{}` and `doc{body}`.
  To answer, add a comment with `reply_to` set to the question and mark the
  question `completed{}` in the same write.
- To hand off, append `comment{target}` with `work_handoff{}` and the next step
  in `doc{body}`, and release the claim in the same write.
- Attach a landed change using its SHA as the eid and
  `commit{target, repo, message}` with the whole commit message.

Use `graph_query` and `graph_apply` on the same app for connector work. In code,
`historyQuery(task)` from `@yaks/workflow/work` returns the task’s history
filter. `claimWork` builds the guarded patches for taking, renewing, releasing,
finishing or handing off a task. It takes the task as read, an actor eid, an
action, the current time in milliseconds and, for taking or renewing, a newly
minted token. Apply the returned bundles together. If the graph reports a
disagreement, reread the task before trying another action.

For a direct connector write, send the same
[compare-and-set preconditions](#compare-and-set-with-was) in `$was`. Guard all
claim properties you read and the absence of the `completed{}` and `cancelled{}`
marks. Use `null` for absent values and the hash for each present value,
computed with `was` from the app client or `token` from `@yaks/graph/sha256`.
For a handoff, send the claim update and the note in one `graph_apply` call.

## Importing the client with relative paths

The platform serves one client beside every app, at `./api/client.js`:

    <script type="module">
      import { apply, me, mint, readOnce, search, subscribe, upload, watch }
        from './api/client.js'
    </script>

Write that import as a relative path, and never write the app's own name into
any of the app's files. The code is _copied_ when somebody installs your app, so
a page that imports `/chores/api/client.js` gets a 404 as soon as the copy is
served at `/chore-chart/`, and it renders as bare HTML with no error to explain
why. The platform gives every HTML page it serves a `<base href>` set to the
page's own folder under the app's address (inside `<head>` if there is one, else
after the doctype; a page with a `<base>` of its own keeps it), so a relative
URL resolves the way it does on any web page, wherever the app is served.
`index.html`'s folder is the app's root folder, so `./api/client.js` and
`./style.css` also resolve from a route such as `/recipes/42`, where the app's
`index.html` answers and a relative URL would otherwise resolve against
`/recipes/42/`. A page in a folder, `admin/index.html`, reaches the same client
at `../api/client.js`.

## Exports of `client.js`

`client.js` exports the app’s bound client as its default export. Its named
exports include the same store methods.

- the functions `watch`, `subscribe`, `apply`, `readOnce`, `search`, `upload`,
  `uploads`, `me` and `operatorSend`, and the `outbox` object, each documented
  below. `edit(patch)` is kept for pages written before `apply`: it writes the
  same way and returns `{key, bundles, confirmed}`. New code uses `apply`.
- `issue(eid)` and `syncStatus(element)`, for showing a refused write beside its
  record ([Optimistic writes](#optimistic-writes)).
- `drafts`, which keeps a person's typed input in the store
  ([Realtime Sync and Persistence](./storage.md)).
- `publish`, `unpublish` and `publicFiles`, which put a file on the public web
  at a path of the app's address ([Files and Uploads](./files.md)).
- `erase(eids)`, which erases uploads and rows for good, bytes and all, with no
  undo ([Files and Uploads](./files.md), "Erasing an upload").
- `words()`, which resolves to the store's components by name: each declaration
  from its `vocab.json` and the platform's, such as
  `words().then((w) => w.order.properties)`.
- `friends`, the signed-in person's yaks.app friends once they let the app see
  them: `friends.list()` reads them and `friends.invite(person, path)` sends one
  a link into the app ([Multiplayer Games](./games.md), "Inviting friends").
- `pay(path, body)`, which calls the store's payment doors under `./api/pay/`:
  with a body it posts it as JSON
  (`pay('refunds', {request, order, amount,
  reason})`), without one it reads
  (`pay('orders/' + eid)`). A refusal throws with its message
  ([Payments](./selling.md)).

The module also exports these functions.

- `was(value)`, the hash a compare-and-set write names, documented under
  Compare-and-set with `$was` below.
- `digest(file)`, the SHA-256 of a file, documented below.
- `draftEid(by, place)`, the eid of a person's draft at a place
  ([Components and vocab.json](./components.md)).
- `qr(text, label)`, an inline SVG QR code, documented below.
- `morph(el, html)`, which draws HTML into an element in place, documented
  below.
- `store(base)`, described next.
- `mint()`, a fresh entity ID for a record created in the page.
- `router(options)`, the app's view URLs
  ([App navigation](./files.md#app-navigation)).
- `metadata(eid)`, the camera, place, date and other fields scanned from an
  uploaded file ([Files and Uploads](./files.md)).
- `modelFamilies`, the model family names `using.model` accepts, for a model
  picker ([Models](./models.md)).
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

## Client functions

### morph(el, html)

Makes `el` hold `html` while keeping every node that is in both the old and the
new HTML. A video or sound that is playing goes on playing, a `<details>` the
person opened stays open, a field keeps its focus and what was typed in it until
the HTML gives it a new value, and only what changed is touched. Use it wherever
a subscription redraws a page: setting `innerHTML` throws away every node and
builds new ones, which stops a playing video and closes every open fold each
time any row changes.

    import { morph, subscribe } from './api/client.js'

    subscribe('.clip&?doc&?clip', (rows) => {
      morph(document.querySelector('#clips'), rows.map((r) =>
        `<video controls src="./api/blob/${r.clip.file}"></video>`
      ).join(''))
    })

A node is kept by its `id` or `data-key`, a video, sound, image or frame by its
`src`, and any other node by its tag at its place.

### qr(text, label)

Returns an SVG string synchronously, without a network request. `text` is
encoded exactly as supplied; `label` is the SVG's escaped accessible name. Use
an absolute URL for a printed code, so a phone can open it independently of the
page that made it. The destination is an ordinary app page, including a form's
permanent link.

    import { qr } from './api/client.js'

    let link = new URL(form.link, document.baseURI).href
    document.querySelector('#form-code').innerHTML = qr(link, 'Open the form')

The same helper encodes an `sms:` link carrying a form's keyword. Build the link
from the destination number and keyword your form uses; `?&body=` works on iOS
and Android:

    let sms = `sms:${number}?&body=${encodeURIComponent(form.keyword)}`
    document.querySelector('#text-code').innerHTML = qr(sms, 'Text to sign up')

The SVG has class `Qr`, a square `viewBox`, black modules and a white quiet
zone, so it can be sized with CSS and printed on a dark page.

### apply(bundles)

A bundle is one entity and the components you are writing on it. `apply` accepts
one bundle or an array (`apply(b)` or `apply([b1, b2])`). Stored components go
to `./api/apply` as `{entities: [...]}`. A write returns this receipt.

    { ok: true,
      aliases: { $cake: '4f3c…' },
      bundles: [ {entity: {eid: '4f3c…'}, $alias: '$cake', doc: {…}}, ... ] }

`aliases` maps each `$alias` you sent to the eid it minted. `bundles` is what
was written: one bundle per entity, each carrying the `$alias` you named it by,
with the properties the store stamped on it. The stored writes are one
transaction. A refusal leaves them all unapplied.

An entity wearing `local: {}` is never sent: it stays in this browser, whatever
else it wears ([Realtime Sync and Persistence](./storage.md)).

Components declared `sync: peers` go over the subscription WebSocket. The client
relays them after any stored part of the same call is acknowledged. A value from
someone who may not write the app stays on their own page: nobody else sees it,
and the page hears no error. See [Realtime Sync and Persistence](./storage.md)
for delivery and lifetime.

The promise stays pending during a transient failure. The outbox sends the same
write again until the store accepts or refuses it. Keep the same key when
recovering a write you named explicitly.

### watch(filter)

`watch(filter)` opens a live query. Its `value` holds the current rows, `ready`
says whether the query has a current answer, and `refused` gives the store’s
message if it refused the query. An aggregate query puts its answer in
`reduced`. Call `close()` when the view no longer needs the watch.

    let recipes = watch('.recipe&?doc')
    let stopDrawing = recipes.subscribe(drawRecipes)
    drawRecipes(recipes.value)
    // …later
    stopDrawing()
    recipes.close()

Identical queries on one client share a subscription. Kit components use
`useAnswered(app, filter)` to manage the watch, and `Answer` to draw it.

### readOnce(filter)

`query(filter)` remains a supported name for `readOnce(filter)`.

    let recipes = await readOnce('.recipe&?doc')

A filter asking for `.local` is answered by the page, from the rows this browser
keeps. Any other filter goes to `./api/query`. Separate clauses with spaces or
`&` and quote literal values containing spaces or `&`. The client encodes the
filter for the URL where needed. The response is an array of rows in creation
order, oldest first. An aggregate filter returns an object
(`readOnce('.doc&.count')` → `{count: 12}`).

### search(text, filter?)

    let lemony = await search('lemon')
    let quick = await search('lemon', '.recipe&?doc')

Full-text search over the app's `doc` rows (title and body, with the title
weighted higher), returned in relevance order rather than creation order. The
text is percent-encoded for you and sent as a quoted phrase, so punctuation is
safe to pass through unchanged; a trailing `*` prefix-matches the last word
(`search('lem*')`).

**What a search result contains.** A search term names no component (neither
does `id=`), so a search with no filter returns the whole entity: every
component the row has. This lets a page draw cards from search results: the
recipe's `minutes` and `serves` are included, and a comment on a recipe can be
told apart from the recipe by its components.

With a filter, the usual rule applies: the result contains only the components
the filter names, so name the ones you will draw:

    await search('lemon', '.recipe')        // recipes, no titles
    await search('lemon', '.recipe&?doc')  // recipes with their titles

In both cases each result also carries a `rank` component, which the store adds
to the response only; it is never stored and cannot be written. `rank.snip` is a
body snippet with each match wrapped between `\x01` and `\x02`, and
`rank.title_hit` is the title marked the same way.

### subscribe(filter, cb)

Calls back with the current stored and relayed rows as they change, and with
`{status, offline, refused}` as the second argument (see
[Live data](#live-data-and-collaboration)). The first stored rows can arrive
over HTTP while the live client loads. `subscribe` returns the function that
ends the subscription. Its `ready` property is a promise of the first rows
available in the live client.

### uploads()

Loads the app's upload queue. Call `let queue = await uploads()`, then
`queue.add(files)` to save selected files locally and `watch()` to observe their
progress. Queued files resume when the app reopens or reconnects. Use the
[kit drop zone](./files.md#uploading-files-from-a-page) for a file or folder
picker and progress list.

### upload(file, {name}?)

    let file = await upload(input.files[0])
    let file = await upload(blob, { name: 'cake.jpg' })

Accepts a `File` from an `<input type=file>` or any `Blob`, POSTs the bytes to
`./api/blob`, and returns `{eid, url, mime, bytes}`, plus `w` and `h` when the
bytes are a picture that declares its size (png, jpeg, gif, webp). `mime` is the
blob's own `type`; `name` defaults to `file.name` and is sent percent-encoded.
The bytes are stored under their SHA-256, so `eid` is that hash, and uploading
the same file twice stores one copy and writes one row. The app's `vocab.json`
sets which files it accepts, by size and type ([Files and Uploads](./files.md)).
Every file is uploaded in parts, several at a time, whatever its size, so a
connection that drops partway costs one part, and an upload resumes where it
stopped: uploading the same file again sends only the parts that had not arrived
([Files and Uploads](./files.md)).

### digest(file)

    let eid = await digest(input.files[0])

The SHA-256 of a `File` or `Blob`, in hex: the eid `upload` returns for it. It
reads the file a few MiB at a time, so it works on a file larger than memory.

### me()

Returns
`{person, via, name, role, roles, reads, writes, signIn, invited, join, visit}`
to any caller, including a signed-out visitor at a `private` app, so a page can
always ask what the visitor may do. The fields are described below.

### operatorSend(say, context?)

    try {
      let { conversation } = await operatorSend('Is this still true?', {
        selection: 'Dues are paid in May.',
        section: 'Dues',
        release: 12,
      })
      status.innerHTML = `Sent. <a href="${conversation}">See the answer</a>.`
    } catch (e) {
      if (e.signIn) location.assign(e.signIn)
      else throw e
    }

Sends words from the page to the space's Operator, into its signed-in reader's
own conversation with it. A page uses it to pass along what its reader asked
about what they are reading, with what the page knows about where they are.

The words arrive as the app's, never as the reader's own: any code on the page
can call it, including code another editor wrote or a script injected into the
page, and the reader may never have seen what it sent. So the Operator reads
them as information from the app, named with the app and whoever last put it
live, and answers in the reader's conversation, but nothing they ask is done
with the reader's permissions: a turn they start holds reads and telling the
reader, as a turn on another thread's note does. When the words ask for a
change, the Operator waits for the reader to ask for it in their own words.

- **`say`** is the words, up to 4,000 characters.
- **`context`** is an object of what the page knows about where they are, up to
  4,000 characters as JSON: the passage they selected, the section, the
  revision, a row's eid. The Operator reads it beside the words, with the page's
  address and the app's slug.
- The turn is paid from the space's budget.
- `operatorSend` is for owners and editors. For visitors, use
  [Embedded Operator Chat](./chat.md). A viewer or an app guest receives
  `403 not_a_writer` from `operatorSend`. Call `me()` first and offer it where
  `role` is `owner` or `editor`.
- It answers `{request, conversation}`: the request's id and the address of the
  conversation on yaks.app, where the Operator answers.
- A signed-out reader is refused `401 sign_in` with `e.signIn`, where they sign
  in and come back to the page. Keep what they typed first (`drafts`, or
  `sessionStorage`), so it is still there when they return.

Owners and editors can ask for a change directly. Open **Chat with the
Operator** in the yaks.app pill on the app page. The chat opens in a panel
served by yaks.app. It includes the page address, title and release, and can
include selected text and its section heading. The person writes and sends the
message in the panel.

To ask about an item, open its [context menu](kits.md) and choose **Ask**
followed by the Operator's name. The panel opens with the item attached. Send
your question and the Operator can look up the item by its id with your
permissions. Removing the item keeps the text of your question.

The pill and chat use the skin the person chose in
[Profile](https://yaks.app/manage/account/profile). The app keeps its own
styles.

### outbox

    let off = outbox.onPending(() => drawUnsaved(outbox.pending()))

The **outbox** holds every write `apply` has sent until the store accepts it. In
a browser it is kept in IndexedDB, one outbox per store address and signed-in
person, so a write survives a reload: the next page opened on the same store by
the same person sends it again. Each write carries an `idempotency-key` header,
and the store writes a write sent again under the same key only once. Writes are
sent in the order they were made, so a write whose outcome is unknown holds back
the writes after it.

- `outbox.pending()` returns the writes not yet accepted, oldest first, each as
  `{key, sent, state, at, refusal}`. `sent` is the `{entities: [...]}` that
  `apply` sent, `state` is `pending` or `refused`, and `refusal` is
  `{name, message}` on a refused write.
- `outbox.onPending(fn)` calls `fn` whenever that list changes, and returns the
  function that stops it.
- `outbox.retry(key)` sends a refused write again, and `outbox.forget(key)`
  discards a write.
- `outbox.ready` is a promise that resolves once the kept writes are loaded, and
  `outbox.close()` stops the outbox.

Transient transport failures, pending replies and overloaded stores keep the
write pending. The outbox retries with backoff and the same key. A deliberate
refusal rejects `apply()` and keeps the write, the reason and any field named by
the refusal in the outbox.

## Optimistic writes

Submit record changes with `apply(bundle)` or `apply(bundles)` and draw the
records through `watch`, `subscribe` or `useRows`. The client applies the write
to the page graph immediately, saves it in the outbox, and sends it to the
store. The promise resolves with the server's receipt, including its stamps.

    let receipt = apply({ entity: { eid: mint() }, doc: { title: 'Lemon cake' } })
    closeEditor()
    receipt.catch((error) => showRecordError(error.message))

A refusal restores the affected fields in the page graph. `issue(eid)` reads the
reason beside the record. Pass a status element to `syncStatus(element)` to show
when changes are syncing and let a person review and correct a refused write.
Their original values stay in the outbox until they send a correction
successfully or discard them.

Simple live filters can show new and removed matches locally. Queries that
depend on server ranking or joins keep their server membership until it updates.
Use an ID from `mint()` for a new record whose link should work immediately. An
alias still asks the server to assign its permanent ID.

## Bundle format

A write sends each entity as a bundle: `{entity: {eid}, ...components}`. A
component is a named set of properties, and an entity is defined entirely by the
components it carries.

    let saved = await apply({
      entity: { eid: '$cake' },
      doc: { title: 'Lemon cake', body: '3 lemons, 200g butter…' },
      recipe: { serves: 8, minutes: 55 },
    })

- `entity.eid` naming an existing entity _patches_ it.
- A `$`-prefixed eid is an alias local to this batch: it mints an entity, and
  `saved.aliases.$cake` reports which one. You choose the name: `$cake`, `$1`,
  `$row-7`.
- A bundle with no `entity` key also mints an entity, but nothing in `aliases`
  points at it. Use an alias whenever you need the eid afterwards.
- An eid your code minted (a `crypto.randomUUID()`, or a sha256 hex string) that
  names no entity yet and carries components _defines_ that entity. Never mint
  or invent one by hand: an agent writing a bundle uses a `$alias`.
- A new entity needs at least one component, and a batch holds one bundle per
  entity: the same eid twice is refused, so merge them into one bundle.

A `$alias` can be used anywhere an eid is expected: in `entity.eid`, in a
property that references an entity, and at either end of an edge. A reference
property holds the eid itself; a nested bundle there is refused
(`comment.target is a scalar, not an object`). An edge is a link between two
entities rather than a property, and it is an entity of its own: an
`edge{from,
to}` and the component that names the relation, such as `about`:

    await apply([
      { entity: { eid: '$note' },
        doc: { body: 'needs a lemon' },
        comment: { target: cake } },
      { edge: { from: '$note', to: cake }, about: {} },
    ])

Both ends of an edge must exist, or be minted in the same batch. The edge's eid
is derived from its two ends and its relation, so writing the same link twice
writes one entity and an edge bundle needs no `entity` key. The relation is
written as the component the store declares, such as `about`, `contains` or
`referenced`
([Components and vocab.json](./components.md#edges-relations-between-entities)).
A bundle with an `edges` key is refused as `unknown component: edges`.

### Patching, clearing and deleting

Each of these four operations is written differently:

    // patch: send only what changes; every other property is left alone
    await apply({ entity: { eid: cake }, recipe: { minutes: 45 } })

    // clear one property: null on the property
    await apply({ entity: { eid: cake }, recipe: { minutes: null } })

    // drop the whole component: null instead of the object
    await apply({ entity: { eid: cake }, recipe: null })

    // delete the entity
    await apply({ entity: { eid: cake }, tombstone: {} })

A tombstone bundle names an existing entity by eid and carries nothing else: a
component sent beside the tombstone is not written, because the delete wins. A
`$alias` or an eid that names no entity has nothing to delete, so the bundle
writes nothing. Deleting an entity cascades to the entities that exist only
about it. A later write to the same eid brings the entity back, holding only
what that write carries; a write whose `$was` was read before the delete is
dropped.

A row returned by a read can be sent back as a patch once its stamps are
removed: the fields a read adds, `kind` and `rank`, are dropped when the write
arrives, and a reference returned as `{eid, name}` is written as the eid it
names. A stamp (`created.at`, `completed.via`) is set by the server, and a write
that includes one is refused. The `entity` key can be sent back whole: its
`entity.archetype` is set by the store, and the value sent is dropped.

### Compare-and-set with `$was`

A batch is atomic, but that says nothing about the read the write was based on.
Two writers (two tabs, a phone and a tab, a page and an agent) each read 40 gold
and each write 50. The second write is valid on its own, but it was based on a
value that has since changed, and the reward is paid twice. This is a
read-modify-write race: nothing checks that the value read is still current when
the write lands.

To prevent it, a write states the values it was based on. `$was` names, per
component and per property, the SHA-256 of the value you read, and the store
refuses the whole batch if that property has changed since. `was()` computes
that hash, and is exported beside `apply`:

    import { apply, readOnce, was } from './api/client.js'

    let claim = async (eid) => {
      let [me] = await readOnce(`id=${eid}&.player`)
      // Already claimed today: there is nothing to write, so nothing to race.
      if (me.player.claimed == today()) return 'already claimed'
      await apply({
        entity: { eid },
        player: { gold: me.player.gold + 10, claimed: today() },
        // The guard: the `claimed` value as it was read. A second claim based
        // on the same read is refused here instead of paying out twice.
        $was: { player: { claimed: await was(me.player.claimed) } },
      })
      return 'claimed'
    }

The refusal is thrown as an ordinary error with `e.status` 409, and its message
names the property that changed and its current value, so the page can read
again and decide again instead of overwriting a write it never saw. The refused
write stays in the [outbox](#outbox) as `refused` until the page forgets it, so
forget it before trying again:

    import { outbox } from './api/client.js'

    try { await claim(eid) } catch (e) {
      if (!/has moved since it was read/.test(e.message)) throw e
      for (let w of outbox.pending()) {
        if (w.refusal?.message == e.message) await outbox.forget(w.key)
      }
      return claim(eid)
    }

Three more details. `null` is a guard too, meaning "I read no value": it guards
a property that must still be empty, which is how to write something exactly
once. Every property you name must be one the vocabulary declares, because a
guard on a property that does not exist would compare absent to absent and
protect nothing. And the store refuses the whole batch, never only the part that
changed: a title from one writer and a body from another is the state `$was`
exists to prevent.

Agents use the same guard on the same properties: `graph_apply` accepts `$was`
beside the components, and refuses with the same message.

`$was` cannot say "only if nothing points at this row". To delete a row once its
last reference goes, declare the reference `"sustains": true` in `vocab.json`
([Components](./components.md)): the store deletes the row in the write that
empties it, and brings it back if something points at it again.

## Rows returned by a query

    { kind: 'recipe',
      entity: { eid: '4f3c…' },
      doc: { title: 'Lemon cake', body: '…' },
      recipe: { serves: 8, minutes: 45 } }

`entity` and `kind` identify the row. Every other key is one of the components
the filter named: by presence (`.recipe`), by request (`?doc`), or by a
predicate on it (`.recipe.minutes<=30`). A component asserted _absent_
(`!archived`) filters the rows without adding anything to them. `*` asks for
every component, which is useful when you are inspecting data rather than
drawing a page.

A declared property that has never been written is on the row with the value
`null`, not missing from it, so test `row.entry.mood` to learn whether it was
written, never `'mood' in row.entry`. The platform's own properties behave the
same way: `doc.title` comes back null too, and `doc.body` (a content-addressed
blob) comes back null when there is none.

A query leaves out three things unless the filter names them: the platform's
stamps (`created`, `updated`, `notified`, `opened`, `quarantined`; `.created`
asks for them back); the platform's own rows about the app (`exception`,
`refusal` and `error`, what the platform recorded when something broke or a
request was declined; name each diagnostic separately, such as `.exception` or
`.refusal`, and asking for the stamps does _not_ ask for these); and `person`
rows, which the store mints for whoever writes to it and
`readOnce('.person&?doc')` lists by name. Asking for `.entry` also returns
transcript `refusal` rows, but not exceptions.

## Live queries with `subscribe`

    let stop = subscribe('.task.status=open&?doc', (rows) => draw(rows))
    // …later
    stop()

The callback receives the whole row set on its first call and whenever stored or
relayed values change the answer. Rows include the components selected by the
filter. Redraw the list from the callback's current rows with `morph(el, html)`,
which keeps what the person has open and playing.

- Ask for the components you will draw. A subscription's rows carry the
  components its filter names, exactly like a query, so `.task.status=open`
  alone gives you no titles to draw.
- The write can come from any writer: this tab, another tab, the person's phone,
  their agent through an MCP tool call. There is one WebSocket per store, opened
  on the first subscription and shared by every subscription after it. It
  reconnects on its own and re-declares every subscription when it opens, so the
  page needs no code to catch up after a reconnect.
- A row that is deleted, or that stops matching the filter, is removed from the
  set the callback receives. The rest of the set is unchanged.
- `stop()` removes one subscription. The socket stays open while the page has
  another subscription or is publishing a relayed value. Call `stop()` when the
  view it feeds is torn down.
- Use `watch(filter).reduced` for live aggregates such as `.count`.
  `readOnce(filter)` returns an aggregate snapshot.
- Prefer a few broad subscriptions to many narrow ones. A socket keeps its
  subscriptions so they survive hibernation: up to about 2 KB of them on the
  socket itself, and past that in the store's storage, which costs a write each
  time they change. The store queues subscription openings during a burst. On a
  socket that acknowledges frames, small answers are read ahead and sent
  together at the next acknowledgement. Once about 64 KB wait on a socket, or 2
  MB across the store, the next opening waits for that acknowledgement.
- A filter the store cannot serve is thrown where the page's error reporter
  picks it up, and rejects the subscription's `ready` (below), which is the
  place to catch it.
- **The first rows do not wait for the socket.** They come from a query on the
  connection the page already has, and the socket's first frame replaces them,
  so a page that only subscribes is drawn as soon as a query would have drawn
  it. A socket that does not open retries on its own, with exponential backoff.
  Calling `readOnce` with the same filter before subscribing only sends the
  store the same request twice.
- **`ready` resolves with the live client's first rows.** Use it when a page
  needs the local graph ready for edits. The callback can draw an HTTP snapshot
  sooner. A filter refusal rejects `ready`.

      let open = subscribe('.task.status=open&?doc', draw)
      let [who, tasks] = await Promise.all([me(), open.ready])

  Several filters subscribed at the same time load in one round trip, and
  filters combined into one filter load in one request: `(.task|.comment)&?doc`
  ([Performance](./speed.md)).

### Synchronized server time

For shared deadlines, use `link.now()` on a Sync from `@yaks/sync`, or
`client.wire.now()` on an `@yaks/client` configured with a server URL. It
returns epoch milliseconds on the app store's clock, calibrated over the same
`./api/ws` socket the client already uses. No extra HTTP request or `Date`
header is needed, and the host's `@yaks/api` server speaks the same protocol.

The first call starts calibration; before a reply it returns local time.
Thereafter each call is a local read of the estimated store time. Measured round
trips refine the offset (excluding server work, preferring low-delay samples).
While offline it keeps the last offset and resamples on reconnect. Call the
client's `close()` when finished to stop its socket and clock probes.
Corrections can move time forward or backward; use a local monotonic timer for
elapsed durations, and this clock for agreed epoch deadlines. Network asymmetry
still limits precision; it is not an authority for enforcing rules.

## Read and write access

Set an app's `access` with `app_new` or `app_set`.

- `public`: anyone with the link reads the app and its unrestricted data. Only a
  member (owner or editor) writes.
- `open`: anyone with the link reads _and_ writes. For example a vote page, a
  shared list or a party wall.
- `private`: the default for new apps. Members only, for reading and for
  writing. The pages are hidden too, not just the data: a stranger asking for
  `/diary/` is sent to sign in, and someone signed in who is not a member gets
  the same answer a wrong address gets. The app's own `worker.js` runs before
  that check, and `env.APP` lets it write as the app, so in a private app with a
  worker, the worker's own code decides who gets in.
- `friends`: confirmed friends of a space owner can also read. Writing needs a
  writer role. See [Access, Publishing and Installing](./sharing.md).

A `viewer` reads a private app and never writes it. Writing the app's own files
(`PUT ./api/files/<path>`) is not governed by `access`: only an owner or an
editor can change those files, whatever the app lets its visitors save.

Call `me()` when the page loads, not after a write is refused, and in parallel
with the page's reads rather than before them, since no read waits on its
answer:

    let who = await me()
    if (!who.writes) {
      show(who.signIn ? `<a href="${who.signIn}">Sign in to post</a>`
         : who.invited ? 'Accept the invitation in your email, then come back.'
         : 'Only members of this app can post.')
    } else if (!who.person) show('<input name="who" placeholder="Your name">')

On a `public` app, check `writes` before accepting input so the visitor can sign
in before typing. On an `open` app, a signed-out visitor can create rows. The
store records the verified browser in `created.via` even when there is no
`created.by`. The browser ID identifies the row's owner while the visitor is
signed out; it does not supply an author name.

What `me()` returns:

- `person`: their eid, `null` when signed out.
- `via`: the verified browser ID, when available. This is the value to compare
  with `created.via` for rows with no `created.by`. It is not a person eid.
- `name`: what to call them, `null` when signed out. A name, never an email
  address.
- `role`: `owner`, `editor`, `viewer`, or `null`: the highest level they hold.
- `roles`: every role they hold on this app, its own app roles included
  ([Access, Publishing and Installing](./sharing.md#app-roles-and-abilities)).
- `reads` / `writes`: this app's access, already worked out for this caller.
- `signIn`: the app's sign-in page, already carrying this page as its return
  address. `null` once they are signed in. It is set even on an `open` app,
  where signing in is not needed to write but a page may still want a named
  guest.
- `invited`: `true` when they are signed in, may not write to the app store yet,
  and the owner has invited them (`member_add`). The remaining step is the
  accept link in the email yaks.app sent them, which no page can follow for
  them.
- `join`: the role pressing Join gives them where the app's own rows list them,
  else `null` ([Access, Publishing and Installing](./sharing.md)).
- `visit`: `null`, unless they are a stranger at a `private` published app,
  trying it out. They read its seed, and their first write gives them a store of
  their own, which only this browser reaches, for 90 days. Then it is `{kept}`:
  `kept` is `true` once they have installed the app and the store is theirs.
  yaks.app shows them a bar with a button that keeps it; a page can word its own
  prompt from this too.

## Signing in your app's customers

An app never builds a sign-in of its own, because it already has one: the
sign-in page at `/_yaks/signin` under the app's address, at
`https://<space>.yaks.app/<app>/_yaks/signin` or, on the app's own domain,
`https://<domain>/_yaks/signin`. Send customers, members or not, to
`me().signIn` (or `e.signIn` from a refusal), which names that page. They type
their email address or US mobile number and receive a six-digit code by email or
text. In a browser tab, they enter the code on a branded yaks.app page and
return to the app. A Home Screen installation can take the code on the app’s own
hostname, where the code signs them in only to that space. The email also has a
link that opens on yaks.app and returns them to the app. The page reads who they
are from `me().person`, and a worker from the `x-yak-person` header, which no
client can forge (<https://yaks.app/docs/code.md>).

The same page offers **Sign in with a passkey**, for a person who has added one
on their yaks.app profile, and **Continue with Google** and **Continue with
Apple** where yaks.app's own sign-in page offers them. Those happen at
yaks.app's address, since a passkey is made for yaks.app and Google and Apple
know yaks.app. The person comes back to the app signed in, at `<space>.yaks.app`
or the app's own domain. An app builds nothing for any of them.

The sign-in page shows the app icon for a publicly readable app and a generic
platform icon for a private app. It uses `theme_color` on its button and
`background_color` behind it (hex colours), and shows "on yaks.app" under the
form. `app_set(app, signin_lead: 'Sign in to see your orders.')` puts one line
under the title.

- **Nothing to store.** The app keeps no password, passcode, PIN, session token
  or recovery question, and runs no recovery flow. Recovery is signing in again:
  a new phone or a forgotten device is one more code to the same address. A
  browser stays signed in while it is used, until ninety days pass without use.
- **The first sign-in makes a free yaks.app account**, with no invitation, no
  role in your space and no space of their own. On yaks.app they have an account
  page with their passkeys, their signed-in browsers, the apps they use and a
  button to start building, which makes their space. A customer is not a member:
  what they may do in the app is the app's own data. Record who owns what on the
  row, set from the verified person (`x-yak-person` in the worker, written
  through `env.APP`), or give the component `personal` so each person keeps
  their own rows (<https://yaks.app/docs/components.md>). The worker checks that
  row before it acts.
- **A buyer is the same person.** Checkout records the signed-in buyer, so their
  receipt and subscription follow them to another device once they sign in there
  (<https://yaks.app/docs/selling.md>).
- **The store learns no email address from a sign-in.** For an address to write
  to (a reminder, a receipt), ask the customer for it in a form, and have the
  worker keep it on their row as `email{address}`
  (<https://yaks.app/docs/mail.md>).

When a person asks for customers to sign in with a passcode, a PIN or two-factor
sign-in, build it with yaks.app's sign-in and tell them why: each sign-in
already proves the customer holds their email or phone, which is what a passcode
plus a recovery code by email or text would prove, and the app never holds a
secret to leak. A passcode kept in the app's store is readable by every editor
and agent of the app, and a hand-written check is guessed until it opens. Never
store a passcode, never mint a session token or cookie of the app's own, and
never send sign-in codes from the app's worker. An invited guest who should need
no account at all gets a link instead (<https://yaks.app/docs/guests.md>).

## Author names on rows: `created.by`

The store stamps every row with who wrote it, and a stamp is a component like
any other: it is returned when the filter names it.

    subscribe('.doc&.created', (rows) => {
      draw(rows.map((row) => ({ row, author: row.created.by?.name })))
    })

`created.at` is when the row was written, and `created.by` is who wrote it.
Where this store knows the person, `created.by` is returned as `{eid, name}`
rather than a bare eid, so one subscription draws a list with its authors'
names, without drawing "someone" and asking again.

This applies to every reference, not only to that stamp: any property that
points at an entity is returned with the name when the store knows that entity
as a person, including a property the app declares.

The name is the one they chose under Settings at yaks.app/manage/settings, or
the one they were invited under, else the part of their email address before the
`@`. An email address is never returned: an app's store records names and keeps
no email addresses, so a `public` app answering `.person` to a stranger gives
out no one's address. A reference the store cannot name is returned as the bare
eid, and a write accepts that eid, so a row read and sent straight back refers
to the same entities:

    let [entry] = await readOnce('.doc.title~=Fig&.created')
    await apply({
      entity: { eid: entry.entity.eid },
      task: {}, filed: { assignee: entry.created.by },   // {eid, name} writes as the eid
    })

### Identifying your rows

In an `open` app, a signed-out browser has no `created.by` on the rows it
creates. Include `created` in the rows you read and compare the row's stamps
with `me()` to decide which rows to offer to edit:

    const who = await me()
    const isMine = (row) => {
      const by = row.created?.by?.eid ?? row.created?.by
      return by
        ? by === who.person
        : Boolean(who.via && row.created?.via === who.via)
    }

This checks the row's authorship, not every write permission. The store checks
permissions independently. A browser ID does not grant access to someone else's
row with a `created.by`. When the browser's guest work is attributed on sign-in,
`created.by` names the account and the row still has the same eid. See
[Signed-out ownership in open apps](./sharing.md#signed-out-ownership-in-open-apps).

## Seed data and imports

An app's store can start with rows in it. Write a `seed.json` beside
`index.html` (a JSON list of the same bundles `apply` accepts), and the first
`app_deploy` writes them into the app's store:

    [ {"entity": {"eid": "$soup"}, "doc": {"title": "Lentil soup"},
       "recipe": {"serves": 4}},
      {"entity": {"eid": "$note"}, "doc": {"body": "double the cumin"},
       "comment": {"target": "$soup"}} ]

A `seed.yml` is the same list written as YAML, and is read the same way:

    - entity: {eid: $soup}
      doc: {title: Lentil soup}
      recipe: {serves: 4}

For a large seed, write a `seed/` folder of `*.json` (or `*.yml`) files instead
(`seed/01-places.json`, `seed/02-menu.json`) and upload them one call at a time.
All of them are _one_ batch, read in filename order, so an alias minted in one
file resolves in the next and the files can reference each other's rows. Both
layouts work, and a `seed.json` with a `seed/` folder beside it is still one
batch, with `seed.json` first. One batch holds at most 2,000 entities, or 1.9 MB
of them; a seed bigger than that makes the deploy fail, and the rest of the data
belongs in a data folder that `store_load` writes.

How seeding behaves:

- The first seed runs once per store, after the app's own `vocab.json` is
  installed (so a seed may write the app's own components), and it is then
  marked as done. A store that was never seeded runs the first seed it is given,
  even one added to an app whose store already holds rows: give a live app a
  seed of rows it already has, and the deploy writes a second copy of each
  beside them.
- A later deploy whose seed changed brings the store's seeded rows up to date.
  For each row with a fixed eid, a value the seed changed moves where the store
  still holds what the previous seed said; a value the person changed since
  stays, and the deploy answer names it
  (`seed left seed.json[3] (…) as a
  person changed it: builder.query`). A row
  the seed adds is written; a row the person deleted, or the seed dropped, stays
  as it is. A row named by a `$alias` is written only by the first seed, so give
  a row the seed will change a fixed eid.
- `app_install` gives the copy its own store, so the seed runs again there. That
  is how a published app installed in somebody else's space starts with its seed
  data.
- A seed writes only its own app's store. Where the app uses a word another app
  in the space already holds, a seed row wearing that word is that app's kind of
  row, which it already has: the seed leaves the row out, and the answer says so
  (`seed left 4 entities to township, whose board, page, posting, site they
  wear`).
  A second copy of an app in the same space seeds nothing of the first's. A
  `builder` or `step` whose query reads such a word is left out too, with the
  seed rows that name it: it runs only over the store that holds it, so it
  belongs in the seed of the app that keeps the word.
- A bundle the store refuses refuses the whole deploy, and nothing is written.
  The refusal names the file and the entry, then explains what was wrong:
  `seed/02-menu.json[7] was refused: unknown property: recipe.serving`. A file
  that is not JSON is named the same way.
- The seed files are internal to the app, like `vocab.json` and `worker.js`:
  they are never served to the web. `app_files` reads them back.

A row with a name can be loaded twice safely:

    {"entity": {"eid": "$soup"}, "alias": {"name": "recipe:lentil-soup"},
     "doc": {"title": "Lentil soup"}, "recipe": {"serves": 4}}

A row carrying `alias{name}` lands on the entity that already holds that name
instead of writing a second one, so the same seed loaded again is a patch, not a
duplicate. The name works wherever an eid does, too: in a property that
references an entity, in `id=`, and in `graph_show`. Where a value could be read
as either, the eid wins.

Seed rows are for data the person is meant to edit. For a table of constants
your page reads (an emoji list, a lookup table), a plain `.js` file beside the
page is simpler, and nobody can change it.

Data added later is loaded with `store_load`, which deliberately reads the same
file format. `store_load(app, path)` writes one JSON file already in the app
(`data/cities.json`), or every `*.json` and `*.csv` under a folder you name,
into the store immediately, as you. It is one batch, in filename order, with
aliases resolving across the files, and a refusal names the file and the entry
exactly as a seed's does. Unlike a seed it has no run-once mark, so calling it
again loads the file again. That is safe when the rows carry `alias{name}`: a
named row lands on the entity that already holds the name, so the second load is
a patch rather than a set of copies. It applies whatever the file contains: a
bundle carrying `tombstone: {}` deletes that entity, and the store decides
whether you may. So an import takes two calls, with no data copied into a tool
call by hand: `app_files(op: 'fetch')` writes the bytes of a public dataset into
the app, and `store_load` writes them into the store, reporting the files it
read and how many entities it wrote.

A store serves no other request while it writes one batch, so a batch holds at
most 2,000 entities, or 1.9 MB of them. A bigger load is written in parts of
that size, one after another, each its own batch, written whole or not at all.
An alias like `$here` resolves within its own part only; a row that later parts
reference needs an `alias{name}`, which resolves across parts. If a part is
refused, the parts before it stay written and the refusal says which were
written; fix the file and call again with the `part:` it names to continue from
there. A call that has been writing for a minute stops between parts the same
way, and its response names the part to continue from.

Data a person already has is often a spreadsheet. A `.csv` loads with the same
call and one more argument, `as`, because a CSV file does not say what a row is:
`as` names the component. Each row becomes one entity with that component, and
the header row names its properties.

    id,name,serves
    lentil,Lentil soup,4
    fig,Fig tart,8

`store_load(app, path: 'data/menu.csv', as: 'recipe')` writes those two as
`recipe{name, serves}`, each value coerced to the type `vocab.json` declares for
the property: `serves` is a number, a `bool` accepts true/yes/1 and false/no/0,
an `object` or `array` cell is JSON (`["bread","vegan"]`), and an empty cell is
left unwritten rather than written null. A `title` or `body` header goes into
the row's `doc`. An `id` (or `alias`) column is the row's name, `alias{name}`,
which lands on the entity already holding it, so loading the file again patches
the same rows instead of minting a second set, and the name works wherever an
eid does. Without that column, every load mints new rows. A header the component
has no property for is refused by name: rename it with
`map {"Serves how many": "serves"}`, or declare the property in `vocab.json`. A
cell that cannot be coerced is refused, naming the row and the header, and the
whole file is one batch, the same as a JSON load.

## Using an app from an agent

Paste the page URL into an agent with web access. Each app links to a Markdown
guide at `./llms.txt?guide=1` and a JSON guide at `./llms.json?guide=1`,
relative to the app root. The guides describe the current release, its
components and the commands available to the caller. To request a guide at a
page or deep link, set the `Accept` header.

    curl -fsS -H 'Accept: text/markdown' "$PAGE"
    curl -fsS -H 'Accept: application/json' "$PAGE"

An agent with only GET can follow the guide's sample queries or give
`./llms.json` a URL-encoded `q` just as it would with `./api/query`. Keep any
fragment from the pasted URL. Only the client sees the part after `#`. The guide
links to the app's scripts for details of its share links.

An agent with POST can use the guide's curl examples to save rows with
`./api/apply` or run a command with `./api/command`. Guests use the app's normal
visitor permissions. A signed-out agent that drops cookies between requests may
lose ownership of the rows it creates.

To act for a person without cookies or MCP, send them the guide's approval link.
They sign in, choose read access or access including changes and commands, and
copy the token to the agent. Send it only to that app.

    curl -fsS -H "Authorization: Bearer $TOKEN" "$APP/llms.json?guide=1"

The token lasts up to one hour and depends on the approving browser session. The
platform checks the person's current access on each request. The token doesn't
grant access to other apps' endpoints, Operator attachments or the app's
deployment files.

## HTTP endpoints

`client.js` is a wrapper over ordinary same-origin HTTP. Call these endpoints
directly from `curl`, from another page, or from your own `worker.js` through
`env.STORE`.

    POST ./api/apply
    content-type: application/json
    {"entities": [ {"entity": {"eid": "$r"}, "doc": {"title": "Lemon cake"}} ]}
    → {"ok": true, "aliases": {"$r": "4f3c…"}, "bundles": [...]}

    POST ./api/apply
    content-type: application/json
    [ {"entity": {"eid": "4f3c…"}, "doc": {"title": "Lemon cake"}} ]
    → [ {"entity": {"eid": "4f3c…"}, "doc": {"title": "Lemon cake"},
         "created": {"at": "…", "by": "…"}} ]

    POST ./api/apply
    content-type: application/x-ndjson
    {"entity": {"eid": "$1"}, "doc": {"title": "Lemon cake"}}
    {"entity": {"eid": "$2"}, "doc": {"title": "Fig tart"}}
    → {"entity": {"eid": "4f3c…"}, "doc": {"title": "Lemon cake"}}
      {"entity": {"eid": "8b91…"}, "doc": {"title": "Fig tart"}}

    GET ./api/query?.doc
    → [ {"kind": "doc", "entity": {"eid": "4f3c…"},
         "doc": {"title": "Lemon cake"}} ]

    GET ./api/query?.doc&.count
    → {"count": 12}

    GET ./api/who
    → {"person": null, "name": null, "role": null, "roles": [],
       "reads": true, "writes": false, "writeOwner": true,
       "signIn": "https://<space>.yaks.app/<app>/_yaks/signin?return=…",
       "invited": false, "join": null, "visit": null}

    POST ./api/operator/send               ← the app's words, never the reader's
    content-type: application/json
    {"say": "Is this still true?", "context": {"selection": "Dues are paid in May."}}
    → 202 {"request": "7d1e…",
           "conversation": "https://yaks.app/ada/operator/7d1e…"}

    GET ./api/vocab.json
    → [ {"title": "spine", "$defs": {"entity": {…}, "created": {…}, …}}, …,
        {"$defs": {"recipe": {…}}} ]

    POST ./api/blob
    content-type: image/jpeg          ← the file's own type
    x-yak-name: cake.jpg              ← optional, percent-encoded
    <the bytes>
    → {"eid": "9f2a…", "url": "/photos/api/blob/9f2a…",
       "mime": "image/jpeg", "bytes": 51234, "w": 1600, "h": 1200}

    GET ./api/blob/<eid>
    → the bytes, with that mime and a revalidating cache header

`./api/vocab.json` returns the store's whole vocabulary, the platform's
components and the app's own, as the JSON Schema documents the store loaded. A
page that keeps a copy of its store in the browser (`@yaks/client`) loads them
with `loadVocab` before it opens, so its queries and writes match exactly what
the store accepts, `created.by` included. It writes a bare array of bundles, and
the response is the batch as the store applied it, including stamps. The live
socket (`./api/ws`) sends each row in that vocabulary, so `created.by` is the
person's eid there, with the names the store knows sent beside the rows;
`subscribe` puts the names in, the same way `query` returns them.

The blob endpoint accepts a 64-character lowercase hex address and nothing else;
anything else is `no_such_file`. Bytes come back with the mime type and the
filename from their `attachment` row, `nosniff`, and a sandbox CSP, so an
uploaded page or SVG stays inert when someone opens it in a tab.

**Bulk loading with NDJSON.** A file too big for one `apply` is sent to the same
endpoint as NDJSON (one bundle per line, blank lines skipped) and is applied 50
lines at a time, so neither the parse nor the transaction ever covers the whole
file:

    curl -X POST https://ada.yaks.app/cookbook/api/apply \
      -H 'content-type: application/x-ndjson' \
      -H "authorization: Bearer $TOKEN" \
      --data-binary @rows.ndjson

The response is NDJSON too, one saved row per line as each group of 50 commits,
and its status is 200 whatever happens, because the first rows are sent long
before a later line can be refused. So a refusal is sent as the last line
instead:
`{"error": "Refused", "message": "unknown property: recipe.serving", "line": 137,
"committed": 100}`.
It gives the line the bad bundle was on, and how many bundles were written
before it. Nothing after that line is read, and the group of 50 it was in is
rolled back whole. Note that an alias resolves only inside its own group of 50
lines, so write `$cake` and the row pointing at it close together.

From outside a page (a terminal, a script, an assistant's own sandbox) the
writer is whoever the token names. The `grant` tool mints one,
`grant(space: 'ada')`: it lasts an hour (`hours` asks for up to 24), reaches
that one space, and writes as the person with exactly their access, so the rows
carry their name. Use it to load a dataset from a machine into a store without
typing it into a tool call, and without opening the app to everyone while it
loads. Revoke it when the load is done: `grant(revoke: <id>)`, with the id its
response named.

Each endpoint is governed by the app's `access`: its read rule for `query`,
`vocab.json`, `blob/<eid>` and the live socket (`ws`), its write rule for
`apply`, `blob` and an upload in parts (`blob/<sha>`,
[Files and Uploads](./files.md)), and `me` answers everyone. Every request under
`/api/` is handled by the platform, never by your worker, and a path it does not
serve answers 404 `not_found`. The endpoints that belong to other features are
documented on their own pages: `public` in [Files and Uploads](./files.md),
`env`, `fetch` and `connections/<integration>` in [Backend Code](./code.md),
`ai/run` in [AI Models](./models.md), `rtc/` in [Voice Calls](./voice.md),
`pay/checkout` in [Payments](./selling.md), `commands` and `command` in
[App Commands](./tools.md), `stats` in [Visitor Analytics](./stats.md), and
`report` in [Errors and Rollback](./errors.md). `PUT ./api/files/<path>` writes
one of the app's own files, as described under Read and write access above.

## Error responses

Every error response from the endpoints on this page is JSON in one shape, with
the two exceptions at the end of this section:

    {"error": {"code": "not_a_writer", "message": "sign in to change this app"}}

`code` is a fixed word a program can test, and `message` is a sentence for the
person. When signing in would allow the request, the object also holds `signIn`:
the app's sign-in page, with this page already set as its return address.

`client.js` throws each error response as an `Error`. `e.message` is the
response's `message`, whole and without the status in front of it. `e.status` is
the HTTP status, and `e.signIn` is set when the response held `signIn`:

    try { await apply(bundle) }
    catch (e) { e.signIn ? location = e.signIn : show(e.message) }

A refusal from the app's store (an unknown component, a property that does not
exist, a value of the wrong type, a bundle that does not parse, a `$was` guard
on a property that has changed) has the code `refused`. Its `message` is the
store's own sentence, and its status is the store's: 400 for a request the store
cannot apply, 403 for a write the app's rules forbid this person, 409 for a
`$was` guard that no longer matches, and 429 for a component written again
sooner than its `pace` allows. So for an unknown property or component,
`e.message` is:

    unknown property: doc.name — doc has title (string), body (string)
    unknown component: recipy — the app's vocab.json does not declare it. Declare the component in vocab.json, like …

Both messages explain how to fix the request: a bad property names the
properties that do exist, and an undeclared component explains how to declare a
component.

The codes these endpoints answer, and their statuses:

- `refused`: the store's status, as above.
- `not_a_reader` and `not_a_writer`: 401 to a signed-out visitor, with `signIn`,
  and 403 to a signed-in person who may not read or change the app.
- `not_found`: 404, for a path under `./api/` that no endpoint serves, or an
  address where no app is.
- `method_not_allowed`: 405.
- `expected_websocket`: 426, for a request to `ws` that is not a WebSocket
  upgrade.
- `space_full`: 413.
- `no_bytes` (400), `too_large` (413), `unsupported_media_type` (415) and
  `upload_gone` (409), from an upload.
- `no_such_file`: 404.
- `blob_unavailable`: 503, when the app's store fails while `blob/<eid>` is
  read.

[Errors and Rollback](./errors.md) says what each code means.

Two answers are not JSON. A visitor who is not signed in and passes the
per-minute rate for an app's data from one place gets a plain-text 429, and a
failure of yaks.app itself answers the platform's HTML error page with a 500.
For a body that is not a JSON error, `client.js` throws the status followed by
the first 120 characters of the body's text, with any HTML tags removed. A write
that gets either answer stays `pending` in the outbox, which sends it again.

A bulk load sent as NDJSON is the one write answered otherwise: once it reaches
the store its status is 200, and the store's refusal is its last line, as
described under Bulk loading with NDJSON above.

Errors are reported without any setup. The platform puts an error reporter in
every page it serves, so a throw, an unhandled rejection, or a failed request is
already sent to the app's store and the person's agent. Catch only the errors
you want to show.

## Common mistakes

**Asking for the wrong components.** A row carries only the components its
filter named. `readOnce('.recipe')` returns recipes with no titles, and a page
drawing `row.doc.title` prints `undefined` for every one of them. Ask for the
title beside it: `readOnce('.recipe&?doc')`. `&?doc` is how to ask for a
_second_ component; `.recipe.doc` addresses a _property_ of `recipe` named
`doc`, which `recipe` does not have. The same component selection applies to
`subscribe()`.

**Using localStorage.** State a page keeps in the browser is invisible to the
person's other devices, to anyone else looking at the same page, and to the
person's agent, and it is lost when they clear their browser data. It is not a
lightweight version of the store; it is storage nobody else can read. Save a row
instead. (In an installed app its space's owner sandboxed, `localStorage` is the
platform's: each signed-in person's keys are kept in the app's store rather than
the browser: <https://yaks.app/docs/sharing.md>.)

**Keeping local data in a cookie.** When something should stay in one browser
only, keep it in `localStorage` or IndexedDB, not a cookie. Sign-in is the
platform's, so an app needs no cookie of its own for it. A cookie is sent with
every request to the space's hostname, and it is the one kind of browser data
that outlives a change of hands: if the space is renamed and another space takes
its old name, a browser that visits the new space there has its local storage,
IndexedDB and caches cleared once, but its cookies are kept.

**Writing the app's own name into the app.** `/chores/api/client.js`,
`/chores/style.css`, `fetch('/chores/api/query?…')`: each one breaks when
somebody installs a copy at another address. Write `./api/client.js` and
`./style.css`. The only address that should name another app is a sibling store
you intend to read: `store('/lending/api/')`. A sandboxed copy reads a sibling
only as a stranger would.

**Saving a second row for the same file.** Because blobs are content-addressed,
the same bytes are one blob and one `attachment` row, but a row of your _own_
pointing at them is still a second row, and a photo wall shows the photo twice.
Query for an existing row first:

    let [seen] = await readOnce(`.photo.blob=${file.eid}`)
    if (!seen) await apply({ photo: { caption, blob: file.eid } })

**Checking access only after a refusal.** By then the guest has typed their
input and lost it. Call `me()` on every page load.

---

The whole guide is at <https://yaks.app/docs.md>; the filter syntax has its own
page, Query Syntax, at <https://yaks.app/docs/querying.md>.
