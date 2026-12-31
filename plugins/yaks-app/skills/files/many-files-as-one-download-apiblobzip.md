## Many files as one download: `./api/blob/zip`

A link to `./api/blob/zip` downloads many uploads at once, as one zip file:

    <a href="./api/blob/zip?q=.attachment&name=Our%20wedding">Download all</a>

- `q` is a query, and every `attachment` row it answers is one file:
  `.attachment` is every upload, `.attachment.group=reception` the uploads in
  the upload queue named `reception`, `.attachment.mime~=video` the videos. The
  query is read page by page to its end, so the zip holds every file it answers;
  a query with its own `.limit` or `.after` holds what that window answers.
- `eid` lists chosen files instead, by the `eid` that `upload` returned or by
  the attachment row's eid: `?eid=9f2a…,c41b…`, in that order. A URL holds a few
  hundred of them; a query has no such bound.
- `name` names the download, `name.zip`. Without it, it is `files.zip`.
- It is read with the visitor's own permissions, as a single upload is: a file
  is in the zip only where they may read its row.
- Each file keeps its attachment's `name`. A name is made safe to unpack on any
  computer (no folders, none of `\ / : * ? " < > |`), and names that are the
  same apart from case are numbered: `cake.jpg`, `Cake (2).jpg`. A file with no
  name is called by the start of its eid, with its type's extension. The same
  bytes named twice are in the zip once.

The zip is streamed from storage one file at a time and stored without
compression (a JPEG or a video is already compressed), in the zip64 form past 4
GB. So its size has no bound and nothing holds it whole: a link hands it to the
browser's own download, which writes it to disk as it arrives. Do not `fetch` it
into a `Blob`, or build a zip in the page (JSZip and the like): either holds the
whole album in the tab's memory, which a phone runs out of long before an album
of video does.

A download that stops part way can be resumed. The answer has a
`content-length`, `accept-ranges: bytes` and an `etag` naming its files, so a
browser's Resume asks for the rest (`Range` with `If-Range`) and gets the bytes
the whole would have had there. If the chosen files changed in between, the
`etag` differs and the download starts again from the beginning. Asking again
gives the same zip while the files are the same. `HEAD` answers the size without
reading any file.

The first download of a file reads it through once more to work out its checksum
(a CRC-32, which a zip records for each file), kept as `blob.crc32` on its
content row; a later download, or the rest of this one, uses it.

| Answer               | When                                                  |
| -------------------- | ----------------------------------------------------- |
| `200`, `206`         | the zip, or the part of it a `Range` asked for        |
| `400 refused`        | neither `q` nor `eid`, or a query that does not parse |
| `400 too_many_files` | more than 50,000 files                                |
| `404 no_such_file`   | none of the chosen files can be read by this visitor  |
| `401` / `403`        | the visitor may not read the app                      |
