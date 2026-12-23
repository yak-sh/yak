/**
 * Requests an older release queued for its `operator_receive` effect, which no
 * longer runs. Each is given an arrival beside it, which the `operator_arrive`
 * effect takes in, and its old run goes in the same commit. Selected by the
 * runs themselves, so ones queued on a rollback are picked up too.
 *
 * @module
 */
import type { Graph } from '@yaks/graph'
import { line } from '@yaks/query'
import { arriving } from './operator-arrival.ts'

/** Move every request still queued, before the pool works. */
export let queuedRequests = async (g: Graph) => {
  for (;;) {
    let runs = await g.read(
      line`.effect.handler=operator_receive&.effect.state=pending&.limit=50&.fields=effect.target`,
    )
    if (!runs.length) return
    let ids = new Set(
      runs.map((b) => String((b.effect as { target: string }).target)),
    )
    let rows = await g.get([...ids], [
      'operator_request',
      'operator_arrival',
      'created',
    ])
    await g.apply([
      ...rows.flatMap((b) =>
        b?.operator_request && !b.operator_arrival ? [arriving(b)] : []
      ),
      ...runs.map((b) => ({ entity: b.entity, $delete: true as const })),
    ], { trusted: true })
  }
}
