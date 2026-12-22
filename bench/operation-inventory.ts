/** What this box offers and which of it a bench times, read from the plugins'
 * declarations without opening a graph. A measured name is one way of asking
 * an operation, not every variant of its arguments.
 *
 *   deno run -A bench/operation-inventory.ts [yak.json] */
import { declarations } from '../packages/cli/declarations.ts'
import { type Config, read } from '../packages/cli/config.ts'
import { starter } from '../packages/cli/init.ts'
import { BOUNDARY_NAMES } from './operation-boundaries.ts'
import { OPERATION_FAMILIES } from './operation-commands.ts'
import { PERSON } from './operation-corpus.ts'
import { toolOf } from './operation-host.ts'
import { RECORD_NAMES } from './operation-records.ts'
import { SESSION_NAMES } from './operation-sessions.ts'

// person-commands times these.
let PERSONAL = ['task_list', 'graph_query', 'graph_show', 'graph_apply']

export let inventory = async (
  config: Config = {
    ...starter(PERSON),
    plugins: [...starter(PERSON).plugins!, '@yaks/sqlite'],
  },
) => {
  let said = await declarations(config, true)
  let { TOOLS } = await import('../packages/cli/main.ts')
  let tools = said.tools.map((tool) => tool.name).sort()
  let measured = new Set([
    ...PERSONAL,
    ...[
      ...OPERATION_FAMILIES,
      ...[...RECORD_NAMES, ...SESSION_NAMES, ...BOUNDARY_NAMES]
        .map((name) => name.split('/')[1]),
    ].map(toolOf),
  ])
  let controls = said.controls.flatMap(({ value }) =>
    value?.commands?.map((c) => c.name) ?? []
  )
  return {
    tools,
    cli: [...new Set([...TOOLS.map((t) => t.name), ...controls, ...tools])]
      .sort(),
    httpTools: said.tools.filter((t) =>
      !t.surfaces || t.surfaces.includes('mcp')
    ).map((t) => t.name),
    measuredTools: tools.filter((name) => measured.has(name)),
    unmeasuredTools: tools.filter((name) => !measured.has(name)),
  }
}

if (import.meta.main) {
  let config = Deno.args[0] ? read(Deno.args[0]) : undefined
  console.log(JSON.stringify(await inventory(config), null, 2))
}
