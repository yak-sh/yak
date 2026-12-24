// Supply one binding's slot through the same plan and output keys as a tool
// answer. Each supply adds a take; its call, zero-dollar answer and choice
// land together, so no runner work is owed.

import type { Actor, Comp, Graph } from '@yaks/graph'
import { signed } from '@yaks/graph/provenance'
import { CallError } from '@yaks/tools/errors'
import type { Vocab } from '@yaks/vocab'
import { outputs } from './answer.ts'
import { step, steps } from './steps.ts'
import {
  buildFor,
  ids,
  type Options,
  outputFor,
  reconcile,
  start,
  subject,
} from './build.ts'

/** One existing artifact for one binding's slot. `for` names the first entity
 * of its outer tuple; ambiguous bindings are refused rather than guessed.
 * `args` keeps provenance beside the frozen binding, without changing its key. */
export type Supply = {
  builder: string
  for: string
  slot: string
  artifact: string
  args?: Comp
}

export let supply = async (
  graph: Graph,
  vocab: Vocab,
  ask: Supply,
  actor: Actor | null,
  options: Omit<Options, 'vocab'> = {},
): Promise<string> => {
  let names = await graph.address([ask.builder, ask.for, ask.artifact])
  let eid = (id: string) => names.get(id) ?? id
  let builder = eid(ask.builder)
  let target = eid(ask.for)
  let artifact = eid(ask.artifact)
  if (!ask.slot) throw new CallError('refused', 'supply needs a slot')
  let [definition, blob] = await graph.get([builder, artifact])
  if (!definition?.builder) {
    throw new CallError('refused', `${ask.builder} is no builder`)
  }
  if (definition.archived) {
    throw new CallError('refused', `${ask.builder} is archived`)
  }
  if (!blob?.artifact) {
    throw new CallError('refused', `${ask.artifact} is no artifact`)
  }
  // Inside the write's transaction, which over a synchronous store answers
  // synchronously (./steps.ts): a Durable Object's commits when it returns.
  let plan = await graph.storage.tx((tx) =>
    steps(function* () {
      let result = yield* step(reconcile(
        tx,
        definition,
        {
          ...options,
          vocab,
          only: [target],
          variant: 'main',
        },
        undefined,
        false,
      ))
      let matches = result.plans.filter((p) => subject(p.binding) == target)
      if (matches.length != 1) {
        throw new CallError(
          'refused',
          `${ask.for} has ${matches.length} bindings of ${ask.builder}; ` +
            'supply needs exactly one',
          matches.length
            ? "Narrow the builder's query until one binding starts with it."
            : "`for` is the entity the first pattern of the builder's query " +
              'matches, in a binding the builder has now.',
        )
      }
      let p = matches[0]
      if (p.build.startsWith('$')) p.build = crypto.randomUUID()
      let [before] = yield* step(tx.get([p.build]))
      p.key = crypto.randomUUID()
      let writes = start(p, before?.build as Comp | undefined, options.eid)
      let [run, call] = writes
      call.call = {
        ...call.call as Comp,
        args: {
          ...ask.args,
          ...(call.call as Comp).args as Comp,
          supplied: true,
        },
      }
      call.execution = { state: 'done' }
      call.cost = { dollars: 0, reported: true }
      let value = {
        outputs: [{
          slot: ask.slot,
          inputs: ids(p.binding),
          components: {},
          artifact,
        }],
        cost: 0,
      }
      writes.push({
        entity: { eid: crypto.randomUUID() },
        result: { call: call.entity.eid, ms: 0 },
      }, {
        entity: { eid: crypto.randomUUID() },
        output: { source: call.entity.eid, value },
      }, ...yield* step(outputs(tx, run, call, value, vocab, false)))
      // Reconciliation also refreshed the immediate builder's dependencies.
      writes.push(
        ...result.writes.filter((row) =>
          row.builder_dep || row.$delete ||
          row.entity.eid == builder && row.builder
        ),
      )
      return { p, writes }
    })
  )
  await graph.apply(signed(plan.writes, actor), { trusted: true })
  let build = await buildFor(graph, builder, JSON.parse(plan.p.match))
  let output = build && await outputFor(graph, build, ask.slot)
  if (!output) throw new Error('supplied output has no output_of owner')
  return output
}
