## Embedded file metadata

`./api/blob` keeps the bytes it receives, including embedded metadata. The
resumable upload queue sends the original file. If you downscale a photo in a
canvas before uploading, the encoded image loses the original tags.

Read the original by the `eid` returned from `upload`, or by `attachment.blob`
from the upload queue. The background scan writes `metadata` on that SHA-256
entity, so every attachment to the same bytes in the app reads the same result.

    import { metadata, upload } from './api/client.js'

    const { eid } = await upload(file)
    const info = await metadata(eid)

`metadata(eid)` returns an object with the fields the scan found, `{}` when the
scan found no supported fields, or `null` when the scan is still pending or the
row is absent. The query uses the app’s ordinary read permissions. Use
`subscribe('.entity.eid=<blob-eid> .blob ?metadata', draw)` to see the result
when it arrives. Agents use `graph_query` with
`.entity.eid=<blob-eid> .blob .metadata` scoped to the app holding the upload.

| Properties                                   | Contents                                                                         |
| -------------------------------------------- | -------------------------------------------------------------------------------- |
| `taken_at`                                   | Capture date or timestamp. A timestamp without an offset is local to the camera. |
| `camera_make`, `camera_model`, `orientation` | Camera manufacturer, model, and EXIF orientation code (1–8).                     |
| `latitude`, `longitude`, `altitude`          | GPS coordinates in signed decimal degrees and elevation in metres.               |
| `caption`, `keywords`, `people`              | Embedded caption and lists of keywords and tagged people from EXIF, IPTC or XMP. |
| `author`, `created_at`, `modified_at`        | PDF document info author, creation date, and modification date.                  |

JPEG scans read the first 256 KiB. The other supported image formats and PDFs
are scanned up to 16 MiB. These limits apply to extraction. The original file
remains available at its upload URL. Metadata follows the original upload's
access, including GPS. Face portrait crops are encoded separately without source
metadata.
