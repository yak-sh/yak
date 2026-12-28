// The yaks.app side of the feature trial. The platform fixture binds the same
// persona, guide, and tools as a customer's Operator, to an empty space.
import '../../workers/yak/runtime-resolve.ts'
import { type Model, ModelError } from '@yaks/model'
import { operatorMemory } from '@yaks/operator/testing'
import { drain } from '@yaks/operator/operator-drain'
import { receive } from '@yaks/operator/operator-receive'
import { line } from '@yaks/query'
import { actionsOf, ended, limited } from '../../packages/trial/attempt.ts'
import {
  type OperatorDoor,
  type Presentation,
  presentation,
  rehearse,
  type Sat,
} from '../../packages/trial/feature-run.ts'
let { handleChannels } = await import('../../workers/yak/channels-host.ts')
let { preparedPlatform } = await import('../../workers/yak/testing.ts')
let { operating } = await import('../../workers/yak/operator-lent.ts')

/** Run each ask as the owner of a fresh space. No hosted models or stores are used. */
export let operator = (): OperatorDoor => ({
  kind: 'operator',
  run: async (o) => {
    let { dir, env } = preparedPlatform('feature-recall')
    let person = crypto.randomUUID()
    let space = await dir.mint(person, 'recall', 'Recall', {
      'x-yak-person': person,
      'x-yak-role': 'owner',
    })
    let store = operatorMemory()
    let entries = () => store.g.read(line`.entry * .order=entry.seq`)
    let spec = {
      tools: [],
      require: [],
      requests: o.requests,
      output: o.output,
    }
    let { model, held } = limited({ ...o, spec })
    let opening: Presentation | undefined
    let steps: Sat['steps'] = []
    let failed: { error: unknown } | undefined
    let reply: Model = async (req) => {
      if (failed) throw failed.error
      if (opening && o.chosen(actionsOf(await entries()))) {
        throw new ModelError('behavior_limit', 'features reached')
      }
      opening ??= presentation(req)
      try {
        let answered = await model({
          ...req,
          model: o.name,
          effort: o.effort,
          web: false,
        })
        let deferred = req.tools.filter((t) => t.deferred).length
        steps.push({
          inline: req.tools.length - deferred,
          deferred,
          input: answered.usage?.input_tokens,
        })
        return answered
      } catch (error) {
        if (!(error instanceof ModelError) || error.code != 'behavior_limit') {
          failed = { error }
        }
        throw error
      }
    }
    let live = operating(store, env, {
      name: o.name,
      price: { input: 0, output: 0 },
      model: reply,
      machine: () => Promise.resolve(null),
      // A conversation can delegate within this memory store; that work is
      // measured too and sees the same intercepted tools.
      runTool: (tool) => tool.name == 'fork' ? tool.run : rehearse(tool),
    })
    handleChannels(live, env, { chat: () => Promise.resolve({}) })
    try {
      await receive(store, { space, person, channel: 'chat' }, o.say)
      while (
        (await drain(store, undefined, live.watching) ?? Infinity) <= Date.now()
      ) {
        o.signal?.throwIfAborted()
      }
      if (held.passing) throw held.passing
      if (failed) throw failed.error
      if (!opening || !steps.length) {
        throw new Error(
          'No model reply for the Operator trial',
        )
      }
      let said = ended(spec, held, await entries())
      return {
        opening,
        steps,
        actions: said.trace?.actions ?? [],
        reply: said.reply,
        requests: held.requests,
        usage: (said.usage ?? {}) as Record<string, number>,
      }
    } finally {
      await store.close()
    }
  },
})
