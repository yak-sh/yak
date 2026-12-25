// An app's letters, read at the agent door (T-34149): `mail_list`. Sending
// is @yaks/mail's own `mail_send`, which the connector lists beside its other
// store tools (package-tools.ts).
//
// It exists for the scoping sentence. A letter is `doc` + `mail` + `deliver`
// and nothing else, so `.mail` through `graph_query` could always read one
// back — this adds no power. What the generic tier cannot say is which
// mailbox is meant: an agent holding a mail connector beside this one hears
// "check my email" as the person's own account, and a bundle wire has nowhere
// to tell it that `<space>.<app>@yaks.app` is a different thing. A tool's name
// and its description are what a model reads before it chooses, so the
// sentence lives there ({@link SCOPE}), and again in the door's instructions
// (mcp.ts).
//
// The answer is the generic tier's shape: whole bundles, under the generic
// bundle output schema (@yaks/mcp `answerSchema`), so a letter reads back the
// way every other row does.
import type { Bundle, Tool } from '@yaks/graph'
import { argsOf } from '@yaks/graph/call'
import { listing } from '@yaks/mail/listing'
import { mailbox } from './directory.ts'
import { read } from './reach.ts'
import { apex, type Host } from '@yaks/platform/host'
import { type Ctx, inApp } from './tools.ts'
import { SPACE } from './tool.ts'
import { refuse } from '@yaks/tools/arguments'

/**
 * The sentence mail_list carries, because the tool list is where a model
 * decides which mailbox somebody meant.
 */
export let scope = (env: Host = {}) =>
  'These are the emails an app received at its yaks.app address ' +
  `(<space>.<app>@${
    apex(env)
  }), not a person's own mailbox: a question about mail ` +
  'with no app named is about their own mail account, which whatever mail ' +
  'tool they have connected answers.'

export let SCOPE = scope()

let num = (v: unknown): number | undefined =>
  typeof v == 'number' && Number.isFinite(v) ? v : undefined

let address = (env: Host) =>
  `the app slug; its email address is <space>.<app>@${apex(env)}`

let mailList = (ctx: Ctx): Tool => ({
  name: 'mail_list',
  readOnly: true,
  title: "List an app's email",
  step: {
    doing: 'Checking the email of %{app}…',
    done: 'Checked the email of %{app}',
    icon: 'look',
  },
  description:
    `List an app's email records as bundles: JSON objects with entity ids, ` +
    `message text, mail headers and delivery fields when present. Sent mail ` +
    `may later carry delivered{at} or bounced{at, reason}; an absent ` +
    `outcome is not confirmation of delivery. ${scope(ctx.env)} ` +
    `direction selects received, sent, or all (the default, including ` +
    `drafts). Returns up to limit records (20 by default), with the returned ` +
    `records sorted newest first. Documentation: https://yaks.app/docs/mail.`,
  inputSchema: {
    type: 'object',
    required: ['app'],
    properties: {
      app: { type: 'string', description: address(ctx.env) },
      space: SPACE,
      direction: {
        type: 'string',
        enum: ['received', 'sent', 'all'],
        description: 'which side of the mailbox (default: all)',
      },
      limit: { type: 'number', description: 'at most this many (default: 20)' },
    },
    additionalProperties: false,
  },
  run: async (call) => {
    let args = argsOf(call)
    let { space, app, who } = await inApp(ctx, args)
    let said = args.direction == null ? 'all' : String(args.direction)
    let which = listing(said, mailbox(space, app, ctx.env), num(args.limit))
    if (which == null) {
      throw refuse('arguments', 'direction: received, sent or all')
    }
    let rows = await read(ctx.env, [{ space, app, who }], which)
    return Array.isArray(rows) ? rows as Bundle[] : []
  },
})

/**
 * The mail tool, bound to this caller. It rides beside the platform plugin
 * (agent.ts) and the app_* family, since a mailbox is a fact about an app,
 * and it answers bundles where the rest of that family answers words.
 */
export let letters = (ctx: Ctx): Tool[] => [mailList(ctx)]
