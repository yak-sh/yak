# @yaks/node

What the packages ask of Node. A package that needs something the web has no API
for imports `#platform`, and its package.json maps that import to this package
under the `node` condition, so the runtime picks the implementation as it
resolves the import. Only this package and @yaks/bun import their runtime's own
modules.

## Exports

| export     | what it is                                                          |
| ---------- | ------------------------------------------------------------------- |
| `./sqlite` | `engine`: `node:sqlite` as @yaks/sqlite's engine (@yaks/sql/engine) |

```ts ignore
import { engine } from '@yaks/node/sqlite'

let db = engine.open(':memory:')
db.exec('create table t (x)')
db.prepare('select count(*) as n from t').all([]) // [{ n: 0 }]
db.close()
```

Applications open a database through `@yaks/sqlite/db`, never through this.

`node:sqlite` has no file control, so a file on Node grows a page at a time (no
`chunk`).

## License

Apache-2.0
