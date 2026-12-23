import { description, feedback } from '@yaks/feedback'
import type { NamedTool } from '@yaks/graph'
import { argsOf, who } from '@yaks/graph/call'
import { minted } from '@yaks/graph/identity'
import type { Host } from '@yaks/host'
import { said, TOLD, worded } from '@yaks/tools/result'
import { valued, valueIn } from '@yaks/tools/value'
import { pinned } from './release.ts'
import { doorUrl } from './rpc.ts'
import type { Command } from './run.ts'
import { expectKnocks } from './knocks.ts'

let declaration = {
  name: feedback.name,
  title: 'Send feedback about yak',
  description: description +
    ' Sign in with yak auth yaks.app to keep the thread under your account. ' +
    'If signed out, save the private receipt to read replies to the same thread.',
  destructive: feedback.destructive,
  openWorld: feedback.openWorld,
  positional: ['text'],
  inputSchema: { ...feedback.input, additionalProperties: false },
}

let sending = (args: Record<string, unknown>) => ({
  ...args,
  yak_version: pinned['@yaks/cli'],
})

// MCP calls to the local graph use the session's eid. A shell can also give
// the harness id or a handle; resolve it through the same graph door.
let sessionVia = async (
  ctx: Pick<import('./run.ts').Ctx, 'config' | 'via'>,
) => {
  let { config, via } = ctx
  if (!via || minted(via)) return via
  if (!config) return undefined
  let { opened, signer } = await import('./local.ts')
  return (await signer(
    await opened(config, ['graph'], false, true),
    via,
    false,
  ))
    .$actor?.via
}

/** The feedback tool a local yak host offers to MCP clients. */
export let feedbackTool = (
  host: Pick<Host, 'remote' | 'report'>,
  config?: string,
): NamedTool => ({
  ...declaration,
  run: async (call) => {
    let via = who(call)?.via
    let rows = await host.remote!(feedback.name, sending(argsOf(call)), {
      mixedAuth: true,
      via,
    })
    let value = valueIn(rows)
    if (via && value?.watch === true) {
      try {
        expectKnocks({ via, config, url: 'https://yaks.app' })
      } catch (error) {
        await host.report?.(error, { tags: { step: 'remote knocks' } })
      }
    }
    return [
      {
        ...said(call, worded(rows.filter((b) => b.entity.eid != TOLD))),
        output: valued(call, value).output,
      },
      ...rows.filter((b) => b.entity.eid == TOLD),
    ]
  },
})

/** The CLI feedback command also works before a graph has been initialized. */
export let feedbackCommand: Command = {
  ...declaration,
  run: async (args, ctx) => {
    let url = new URL(doorUrl(ctx.host)).origin
    let via = await sessionVia(ctx).catch((error) => {
      ctx.note(String(error))
      return undefined
    })
    let { remote } = await import('./remote.ts')
    let rows = await remote(feedback.name, sending(args), {
      url,
      mixedAuth: true,
      as: ctx.as,
      via,
      state: ctx.state,
      config: ctx.config,
    })
    let value = valueIn(rows)
    if (via && value?.watch === true) {
      try {
        expectKnocks({
          via,
          url,
          as: ctx.as,
          config: ctx.config,
          state: ctx.state,
        })
      } catch (error) {
        ctx.note(String(error))
      }
    }
    if (ctx.json) {
      ctx.out(JSON.stringify(value, null, 2))
      let news = rows.filter((b) => b.entity.eid == TOLD)
      if (news.length) ctx.note(worded(news))
    } else ctx.out(worded(rows))
    return 0
  },
}
