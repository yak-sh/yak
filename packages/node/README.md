# @yaks/node

What the packages ask of Node. A package that needs something the web has no API
for imports `#platform`, and its package.json maps that import to this package
under the `node` condition, so the runtime picks the implementation as it
resolves the import. Only this package and @yaks/bun import their runtime's own
modules.

## Exports

| export              | what it is                                                                                                |
| ------------------- | --------------------------------------------------------------------------------------------------------- |
| `./sqlite`          | `engine`: `node:sqlite` as @yaks/sqlite's engine (@yaks/sql/engine)                                       |
| `./file`            | the disk, paths, URLs and process @yaks/file's `./io` is written on                                       |
| `./deno-file`       | the same on Deno: a file's status is asked of Deno, which answers several times faster than its `node:fs` |
| `./workerd-file`    | the same for workerd, which has no disk: each use of a file is refused with `Absent`                      |
| `./process`         | child processes, sockets, streams, threads and the machine's facts, for @yaks/process                     |
| `./workerd-process` | the same for workerd, which starts no process or thread: each use of one is refused with `Absent`         |
| `./http`            | undici's connection pools, for @yaks/process's `./http`                                                   |
| `./workerd-http`    | the same for workerd, whose requests go through its own `fetch`: each use of a pool is refused            |
| `./env`             | the process object alone, light enough for a Worker to load for one variable                              |
| `./timers`          | timers whose handles can be unref'd                                                                       |

```ts
import { engine } from '@yaks/node/sqlite'
import { equal } from '@yaks/testing'

let db = engine.open(':memory:')
db.exec('create table t (x integer)')
db.prepare('insert into t values (?)').all([7])
equal(db.changes(), 1)
equal(db.prepare('select 9007199254740993 as n').all([]), [
  { n: 9007199254740993n },
]) // an integer a number can't hold exactly is a bigint

let image = db.serialize() // the database as the bytes of a file
db.exec('delete from t')
db.restore(image)
equal(db.prepare('select x from t').all([]), [{ x: 7 }])

db.close()
equal(db.isOpen(), false)
```

The `Engine`, `Handle` and `Statement` types, and what each method promises, are
in [@yaks/sql/engine](../sql/engine.ts). `open(path, { readOnly, create })`
takes a file, a `file:` URI or `:memory:`.

Applications open a database through `@yaks/sqlite/db`, never through this.

`node:sqlite` has no file control, so a file on Node grows a page at a time (no
`chunk`).

The variants for workerd sit here because @yaks/workerd depends on @yaks/file
and @yaks/process, and a package cannot depend on one that depends on it. A
Worker can load a module that names a file or process operation; only running
that operation fails.

## License

Apache-2.0
