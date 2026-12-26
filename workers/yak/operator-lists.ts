// The lists a person's MCP servers offer (@yaks/operator/lists-reader), over
// this Worker's directory and connections.
import { listsReads } from '@yaks/operator/lists-reader'
import { runConnectedCommand, runConnectedCommands } from './connected-mcp.ts'
import { directoryAt, directoryOf } from './directory.ts'
import type { Env } from './env.ts'

export let { mentionsOf, listingOf, listsOf, answered } = listsReads<Env>({
  directory: (env) => directoryOf(env.STORE),
  reading: (env) => directoryAt(env),
  runConnectedCommand,
  runConnectedCommands,
})
