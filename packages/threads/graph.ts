import type { Clock } from '@yaks/fp'
import type {
  Access,
  Bundle,
  Eid,
  Match,
  ReadOpts,
  Taken,
  WriteOpts,
} from '@yaks/graph'
import { Refused, Stale } from '@yaks/graph/errors'
import { type Port, type PortLink, portLink } from '@yaks/sync/port'
import type { Vocab } from '@yaks/vocab'

/** An error as a value a port can carry: its name, message, stack and own
 * properties, which {@link decodeError} restores. Error identity matters:
 * losing a claim is a Stale refusal, not a failed run. */
export let encodeError = (cause: unknown): {
  name: string
  message: string
  stack?: string
  details: Record<string, unknown>
} => {
  let error = cause instanceof Error ? cause : new Error(String(cause))
  return {
    name: error.name,
    message: error.message,
    stack: error.stack,
    details: { ...error },
  }
}
/** The error {@link encodeError} encoded. */
export let decodeError = (value: unknown): Error => {
  let e = value as {
    name: string
    message: string
    stack?: string
    details: Stale
  }
  let error = e.name == 'Stale'
    ? new Stale(
      e.details.eid,
      e.details.comp,
      e.details.prop,
      e.details.current,
    )
    : e.name == 'Refused'
    ? new Refused(e.message)
    : new Error(e.message)
  return Object.assign(error, e.details, { name: e.name, stack: e.stack })
}

/** Serve this graph's authoritative operations to trusted code on a port.
 * The caller owns the port. Every write enters this graph's apply pipeline,
 * but for the bookkeeping it drops (@yaks/graph `Graph.drop`). */
export let serve = (port: Port, graph: Access): PortLink =>
  portLink(port, {
    encodeError,
    receive: (method, value) => {
      let args = value as unknown[]
      switch (method) {
        case 'read':
          return graph.read(...args as [Taken, ReadOpts?])
        case 'rows':
          return graph.rows(...args as [Taken, ReadOpts?])
        case 'get':
          return graph.get(...args as [Eid[], string[]?, ReadOpts?])
        case 'apply':
          return graph.apply(...args as [Bundle[], WriteOpts?])
        case 'book':
          return graph.book(...args as Parameters<Access['book']>)
        case 'outside.read':
          return graph.outside.read(...args as [Taken, ReadOpts?])
        case 'outside.get':
          return graph.outside.get(...args as [Eid[], string[]?])
        // A graph that keeps no deletion time offers no graves.
        case 'outside.buried':
          return graph.outside.buried?.(
            ...args as [string, { after?: string; limit: number }],
          ) ?? { eids: [] }
        case 'outside.bindings': {
          if (!graph.outside.bindings) {
            throw new Error('this graph evaluates no bindings')
          }
          return graph.outside.bindings(
            ...args as [Match[], Bundle[], string[]],
          )
        }
        default:
          throw new Error(`unknown graph request: ${method}`)
      }
    },
  })

/** Authoritative graph access whose port link can be released. */
export type Remote = Access & { close: () => void }

/** A thread's graph access, without a replica or a second write pipeline.
 * Load the same vocabulary here as on the owning graph. Requests time out
 * after 30 seconds unless `timeout` overrides the deadline in milliseconds. */
export let remote = (
  port: Port,
  vocab: Vocab,
  options: { timeout?: number; clock?: Clock } = {},
): Remote => {
  let link = portLink(port, { ...options, decodeError })
  let ask = <T>(method: string, args: unknown[]): Promise<T> =>
    link.request(method, args) as Promise<T>
  return {
    vocab,
    read: (...args) => ask('read', args),
    rows: (...args) => ask('rows', args),
    get: (...args) => ask('get', args),
    apply: (...args) => ask('apply', args),
    book: (...args) => ask('book', args),
    outside: {
      read: (...args) => ask('outside.read', args),
      get: (...args) => ask('outside.get', args),
      bindings: (...args) => ask('outside.bindings', args),
      buried: (...args) => ask('outside.buried', args),
    },
    close: () => link.close(),
  }
}
