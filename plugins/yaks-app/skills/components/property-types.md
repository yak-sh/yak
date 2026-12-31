## Property types

A property has one of these types, and a `vocab.json` declares it with the JSON
Schema shown beside it:

- `text` — `{"type": "string"}`. Single-line or multi-line text. The
  general-purpose type.
- `number` — `{"type": "number"}`, stored as a SQLite real, so integers and
  decimals both fit.
- `bool` — `{"type": "boolean"}`. True or false.
- `time` — `{"type": "string", "format": "date-time"}`, an ISO 8601 timestamp
  with a time zone, as text: `new Date().toISOString()`, or
  `'2026-04-11T12:00:00Z'` written by hand. It is returned exactly as it was
  sent: a string when written and a string when read. Use
  `new Date(row.jotting.written)` for date arithmetic; the ordinary comparison
  operators filter it (`.jotting.written>=2026-04-01`).
- `url` — `{"type": "string", "format": "uri"}`, a web URL; stored as text and
  displayed as a link.
- `object` — `{"type": "object"}`, a JSON object, written and read back whole:
  `{"amount": 2, "unit": "loaf"}`.
- `array` — `{"type": "array"}`, a JSON list, written and read back whole:
  `["bread", "vegan"]`.
- a union — `{"type": ["string", "number"]}`, any one of the types it lists, and
  `"null"` may be one of them. It is stored the way an object is.
- `eid` — a reference to another entity:
  `{"type": "string", "ref": "entity", "death": "keep"}`. The platform's own
  components have these, and a component of yours declares one to say whose row
  it is ("Private per-person rows: `personal`", below).
- a closed set of values — used only by the platform's components; a refusal
  lists the allowed values, such as `cancelled|done|open`.

**Store a date as noon UTC.** When a `time` property holds a _day_ (the day the
plants went in, a meeting on the 4th), write noon UTC, `2026-04-11T12:00:00Z`.
Midnight UTC is still the previous day in every time zone behind UTC, so a diary
entry written at `T00:00:00Z` displays a day early in California, and the page
has to correct for a time zone it should never have had to handle.

Every property declares its `type`; `app_deploy` refuses one that does not. A
string property stores what it is sent as a string: a number written to a `text`
property is read back as `"5"`.

A `vocab.json` can declare every type above except two. A closed set and a
content-addressed body each need machinery a store cannot create from a
declaration alone (a set to enforce, or a hash), so `vocab.json` declares
neither.

A reference declares `ref` and `death`, and `app_deploy` refuses one without
`death`. `death` sets what happens to the row when the entity it points at is
deleted: `cascade` deletes the row, `detach` clears the property, `release`
removes the component, and `keep` leaves the reference as it is. The rule holds
across the space's apps: when another app deletes the entity a reference names,
the rule is carried out in this app too, moments after the delete. A query path
follows a reference of yours, as it follows the platform's own
(<https://yaks.app/docs/querying.md>): `.chore.room.doc.title~=Kitchen` for a
`chore` whose `room` property is a reference.

Add `"sustains": true` to a reference when its target should exist only while
something points at it, such as a household and the people living in it:

    "household": { "type": "string", "ref": "entity", "death": "detach",
      "sustains": true }

The write that takes the last such reference (the person moves out, the property
is cleared, the person is deleted) deletes the household in the same
transaction. A later write that points somebody at the deleted household brings
it back as it was, address included. So no page has to check whether a household
is empty and delete it, and nobody loses a household another tab just filled. A
household nobody has been linked to yet is left alone, and rows that were
already unreferenced when you add the word stay until you delete them. It counts
references held in this app's own store.
