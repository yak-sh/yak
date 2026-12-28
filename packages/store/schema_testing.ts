import type { App, Space } from '@yaks/platform/directory-types'
import { releaseOf } from '@yaks/platform/platform-helpers'
import type { Declaration } from './declaration.ts'
// A Store's initial private SQLite bytes, shared by object and graph hosts.
import { keyed } from '@yaks/sqlite/beside'
import { writeLog } from '@yaks/sqlite/writes'
import { durable as raw } from '../durable-object/testing.ts'
import { imaged, type Snapshot } from '../sqlite/testing.ts'
import type { StoreKind } from './store-words.ts'
import { fitOf, KV, passed, type ShapeOf } from './store-schema.ts'
import { born, type Rule } from './mover.ts'
import type { VocabDoc } from '@yaks/vocab'

// A new test object's installed schema is what a store's first wake leaves:
// the host's private tables, the write log, and the schema pass a wake runs
// (store-schema.ts `passed`), with the print it records, so its first wake
// finds the schema it stands at, as a store's next wake does. A component's
// table is raised by the write that first names it, as in production. Each
// durable() restores private bytes. The platform's two fixed names and an
// app's declaration are schema identity; no app name, actor, entity or
// lineage is copied. The mover's rules stand done in it, as a first wake
// leaves them (graph.ts `#bornMoved`).
export let durableSchemas = (
  shapeOf: ShapeOf,
  meant: (declaration: string | null) => VocabDoc,
  rules: Rule[],
) => {
  let schemas = new Map<string, Snapshot>()
  return (name: string, kind: StoreKind, declaration: string | null) => {
    let shape = shapeOf(kind, declaration)
    let key = JSON.stringify([
      shape.stamp,
      declaration,
      shape.own ? name : kind,
    ])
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
          rules,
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
}

/** Keep what a deploy would write beside a fixture's chosen release. */
export let declaring = <E>(
  keep: (
    env: E,
    space: Space,
    app: App,
    release: string,
    value: Declaration,
  ) => Promise<void>,
) =>
(
  env: E,
  space: Space,
  app: App,
  value: Declaration = { vocab: {}, tools: {} },
) => keep(env, space, app, releaseOf(app), value)
