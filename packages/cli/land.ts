// The local CLI can restart its own services after the graph records a landing.
// The land tool alone has no authority to select or restart CLI services.
import { Usage } from './args.ts'
import type { Config } from './config.ts'
import type { Command } from './run.ts'
import type { Schema } from './tool.ts'

type Restart = (units: string[]) => Promise<() => Promise<string>>

/** Add a local restart to a successful landing, without sending restart options
 * to the graph tool. Prepare the restart before Git changes anything. */
export let withRestart = (land: Command, prepare: Restart): Command => ({
  ...land,
  inputSchema: {
    ...land.inputSchema,
    properties: {
      ...(land.inputSchema as Schema | undefined)?.properties,
      restart: {
        type: 'array',
        items: { type: 'string' },
        description:
          'Hand over only these local units after landing and pushing',
      },
    },
  },
  run: async ({ restart, ...args }, c) => {
    if (restart === undefined) return await land.run(args, c)
    let units = (restart as string[]).flatMap((unit) => unit.split(','))
      .map((unit) => unit.trim()).filter(Boolean)
    if (!units.length) throw new Usage('--restart needs at least one unit')
    let start = await prepare(units)
    let code = await land.run({ ...args, 'strict-push': true }, c)
    if (code) return code
    try {
      let said = await start()
      if (c.json || c.tui) c.note(said)
      else c.out(said)
    } catch (error) {
      throw new Error(
        `Branch landed, but restart could not be queued: ${error}`,
      )
    }
    return 0
  },
})

/** Select the process layout of the local graph the CLI is landing against. */
export let restartAfter =
  (config: Config, path: string): Restart => async (units) => {
    let [{ queue, replaced, rolesOf }, { env }] = await Promise.all([
      import('./restart.ts'),
      import('@yaks/process/system'),
    ])
    let runtimeDir = env.get('XDG_RUNTIME_DIR')
    if (!runtimeDir) {
      throw new Usage('yak land --restart needs $XDG_RUNTIME_DIR')
    }
    let only = [...replaced(rolesOf(config), units)]
    return () => queue(runtimeDir, { config: path, only, replace: only })
  }
