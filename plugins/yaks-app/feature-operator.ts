// The yaks.app side of the feature trial: the persona, guide and tools of a
// customer's Operator, over a sitting's own space (./feature-space.ts).
import '../../workers/yak/runtime-resolve.ts'
import { evaluator } from '@yaks/code-mode/deno'
import { type Model, ModelError } from '@yaks/model'
import { familyProvider, modelFamilies } from '@yaks/model/app-models'
import { operatorMemory } from '@yaks/operator/testing'
import { drain } from '@yaks/operator/operator-drain'
import { receive } from '@yaks/operator/operator-receive'
import { line } from '@yaks/query'
import type { Action } from '../../packages/trial/behavior.ts'
import { actionsOf, ended, limited } from '../../packages/trial/attempt.ts'
import {
  type OperatorDoor,
  type Presentation,
  presentation,
  type Sat,
} from '../../packages/trial/feature-run.ts'
import { furnish } from './feature-furnish.ts'
import { sittingSpace, within, without } from './feature-space.ts'
let { handleChannels } = await import('../../workers/yak/channels-host.ts')
let { hostedOperatorService } = await import('../../workers/yak/testing.ts')
let serviced = await hostedOperatorService()

// A script's `fs` sends a file's bytes; what it wrote is scored as text.
let written = (args: string): { content?: string } => {
  let { op, base64 } = JSON.parse(args)
  return op == 'write' && typeof base64 == 'string'
    ? { content: new TextDecoder().decode(Uint8Array.fromBase64(base64)) }
    : {}
}

// A script's calls are the Operator's choices too, and no transcript entry
// holds them, so they are heard as the script makes them.
let scripts = (heard: Action[]) => {
  let evaluate = evaluator()
  return (...[modules, bridge, signal]: Parameters<typeof evaluate>) => {
    // An app's test run is no script: its calls are the app's.
    if (!('user.js' in modules)) return evaluate(modules, bridge, signal)
    let hear = async <T extends { isError?: boolean }>(
      name: string,
      args: string,
      call: () => Promise<T>,
      more: Action['args'] = {},
    ) => {
      let action = { name, args: { ...JSON.parse(args), ...more }, ok: false }
      heard.push(action)
      let result = await call()
      action.ok = !result.isError
      return result
    }
    let { file } = bridge
    return evaluate(
      modules,
      {
        ...bridge,
        call: (set, name, args) =>
          hear(name, args, () => bridge.call(set, name, args)),
        ...file
          ? {
            file: (app, args) =>
              hear('app_files', args, () => file(app, args), {
                app,
                ...written(args),
              }),
          }
          : {},
      },
      signal,
    )
  }
}

/** Run each ask as the owner of a fresh space. No hosted models or stores are used. */
export let operator = (): OperatorDoor => ({
  kind: 'operator',
  run: (o) =>
    within(async () => {
      let scripted: Action[] = []
      let own = await sittingSpace({ CODE_MODE: scripts(scripted) })
      let { k, person, space } = own
      let { env } = k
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
        if (opening && o.chosen([...actionsOf(await entries()), ...scripted])) {
          throw new ModelError('behavior_limit', 'features reached')
        }
        opening ??= presentation(req)
        try {
          // The space's accounting takes one submission a call, and a trial's
          // request is sent again when it times out or the network fails.
          await req.onSubmit?.()
          let answered = await without(() =>
            model({
              ...req,
              onSubmit: undefined,
              model: o.name,
              effort: o.effort,
              web: false,
            })
          )
          let deferred = req.tools.filter((t) => t.deferred).length
          steps.push({
            inline: req.tools.length - deferred,
            deferred,
            input: answered.usage?.input_tokens,
          })
          return answered
        } catch (error) {
          if (
            !(error instanceof ModelError) || error.code != 'behavior_limit'
          ) {
            failed = { error }
          }
          throw error
        }
      }
      // The kernel's own calls to the space's Operator, such as a script's
      // task_update, reach this one.
      let service = serviced(env, { person, role: 'owner', space }, {
        name: o.name,
        price: { input: 0, output: 0 },
        model: reply,
        // A helper sent to another model family is answered by this one too:
        // the trial holds no other, and unanswered it would never start.
        providers: Object.fromEntries(
          modelFamilies.map((family) => [familyProvider(family), reply]),
        ),
        machine: () => Promise.resolve(null),
      }, store)
      env.BUILDER = service.binding as typeof env.BUILDER
      let live = service.operator
      handleChannels(live, env, { chat: () => Promise.resolve({}) })
      try {
        await furnish(own, o.say)
        await receive(store, { space, person, channel: 'chat' }, o.say)
        while (
          (await drain(store, undefined, live.watching) ?? Infinity) <=
            Date.now()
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
          actions: [...said.trace?.actions ?? [], ...scripted],
          reply: said.reply,
          requests: held.requests,
          cut: said.cut,
          usage: (said.usage ?? {}) as Record<string, number>,
        }
      } finally {
        await store.close()
        await k.stop()
      }
    }),
})
