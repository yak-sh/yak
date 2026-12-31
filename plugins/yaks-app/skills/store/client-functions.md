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
else it wears ([Realtime Sync and Persistence](../storage/SKILL.md)).

Components declared `sync: peers` go over the subscription WebSocket. The client
relays them after any stored part of the same call is acknowledged. A value from
someone who may not write the app stays on their own page: nobody else sees it,
and the page hears no error. See
[Realtime Sync and Persistence](../storage/SKILL.md) for delivery and lifetime.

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
[Live data](live-data-and-collaboration.md#live-data-and-collaboration)). The
first stored rows can arrive over HTTP while the live client loads. `subscribe`
returns the function that ends the subscription. Its `ready` property is a
promise of the first rows available in the live client.

### uploads()

Loads the app's upload queue. Call `let queue = await uploads()`, then
`queue.add(files)` to save selected files locally and `watch()` to observe their
progress. Queued files resume when the app reopens or reconnects. Use the
[kit drop zone](../files/uploading-files-from-a-page.md#uploading-files-from-a-page)
for a file or folder picker and progress list.

### upload(file, {name}?)

    let file = await upload(input.files[0])
    let file = await upload(blob, { name: 'cake.jpg' })

Accepts a `File` from an `<input type=file>` or any `Blob`, POSTs the bytes to
`./api/blob`, and returns `{eid, url, mime, bytes}`, plus `w` and `h` when the
bytes are a picture that declares its size (png, jpeg, gif, webp). `mime` is the
blob's own `type`; `name` defaults to `file.name` and is sent percent-encoded.
The bytes are stored under their SHA-256, so `eid` is that hash, and uploading
the same file twice stores one copy and writes one row. The app's `vocab.json`
sets which files it accepts, by size and type
([Files and Uploads](../files/SKILL.md)). Every file is uploaded in parts,
several at a time, whatever its size, so a connection that drops partway costs
one part, and an upload resumes where it stopped: uploading the same file again
sends only the parts that had not arrived
([Files and Uploads](../files/SKILL.md)).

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
  [Embedded Operator Chat](../chat/SKILL.md). A viewer or an app guest receives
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

To ask about an item, open its [context menu](../kits/SKILL.md) and choose
**Ask** followed by the Operator's name. The panel opens with the item attached.
Send your question and the Operator can look up the item by its id with your
permissions. Removing the item keeps the text of your question.

The pill and chat use the skin the person chose in
[Profile](https://yaks.app/manage/account/profile). The app keeps its own
styles.
