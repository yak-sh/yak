// An app store's decision asked in its person's Updates, and closed there once
// it is answered in the app. The host lends the way to the space's Operator.
import { line } from '@yaks/query'
import type { Bundle, Comp, Graph } from '@yaks/graph'
import type { AppAnswer, AppAsking } from './app-decision.ts'

/** The way from an app's store to its space's Updates. */
export type Updates = {
  app: string
  /** post a question or its answer to the space's Operator */
  tell: (message: AppAsking | AppAnswer) => Promise<void>
  /** the person asked where a question names nobody: the space's owner */
  owner: () => Promise<string | null | undefined>
}

let comp = (b: Bundle | undefined, name: string) =>
  b?.[name] as Comp | undefined

let tellAnswer = async (
  g: Graph,
  app: string,
  eid: string,
  tell: Updates['tell'],
) => {
  let [row] = await g.get([eid], ['decision', 'decided', 'cancelled'])
  let decided = comp(row, 'decided')
  if (
    !decided || row.cancelled ||
    typeof comp(row, 'decision')?.question != 'string'
  ) return
  await tell({ app, row: eid, decided })
}

// Who wrote the builder a row is an output of, and through what session.
let stepper = async (g: Graph, row: Bundle): Promise<Comp | undefined> => {
  let build = comp(row, 'built')?.build
  if (!build) return undefined
  let [made] = await g.read(line`.entity.eid=${String(build)}&.build`)
  let builder = comp(made, 'build')?.builder
  if (!builder) return undefined
  let [b] = await g.read(line`.entity.eid=${String(builder)}&.created`)
  return comp(b, 'created')
}

/** The app store's `decision_ask` effect keeps decision `eid` in Updates. */
export let syncing = async (
  g: Graph,
  updates: () => Promise<Updates | null>,
  eid: string,
): Promise<void> => {
  let [row] = await g.get([eid])
  let decision = comp(row, 'decision')
  // An app that declared its own `decision` before the platform did keeps
  // it, and its rows ask nothing.
  if (typeof decision?.question != 'string' || row.cancelled) return
  let at = await updates()
  if (!at) return
  let { app, tell } = at
  let decided = comp(row, 'decided')
  if (decided) {
    await tell({ app, row: eid, decided })
    return
  }
  let assignee = comp(row, 'filed')?.assignee
  let { by: to, via } = assignee
    ? { by: assignee, via: undefined }
    : await stepper(g, row) ?? { by: await at.owner(), via: undefined }
  if (!to) {
    throw new Error(`decision ${eid} has nobody to ask: its space has no owner`)
  }
  await tell({
    to: String(to),
    ...(via ? { via: String(via) } : {}),
    app,
    row: eid,
    title: String(comp(row, 'doc')?.title ?? decision.question),
    decision,
  })
  // An answer may have reached the Operator while the question was in flight.
  await tellAnswer(g, app, eid, tell)
}
