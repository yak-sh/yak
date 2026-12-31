## Limitations

- **Image sizes come in fixed widths.** `?width=` answers 240 to 2048 pixels
  (Image sizes, above), as WebP, for png, jpeg, gif, webp and avif, cropped to a
  region by `&crop=`. There is no other format.
- **No listing of the bucket.** `.attachment` is the listing of uploads, and
  bytes that no row names are not served at any address. Deleting an upload's
  content row puts it in recoverable trash (Deleting an upload, above), and
  erasing it removes the bytes for good (Erasing an upload, above).
- **No `image` for anything but png, jpeg, gif and webp** — a pdf, an svg or a
  heic uploads, but has no size recorded.
- **No progress events from `upload`.** It returns when it is done. The upload
  queue (Uploading files from a page, above) reports each file's accepted parts
  in `upload_parts{size, sent}`, so progress within a file comes from the queue.

The guide's map, with everything else an app can do, is at
<https://yaks.app/docs.md>.
