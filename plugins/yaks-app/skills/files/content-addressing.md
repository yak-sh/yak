## Content addressing

`eid` is the SHA-256 of the bytes, in hex. Nothing else affects it: not the
name, not the mime, not who sent it. This has three consequences.

**Uploading the same file twice under one name gives one upload.** Send the same
photo from two pages, two devices, or twice from one form, and the second upload
gets the same eid, the same object, and the same row — so a page does not need
to track what it has sent; it can send again and read the result.

**The bytes at an address can never change.** The name and type can differ
between uploads of the same bytes, so `GET ./api/blob/<eid>` redirects to a
versioned URL that also names them. A browser may keep that redirect for a week
and the versioned response for a year. An app checks access before serving
either URL, and its browser responses are private to that browser's cache.

**The address is not a secret.** Anyone who may read the app may read any blob
in it, and someone holding the identical file can compute its eid without
asking. So never use a blob address as access control for something private.
Content addressing does not avoid the transfer: the upload endpoint reads every
byte to hash them, so re-uploading a 4 MB photo costs 4 MB every time. A file
large enough to be uploaded in parts is the exception (below): the page sends
its SHA-256 first, and bytes the app already holds are not sent again.
