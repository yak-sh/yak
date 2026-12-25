// The tools of the graph a config names that are offered on a command line,
// as the subcommands a person types: the list `cli` gathers when the command
// named a config (run.ts `more`). They are read off the plugins' words
// (./words.ts) and their terminal controls (`./cli`), so listing them opens
// nothing and loads none of the code that opens a graph: a usage page, a help
// page and a mistyped word cost a command no more than the declarations. The
// one a command line runs is asked of the `yak serve` running over that graph
// (./warm.ts), and only where none can answer it imports the code that opens
// the graph here (./local.ts).

import { filesGiven } from '@yaks/blob/fields'
import { type Config, implied, subpath } from './config.ts'
import { stacked } from './stack.ts'
import type { CliFacet } from './host.ts'
import { type Declarations, declarations } from './declarations.ts'
import { prepare } from './prepare.ts'
import type { Command, Ctx } from './run.ts'
import { traceCommand } from './trace_control.ts'
import { shortLived, slow, waiting } from './slow.ts'
import { warm } from './warm.ts'
import { restartAfter, withRestart } from './land.ts'
import { nounsIn } from '@yaks/vocab/nouns'
import cliDoc from './vocab.json' with { type: 'json' }

/** The one-line description of each command group: the groups this program's
 * own commands declare (./vocab.json), and the ones the graph a config names
 * declares. */
export let nouns = async (c: Ctx): Promise<Record<string, string>> => ({
  ...nounsIn([cliDoc]),
  ...c.config
    ? (await declarations(implied((await stacked(c.config)).config), true))
      .nouns
    : {},
})

/** What a listing read before any graph was open: the config, its plugins'
 * words, and the terminal controls each plugin's `./cli` holds, beside the
 * plugin it came from. */
export type Listing = {
  config: Config
  said: Declarations
}

/** The subcommands of the graph `c.config` names: `yak trace`, its plugins'
 * terminal controls, then every tool it offers on a command line. */
export let commands = async (c: Ctx): Promise<Command[]> => {
  let { config, lent } = await stacked(c.config!)
  let said = await declarations(implied(config), true)
  let listing: Listing = { config, said }
  let local = (
    command: Pick<Command, 'name' | 'roles'>,
    selected?: readonly [plugin: string, facet: 'cli' | 'tools'],
  ) => prepare(config, command, selected, !c.json)
  let tools = said.tools.map((declared) => {
    let run = async (args: Record<string, unknown>): Promise<number> => {
      let files =
        Object.keys(filesGiven(declared.inputSchema ?? {}, args)).length
      // A file is its reader's to open, and a wait keeps the process its
      // caller can stop.
      if (
        c.server &&
        (files || !shortLived(declared) || waiting(declared.name, args))
      ) return c.server.leave()
      let plugin = said.owners[declared.name]
      let control = said.controls.find((v) => v.plugin == plugin)?.value
      if (control?.tools?.includes(declared.name)) {
        if (c.server) return c.server.leave()
        let cli = await subpath<CliFacet>(plugin, 'cli')
        let code = await cli?.tools?.[declared.name]?.(args, {
          ...c,
          report: async (error, context) => {
            let { reporter } = await import('./report.ts')
            await reporter(config)(error, context)
          },
          graph: async (use) => {
            let { compose } = await import('./host.ts')
            let host = await compose(
              { ...config, duties: false },
              ['graph'],
              undefined,
              { ...lent, process: false },
            )
            try {
              return await use(host.graph)
            } finally {
              await host.close()
            }
          },
        })
        if (code !== undefined) return code
      }
      if (!c.server || c.server.fetch) {
        let code = await warm(c, config, declared, args, c.server?.fetch)
        if (code !== undefined) return code
      }
      if (c.server?.fetch || c.server && !declared.readOnly) {
        return c.server.leave()
      }
      let tool = files
        ? { ...declared, roles: [...declared.roles ?? [], 'web'] as const }
        : declared
      let ended = await (await local(tool)).tool(c, tool, args, listing)
      if (!c.server && declared.readOnly && c.config) {
        let { freezing } = await import('./runtime.ts')
        await freezing(c.config).catch((error) => c.note(`yak: ${error}`))
      }
      return ended
    }
    let tracked = config.tracker && shortLived(declared)
    return {
      ...declared,
      globals: said.controls.find(({ plugin }) =>
        plugin == said.owners[declared.name]
      )?.value?.globals?.[declared.name],
      // Tools that hold a terminal or serve another role can stay up by design.
      run: (args: Record<string, unknown>) =>
        tracked && !c.tui
          ? slow(
            declared.name,
            args,
            () => run(args),
            async (name, ms, measurements) => {
              let { reporter, revision } = await import('./report.ts')
              await reporter(config, undefined, revision())(
                new Error(`yak ${name} took over one second`),
                {
                  level: 'warning',
                  silent: true,
                  fault: `yak-slow:${name}`,
                  tags: { ...measurements, command: name, ms },
                },
              )
            },
            undefined,
            c.started,
          )
          : run(args),
    }
  })
  let controls: Command[] = said.controls.flatMap(({ plugin, value }) =>
    (value?.commands ?? []).map((declared, i) => ({
      ...declared,
      run: async (args: Record<string, unknown>, context: Ctx) => {
        let ready = await local(declared, [plugin, 'cli'])
        let control = (await subpath<CliFacet>(plugin, 'cli'))!.commands![i]
        return ready.control(
          context,
          declared,
          control.run,
          args,
          listing,
        )
      },
    }))
  )
  // A control of this terminal runs in the process that holds it.
  let held = (command: Command): Command =>
    c.server ? { ...command, run: c.server.leave } : command
  return [
    held(traceCommand(config)),
    ...controls.map(held),
    ...tools.map((tool) =>
      tool.name == 'land' && said.owners.land == '@yaks/git'
        ? withRestart(tool, c.server?.leave ?? restartAfter(config, c.config!))
        : tool
    ),
  ]
}
