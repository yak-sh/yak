## Declaring components in vocab.json

An app declares its own components in a `vocab.json` at its root, and
`app_deploy` creates them in that app's store. The file is a JSON Schema
document, the format the platform uses internally: one `$defs` entry per
component, one `properties` entry per property, and nothing else around them:

    { "$defs": {
        "recipe": { "properties": {
          "serves":  { "type": "number" },
          "minutes": { "type": "number" },
          "source":  { "type": "string" } } },
        "cooked": { "properties": {
          "on":    { "type": "string", "format": "date-time" },
          "again": { "type": "boolean" } } } } }

After the deploy they work like any other component: write them in a bundle,
read them on the row, filter on them, and name them in a command.

    await apply({ entity: { eid: '$c' }, doc: { title: 'Chana masala' },
      recipe: { serves: 4, minutes: 35 } })

    let quick = await query('.recipe.minutes<=30&?doc')

A `title` on a component or a property names it in a person's words, and
`"readOnly": true` marks a property the app keeps for itself, which nobody fills
in (a slug, a sort position, a flag on sample rows). The column beside the
Operator's chat names what an app keeps by its titles and leaves the `readOnly`
properties out; the data editor labels its controls by the titles too, and shows
a `readOnly` value without a control to change it:

    "street2": { "type": "string", "title": "Address line 2" },
    "slug":    { "type": "string", "readOnly": true }

### Indexes: finding rows by a property

A filter on a property reads every row of its component unless that property has
an index, and a store pays for each row it reads. Declare `"index": true` on
every property the app finds rows by: a key it looks up before writing, an
outside id, a slug.

    "archive_video": { "properties": {
      "video_id": { "type": "string", "index": true },
      "source":   { "type": "string" } } }

With that, `.archive_video.video_id=dQw4w9WgXcQ` reads the one row it answers,
and `(.archive_video.video_id=a)|(.archive_video.video_id=b)` reads two. Without
it, each of those reads every video the app holds, once per alternative. A
filter that always names several properties together can use one index over all
of them, listed on the component in the order the filter narrows:
`"index": [["source", "video_id"]]`. A reference (`ref`) is indexed already.
Adding an index takes a deploy, which indexes the rows already stored.

### Descriptions are the app's documentation

A `description` on a component says what it is and where a person sees it. On a
property, it says what the property takes, wherever its name does not already
say so. Together they are the app's documentation. Every agent that works in the
app reads them first, because `commands` naming the app answers with each
component, its properties and their descriptions. They also finish the sentences
of the generated `add_` and `find_` commands, and an installed copy carries
them, so they cannot drift from what they describe. A component of a town's
website:

    "meeting": {
      "description": "One meeting of a board, listed on the Meetings page and the calendar with its agenda and minutes beside it; anything but a regular meeting is also posted on the home page as a public notice",
      "properties": {
        "board":  { "type": "string", "ref": "board", "description": "The board that meets" },
        "starts": { "type": "string", "format": "date-time" },
        "kind":   { "type": "string", "description": "regular, special, emergency or hearing" },
        "place":  { "type": "string", "description": "Leave empty for the Township Hall" } } }

`starts` needs no description, since its name and format say it all. A component
with no description, and a reference or a flag with none, is a warning on the
app: `app_deploy` says it, and `app_errors` and `commands` naming the app go on
saying it until the description is written and deployed. Nothing is refused for
one, but an agent that meets it knows only its name. How the app is built
belongs in the component description, not in `NOTES.md`, which holds the
person's rules for their copy ([App Notes](../notes/SKILL.md)).

You can write it as `vocab.yml` instead, if you find YAML easier to read: it is
the same manifest with fewer braces and quotes. An app that has both is deployed
from the `.yml`:

    $defs:
      recipe:
        properties:
          serves: { type: number }
          minutes: { type: number }
          source: { type: string }
      cooked:
        properties:
          on: { type: string, format: date-time }
          again: { type: boolean }

A component name starts with `a-z`, continues with `a-z0-9_`, is up to 40
characters, and may not be one of the platform's own component names. A property
name follows the same character rules and is checked against nothing else: only
`entity` and `eid` are refused, since those identify the row itself. So
`recipe.doc` is a valid property; it reads like a component, but `.recipe.doc`
addresses that property, not the `doc` component on the same row.

**Example: a chore board.** The status comes from the platform's `task`, so
declare only what the platform has no component for:

    { "$defs": {
        "chore": { "properties": {
          "room":       { "type": "string" },
          "every_days": { "type": "number" } } } } }

    await apply({ entity: { eid: '$c' },
      doc: { title: 'Descale the kettle' },
      chore: { room: 'kitchen', every_days: 90 },
      task: {}, filed: { priority: 2 } })

    await apply({ entity: { eid }, completed: {} })
    let left = await query('.chore&.task.status=open&?doc')

**Example: a reading list.** Two components, because a book and your reading of
it are two aspects: one is always true of the book, the other is yours and
changes:

    { "$defs": {
        "book": { "properties": {
          "author": { "type": "string" },
          "pages":  { "type": "number" },
          "isbn":   { "type": "string" } } },
        "reading": { "properties": {
          "started":  { "type": "string", "format": "date-time" },
          "finished": { "type": "string", "format": "date-time" },
          "rating":   { "type": "number" } } } } }

    await apply({ entity: { eid: '$b' }, doc: { title: 'Piranesi' },
      book: { author: 'Susanna Clarke', pages: 245 } })

    await apply({ entity: { eid },
      reading: { started: new Date().toISOString() } })

    let unread = await query('.book&!reading&?doc')

`!reading` matches rows without the component: every book you have not started.

**Example: a recipe box with photos.** An app's own component refers to the
platform's blob:

    { "$defs": {
        "recipe": { "properties": {
          "serves":  { "type": "number" },
          "minutes": { "type": "number" } } },
        "photo": { "properties": {
          "caption": { "type": "string" },
          "blob":    { "type": "string" } } } } }

`photo.blob` is `text`: it holds the eid `upload` returned, and
`./api/blob/<eid>` serves the bytes.

**Array and object properties.** A value that is always written and read whole,
such as a recipe's tags or what one batch makes, is declared `array` or `object`
and written as itself: no `JSON.stringify` when writing, no `JSON.parse` when
reading.

    { "$defs": {
        "recipe": { "properties": {
          "tags":  { "type": "array", "items": { "type": "string" } },
          "makes": { "type": "object", "properties": {
            "amount": { "type": "number" },
            "unit":   { "type": "string" } } } } } } }

    await apply({ entity: { eid: '$r' }, doc: { title: 'Focaccia' },
      recipe: { tags: ['bread', 'vegan'], makes: { amount: 1, unit: 'tray' } } })

    let tagged = await query('.recipe.tags&?doc')

A query can test only whether such a value is present. `.recipe.tags` matches
every recipe with tags; a filter on its contents (`.recipe.tags=vegan`) or an
order by it is refused, naming the property. A value you will want to find rows
by should be a property of its own. The store checks the value against its type,
so a list sent where an object is declared is refused; `items` and `properties`
describe the contents for whoever reads the manifest, and the store does not
check inside the value.

**Full-text search on a property: `"search": true`.** A property can declare
more than its type. `"search": true` is the one to know: it adds that property's
text to the search index, so `search` finds a row by the text in that property,
as it already finds one by its title or its body.

    { "$defs": {
        "recipe": { "properties": {
          "serves": { "type": "number" },
          "method": { "type": "string", "search": true } } } } }

Only prose can be searched (a number, a date and a URL are matched by their
value, not read as text), so `"search": true` on any other property is refused
at deploy, in a message naming the property. A property that declares nothing
extra is stored and readable, and is not searched.

**Sync, persistence and privacy keywords.** `sync`, `durable`, `pace` and `save`
are declared beside `properties`, and so is `personal`, which makes a row
private to one person ("Private per-person rows: `personal`", below). For local
input, relayed movement, saved positions and disconnects, see Realtime Sync and
Persistence, <https://yaks.app/docs/storage.md>. Without these keywords a
component is an ordinary stored component: `sync: server`, `durable: forever`.

**Write permissions and rate limits: `floor` and `pace`.** Beside its
`properties`, a component can declare who may write it and how often each writer
may, and the store enforces both on every path a person writes through: the
page's `./api/apply` and `graph_apply` alike. On an `open` app, a `line`
component can require a signed-in person and allow each writing browser or
client to change a line once a second:

    { "$defs": {
        "line": {
          "floor": "person",
          "pace": "1s",
          "properties": { "level": { "type": "string" } } } } }

`floor` is the minimum a writer must hold, whatever the app's access: `person`
requires sign-in except in the visitor’s
[own private copy](../sharing/SKILL.md); `viewer`, `editor` and `owner` require
that role or a higher one. A write that adds, changes or removes the component
by anyone below the floor is refused, naming the component:

    someone signed out may not write line in <app> — only someone signed in may: sign in first
