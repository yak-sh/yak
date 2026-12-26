// `mail_list`: an app's letters, read back as bundles. Sending is
// `mail_send` (./tools.ts).
//
// It exists for the scoping sentence. `.mail` through a generic query could
// always read a letter back, but it cannot say which mailbox is meant: an
// agent holding a mail connector beside this one hears "check my email" as the
// person's own account. A tool's name and its description are what a model
// reads before it chooses, so the sentence lives there ({@link scope}).
import type { Bundle, Comp, Tool } from '@yaks/graph'
import { argsOf } from '@yaks/graph/call'
import type { Built } from '@yaks/query'
import { refuse } from '@yaks/tools/arguments'
import { listing } from './listing.ts'

/** Which mailbox `mail_list` reads, for a host at `domain`. */
export let scope = (domain: string): string =>
  'These are the emails an app received at its yaks.app address ' +
  `(<space>.<app>@${domain}), not a person's own mailbox: a question about ` +
  'mail with no app named is about their own mail account, which whatever ' +
  'mail tool they have connected answers.'

/** What a host lends the tool. */
export type Listing = {
  /** the domain apps' addresses are at */
  domain: string
  /** the schema of the `space` argument, as its other tools have it */
  space: Record<string, unknown>
  /** the app the caller named: its address, and its rows as they may read */
  open: (args: Comp) => Promise<{
    address: string
    read: (query: Built) => Promise<unknown>
  }>
}

let num = (v: unknown): number | undefined =>
  typeof v == 'number' && Number.isFinite(v) ? v : undefined

/** The tool, bound to one caller. */
export let mailList = ({ domain, space, open }: Listing): Tool => ({
  name: 'mail_list',
  asks: [
    'Show me the most recent messages that came into the retreat app’s inbox.',
  ],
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
    `outcome is not confirmation of delivery. ${scope(domain)} ` +
    `direction selects received, sent, or all (the default, including ` +
    `drafts). Returns up to limit records (20 by default), with the returned ` +
    `records sorted newest first. Documentation: https://yaks.app/docs/mail.`,
  inputSchema: {
    type: 'object',
    required: ['app'],
    properties: {
      app: {
        type: 'string',
        description:
          `the app slug; its email address is <space>.<app>@${domain}`,
      },
      space,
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
    let { address, read } = await open(args)
    let said = args.direction == null ? 'all' : String(args.direction)
    let which = listing(said, address, num(args.limit))
    if (which == null) {
      throw refuse('arguments', 'direction: received, sent or all')
    }
    let rows = await read(which)
    return Array.isArray(rows) ? rows as Bundle[] : []
  },
})
