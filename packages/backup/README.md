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

An entry whose bytes were replaced or deleted before they were read throws
`Superseded` from `open()` or its stream. The backup takes the entry it carries
instead, or leaves that entry out where it carries none.

## Copying a live bucket

`bucketEntries(files)` in `@yaks/backup/bucket` makes entries of every object in
a bucket that people keep writing to. `files` gives the `name` its objects are
restored by and the `bucket`, whose `get` and `list` are those of Cloudflare's
`R2Bucket`. An object is read only while its key still holds the version that
was listed.

```ts
import { bucketEntries, filesOf, settledOf } from '@yaks/backup/bucket'
import { memoryBucket } from '@yaks/blob/memory'
import { equal } from '@yaks/testing'

let { bucket } = memoryBucket()
await bucket.put('notes/1', 'hello')

let read: string[] = []
for await (let entry of bucketEntries({ name: 'files', bucket })) {
  let restored = { metadata: entry.metadata, body: await entry.open() }
  let settled = await settledOf(restored)
  if (settled) {
    equal(settled.missing, [])
    continue
  }
  for await (let { version, body } of filesOf(restored)) {
    read.push(version.key, await new Response(body).text())
  }
}
equal(read, ['notes/1', 'hello'])
```

After the first copy the bucket is listed again, and what landed or moved is
copied, until a listing and everything it names were copied. A bucket that has
not settled after `SETTLES` (8) listings fails the backup. Two options say what
is named:

- `names(key)`: the prefixes holding what the object at `key` names, such as the
  pinned files of a release's index. They are listed again after a new one is
  seen, since the first listing may have passed them.
- `references()`: keys the rest of the backup names. One that is not in the
  bucket is recorded as missing with what names it, and doesn't fail the backup.

The last entry holds what settling found. A file copied and then replaced or
deleted is still in the backup, so a restore puts back only the versions that
`settled.stands(version)` accepts.

An object over `SMALL` (256 KiB) is an entry of its own. Smaller ones share
packs of at most 4 MB and 400 objects, each holding objects uploaded on one day,
because one changed member resends its whole pack.

## Destination and retention

A **destination** implements `put(name, ciphertext, expiresAt)` and
`get(name, version)`. `put` must acknowledge only a committed immutable version
and return its exact nonempty version ID (up to 1,024 characters). Names are
random opaque strings. `get` must return the exact version even if it is hidden
or superseded, or fail; it must not fall back to the latest version. The adapter
must cap reads at `CIPHERTEXT_BYTES` (5 MiB) before buffering. The writer only
needs `put`; the restore process only needs `get`.

`put` sends an upload once. Where it can't tell whether the upload committed, it
throws `CallFailed` (`@yaks/outside`), and the writer uploads the part again
under a new name. The same name would not be safe: the lost upload could commit
late and hide the version that was recorded, which can expire it early.

`expiresAt` is the minimum time through which the caller needs the complete
backup. `retainUntil` is the time through which the destination must guarantee
new parts and inventory pages remain readable; it defaults to `expiresAt`. The
adapter must reject an upload if its retention policy cannot provide the
requested guarantee. `backup` uploads the root last, with the earliest expiry of
the objects it references, then calls `anchor.record`. Unanchored uploads from a
failed run are not backups. The destination owns their eventual expiry.

## S3 storage

`s3(at, host)` in `@yaks/backup/s3` is a destination over any S3-compatible
bucket with versioning and a default Object Lock. The service is data: its
`endpoint`, `region`, `bucket`, `prefix` and `lockDays`, how long that lock
holds each new version. The host lends the key, asked for at each request.

```ts
import { s3 } from '@yaks/backup/s3'
import { throws } from '@yaks/testing'

let destination = s3({
  endpoint: 'https://s3.us-west-004.backblazeb2.com',
  region: 'us-west-004',
  bucket: 'example-backups',
  prefix: 'yaks/',
  lockDays: 25,
}, { key: () => ({ accessKeyId: 'id', secretAccessKey: 'secret' }) })
await throws(
  () => destination.put('part', new Uint8Array(), '2999-01-01T00:00:00.000Z'),
  'locks a version 25 days',
)
```

Each request is signed over the SHA-256 of its body, and an upload carries the
`Content-MD5` that S3 requires in a bucket that locks by default. `put` fails
without a version ID in the answer, and `get` fails unless the answer names the
version it asked for. No redirect is followed.

Backblaze answers `403 AccessDenied`, not 404, when a `readFiles` key asks for a
version that has expired or never existed. It gives the same answer when the key
may not read that name, so the code alone doesn't tell the two apart.

`lockDays` repeats the bucket's setting, since the writer's key can't read it.
`put` refuses an expiry the lock doesn't reach.

## Setting up Backblaze B2

`provision(key, setup, keep)` in `@yaks/backup/b2` makes a private bucket with a
default Object Lock and one lifecycle rule, then a key for each job, held to the
bucket, one prefix and either `writeFiles` or `readFiles`. It signs in with each
new key to check those limits before handing it to `keep`, and deletes a key
that wasn't kept. An existing bucket set up otherwise is refused. The key it is
given can make buckets and keys, so run it on an owner's machine and never give
that key to the process that writes backups.

With `retention: { lockDays: 25, hideAfterDays: 18, deleteAfterDays: 7 }`:

- `retainUntil` can be at most 25 days after the backup starts.
- With `expiresAt` 12 days out, a part is reused for 13 days and then written
  again.
- A version is deleted within about 27 days of its upload, since the rule runs
  once a day.

A stolen write key can hide a version, by deleting its name or uploading over
it, but the lock still holds that version for its 25 days, and the key has no
right to shorten a lock. The lock is in governance mode, so an owner can undo a
mistake with a key that has `bypassGovernance`, which no job's key does.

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

## One backup a night

`step(host)` in `@yaks/backup/nightly` makes one backup each UTC night in short
steps. Call it again while it answers `more`. Each step takes pages from the
host's sources for about a minute (`STEP_MS`) and saves where it got to after
every page, so a step that is cut off costs the page it was on. The root is
saved before it is anchored, so a night cut off between the two anchors that
same root.

- A `PagedSource` (`@yaks/backup/paged-types`) gives its entries a page at a
  time and must give a page again when asked. `pagedFiles` (`./bucket`) pages a
  bucket, and `pagedEntries` (`./paged`) pages a short list.
- Only today's night is begun. Nights missed while it was off are not made up.
- Two runs can't advance one night: each save replaces only what was read, and
  the later one throws `Overtaken`.
- An entry whose `unavailable(error)` gives a reason is left out. The night ends
  `incomplete` and can still be restored, and the entry `backup/missing` lists
  each name and reason (`missingOf`). Any other failure is thrown, and the next
  step tries again from what was saved.
- A night still unfinished a day after its cut ends `failed`, with no root.
- `tell` receives how each night ended, without naming any entry. It is also
  told when a night can't begin, and once after `TRIES` failures in a row.

A night can be restored for 12 days (`USABLE_MS`). Its parts are locked for 25
(`RETAIN_MS`), so a part is reused until its 13th day and then written again.

`stateIn(objects, prefix)` in `@yaks/backup/state` keeps the progress and the
reuse index in a bucket. Give it a private bucket that no backup copies.

## Anchor and restore

An **anchor** records `{ name, version, digest }` independently of the versioned
destination. Scope it to the selected source and backup run; protect its
integrity and preserve the record outside the destination account. The restore
caller selects that record and passes the expected source and, optionally,
compatibility. Do not derive the record from the backup bucket: anyone with the
public recipients can encrypt an object. The anchor never receives inventory
pages or their digests.

`restore` verifies the anchor and opens the root before it returns the inventory
summary and an async iterable of entries. It refuses a night past its
`expiresAt` and rejects duplicate entry names. Consume each `body` through EOF
before advancing. Reads verify the ciphertext digest for each exact version in
inventory order. Inventory traversal holds one page and a bounded branch per
tree level; a body is read and decompressed one part at a time. Earlier entries
can be delivered before a later failure: stage output and commit it only after
every body and the inventory iterator have reached EOF. The caller owns checks
of logical counts, restore targets and recipient authorization, and leaves out
what `exclusions` names. `recover` tries independently anchored candidates in
order, discards failed staging attempts and rechecks the exclusion tail before
returning a fully staged candidate. It does not promote a target.

## Erasures

A locked part can't be rewritten, so something erased at the source stays in
older backups until they expire. `@yaks/backup/exclusions` records what a
restore must leave out:

- An **exclusion** is one committed erasure:
  `{ seq, id, at, addresses: [{ kind, id }] }`. `seq` counts up from 1 with no
  gaps. An address uses an id that outlives renames and moves.
- A **ledger** is the name of one source's sequence of exclusions.
- The **witness** records the exact version of each uploaded exclusion and the
  ledger's last sequence number. Keep it outside both the source account and the
  destination account. It holds no addresses.
- The **cut** is `{ ledger, through, at }`, read before a backup's first entry.
  `through` is the last sequence number that, with every one before it, was both
  sent and finished deleting. An erasure still under way at the cut comes after
  it, since its data may be in the backup.

```ts
import { omitting, publishing, type Receipt } from '@yaks/backup/exclusions'
import { equal } from '@yaks/testing'
import { generateIdentity, identityToRecipient } from 'age-encryption'

let recipient = await identityToRecipient(await generateIdentity())
let receipts: Receipt[] = []
let publish = publishing(
  'example',
  { put: () => Promise.resolve(crypto.randomUUID()) },
  {
    through: () => Promise.resolve(receipts.length),
    get: (_ledger, seq) => Promise.resolve(receipts[seq - 1]),
    record: (_ledger, receipt) => {
      receipts.push(receipt)
      return Promise.resolve()
    },
  },
  [recipient],
)
let addresses = [{ kind: 'app', id: 'a1' }]
await publish({ seq: 1, id: 'e1', at: Date.now(), addresses })
equal(receipts.map((receipt) => receipt.seq), [1])
equal(omitting(addresses)('app', 'a1'), true)
```

The source stores the exclusion in the same write that commits the erasure, and
publishes it afterwards with retries, so an erasure never waits for the
destination. `publish` resolves once the witness has the receipt. A repeat of
the same `seq` and `id` is safe, and a later exclusion is refused while an
earlier one is unsent.

Pass the cut as `options.cut` and `backup` keeps it in the root. A run more than
`RUN_MS` (one day) past its cut fails without anchoring. `restore` refuses a
backup with a cut unless its last argument, `{ destination, witness }`, supplies
every exclusion from the cut to the witness's last one.
`exclusions.omits(kind,
id)` then answers whether to leave something out.
Exclusions can keep arriving until the source stops, so read them after it has.

An exclusion is kept for `HOLD_MS` (24 days) from its upload. A root that
expires 12 days after its run starts is at most 13 days past its cut, which
leaves 11 days for an erasure that was sent before the cut and was still
deleting. One that takes longer makes the restore fail, not pass without it. The
destination's lock must be at least as long as `HOLD_MS`. The witness never
loses its last sequence number.

If the source account is lost while an exclusion is still unsent, a restore
can't know of it and brings that data back. Send exclusions as they are
committed, and report one that stays unsent.

A live source that takes a fresh cut on a cache miss supplies
`copiedRevision()`. Its initial `revision` is used only for lookup. The callback
returns the revision proved by the stream after successful consumption, or
`undefined` to prevent reuse of that copy. Immutable sources need no callback.

## GitHub witness

`github(at, host)` in `@yaks/backup/github` provides `exclusions` (a `Witness`)
and `anchor(run)` (an `Anchor` for one backup). Use a private repository
separate from the source and destination, with an existing branch. Give the
writer a repository-scoped GitHub token with Contents read and write. For
restores, read with a separate Contents read-only token obtained outside the
source account. `host.key()` supplies the key at request time. No redirect is
followed.

One GitHub `createCommitOnBranch` call adds a receipt and advances its tail on
the expected branch head. A refused or lost write answer is checked by reading
the branch again. Retrying a receipt with the same sequence number and ID does
not replace the first receipt. Each run has its own root file; retries accept
exactly the same root and refuse another. The nightly runner uses the saved UTC
date as `run`, even on a retry the next day.

The record at a branch head is trusted. Block force pushes and branch deletion
and restrict who can write to the repository. A token with Contents write is not
intrinsically append-only, and branch protection alone cannot stop it from
changing a file in a new commit. A restore detects a missing branch, missing
receipt below the reported tail, tail behind the selected backup's cut, or
mismatched exclusion contents. It cannot detect an otherwise consistent rewind
to a tail at or above the cut from the branch contents alone. Review repository
activity and compare to the head recorded independently of the writer
([below](#following-the-witness)) before trusting a restored branch. Do not
treat losing access as an empty witness, or fall back to roots listed by the
backup destination.

### Following the witness

The `./service` export records the branch's head and a ledger's last sequence
number in the graph of the host that runs it, as
`backup_witness{repository, branch, ledger, head, through}`. Run it on a machine
the witness's write key can't reach:

```json
{
  "use": "@yaks/backup",
  "with": {
    "witness": {
      "repository": "example/witness",
      "branch": "main",
      "ledger": "yak/platform"
    }
  }
}
```

It reads the branch every ten minutes (`every`, in ms) with `key`, a token that
can read the repository's contents, or with the machine's `gh` sign-in when
there is no `key`. A new head is recorded only when its history contains the
recorded one and its sequence number is no lower. Otherwise the record stays as
it was and the service reports the loss, once for as long as it runs. A branch
that can't be read for an hour is reported too.
