// The connection and secret tools as a directory still lists them.
// connection_need and connection_list answer in words, over this package's own
// tools and reads; app_secret_* are secret_* under their former names.
//
// TODO: delete this file, ./listed-vocab.ts and ./listed.vocab.json at the
// next directory listing.
import { edgeEid } from '@yaks/edge'
import type { Bundle, Comp } from '@yaks/graph'
import { argsOf } from '@yaks/graph/call'
import type { Runs } from '@yaks/graph/tools'
import { line } from '@yaks/query'
import { holds } from './answers.ts'
import { stepless } from './catalog.ts'
import { CONNECTION, INTEGRATION, USES } from './identity.ts'
import { known, visitorPolicy, visitorsAllowed } from './integrations.ts'
import { linkRuns } from './link-tools.ts'
import { type Reach, saying, type Use } from './reach.ts'
import { whyOf } from './why.ts'

let comp = (b: Bundle | undefined, name: string): Comp =>
  (b?.[name] ?? {}) as Comp

// How the person gets the key, as its integration says, for an agent to walk
// them through: nothing where it says nothing.
let howTo = (instructions: string) =>
  instructions
    ? `\n\nHow to get the key, as the integration says:\n\n${instructions}`
    : ''

let said = (
  u: { binding?: unknown; direct?: unknown; anyone?: unknown },
  title: string,
) =>
  `${title} reads it as env.${u.binding}${
    u.direct ? ' (the key itself)' : ' (a sentinel)'
  }${u.anyone ? ', open to anyone using it' : ''}`

// The calls a link made this month against any cap: nothing for the space's
// side of an ask each person answers.
let calledOn = ({ each, calls: n, cap }: Use) =>
  each
    ? ''
    : `, ${n} ${n == 1 ? 'call' : 'calls'} out this month${
      cap == null ? '' : ` of ${cap} allowed`
    }`

// The secret tools under the names they had before.
let secrets = (reach: Reach): Runs => {
  let now = linkRuns(reach)
  return {
    app_secret_set: now.secret_set,
    app_secret_list: now.secret_list,
    app_secret_remove: now.secret_remove,
  }
}

/** The implementations of the tools ./listed.vocab.json declares. */
export let runs = (_host: unknown, { reach }: { reach: Reach }): Runs => ({
  ...secrets(reach),

  connection_need: async (call) => {
    let args = argsOf(call)
    let { space, app } = await reach.app(args, true)
    let made = await reach.call('connection_need', {
      ...args,
      space: space.slug,
      app: app.slug,
      owner: space.eid,
    })
    let { read } = reach.connections.ctx.graph
    // The connection: made now, or the one the app already used.
    let eid = made.find((b) => !b.edge && !b[INTEGRATION])!.entity.eid
    let [b] = await read(line`.entity.eid=${eid}&.${CONNECTION}&*`)
    let [l] = await read(
      line`.entity.eid=${edgeEid(app.eid, USES, eid)}&.${USES}&*`,
    )
    let connected = holds(b) && !b.refused
    let name = String(comp(b, CONNECTION).integration)
    let integration = await known(read, name)
    let policy = visitorPolicy(integration)
    let { binding, each, direct, anyone: open } = comp(l, USES)
    let anyone = visitorsAllowed(policy, open)
    let steps = await reach.integrations.instructions(integration)
    let missing = steps || !integration ? '' : stepless(integration, space.eid)
    let how = missing ? `\n\n${missing}` : howTo(steps)
    // An ask nobody gave a reason shows only what is true of any app.
    let reason = connected || whyOf(l)
      ? ''
      : ' The card the person connects it from has no reason of its own ' +
        'yet: call connection_need again with why {does, who, skipped}.'
    if (each) {
      return saying(
        `${space.slug}/${app.slug} asks each person to connect their ` +
          `own ${name}: link them to ${
            reach.connections.each(space, app, name)
          }, where the platform ` +
          `draws the Connect button. The page reads their sentinel as ` +
          `${binding} from ./api/env and sends the call through ` +
          './api/fetch?url=…; only they call out through it.' + reason + how,
      )
    }
    return saying(
      `${space.slug}/${app.slug} ${
        said({ binding, direct, anyone }, 'worker.js')
      }. ` +
        (connected
          ? `It is connected. The app receives env.${binding} when its bindings update.`
          : `It is not connected yet: the person pastes the key or signs ` +
            `in at ${reach.connections.page(space)} — never in this chat — ` +
            `and env.${binding} answers from then on.`) +
        (direct ? '' : ` Send env.${binding} wherever the service ` +
          'wants its key (a header, the query, the body); it is swapped for ' +
          'the key on the way out, only to the hosts the connection names. ' +
          `A page needs no worker for it: it reads ${binding} from ` +
          './api/env and sends the call through ./api/fetch?url=….') +
        (anyone
          ? ''
          : policy == 'never'
          ? ' Only app members may use this integration.'
          : ' Only app members may use this connection until its owner approves visitors: connection_attach with anyone: true.') +
        reason + (connected ? '' : how),
    )
  },

  connection_list: async (call) => {
    let { space, list, borrowed } = await reach.connections.all(argsOf(call))
    let page = reach.connections.page(space)
    // An app of this space goes by its slug, the name every tool takes;
    // a copy borrowing from another space, by the title its page shows.
    let rows = list.map((c) => {
      let uses = c.apps.map((u) =>
        said(u, u.slug || u.title) +
        (u.borrower ? ` in ${u.borrower} (borrowing)` : '') +
        calledOn(u) +
        (u.lends == null
          ? ''
          : `; lends to installed copies at ${u.lends} calls per month each`)
      )
      let { state, reason } = c.standing
      return `${c.integration} (${c.eid}): ${state}${
        reason ? ` (${reason})` : ''
      }${c.account ? ` as ${c.account}` : ''}${
        uses.length ? `; ${uses.join('; ')}` : ''
      }${c.held && state != 'unconnected' ? '' : howTo(c.instructions)}`
    })
    for (let loan of borrowed) {
      rows.push(
        `${loan.integration} (${loan.eid}): borrowed from ${loan.lender}; ` +
          `${
            loan.app.slug || loan.app.title
          } reads it as env.${loan.app.binding} (a sentinel), ` +
          `${loan.app.calls} calls out this month of ${loan.app.cap} allowed. ` +
          `Connect your own at ${page} and use ` +
          'connection_attach to replace the borrowed connection.',
      )
    }
    return saying(
      rows.length
        ? `${rows.join('\n')}\n\nThe person connects each at ` +
          `${page}. No key is ever shown.`
        : `${space.slug} has no connections. connection_need says what ` +
          'an app needs.',
    )
  },
})
