// Bind a store's main and branch assemblies to its SQLite tables and indexes.
import { type Effects, effects } from '@yaks/effects'
import { search, snapshotSearch } from '@yaks/fts'
import { type Graph, graph, type GraphBranches } from '@yaks/graph'
import { Refused } from '@yaks/graph/errors'
import type { Assembly, Binding } from '@yaks/host/assembly'
import type { Host } from '@yaks/host'
import { backed } from '@yaks/journal'
import { type Driver, statements } from '@yaks/sql'
import { branchOf, moded, type Opts, printed, storage } from '@yaks/sqlite'
import { numbered } from './manifest-words.ts'
import type { Shape } from './store-schema.ts'

type Open = (error: unknown) => void
let opened = ({ vocab, derived }: Shape, report: Open): Opts => ({
  number: numbered(vocab),
  counts: 'lazy',
  report,
  derived,
})

type Main = Pick<Binding, 'storage' | 'extend'>
/** Bind the main storage, deferring first-version seeding to the host's alarm. */
export let mainStorage = (
  drive: Driver,
  shape: Shape,
  fitted: Shape,
  stood: () => boolean,
  report: Open,
  ready: (store: ReturnType<typeof storage>) => void,
): Main => ({
  storage: (_host, extend, _words, history) => {
    let { vocab, derived } = shape
    let store = storage(drive, vocab, {
      ...opened(shape, report),
      ...history ? { history, paced: true } : {},
      schemaReady: () => stood() || printed(drive, fitted.print),
      over: (layout) => fitted.overFor(layout),
      extend,
      ...vocab.comp('_tx') ? { backed: backed(vocab, derived) } : {},
    })
    ready(store)
    return store
  },
  extend: () => [search(shape.searchable, drive)],
})

type BranchHost = {
  main: Driver
  drive: () => Driver
  opened: Map<number, Graph>
  said: (id: number) => string | undefined | null
  shape: (said: string) => Shape
  plan: (shape: Shape) => Assembly
  graph: (
    options: Parameters<typeof graph>[0],
    shape: Shape,
    said: string | null,
  ) => Graph
  lend: (id: number) => Pick<Binding, 'options' | 'host' | 'staffing' | 'calls'>
  effects: (id: number, shape: Shape, disabled: string[]) => Effects
  bound: (id: number, host: Host) => void
  report: Open
  dropped: (id: number) => void
}

/** Bind each requested branch once. It uses its own words and indexes and
 * can owe work only to the workers it is lent. */
export let branchStorage = (
  host: BranchHost,
  main: { shape: Shape; plan: Assembly },
): NonNullable<Binding['branches']> => {
  let on = (id: number): Graph => {
    let made = host.opened.get(id)
    if (made) return made
    let mode = branchOf(host.main, id)
    if (!mode) throw new Refused(`no branch ${id}`)
    let said = host.said(id) ?? null
    let shape = said ? host.shape(said) : main.shape
    let plan = said ? host.plan(shape) : main.plan
    let { vocab, derived, searchable } = shape
    let loan = host.lend(id)
    let status = derived['session.status']
    let branchDerived = status
      ? { ...derived, 'session.status': { ...status, whole: false } }
      : derived
    let quiet = () =>
      effects(vocab, {
        write: () => Promise.reject(new Error('a branch runs no effects')),
        singleOwner: true,
        startup: 'manual',
        defer: true,
      })
    let bound = plan.bind({
      ...loan,
      storage: (_host, extend, _words, history) =>
        moded(host.drive(), vocab, {
          ...opened(shape, host.report),
          over: (layout) => shape.overFor(layout),
          history: history!,
          derived: branchDerived,
          local: ['effect', 'effect_hour'],
          extend,
        }, mode),
      extend: (
        bound,
      ) => [
        snapshotSearch(searchable, () => statements(bound.storage), derived),
      ],
      effects: (_host, disabled) =>
        loan.staffing ? host.effects(id, shape, disabled) : quiet(),
      graph: (options) => host.graph(options, shape, said),
      unobserved: true,
    })
    host.bound(id, bound.host)
    host.opened.set(id, made = bound.host.graph)
    return made
  }
  return (made): GraphBranches | undefined => {
    let kept = made.storage.branches
    return kept && {
      make: async () => await kept.make(),
      list: async (trash) => await kept.list(trash),
      restore: async (id) => await kept.restore(id),
      changes: async (id) => await kept.changes(id),
      drop: async (id) => {
        host.opened.delete(id)
        await kept.drop(id)
        host.dropped(id)
      },
      on: (id) => Promise.resolve().then(() => on(id)),
    }
  }
}
