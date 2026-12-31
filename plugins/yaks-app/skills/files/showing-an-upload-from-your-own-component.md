## Showing an upload from your own component

Store the upload's eid in a component the app declares:

    await apply({ photo: { caption: 'the cake', blob: file.eid } })

`photo` is the app's own component, declared in its `vocab.json`:

    { "$defs": {
        "photo": { "properties": {
          "caption": { "type": "string" },
          "blob":    { "type": "string" } } } } }

An app's own properties are `text`, `number`, `bool`, `time` or `url`, so a
blob's eid is stored as text. Then build the image URL from the eid, as a
relative URL: `img.src = './api/blob/' + p.photo.blob`.

`file.url` can be used directly as an `<img src>` as soon as the upload returns,
on the page where the person picked the file. Do not save it in a row: it is
path-absolute and includes this app's slug (`/photos/api/blob/9f2a…`), so a row
holding it breaks when someone installs a copy of the app at another address.
