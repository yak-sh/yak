# @yaks/bun

What the packages ask of Bun. A package that needs something the web has no API
for imports `#platform`, and its package.json maps that import to this package
under the `bun` condition, so the runtime picks the implementation as it
resolves the import. Only this package and @yaks/node import their runtime's own
modules.

## Exports

| export     | what it is                                                         |
| ---------- | ------------------------------------------------------------------ |
| `./sqlite` | `engine`: `bun:sqlite` as @yaks/sqlite's engine (@yaks/sql/engine) |

```ts ignore
import { engine } from '@yaks/bun/sqlite'

let db = engine.open(':memory:')
db.exec('create table t (x)')
db.prepare('select count(*) as n from t').all([]) // [{ n: 0 }]
db.close()
```

Applications open a database through `@yaks/sqlite/db`, never through this.

`bun:sqlite` has no switch for double-quoted string literals, so on Bun a
double-quoted name in DDL that is no column is read as a string where the other
engines refuse it.

## License

Apache-2.0
