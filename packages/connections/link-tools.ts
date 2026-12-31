// The tools over one app's links to connections: attaching a connection a space
// keeps, lending one to the app's installed copies, and the app's secrets, each
// a key handed to its worker as itself under the secret's name. A credential is
// never answered; it rests in the vault.
import { edgeEid } from '@yaks/edge'
import type { Bundle, Comp } from '@yaks/graph'
import { argsOf } from '@yaks/graph/call'
import type { Runs } from '@yaks/graph/tools'
import { line } from '@yaks/query'
import { EID, refuse, text } from '@yaks/tools/arguments'
import {
  attach,
  connect,
  lend,
  need,
  recall,
  used,
  using,
} from './connections.ts'
import { callable, callsOf, limitCalls, unlimitCalls } from './limits.ts'
import { barred, holdOf } from './hold.ts'
import { CONNECTION, INTEGRATION, USES } from './identity.ts'
import {
  known,
  type Read,
  visitorPolicy,
  visitorsAllowed,
} from './integrations.ts'
import { type AppAt, asking, type Reach, saying } from './reach.ts'

let comp = (b: Bundle | undefined, name: string): Comp =>
  (b?.[name] ?? {}) as Comp

let named = ({ space, app }: AppAt) => `${space.slug}/${app.slug}`

// Refuse `act` where the caller's hold on the connection falls short of it.
let allow = async (act: string, at: AppAt, b: Bundle | undefined) => {
  let hold = await holdOf(
    at.acting.graph.read,
    { space: at.space.eid, person: at.who.person },
    b,
    { eid: at.app.eid, here: true },
  )
  let refused = barred(act, hold)
  if (refused) throw refuse('access', refused)
}

// The shared links an app's worker reads a name through.
let linksOf = async (read: Read, app: string) =>
  (await read(line`.edge.from=${app}&.${USES}&*`))
    .filter((l) => !comp(l, USES).each)

let said = (e: unknown) => e instanceof Error ? e.message : String(e)

/** The implementations of the `connection_*` and `secret_*` tools
 * ./space.vocab.json declares. */
export let linkRuns = (reach: Reach): Runs => ({
  connection_attach: async (call) => {
    let args = argsOf(call)
    let at = await reach.app(args)
    let { space, app, acting: { graph } } = at
    let connection = text(args.connection, 'connection')
    let [b] = EID.test(connection)
      ? await graph.read(line`.entity.eid=${connection}&.${CONNECTION}`)
      : []
    // Giving an app a connection, or opening one to visitors, is its owner's
    // yes, which the space's Operator asks for. Renaming a link or closing it
    // to visitors gives nobody more.
    let approved = async () => {
      if (reach.connections.approved) return
      let [had] = await graph.read(
        line`.entity.eid=${edgeEid(app.eid, USES, connection)}&.${USES}`,
      )
      if (had && (args.anyone !== true || comp(had, USES).anyone === true)) {
        return
      }
      return await asking(
        reach,
        space,
        'connection_attach',
        args,
        'Letting an app use a connection',
      )
    }
    // A copy's borrowed link is its own space's to open or close to visitors,
    // though the connection is the lender's.
    let [borrowed] = b && args.anyone != null
      ? await graph.read(
        line`.entity.eid=${edgeEid(app.eid, USES, connection)}&.${USES}.lender`,
      )
      : []
    if (borrowed) {
      await allow('open', at, b)
      let asked = await approved()
      if (asked) return asked
      let i = await known(graph.read, String(comp(b, CONNECTION).integration))
      let anyone = visitorsAllowed(visitorPolicy(i), args.anyone === true)
      await graph.apply([{ entity: borrowed.entity, [USES]: { anyone } }])
      return saying(
        `${named(at)}: ${
          anyone ? 'anyone who can open the app' : 'only app members'
        } can call out through the connection it borrows, within its cap.`,
      )
    }
    // Attaching makes the link, so who may call out through it is this
    // space's to say once the attach itself is allowed.
    await allow('attach', at, b)
    let asked = await approved()
    if (asked) return asked
    let bundles = await attach(graph.read, {
      owner: space.eid,
      app: app.eid,
      connection,
      anyone: args.anyone == null ? undefined : args.anyone === true,
      ...args.binding == null ? {} : { binding: text(args.binding, 'binding') },
    }).catch((e) => {
      throw refuse('conflict', said(e))
    })
    if (bundles.length) await graph.apply(bundles)
    let link = edgeEid(app.eid, USES, connection)
    let [l] = await graph.read(line`.entity.eid=${link}&.${USES}`)
    let i = await known(graph.read, String(comp(b, CONNECTION).integration))
    return saying(
      `${named(at)} can use connection ${connection}, ` +
        `as env.${comp(l, USES).binding}. ` +
        (visitorsAllowed(visitorPolicy(i), comp(l, USES).anyone)
          ? 'Anyone who opens the app, signed in or not, can call out ' +
            'through it; connection_attach with anyone: false keeps it ' +
            "to the app's members."
          : 'Only app members can call out through it.') +
        ' The credential stays in the vault.',
    )
  },

  connection_limit: async (call) => {
    let args = argsOf(call)
    let { space, who, acting: { graph } } = await reach.space(args, true)
    if (who.role != 'owner') {
      throw refuse('access', 'Only an owner of the space limits a connection')
    }
    let connection = text(args.connection, 'connection')
    let [b] = EID.test(connection)
      ? await graph.read(line`.entity.eid=${connection}&.${CONNECTION}&*`)
      : []
    let { owner, integration } = comp(b, CONNECTION)
    if (!b || owner != space.eid) {
      throw refuse('missing', `${space.slug} keeps no such connection`)
    }
    let host = reach.connections.ctx
    let had = await callsOf(host.vault, b)
    let i = await known(graph.read, String(integration))
    let calls = args.calls === null
      ? undefined
      : callable(args.calls, i?.hosts ?? [])
    // Only a list within the one that stands narrows it.
    let narrows = !!calls && (!had || calls.every((c) => had.includes(c)))
    if (!narrows && !reach.connections.approved) {
      return await asking(
        reach,
        space,
        'connection_limit',
        args,
        'Letting a connection do more',
      )
    }
    if (calls) await limitCalls(host, connection, calls)
    else await unlimitCalls(host, connection)
    return saying(
      calls
        ? `Connection ${connection} is now used only for: ${
          calls.join('; ')
        }. ` +
          'Every other call through it is refused.'
        : `Connection ${connection} can now be used for any call.`,
    )
  },

  connection_lend: async (call) => {
    let args = argsOf(call)
    let at = await reach.app(args)
    let { ctx: { graph }, owners } = reach.connections
    let integration = text(args.integration, 'integration')
    let binding = args.binding == null
      ? undefined
      : text(args.binding, 'binding')
    // An app with none to lend is told so by `lend`.
    let connection = await using(graph.read, {
      app: at.app.eid,
      integration,
      binding,
    })
    if (connection) await allow('lend', at, connection)
    if (args.cap !== null && typeof args.cap != 'number') {
      throw refuse(
        'cap',
        'Give a whole number of calls per month, or null to stop lending.',
      )
    }
    let cap = args.cap as number | null
    if (args.copy != null) {
      let slug = text(args.copy, 'copy')
      if (cap != null || !connection) {
        throw refuse(
          'arguments',
          'Give copy with cap: null, to recall one copy',
        )
      }
      let [there] = await graph.read(line`.space.slug=${slug}`)
      let loans = await graph.read(
        line`.edge.to=${connection.entity.eid}&.${USES}.lender=${at.app.eid}&*`,
      )
      let homes = await owners(loans.map((l) => String(comp(l, 'edge').from)))
      let copies = loans.map((l) => String(comp(l, 'edge').from))
        .filter((app) => there && homes[app] == there.entity.eid)
      if (!copies.length) {
        throw refuse('missing', `No copy in ${slug} borrows this connection`)
      }
      for (let app of copies) {
        await graph.apply(
          await recall(
            graph.read,
            { connection: connection.entity.eid, app },
            owners,
          ),
        )
      }
      return saying(
        `The copy in ${slug} no longer borrows ${integration}; it needs its own connection now.`,
      )
    }
    await graph.apply(
      await lend(
        graph.read,
        { app: at.app.eid, integration, cap, binding },
        owners,
      ),
    )
    return saying(
      cap == null
        ? `${
          named(at)
        } stopped lending ${integration}; every copy borrowing through it needs its own connection now.`
        : `${
          named(at)
        } lends ${integration} to copies installed from it, capped at ${cap} calls per month each. A changed cap reaches copies already borrowing it. The key stays in the vault; each copy keeps its own data and may connect its own key instead.`,
    )
  },

  secret_set: async (call) => {
    let args = argsOf(call)
    let at = await reach.app(args, true)
    let { space, app, acting } = at
    let name = text(args.name, 'name')
    let value = text(args.value, 'value')
    if (!reach.connections.keeps) {
      throw refuse(
        'unavailable',
        'Saving connection keys is currently unavailable.',
      )
    }
    let asked = await need(acting.graph.read, {
      owner: space.eid,
      app: app.eid,
      integration: name,
      binding: name,
      direct: true,
    }).catch((e) => {
      throw refuse('arguments', said(e))
    })
    // An app that uses a connection by that name already is answered with it,
    // which takes a new key only where it is this space's or the caller's own.
    let eid = asked.find((b) => !b.edge && !b[INTEGRATION])!.entity.eid
    let [held] = await acting.graph.read(
      line`.entity.eid=${eid}&.${CONNECTION}`,
    )
    if (held) await allow('key', at, held)
    await acting.graph.apply(asked)
    await connect(acting, eid, { key: value })
    return saying(
      `${named(at)}: ${name} is set. Once the app updates, worker.js reads ` +
        `it as env.${name}, and nothing can read it back`,
    )
  },

  secret_list: async (call) => {
    let at = await reach.app(argsOf(call))
    let names = (await used(reach.connections.ctx, at.app.eid))
      .filter((r) => !comp(r.link, USES).each)
      .map((r) => String(comp(r.link, USES).binding))
    return saying(
      names.length
        ? `${named(at)}: ${names.join(', ')} — worker.js ` +
          'reads each as env.NAME; no value is ever answered'
        : `${named(at)} has no secrets`,
    )
  },

  // The name's link goes, and only the link: the key stays the space's
  // connection, for secret_set or connection_attach to hand back, and a person
  // moves it to private trash on their connections page.
  secret_remove: async (call) => {
    let args = argsOf(call)
    let at = await reach.app(args, true)
    let { graph } = at.acting
    let name = text(args.name, 'name')
    let link = (await linksOf(graph.read, at.app.eid))
      .find((l) => comp(l, USES).binding == name)
    if (link) {
      await graph.apply([{
        entity: { eid: link.entity.eid },
        tombstone: {},
      }])
    }
    return saying(
      `${named(at)}: once updated, worker.js no longer reads ` +
        `env.${name}. The key is kept: connection_list shows it, and the ` +
        'person forgets it on their connections page',
    )
  },
})
