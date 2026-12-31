## Image width and height: `image`

`image` is on the content row — the eid your own row points at — because a size
is a fact about the bytes, however many attachments name them. The platform
reads it from the file's own header and never by decoding the image: png, jpeg,
gif and webp each declare their size in the first few dozen bytes. Any other
format gets no `image` at all, because a guessed size would be worse than none:
a page can measure the bitmap itself but cannot tell that a stored number is
wrong. A header that declares a size of zero is a broken file, and also gets no
`image`.

So a gallery page can reserve each photo's space before any of its bytes arrive:

    let size = new Map((await query('.image'))
      .map((i) => [i.entity.eid, i.image]))
    let box = size.get(p.photo.blob)              // the eid the row holds
    if (box) { img.width = box.w; img.height = box.h }

With `width` and `height` set, the browser reserves the right rectangle, so the
layout does not shift as the images load; `aspect-ratio: ${box.w} / ${box.h}`
does the same for a fluid layout.
