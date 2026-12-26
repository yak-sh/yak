// An app's commands run by this Worker for a store that owes them, by a turn
// (./app-relay.ts) or a recorded call (./app-calls.ts). The store judges the
// caller and does a command that needs only its graph (@yaks/session/turn-door);
// one that calls the app's own worker runs here.
import type { Bundle, Comp } from '@yaks/graph'
import { argsOf } from '@yaks/graph/call'
import type { App, Space } from '@yaks/platform/directory-types'
import { type Turns, turnsOver } from '@yaks/session/turn-door'
import { commandAt } from './app-command.ts'
import type { appStore } from './directory.ts'
import type { Env } from './env.ts'
import type { Stored } from './graph.ts'
import { reaching } from '@yaks/store/store-graph'
import type { Who } from '@yaks/platform/caller'

// A command's own graph acts are its store's to do.
let elsewhere = () => Promise.reject(new Error('the store runs this command'))

/** A store's turns over its door, and its commands. */
export let commanding = (
  { env, space, app, door }: {
    env: Env
    space: Space
    app: App
    door: ReturnType<typeof appStore>
  },
): { turns: Turns<Who>; command: Stored['command'] } => {
  let turns = turnsOver<Who>(reaching(door))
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
  return { turns, command }
}
