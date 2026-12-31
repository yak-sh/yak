## Uploading a file with `upload`

For a file the app generates and sends immediately, the client also exports
`upload`:

    import { upload } from './api/client.js'
    let file = await upload(input.files[0])

It accepts a `File` from an `<input type=file>`, or any `Blob`, such as one from
a canvas or a `fetch` response. A second argument sets its name:
`upload(blob, { name: 'cake.jpg' })`. A `File` carries its own name; a bare
`Blob` has none unless you give it one.

It returns one object:

    { eid:   '9f2a…',                      // the bytes' own address
      attachment: '…derived…',             // the row naming them in this app
      url:   '/photos/api/blob/9f2a…',     // where this app serves them
      mime:  'image/jpeg',                 // the type the browser reported
      bytes: 51234,                        // how many there are
      w: 1600, h: 1200 }                   // pictures only

`mime` is the blob's own `type` — the browser sets it for a file from an input.
When the type is empty or `application/octet-stream`, a recognized filename
supplies it instead (`video/mp4` for `.mp4`, `audio/mpeg` for `.mp3`). An
unknown name gets `application/octet-stream`. `w` and `h` are there only when
the bytes are an image that declares its size; otherwise both keys are absent.
