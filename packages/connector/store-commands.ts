// An app's commands run outside the store that owes them, for a turn or a
// recorded call (./store-calls.ts). The store judges the caller and does a
// command that needs only its graph (@yaks/session/turn-door); one that calls
// the app's own worker runs here.
import type { Bundle, Comp } from '@yaks/graph'
import { argsOf } from '@yaks/graph/call'
import type { Who } from '@yaks/platform/caller'
import type { App, Space } from '@yaks/platform/directory-types'
import { type Turns, turnsOver } from '@yaks/session/turn-door'
import type { ToolDef } from '@yaks/tools/declared'
import type { Reply } from './app-command.ts'
import type { AppCommands } from './app-command-run.ts'

/** An app's store, reached over its door. */
export type StoreAt<E> = {
  env: E
  space: Space
  app: App
  go: Parameters<typeof turnsOver>[0]
}

/** Runs a recorded call of a command as its judged caller. */
export type StoreCommand = (
  name: string,
  def: ToolDef,
  call: Bundle,
  input: Bundle,
) => Promise<Bundle[]>

// A command's own graph acts are its store's to do.
let elsewhere = () => Promise.reject(new Error('the store runs this command'))

/** A command's text and value as an answer to its recorded call. */
export let commandAnswer = (call: Bundle, reply: Reply): Bundle[] => [{
  entity: { eid: '$answer' },
  content: { body: reply.text },
  output: { source: call.entity.eid, value: reply.json ?? reply.value },
}]

/** A store's turns over its door, and its commands. */
export let storeCommands = <E>(commandAt: AppCommands<E>['commandAt']) =>
(
  { env, space, app, go }: StoreAt<E>,
): { turns: Turns<Who>; command: StoreCommand } => {
  let turns = turnsOver<Who>(go)
  let command: StoreCommand = async (name, def, call, input) => {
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
    return commandAnswer(call, reply)
  }
  return { turns, command }
}
