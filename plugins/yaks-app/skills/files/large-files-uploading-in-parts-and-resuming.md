## Large files: uploading in parts and resuming

The queue and `upload(file)` send files of 32 MiB or more in parts. The queue
sends up to three files at once. It retries temporary failures and resumes
pending files when the app reopens. A direct `upload(file)` sends up to four
parts at once. Passing the same file to that helper again after an interruption
sends only the parts still missing.

An upload in parts is identified by the file's SHA-256 before it begins, so the
page reads the whole file once first to compute it. `digest(file)` from the
client library computes that hash, which is the eid the upload will return.

The server discards unfinished parts after seven days. A queue that resumes
after that starts sending the file again from its copy in this browser.

The endpoints, for writing your own client:

    POST ./api/blob/9f2a…          ← the file's SHA-256; its size, name, type
    {"bytes": 41943040, "name": "talk.mp4", "mime": "video/mp4"}
    → {"part": 8388608, "need": [1, 2, 3, 4, 5]}

    PUT ./api/blob/9f2a…/3         ← part 3: from byte 2 × part, part bytes
    x-yak-state: 1f83d9ab…         ← the hash state after bytes 0 to 2 × part
    → {"n": 3}

    POST ./api/blob/9f2a…          ← again, once every part is in
    → {"eid": "9f2a…", "url": "/photos/api/blob/9f2a…/…",
       "mime": "video/mp4", "bytes": 41943040}

`need` lists the parts not received yet. Every part but the last is `part`
bytes, a whole number of MiB. Every call may be sent again. A POST when nothing
is missing assembles the parts and answers what `POST ./api/blob` answers.

Each part is hashed as it arrives, continuing from the SHA-256 state named by
its `x-yak-state` header: the eight 32-bit words of the hash after every byte
before the part, as 64 hex characters, the state an incremental SHA-256
implementation holds between pieces. The first part starts from SHA-256's own
initial value (`6a09e667bb67ae85…5be0cd19`). The parts are assembled only when
each part's starting state matches the end of the part before it and the last
part ends at the file's SHA-256, so the bytes stored are the bytes the address
names; a part that does not match is dropped with a `400`, as is a part of the
wrong length. `409 upload_gone` means the upload is no longer in progress (seven
days passed): POST again to start it over. The space's free storage and the
app's size limit are checked against `bytes` when the upload begins, refused
with the same `space_full` and `too_large`, and the app's accepted type once the
file is complete, refused with the same `415`.

Deployed audio and video files use media types from their extensions: `.mp4`,
`.m4v`, `.mov`, `.webm`, `.mp3`, `.m4a`, `.aac`, `.wav`, `.ogg`, `.flac`, and
HLS `.m3u8` and `.ts` are recognized. File responses also support HEAD and byte
ranges, so a browser can start playback and seek without downloading the whole
file again.
