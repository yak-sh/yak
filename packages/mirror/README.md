# @yaks/mirror

Syncs files and a graph through bindings, each direction optional, reporting a
path changed on both sides as a conflict instead of overwriting it.

## Terms

- A **binding** (`Binding`) names a set of files and the graph's side of them.
  It carries `read(paths, gone)`, which reads changed files into the graph,
  `values()`, the text the graph says each path should hold, or both. A binding
  with only `read` is **read-only** (the files own it), one with only `values`
  is **write-only** (the graph owns it), and one with both goes **both ways**.
- An **agreement** (`Agreed`) is what a path's two sides last held in common:
  the file's Git blob id and the hash of the graph's value (for a written file,
  the blob id of the text). The binding keeps agreements (`agreed`, `remember`).
- A **conflict** is a path where both sides changed since their agreement.

## Syncing a binding

`sync(binding)` reads the files that changed, writes what the graph changed and
reports the rest. `present(paths)` lists the paths that exist with their blob
ids, and `memo(path)` keeps agreements in a JSON file, for a binding whose graph
side can't hold them.

```ts
import { type Binding, memo, present, sync } from '@yaks/mirror'
import { equal } from '@yaks/testing'

let dir = await Deno.makeTempDir()
let notes = `${dir}/notes.md`
let graphText = 'one\n'
let binding: Binding = {
  name: 'notes',
  files: () => present([notes]),
  values: () => Promise.resolve(new Map([[notes, graphText]])),
  read: async () => void (graphText = await Deno.readTextFile(notes)),
  ...memo(`${dir}/mirror.json`),
}

// graph to file
equal((await sync(binding)).wrote, [notes])
equal(await Deno.readTextFile(notes), 'one\n')

// file to graph
await Deno.writeTextFile(notes, 'two\n')
equal((await sync(binding)).read, [notes])
equal(graphText, 'two\n')

// changed on both sides: reported, and neither side is touched
await sync(binding) // records the agreement on 'two'
await Deno.writeTextFile(notes, 'mine\n')
graphText = 'theirs\n'
equal((await sync(binding)).conflicts, [notes])
equal(await Deno.readTextFile(notes), 'mine\n')
await Deno.remove(dir, { recursive: true })
```

A **report** (`Report`) lists the paths `read`, `wrote`, `removed`, in
`conflicts` and `failed`. A failure on one path doesn't stop the others. Writes
go through a temporary file and a rename, so a reader never sees a half-written
file, and a file that already holds the text isn't rewritten.

Where the graph owns a file, deleting the file resolves a conflict: a missing
file is always written.

## Decisions

`decide(sides, can)` compares both sides of one path with its agreement:

| file changed | graph changed | read-only | write-only | both ways |
| ------------ | ------------- | --------- | ---------- | --------- |
| no           | no            | same      | same       | same      |
| yes          | no            | read      | write back | read      |
| no           | yes           | —         | write      | write     |
| yes          | yes           | read      | conflict   | conflict  |

```ts
import { decide } from '@yaks/mirror'
import { equal } from '@yaks/testing'

let agreed = { blob: 'a', hash: 'a' }
let both = { read: true, write: true }
equal(decide({ file: 'b', value: 'a', agreed }, both), 'read')
equal(decide({ file: 'a', value: 'b', agreed }, both), 'write')
equal(decide({ file: 'b', value: 'c', agreed }, both), 'conflict')
// write-only: an edit to the file alone is written back
equal(decide({ file: 'b', value: 'a', agreed }, { write: true }), 'write')
```

## Checking without writing

`plan(binding)` returns every path's decision without acting, which is what a
`--check` reports. `blobOf(text)` is the Git blob id a file is compared by.

```ts
import { type Binding, blobOf, plan } from '@yaks/mirror'
import { equal } from '@yaks/testing'

let binding: Binding = {
  name: 'generated',
  files: () => Promise.resolve(new Map()),
  values: () => Promise.resolve(new Map([['/out/a.md', 'a\n']])),
  agreed: () => Promise.resolve(new Map()),
}
let [step] = await plan(binding)
equal([step.path, step.act], ['/out/a.md', 'write'])
equal(step.sides.value, await blobOf('a\n'))
```

A read-only binding's agreements are whatever the graph recorded when it read
each file; [@yaks/code](../code/README.md) keeps the blob id on each module.

## Limits

The package doesn't watch for changes, merge the two sides of a conflict, or
decide which files a binding covers. The caller runs `sync` and supplies the
binding.
