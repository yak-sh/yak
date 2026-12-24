import * as system from '@yaks/process/system'
// The concrete host's operations are tools beside its plugins' tools, without
// making a config load its own CLI as a plugin.
import type { NamedTool } from '@yaks/graph'
import { argsOf } from '@yaks/graph/call'
import type { Host } from '@yaks/host'
import { CallError } from '@yaks/tools/errors'
import { said } from '@yaks/tools/result'
import { toolsIn } from '@yaks/vocab/tools'
import doc from './vocab.json' with { type: 'json' }
import { toolHelp } from './show.ts'
import { commandFor, GLOBALS } from './run.ts'
import { reported, unknownIn } from './named.ts'
import type { RestartOptions } from './restart.ts'

export let definitions = toolsIn([doc])

/** What a restart is queued with: the config the host was read from, and the
 * command boundary it queues through. */
export type Operating = {
  config?: string
  runtimeDir?: string
  run?: RestartOptions['run']
}

export let operations = (
  host: Pick<Host, 'tools'>,
  options: Operating = {},
): NamedTool[] =>
  definitions.map((tool) => ({
    ...tool,
    name: tool.name!,
    run: async (call) => {
      if (tool.name == 'restart' || tool.name == 'restarted') {
        let runtimeDir = options.runtimeDir ??
          system.env.get('XDG_RUNTIME_DIR')
        if (!runtimeDir) {
          throw new CallError(
            'config',
            `${tool.name} needs $XDG_RUNTIME_DIR`,
          )
        }
        let { queue, restarted } = await import('./restart.ts')
        if (tool.name == 'restarted') {
          let since = Date.parse(String(argsOf(call).since))
          let last = await restarted(runtimeDir, since)
          let answer = said(
            call,
            last?.said ?? 'No restart since has finished.',
          )
          return [{
            ...answer,
            output: { source: call.entity.eid, value: { live: !!last } },
          }]
        }
        return [said(
          call,
          await queue(runtimeDir, {
            config: options.config,
            replace: argsOf(call).replace as string[] | undefined,
          }, options.run),
        )]
      }
      let words = (argsOf(call).words ?? []) as string[]
      let tools = host.tools
      let check = argsOf(call).check
      if (typeof check == 'string') {
        let found = unknownIn(check, tools, GLOBALS.properties)
        return [said(
          call,
          found.map((u) => reported(u)).join('\n') ||
            'Every `yak` command shown is a command.',
        )]
      }
      if (!words.length) {
        return [said(call, tools.map((t) => t.name).join('\n'))]
      }
      let found = commandFor(tools, words)
      if (!found) {
        let group = tools.filter((t) => words.length == 1 && t.noun == words[0])
        if (group.length) {
          return [said(call, group.map((t) => t.name).join('\n'))]
        }
        throw new CallError(
          'arguments',
          `No tool named ${words.join(' ')}`,
        )
      }
      return [said(call, toolHelp(found.verb))]
    },
  }))
