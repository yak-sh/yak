## The rows an upload writes: `blob` and `attachment`

The upload endpoint writes two entities through the app's own `/apply` endpoint,
recorded as written by the person who uploaded — so `.created` names the
uploader, as for any other row. The **content** row has the bytes' own eid and
records facts about the bytes; the **use** row records the name this app gives
them:

    { entity: { eid: '9f2a…' },
      blob:  { bytes: 51234 },
      image: { w: 1600, h: 1200 } }        // pictures only

    { entity: { eid: '…derived…' },
      attachment: { blob: '9f2a…', mime: 'image/jpeg', name: 'cake.jpg' } }

`upload()` returns the content eid as `eid` and the attachment eid as
`attachment`. Keep the attachment eid when a row needs the file's name or type.

The attachment's eid is derived from the bytes, the type and the name. Uploading
the same file again under the same name writes the same two rows. The same bytes
under another name share the content row and get an attachment of their own, so
one upload never renames another. An upload without a name does not take another
upload's name.

A blob address describes the file only from rows the person asking can read:

- The short address, `./api/blob/<eid>`, uses an attachment they can read. With
  access to the content row alone, it serves the bytes with no filename and a
  type read from the bytes.
- A versioned address, `file.url`, serves the name and type it was issued with
  while an attachment they can read has them. Otherwise it serves the bytes as
  the short address would.
- When they can read no row naming the bytes, both answer `404`.

**To list uploads, subscribe to the use rows.** `subscribe('.attachment', draw)`
keeps the list current as uploads appear, change or disappear.

    subscribe('.attachment', (rows) => {
      draw(rows.map(({ attachment }) => ({
        url: `./api/blob/${attachment.blob}`,
        name: attachment.name,
      })))
    })

`.blob` is not that list — a long `doc.body` is stored as a blob row too.
