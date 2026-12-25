// The effects that keep a running app's bindings the connections it uses
// (./vocab/connection-binding.vocab.json), over a host that binds them.
import type { Handlers } from '@yaks/effects'
import type { Bundle, Comp, ReadTx } from '@yaks/graph'
import { token } from '@yaks/graph/sha256'
import { Stale } from '@yaks/graph/errors'
import { locks } from '@yaks/fp'
import { line } from '@yaks/query'
import { updateBindings } from './graph.ts'

// A platform that delivers credentials to running apps records one request per
// app. Only the app id is needed. Each attempt reads today's links and vault.
export let bindingEffects = (
  bind: (app: string, gone: string[]) => Promise<void>,
): Handlers => {
  let lock = locks()
  let requests = async (links: Bundle[], tx: ReadTx) => {
    let apps = [
      ...new Set(links.flatMap((b) => {
        let edge = b.edge as Comp | undefined
        return edge?.from && !(b.uses as Comp)?.each ? [String(edge.from)] : []
      })),
    ]
    if (!apps.length) return []
    return (await tx.get(apps, ['app'])).flatMap(({ entity, app }) =>
      app ? [updateBindings(entity.eid)] : []
    )
  }
  return {
    connection_sealed: async ({ entity }, tx, write) => {
      let [current] = await tx.get([entity.eid], [
        'connection',
        'secret',
        'provisional',
        'failed',
      ])
      if (
        !current?.connection || !current.secret || current.provisional ||
        current.failed
      ) return
      let links = await tx.read(line`.edge.to=${entity.eid}&.uses&.edge`)
      let rows = await requests(links, tx)
      if (rows.length) await write(rows)
    },
    connection_limited: async ({ entity }, tx, write) => {
      let links = await tx.read(line`.edge.to=${entity.eid}&.uses&.edge`)
      let rows = await requests(links, tx)
      if (rows.length) await write(rows)
    },
    connection_linked: async ({ entity }, tx, write) => {
      let links = await tx.get([entity.eid], ['edge', 'uses'])
      let rows = await requests(links.filter((b) => b.uses), tx)
      if (rows.length) await write(rows)
    },
    bind_connections: ({ entity }, tx, _write, attempt) =>
      lock(entity.eid, async () => {
        let [app] = await tx.get([entity.eid], ['connection_binding'])
        let previous = app?.connection_binding as {
          request: string
          gone?: string[]
          count: number
          next?: string
        } | undefined
        if (!previous) return
        if (!attempt?.perform) {
          throw Error('Binding an app needs a durable effect pool')
        }
        await attempt.perform({
          previous,
          tries: 12,
          backoff: { baseMs: 5_000, capMs: 300_000 },
          run: () => bind(entity.eid, previous.gone ?? []),
          record: ({ state, attempt }) => ({
            connection_binding: state == 'succeeded' ? null : {
              count: attempt.count,
              next: attempt.next,
            },
            $was: { connection_binding: { request: token(previous.request) } },
          }),
        }).catch((error) => {
          // A newer request already owes an update with the current links.
          if (
            !(error instanceof Stale && error.eid == entity.eid &&
              error.comp == 'connection_binding')
          ) throw error
        })
      }),
  }
}
