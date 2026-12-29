# @yaks/file

`@yaks/file` records files as entities, so anything in the graph can refer to
one by its eid instead of repeating its path. It also measures how full a
computer's disks are and what fills them.

```sh
deno add jsr:@yaks/file
```

## Terms

- A **file** is a path read in a root.
- A **root** is any entity paths are read in, such as a repository or a volume.
- A **volume** is a filesystem as a [machine](../machine/README.md) mounts it.
- A **place** is the lines of a file an entity sits at (`lines`).
- A **look** says how full a volume is on one day and what fills it
  (`occupancy`).

## Components

| component   | properties                                                        | what it is                                                                 |
| ----------- | ----------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `file`      | `path`, `root`                                                    | a path in a root; its eid is derived from both (`fileOf`)                  |
| `lines`     | `file`, `start`, `end`                                            | where in a file the entity sits, lines `start` through `end` (absent: one) |
| `volume`    | `machine`, `mount`                                                | a filesystem as a machine mounts it; its eid is derived from both          |
| `occupancy` | `volume`, `day`, `at`, `size`, `used`, `free`, `counted`, `paths` | a volume's latest look on a UTC day; its eid is derived from both          |

A root is any entity paths are read in. Two kinds hold files today:

- a **repository** (@yaks/git): its files are abstract, a path in its tree at
  any commit, on no disk. The path is as Git spells it.
- a **volume**: its files are bytes on a disk. The path is from its mount, so
  `/home/me/notes.md` on a machine's root volume is the path `home/me/notes.md`.

A file carries its contents as `content{body}` where the graph keeps them (the
skill mirror keeps a skill's support files this way) and goes without where the
bytes are elsewhere (a transcript on disk).

A place is `lines` on the entity that sits there. An entry read from line 812 of
a transcript wears `lines{file, start: 812}`. A citation of lines 10 to 20 is a
`cites` edge (@yaks/git) to an entity wearing `lines{file, start, end}` with
those numbers, holding the text it quoted as `content{body}`.

## Placing a path

The main export is pure. It derives eids, places an absolute path on a mount,
and says a size in bytes as a reader takes it in:

```ts
import { fileOf, joined, onVolume, placed, size, volumeOf } from '@yaks/file'
import { equal } from '@yaks/testing'

let at = placed(['/', '/mnt/data'], '/mnt/data/photos/cat.jpg')
equal(at, { mount: '/mnt/data', path: 'photos/cat.jpg' })
equal(joined(at!.mount, at!.path), '/mnt/data/photos/cat.jpg')

let volume = volumeOf('machine-eid', '/mnt/data')
let [file] = onVolume(volume, at!.path)
equal(file.entity.eid, fileOf(volume, 'photos/cat.jpg'))
equal(file.file, { path: 'photos/cat.jpg', root: volume })
equal(size(41_300_000), '41.3 MB')
```

A machine's volumes are rows. A path sits on the one with the longest mount that
contains it, and a machine's root volume (`/`) is written the first time a path
needs it. A volume's identity is where its machine mounts it, so the same disk
mounted by another machine is another volume there.

## This computer

`@yaks/file/local` holds the effects: `here(g)` is this computer, the machine
addressed `local://` (written the first time a graph asks), and
`onDisk(g, absolute)` is the bundle that makes a path on it a file. Both read
the graph once per graph; a volume written later is seen by processes started
after it.

```ts
import { onDisk } from '@yaks/file/local'
import { fileDoc } from '@yaks/file/vocab'
import { graph } from '@yaks/graph'
import { docs } from '@yaks/machine/vocab'
import { ram } from '@yaks/ram'
import { equal } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'

let vocab = loadVocab([...docs, fileDoc])
let g = graph({ vocab, storage: ram(vocab) })
// The first call writes this computer and its root volume.
await g.apply(await onDisk(g, '/home/me/notes.md'))
let [file] = await g.read('.file')
equal((file.file as { path: string }).path, 'home/me/notes.md')
```

## Local files and uploads

`@yaks/file/blobs` is @yaks/blob's store over a directory: `fileBlobs(dir)`
keeps the bytes stored under each address in `<dir>/<sha>`, and
`artifactsAt(path)` is the one beside a file-backed graph. It lives here, by the
filesystem, so @yaks/blob itself loads none.

`source(dir, path)` resolves a regular file within `dir`. The relative path and
the resolved symlink target must both stay inside that root. A **file version**
records `path`, `sizeBytes` and `mtimeMs` truncated to milliseconds. Call
`source(dir, version)` before use to check those fields and get the resolved
`absolute` filename. This checks metadata at lookup time. It does not lock the
file or check its contents.

`store.stage(streamed, limit)` hashes a stream into a temporary file and rejects
it above the byte limit. Call `keep()` to publish the completed file by hard
link, and `drop()` in a `finally` block to remove the temporary name. Concurrent
uploads of the same bytes share a file and modification time. `stored` from
@yaks/blob handles both steps when no inspection is needed.

```ts
import { fileBlobs, source } from '@yaks/file/blobs'
import { bodyOf, stored } from '@yaks/blob/stream'
import { equal } from '@yaks/testing'

let dir = await Deno.makeTempDir()
try {
  let store = fileBlobs(dir, { prefix: 'note-', suffix: '.txt' })
  let { sha } = await stored(store, bodyOf(new Response('hello')), 1024)
  let version = await store.file(sha)
  equal(version.path, `note-${sha}.txt`)
  equal((await source(dir, version)).sizeBytes, 5)
} finally {
  await Deno.remove(dir, { recursive: true })
}
```

## A bucket on disk

`fileBucket(files, index)` (`@yaks/file/bucket`) is an @yaks/blob `Bucket` over
a directory. The bytes are files named by their SHA-256 in `files`, a
`fileBlobs` store, and a SQLite database that `index` opens holds the key of
each. A key never becomes a path. An object's `etag` is its SHA-256, `copy`
gives an object a second key without copying its bytes, and a file is removed
with the last key that names it. Only one bucket may use a directory.

```ts
import { fileBlobs } from '@yaks/file/blobs'
import { fileBucket } from '@yaks/file/bucket'
import { memory } from '@yaks/file/memory'
import { open } from '@yaks/sqlite/db'
import { equal } from '@yaks/testing'

let bucket = fileBucket(fileBlobs(`${memory()}/files`), () => open(':memory:'))
await bucket.put('ada/photo.png', 'a photo')
await bucket.copy('ada/photo.png', 'ada/cover.png')
await bucket.delete('ada/photo.png')
let cover = await bucket.get('ada/cover.png')
equal(await new Response(cover!.body).text(), 'a photo')
```

It takes no upload in parts, so a stream put through `bucketObjects` needs a
known size to go to disk without being held in memory.

## What fills a disk

A host that lists `@yaks/file` among its plugins runs its duty
(`@yaks/file/service`) for the computer it is on. Every five minutes it reads
the computer's disks: the filesystems holding its root and the home directory,
each at its mount, the highest directory still on the same device. It walks each
one whose day has no look yet, once a day, using file APIs without starting
commands: a walk lstats every file on the disk. The walk stays on one device,
counts allocated blocks and hard links once, and never follows symlinks.
Protected or disappearing paths remain uncounted. Cancellation keeps partial
walks out of the graph.

A disk whose free bytes fall below its floor is reported through the host's
telemetry, once each time it falls: a full disk fails every write on it. The
`floor` option sets the bytes; the default is a tenth of the disk. The `mirrors`
option names caches laid out by the absolute paths of the files they were made
from, such as Deno's emit cache at `~/.cache/deno/gen/file`. Every hour the duty
removes each of their directories whose own directory is gone, such as a
worktree's after it was taken back. Rebuildable SQLite cache budgets are
maintained in place by
[@yaks/sqlite/service](../sqlite/README.md#cache-budgets).

The walk lists every directory and file holding at least a thousandth of the
volume. The day's `occupancy` row keeps those paths beside the filesystem's
size, used and available bytes. A later look that day replaces the earlier, so a
run of days is the trend.

`pass(graph, looking, now)` is one round of the duty. `looking` is how the disks
are read and walked, this computer's own unless given:

```ts
import { volumeOf } from '@yaks/file'
import { here } from '@yaks/file/local'
import { occupancyOf } from '@yaks/file/occupancy'
import { pass } from '@yaks/file/service'
import { fileDoc } from '@yaks/file/vocab'
import { graph } from '@yaks/graph'
import { docs } from '@yaks/machine/vocab'
import { ram } from '@yaks/ram'
import { equal } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'

let vocab = loadVocab([...docs, fileDoc])
let g = graph({ vocab, storage: ram(vocab) })
let now = Date.parse('2030-01-01T12:00:00Z')
await pass(g, {
  disks: async () => [{ mount: '/', size: 1000, used: 600, free: 400 }],
  walk: async () => ({ counted: 500, paths: { 'home/': 400 } }),
}, now)
let volume = volumeOf(await here(g), '/')
let [day] = await g.get([occupancyOf(volume, '2030-01-01')], ['occupancy'])
equal((day.occupancy as { used: number }).used, 600)
```

```ts
import { lines, walked } from '@yaks/file/occupancy'
import { equal } from '@yaks/testing'

let found: [number, string][] = [
  [300, '/home/me/yak.db'],
  [700, '/home/me'],
  [900, '/home'],
  [1000, '/'],
]
let walk = walked(found, '/', new Set(['/home/me', '/home', '/']))
equal(walk, {
  counted: 1000,
  paths: { 'home/me/yak.db': 300, 'home/me/': 700, 'home/': 900 },
})
// The tree with `home/` open: what it lists, then what is too small to list.
equal(lines(walk, (path) => path == 'home/').map((l) => [l.path, l.bytes]), [
  ['home/', 900],
  ['home/me/', 700],
  ['home/', 200],
  ['', 100],
])
```

The browsing app draws them (`@yaks/file/views`): the Disks page in the sidebar,
and the Disks tab a machine or a volume opens on. Each volume shows how full it
is and how fast that changes, what fills it as a tree whose directories holding
a tenth of what is used start open, each path's change since a week before, its
largest files and day by day. The file the graph keeps its pages in says how
many of them are free, from @yaks/journal's `kept{file, free}`. The page reads
only the rows; opening it measures nothing.

## Limits

This package records paths and measures disks. Reading a repository's trees and
commits is [@yaks/git](../git/README.md)'s, and running commands on a machine is
[@yaks/machine](../machine/README.md)'s. `@yaks/file/io` is the host filesystem
other packages read and write through, so that they import no runtime's own. It
takes the disk from `#platform`: [@yaks/node](../node/README.md), or
[@yaks/bun](../bun/README.md) on Bun. In a Worker it loads and refuses each use
of a file.

A test fills `@yaks/file/memory` in place of writing temp files. `memory(files)`
answers a fresh directory under a path of its own, and every `@yaks/file/io`
call there reads and writes memory, so the code under test takes no reader as a
parameter.

```ts
import { memory } from '@yaks/file/memory'
import { readDirSync } from '@yaks/file/io'
import { equal } from '@yaks/testing'

let at = memory({ 'logs/one.jsonl': '{}' })
equal([...readDirSync(`${at}/logs`)].map((e) => e.name), ['one.jsonl'])
```

## License

Apache-2.0
