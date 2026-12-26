# @yaks/backup

`@yaks/backup` writes bounded, age-encrypted backup streams to a versioned
destination and verifies an independently anchored inventory during restore. A
**part** is a binary age object with at most 4 MiB of plaintext. The
**inventory** is the ordered, encrypted record of source entries, metadata,
counts and exact part versions. The **root** is the address and SHA-256
ciphertext digest of the encrypted object that points to the inventory.

```ts
import { type Anchor, backup, type Destination, restore } from '@yaks/backup'
import { equal } from '@yaks/testing'
import { generateIdentity, identityToRecipient } from 'age-encryption'

let identity = await generateIdentity()
let recipient = await identityToRecipient(identity)
let objects = new Map<string, Uint8Array>()
let destination: Destination = {
  async put(name, body) {
    let version = crypto.randomUUID()
    objects.set(`${name}/${version}`, body)
    return version
  },
  async get(name, version) {
    let body = objects.get(`${name}/${version}`)
    if (!body) throw new Error('missing version')
    return body
  },
}
let pinned: Awaited<ReturnType<Anchor['read']>>
let anchor: Anchor = {
  async record(root) {
    pinned = root
  },
  async read() {
    return pinned
  },
}
let root = await backup(
  {
    id: 'example',
    compatibility: 'rows-v1',
    entries: (async function* () {
      yield {
        name: 'store',
        compression: 'gzip',
        open: () => new Blob(['rows']).stream(),
      }
    })(),
  },
  destination,
  anchor,
  [recipient],
  { expiresAt: new Date(Date.now() + 86400000).toISOString() },
)
let restored = await restore(
  root,
  { source: 'example', compatibility: 'rows-v1' },
  destination,
  anchor,
  identity,
)
for await (let entry of restored.entries) {
  equal(await new Response(entry.body).text(), 'rows')
}
```

## Source

A **source** supplies a stable `id`, a `compatibility` identifier and an async
iterable of uniquely named entries for a complete snapshot. An entry supplies a
lazy `open()` for exactly the bytes identified by that entry. The source owns
snapshot consistency and must throw rather than return a newer or partial body
if the enumerated version is no longer readable. Chunks need not align with part
boundaries. Memory includes the current source chunk, so use bounded chunks for
large files. Set `compression: 'gzip'` for store streams; already compressed
files can use the default, `'none'`. Each part is compressed before sealing.
`count` is an optional logical count (for example, store rows); the package
records and verifies byte counts separately. Optional JSON `metadata` must fit
with the entry in one inventory page. A source can expose a small-file pack as
one entry and describe its members in `metadata` or in the body.

## Destination and retention

A **destination** implements `put(name, ciphertext, expiresAt)` and
`get(name, version)`. `put` must acknowledge only a committed immutable version
and return its exact nonempty version ID (up to 1,024 characters). Names are
random opaque strings. `get` must return the exact version even if it is hidden
or superseded, or fail; it must not fall back to the latest version. The adapter
must cap reads at `CIPHERTEXT_BYTES` (5 MiB) before buffering. The writer only
needs `put`; the restore process only needs `get`.

`expiresAt` is the minimum time through which the caller needs the complete
backup. `retainUntil` is the time through which the destination must guarantee
new parts and inventory pages remain readable; it defaults to `expiresAt`. The
adapter must reject an upload if its retention policy cannot provide the
requested guarantee. `backup` uploads the root last, with the earliest expiry of
the objects it references, then calls `anchor.record`. Unanchored uploads from a
failed run are not backups. The destination owns their eventual expiry.

## Reusing parts

Supply `options.reuse`, a private, trusted key-value index scoped to the exact
destination namespace, and provide each reusable entry's stable `revision`. A
revision must change whenever the body bytes change. `backup` reuses exact
versions only for the same source, compatibility, entry name, revision,
compression and recipient set, and only when their retention covers the new
backup's `expiresAt`. This is why a nightly writer can reuse parts without an
owner identity. Set `retainUntil` beyond `expiresAt` to allow a later backup to
reuse them. The index is not the inventory and is not needed for restore. Its
entries may be dropped; a miss writes a new copy. Do not put it in the backup
destination or the anchor. It may contain references to completed payloads from
an unanchored run, but not to partial payloads.

## Anchor and restore

An **anchor** records `{ name, version, digest }` independently of the versioned
destination. Scope it to the selected source and backup run; protect its
integrity and preserve the record outside the destination account. The restore
caller selects that record and passes the expected source and, optionally,
compatibility. Do not derive the record from the backup bucket: anyone with the
public recipients can encrypt an object. The anchor never receives inventory
pages or their digests.

`restore` verifies the anchor and opens the root before it returns the inventory
summary and an async iterable of entries. Consume each `body` through EOF before
advancing. Reads verify the ciphertext digest for each exact version in
inventory order. Inventory traversal holds one page and a bounded branch per
tree level; a body is read and decompressed one part at a time. Earlier entries
can be delivered before a later failure: stage output and commit it only after
every body and the inventory iterator have reached EOF. The caller owns checks
of logical counts, restore targets, erasures and recipient authorization.
