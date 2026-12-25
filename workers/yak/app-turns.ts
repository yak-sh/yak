// An app's model turns run by this Worker over the door of the store that owes
// them (./app-relay.ts). The store judges each command and applies each write as
// a person (@yaks/session/turn-door); the providers, the vault and the app's own
// worker are reached from here.
import { readTools } from '@yaks/connector/app-commands'
import type { Handlers } from '@yaks/effects'
import type { Bundle, Comp } from '@yaks/graph'
import { argsOf } from '@yaks/graph/call'
import type { App, Space } from '@yaks/platform/directory-types'
import { effects } from '@yaks/session/model-effects'
import { turnsOver } from '@yaks/session/turn-door'
import { KERNEL } from '@yaks/store/meta'
import type { VocabDoc } from '@yaks/vocab'
import { caught } from '@yaks/workerd/defects'
import { commandAt } from './app-command.ts'
import type { appStore } from './directory.ts'
import type { Env } from './env.ts'
import type { Stored } from './graph.ts'
import { appModels } from './models.ts'
import { declares } from './relay-graph.ts'
import type { Who } from './session.ts'

type Door = ReturnType<typeof appStore>

// A command's own graph acts are its store's to do.
let elsewhere = () => Promise.reject(new Error('the store runs this command'))

/** What an app's store declares now: its manifest and its commands. */
export let declared = async (door: Door) => {
  let [manifest, tools] = await Promise.all([
    declares(door, '/vocab'),
    declares(door, '/tools'),
  ])
  return {
    manifest: JSON.parse(manifest) as VocabDoc,
    tools: readTools(tools),
  }
}

/** The handlers of the turns `at`'s store owes, for one run. */
export let turning = (
  at: Stored,
  { env, space, app, door, manifest, tools }: {
    env: Env
    space: Space
    app: App
    door: Door
  } & Awaited<ReturnType<typeof declared>>,
): Handlers => {
  let turns = turnsOver<Who>((path, init) =>
    door.consume(
      path,
      async (r) => new Response(await r.text(), { status: r.status }),
      init,
      KERNEL,
    )
  )
  let command: Stored['command'] = async (name, def, call, input) => {
    let judged = await turns.command(name, def, call, input)
    if ('answer' in judged) return judged.answer
    let reply = await commandAt(
      env,
      space,
      app,
      judged.caller,
      name,
      def,
      argsOf(call),
      { apply: elsewhere, query: elsewhere },
      {
        call: call.entity.eid,
        at: String((call.created as Comp | undefined)?.at ?? ''),
        source: String(
          (call.call as Comp | undefined)?.source ?? call.entity.eid,
        ),
      },
    )
    return [{
      entity: { eid: '$answer' },
      content: { body: reply.text },
      output: { source: call.entity.eid, value: reply.json ?? reply.value },
    }] as Bundle[]
  }
  let stored: Stored = {
    ...at,
    // A turn signs what it writes, which `/apply` would sign over.
    graph: { ...at.graph, address: turns.address, apply: turns.apply },
    as: turns.as,
    command,
    commands: () => tools,
    manifest: () => manifest,
    broke: (what, error) =>
      void caught(error, { request: what, store: at.name }),
  }
  // Any of this Worker's isolates may run a turn, so each run holds the
  // transcript's lease as itself.
  let holder = crypto.randomUUID()
  return effects(null, {
    store: {
      appModels: () => {
        let models = appModels(stored)
        return models && { ...models, holder }
      },
    },
  })
}
