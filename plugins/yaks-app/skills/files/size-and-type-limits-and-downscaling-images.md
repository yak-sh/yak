## Size and type limits, and downscaling images

yaks.app sets no size or type limit of its own on an upload; the only limit is
the space's storage for photos and files. An app's author sets which files the
app accepts, in its `vocab.json`, with JSON Schema's own keywords for a file's
contents:

    {
      "blob": { "maxLength": 10485760, "contentMediaType": "image/*" },
      "$defs": { … }
    }

- `maxLength` is the largest size of one file, in bytes.
- `contentMediaType` is the accepted type: one media type, or a list of them
  (`["image/*", "application/pdf"]`), where `image/*` accepts every image type,
  as in an `<input accept>`.

If either is left out, there is no limit of that kind. The type is detected from
the bytes, never from the name or the type the upload declares, so a web page
named `cake.png` is not an image. A file that is too large is refused with
`413`, code `too_large`, before any of it is read; a file of another type with
`415`, code `unsupported_media_type`. Each carries a message a guest can act on:
"this app takes image/*, and this file is application/pdf". For an upload in
parts, the size is checked when it begins and the type once it is complete. A
letter's attachments are checked against the same keywords, and one the app does
not accept is left off the letter. An empty body is a 400, code `no_bytes`.

Keep the original when the photo matters: a wedding, a family album, anything
someone may print or download. The page shows it at the size it needs with
`?width=` (Image sizes, above), so it does not need a smaller file. Downscale in
the page before uploading only when nobody will want the original (an avatar, a
photo for a model to read), since a downscaled upload is all the app ever has:

    // A picture, at most 1600px on its long side, as a jpeg.
    let smaller = async (file, max = 1600) => {
      if (!file.type.startsWith('image/')) return file
      let bmp = await createImageBitmap(file)
      let scale = Math.min(1, max / Math.max(bmp.width, bmp.height))
      let cv = new OffscreenCanvas(
        Math.round(bmp.width * scale),
        Math.round(bmp.height * scale),
      )
      cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height)
      bmp.close()
      return await cv.convertToBlob({ type: 'image/jpeg', quality: 0.85 })
    }

    await upload(await smaller(file), { name: file.name })

Three details of that function matter. `Math.min(1, …)` never enlarges a small
image. A `Blob` from a canvas has no name, so pass the original's, or the
attachment row will have none. And resized bytes are new bytes: a downscale with
a different `max` or `quality` next time produces a different hash and uploads
again, so choose the values once and keep them.

Keep a photo whose original matters, such as a wedding's or a family's, as it
was taken: upload the file itself, show it smaller with `paint` from
`@yaks/photo-filter/draw`, and add a filter as a setting on its row rather than
drawn into its pixels ([Photo filters](../photos/SKILL.md#photo-filters)).

A `413` with code `space_full` means the space is out of storage, with a message
naming the space; changing the file will not fix it.
