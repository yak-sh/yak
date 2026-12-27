// Lend each app's own MCP door (@yaks/connector/app-mcp-door) this Worker's
// sign-in, commands and uploads.
import { appMcp as door } from '@yaks/connector/app-mcp-door'
import { commandAt, toolsOf } from './app-command.ts'
import { asking } from './asking.ts'
import type { Env } from './env.ts'
import { keepArtifact } from './sale-bindings.ts'

export let appMcp = door<Env>({
  caller: async (env, req, dir, resource) =>
    (await asking(env, req, undefined, dir, resource)).who,
  tools: toolsOf,
  run: commandAt,
  keep: keepArtifact,
})
