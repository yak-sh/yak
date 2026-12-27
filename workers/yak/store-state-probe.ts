// A Store's initial private SQLite bytes, shared by object and graph hosts.
import { PLATFORM_OBJECT } from '@yaks/platform/hosted-children'
import { keyed } from '@yaks/sqlite/beside'
import { writeLog } from '@yaks/sqlite/writes'
import { durable as raw } from '../../packages/durable-object/testing.ts'
import { imaged, type Snapshot } from '../../packages/sqlite/testing.ts'
import { GIT_STORE } from '@yaks/store/door'
import { PLATFORM_STORE } from '@yaks/platform/names'
import type { StoreKind } from '@yaks/store/store-words'
import { shapeOf } from './store-schema.ts'
import { fitOf, KV, passed } from '@yaks/store/store-schema'
import { RULES } from '@yaks/admin/store-rules'
import { born } from '@yaks/store/mover'
import { meant } from './vocab.ts'

// A new test object's installed schema is what a store's first wake leaves:
// the host's private tables, the write log, and the schema pass a wake runs
// (store-schema.ts `passed`), with the print it records, so its first wake
// finds the schema it stands at, as a store's next wake does. A component's
// table is raised by the write that first names it, as in production. Each
// durable() restores private bytes. The platform's two fixed names and an
// app's declaration are schema identity; no app name, actor, entity or
// lineage is copied. The mover's rules stand done in it, as a first wake
// leaves them (graph.ts `#bornMoved`).
let schemas = new Map<string, Snapshot>()
export let durable = (at = '', declaration: string | null = null) => {
  // The object the directory stands in holds the directory's words.
  let name = at == PLATFORM_OBJECT ? PLATFORM_STORE : at
  let kind: StoreKind = name == PLATFORM_STORE
    ? 'directory'
    : name == GIT_STORE
    ? 'git'
    : 'app'
  let shape = shapeOf(kind, declaration)
  let key = JSON.stringify([shape.stamp, declaration, kind])
  let from = schemas.get(key)
  if (!from) {
    let values = {
      schema: shape.stamp,
      fitted: fitOf(null, shape.key, shape.stamp),
      ...(declaration ? { vocab: declaration } : {}),
    }
    if (shape.own) {
      Object.assign(values, { name, kind })
    }
    let defs = meant(declaration).$defs ?? {}
    let at = new Date().toISOString()
    for (
      let [mark, stamp] of born(
        RULES,
        kind,
        (comp) => defs[comp]?.component === true,
        at,
      )
    ) Object.assign(values, { [mark]: JSON.stringify(stamp) })
    from = imaged((d) => {
      keyed(d, KV).raise()
      writeLog(d).raise()
      let { left } = passed(d, shape, null)
      if (left.length) throw left[0]
      keyed(d, KV).setAll(Object.entries(values))
    })
    schemas.set(key, from)
  }
  return raw(from)
}
