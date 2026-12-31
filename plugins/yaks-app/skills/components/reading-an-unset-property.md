## Reading an unset property

**It is present, with the value `null`.** A property of yours that has never
been written is on the row with the value `null`; it is not missing from the
row. So `'mood' in row.jotting` is true either way and is the wrong test; test
the value instead.

    { "jotting": { "written": "2026-04-11T12:00:00Z",
                   "mood": null, "pages": null, "aloud": null } }

    if (row.jotting.mood) …          // right
    if ('mood' in row.jotting) …     // always true

The same applies to the platform's own properties, including `doc.title`: a doc
with no title reads back as null, not `''`. `doc.body` is stored
content-addressed and reads back as null when there is none.
