## Platform components

These components mean the same thing in every store on the platform. Each entry
lists the properties you may write; a few components also have server-set
properties you can read but never write, and those are named in the entry.

**`event`** — `starts` (text), `ends` (text), `repeats` (text), `place` (text),
`zone` (text). Add `doc{title, body}` for its title and description. Set `zone`
to the event's IANA time zone, such as `America/Detroit`; each event can use its
own zone. `starts` is an ISO date-time with `Z` or a numeric offset, a local
date-time when `zone` is set, or `YYYY-MM-DD` for an all-day event. `ends` is
exclusive and uses the same form; absent means one day for an all-day event, or
a point in time. `repeats` is an RFC 5545 rule such as `FREQ=WEEKLY;BYDAY=SU`,
optionally ending with `COUNT=12` or `UNTIL=20261225T235959Z`. Timed recurrence
follows the event's zone, preserving local wall time through daylight saving
changes. An absent zone means UTC. Each recurring series is one row.

Public and open apps serve their events at `./calendar.ics`. Add that URL to
Google Calendar using “From URL”; the calendar provider refreshes it on its own
schedule. Timed events with a zone use matching `TZID` values on `DTSTART` and
`DTEND`; all-day events stay dates. The feed reads as an anonymous visitor,
excluding person-owned rows and rows carrying `cancelled{at, by, via, reason}`.
A private app has no public feed. An app with a worker is asked first, as at
every address of its own: a worker that draws its own feed answers
`./calendar.ics` (and `./calendar/<token>.ics`), and its 404 passes to this one.
Event expansion and feed serialization live in `@yaks/events`.

**`feed`** — `person` (eid), `token` (text). A person's private calendar
subscription, served at `./calendar/<token>.ics`, including on private apps. It
includes events with that person's completed registrations, excluding cancelled
and waitlisted registrations and cancelled events. Every event keeps its own
time zone. The token opens only that calendar and grants no access to app data
or APIs. Feed rows require a viewer to read and an editor to write. The Operator
returns the link with the person's own registrations; `signup_calendar`
retrieves or replaces it after checking the registration's vouched submitter.
Replacement revokes the previous link immediately.

**`doc`** — `title` (text), `body` (text). The text a person reads, and what
`search` searches, along with any declared property marked searchable (below).
Nearly every entity your app saves should have one: a row with no `doc` has no
text to display.

    await apply({ entity: { eid: '$c' }, doc: { title: 'Chana masala' } })

A body is stored content-addressed: the row keeps the SHA-256 of the text, and
the text itself is stored once, however many rows contain it. The stored text is
not a row of the graph (there is no second entity beside your doc), so `.doc`
returns your docs and a body reads back as the text you wrote.

**`draft`** — `by` (eid), `place` (text), `text` (text), `via` (eid); the store
sets `rev` (number). A person's unsent input, kept and synced across devices on
the eid `draftEid(by, place)` from `@yaks/draft`. A host that stores signed-out
input through the draft gateway uses `draft.via` for the verified browser and
can hand the draft to the person on sign-in. The public app client's `drafts()`
helper instead keeps signed-out typing in a local recovery copy; see
[Keeping typed input](../storage/how-long-a-value-is-kept-durable.md#keeping-typed-input-drafts).
Neither case is the `created.via` stamp on an ordinary app row. Write a stored
draft with `typed` to preserve concurrent input, and empty its text in the same
batch as the action that sends it. Keep a local recovery copy until the store
acknowledges that batch.

**`typed`** — `over` (text), `writer` (text), `order` (number), `confirmed`
(number). A draft edit carries the text it was based on in `over`. The store
uses that text to merge concurrent edits. `writer` optionally identifies a draft
editor by UUID, and `order` is that editor's increasing write number. When
sending or discarding a draft, `confirmed` names the last write the store
acknowledged to that editor, or `0` if none. The store uses these numbers to
keep delayed saves from restoring the cleared draft. The event is transient.

    await apply({
      entity: { eid: draftEid(person, 'command') },
      draft: { by: person, place: 'command', text: 'ship it now' },
      typed: { over: 'ship it' },
    })

**`filed`** — `priority` (number), `rank` (number), `project` (eid), `assignee`
(eid), `domain` (text). `rank` is a hand-set place in the queue, lower first,
ahead of the default order (`.order=queue`). Optional filing in the portfolio,
separate from the `task` component. A microtask needs no filing; add it when the
work belongs on a project board.

**`task`** — no stored properties. Anything with a status: a chore, a to-do, a
suggestion waiting on someone. Use it instead of a `status` property of your
own, and the platform's status queries work on your rows.

`status` is _read_, never written: `open`, `done` or `cancelled`, computed from
the components the entity has: `cancelled` if it has `cancelled`, else `done` if
it has `completed`, else `open`.

    await apply({ entity: { eid: '$t' },
      doc: { title: 'Water the plants' }, task: {}, filed: { priority: 1 } })

    let todo = await query('.task.status=open&?doc')

**`completed`** — no writable properties; the store sets `at` (time), `by` (eid)
and `via` (eid). The mark that makes a task `done`. The store fills all three,
`at` from the time of the write and `by` and `via` from the writer, so
`completed: {}` is the whole write, and `completed: null` removes it again.

    await apply({ entity: { eid }, completed: {} })      // done
    await apply({ entity: { eid }, completed: null })    // open again

**`cancelled`** — `reason` (text); the store sets `at` (time), `by` (eid) and
`via` (eid). The mark for a task called off rather than finished. Unlike
`completed`, it has a property for the reason.

    await apply({ entity: { eid }, cancelled: { reason: 'moved house' } })

**`project`** — `color` (text). An entity other rows belong to, through
`filed.project`. Use it when your app has lists that group work: a household, a
course, a trip. When the project is deleted, the reference detaches: the tasks
remain, with a null `project`.

    let { aliases } = await apply({
      entity: { eid: '$p' }, doc: { title: 'Kitchen' },
      project: { color: '#a7c080' },
    })
    await apply({ entity: { eid }, task: {}, filed: { project: aliases.$p } })

**`comment`** — `target` (eid), `reply_to` (eid). A note attached to _any_
entity: a recipe, a photo, another comment. The note's own text goes in its
`doc`. A comment is deleted with its target, so deleting a recipe deletes its
comments.

    await apply({ entity: { eid: '$n' },
      doc: { body: 'Halve the sugar.' }, comment: { target: recipe } })

    let thread = await query(`.comment.target=${recipe}&?doc`)

**`alias`** — `name` (text). A name you choose for an entity, usable anywhere
its eid is. Write it with a `$` eid and the write becomes idempotent: the same
name written again patches the entity that already has it, so a seed, an import,
or a page that saves itself every time it opens writes one row instead of many
duplicates.

    await apply({ entity: { eid: '$r' },
      alias: { name: 'recipe:lemon-cakes' },
      doc: { title: 'Lemon cakes' } })

    // later, without having stored the eid
    await apply({ entity: { eid: '$n' }, doc: { body: 'Halve the sugar.' },
      comment: { target: 'recipe:lemon-cakes' } })

A name works wherever an eid does: in a reference property, as a bundle's own
`entity.eid`, in `id=`, in `graph_show`; an eid always takes precedence over a
name for the same entity. A name belongs to one entity: a write giving a second
entity a name that is already taken is refused, and the refusal names the entity
that has it. When that entity is deleted, the name is free again. An entity may
have any number of names. A new entity keeps its first name on itself, and its
eid is derived from that name; any further name is a row of its own
(`key{of, value}` with `alias`), and `.alias` lists them.

**`person`** — no properties. The writer of a row. The store creates one for
each new writer, titled with the person's display name, so `person` rows have a
`doc` too. Read them for a byline. They are excluded from an ordinary listing,
so query for them explicitly: `query('.person&?doc')` lists every person this
store has recorded.

**`archived`** — no writable properties; the store sets `at` (time), `by` (eid)
and `via` (eid). The stamp that takes an entity out of the open list. Use it
instead of a `hidden` property the app declares: every part of the platform
recognizes it, and `!archived` matches everything not archived.

    await apply({ entity: { eid }, archived: {} })
    let open = await query('.recipe&!archived')

**`favorite`** — no writable properties; the store sets `at` (time). A star: one
stamp per entity, not one per person. It means "this app has starred this", not
"you have".

**`web`** — `url` (url). A web URL: a bookmark, a source, the page a recipe was
copied from. It also has a server-set `frozen_at`.

    await apply({ entity: { eid: '$b' }, doc: { title: 'The recipe' },
      web: { url: 'https://example.com/chana' } })

**`blob`** — `bytes` (number), `crc32` (number). A byte count, not the bytes
themselves. It is on the content-addressed entity that holds the bytes, so it
gives a file's size. `crc32` is their checksum, kept once a
[zip download](/docs/files) has read them.

**`attachment`** — `blob` (eid), `mime` (text), `name` (text), `artifact` (eid),
`audience` (text), `call` (text), `revised_prompt` (text), `source` (text),
`group` (text), `pass` (eid). One file, as `upload` writes it, or a
model-generated file. `group` is the optional name of the upload queue. `pass`
is the pass a guest uploaded it with, so an app finds what came in through one
link. `audience` is `user` or `model`; `model` attachments supply reference
images to a model call. `attachment.blob` points to uploaded bytes;
`attachment.artifact` points to generated bytes; `attachment.source` is the web
address a file was fetched from. `./api/blob/<sha>` serves the uploaded bytes.
Deleting the entity at `<sha>` deletes the upload: its attachment row is deleted
with it, and its bytes stay in recoverable trash, counting toward the space's
storage (see [Files and Uploads](/docs/files)).

**`image`** — `w` (number), `h` (number). An image's dimensions, stored on the
blob itself, not on the row that points at it. `upload` reads them from the
file's header (png, jpeg, gif, webp), so a page can reserve a photo's space
before its bytes arrive.
