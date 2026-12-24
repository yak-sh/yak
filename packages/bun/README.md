# @yaks/bun

What the packages ask of Bun. A package that needs something the web has no API
for imports `#platform`, and its package.json maps that import to this package
under the `bun` condition, so the runtime picks the implementation as it
resolves the import. Only this package and @yaks/node import their runtime's own
modules.

## Exports

| export                                     | what it is                                                         |
| ------------------------------------------ | ------------------------------------------------------------------ |
| `./sqlite`                                 | `engine`: `bun:sqlite` as @yaks/sqlite's engine (@yaks/sql/engine) |
| `./file`                                   | @yaks/node's `./file`: Bun's own `node:` modules are enough        |
| `./process`, `./http`, `./env`, `./timers` | @yaks/node's, for the same reason                                  |

`bun:sqlite` loads only under Bun, so this example does not run with the tests:

```ts ignore
import { engine } from '@yaks/bun/sqlite'
import { equal } from '@yaks/testing'

let db = engine.open(':memory:')
db.exec('create table t (x integer)')
db.prepare('insert into t values (?)').all([7])
equal(db.changes(), 1)

let image = db.serialize() // the database as the bytes of a file
db.exec('delete from t')
db.restore(image)
equal(db.prepare('select x from t').all([]), [{ x: 7 }])

db.close()
equal(db.isOpen(), false)
```

The `Engine`, `Handle` and `Statement` types, and what each method promises, are
in [@yaks/sql/engine](../sql/engine.ts). `open(path, { readOnly, create })`
takes a file, a `file:` URI or `:memory:`. `chunk(bytes)` sets how far the file
grows at a time, and `extension(file)` loads a native extension.

Applications open a database through `@yaks/sqlite/db`, never through this.

`bun:sqlite` has no switch for double-quoted string literals, so on Bun a
double-quoted name in DDL that is no column is read as a string where the other
engines refuse it.

## License

Apache-2.0
