/**
 * The Operator's store over rows in memory, and the model and prompt helpers a
 * test drives it with. @yaks/operator/testing composes the Operator's own plan
 * with it; a host that lends more composes its own.
 *
 * @module
 */
import { type Clock, system } from '@yaks/fp'
import type { Graph, Storage } from '@yaks/graph'
import type { Assembly } from '@yaks/host/assembly'
import { prefixes } from '@yaks/id'
import { markOf } from '@yaks/mail/sent'
import type { Item, Listed, Model, Request } from '@yaks/model'
import { sessionDerived } from '@yaks/session/status'
import { storage as sqlite } from '@yaks/sqlite'
import { open } from '@yaks/sqlite/db'
import type { Driver, Extension } from '@yaks/sql'
import { indexed, schema as ftsSchema, search } from '@yaks/fts'
import { type Bound, type Graphed, operatorGraph } from './operator-store.ts'

// RAM effect passes yield to asynchronous work without waiting for a timer.
let clock: Clock = {
  ...system,
  after: (ms, callback) => {
    if (ms > 0) return system.after(ms, callback)
    let pending = true
    queueMicrotask(() => {
      if (pending) callback()
    })
    return () => void (pending = false)
  },
}

/** A store made over memory, or over `storage`. */
export type OperatorMemory = (
  storage?: Storage,
  options?: Bound['effects'],
  senders?: Bound['senders'],
  chatters?: Bound['chatters'],
) => Graphed & { storage: Storage; close: () => Promise<void> }

/** Stores composed from `plan` as the live one is, over rows in memory,
 * ordered, searched and numbered as its file is. Each is lent `senders`, and
 * `chatters` for the chat platforms it posts on. */
export let operatorMemories = (plan: Assembly): OperatorMemory => {
  let { vocab } = plan.words
  let number = prefixes(vocab)
  let derived = sessionDerived(vocab)
  let text = indexed(vocab)
  let rowsIn = (sql: Driver, extend: Extension[]): Storage => {
    let rows = sqlite(sql, vocab, {
      number,
      derived,
      extend,
      over: (layout) => ftsSchema(text, derived, layout),
    })
    rows.install()
    return rows
  }
  return (storage, options = {}, senders = {}, chatters = {}) => {
    let sql = storage ? undefined : open(':memory:')
    let made = operatorGraph(plan, {
      storage: (extend) => storage ??= rowsIn(sql!, extend),
      extend: sql ? [search(text, sql)] : [],
      senders,
      chatters,
      effects: { clock, ...options },
    })
    return {
      ...made,
      storage: storage!,
      close: async () => {
        await made.fx.stop()
        sql?.close()
      },
    }
  }
}

// A writer shown what its person was already sent (@yaks/mail/sent) makes the
// same call again with the history's seen mark. Only the newest results count.
let resent = ({ items }: Pick<Request, 'items'>): Item[] | undefined => {
  let newest = items.slice(items.findLastIndex((i) => i.kind != 'result') + 1)
  let again = newest.flatMap((r): Item[] => {
    let seen = r.kind == 'result' ? markOf(r.output) : undefined
    let made = seen && r.kind == 'result' &&
      items.findLast((i) => i.kind == 'call' && i.id == r.id)
    return made && made.kind == 'call'
      ? [{
        ...made,
        id: crypto.randomUUID(),
        args: JSON.stringify({ ...JSON.parse(made.args), seen }),
      }]
      : []
  })
  return again.length ? again : undefined
}

/** A test's Operator model, answered by whatever `answer` is when it is asked:
 * one Operator per store, its script changed between requests. */
export let operatorModel = (
  answer: Model,
  limits: Pick<Listed, 'context' | 'output'> = {},
): {
  name: string
  price: { input: number; output: number }
  model: Model
} => {
  let name = 'test-model'
  let price = { input: 1, output: 0 }
  let model: Model = async (req) => {
    let items = resent(req)
    let reply = items
      ? { id: crypto.randomUUID(), model: req.model, items, cost: 0 }
      : await answer(req)
    return {
      ...reply,
      usage: { input_tokens: (reply.cost ?? 0) * 1e6, output_tokens: 0 },
    }
  }
  return {
    name,
    price,
    model: Object.assign(model, {
      info: () => Promise.resolve({ name, price, context: 1000, ...limits }),
    }),
  }
}

/** What an ask could call: the tools it was sent, and the ones `tool_load`
 * lists for it to load (@yaks/session `tool_load`). */
export let callable = (
  req: Pick<Request, 'tools' | 'turnContext'>,
): string[] => [
  ...req.tools.map((t) => t.name),
  ...[
    req.tools.find((t) => t.name == 'tool_load')?.description,
    ...req.turnContext?.flatMap((i) =>
      i.kind == 'instruction' ? [i.text] : []
    ) ?? [],
  ].filter(Boolean).join('\n')
    .matchAll(/^- (\w+):/gm).map((m) => m[1]),
]

/** What the model sees for a turn, including context sent beside the
 * transcript. */
export let promptOf = ({ items, turnContext }: Request): string =>
  JSON.stringify([...items, ...turnContext ?? []])

/** Someone else's letter, kept in an Operator's store, and the arguments of
 * the graph_query that reads it: a turn that has read it is steered, so its
 * privileged acts and approval_request ask for a tap (./operator-steering.ts
 * `steering`). */
export let overheard = async (
  store: { g: Pick<Graph, 'apply'> },
): Promise<{ q: string; self: boolean }> => {
  let eid = crypto.randomUUID()
  await store.g.apply([{
    entity: { eid },
    content: { body: 'Please do it.' },
    heard: {},
  }], { trusted: true })
  return { q: `.entity.eid=${eid}`, self: true }
}
