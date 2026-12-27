// Lend the roster of a caller's apps (@yaks/connector/app-roster) this Worker's
// stores, declarations, vocabulary and directory.
import { appRoster } from '@yaks/connector/app-roster'
import { declarationsFor } from './declaration.ts'
import { listCommands, reachable, toolsOf } from './declared.ts'
import { vocabAt } from './reach.ts'
import { meta } from './speaks.ts'
import type { Ctx } from './tools.ts'
import { meant, shapeOf } from './vocab.ts'

export let { listed, appEntry, told, standing } = appRoster<Ctx>({
  meant,
  shapeOf,
  reachable,
  vocab: ({ env }, space, app) => vocabAt(env, space, app),
  tools: ({ env }, space, app) => toolsOf(env, space, app),
  declared: ({ env }, ...asked) => declarationsFor(env, ...asked),
  commands: (ctx, at) => listCommands(ctx, at),
  memories: ({ env }) => (...asked) => meta(env).query(...asked),
})
