// What an app gets from the connections it uses: the bindings its worker reads,
// the asks a copy of it carries to another space, and whether it may hear and
// speak through one.
import {
  carry,
  CONNECTION,
  type Ctx,
  envOf,
  fieldsOf,
  keyed,
  known,
  namesOf,
  USES,
} from './mod.ts'
import { type AppAccount, hasAppAccount } from '@yaks/cloudflare/app-scripts'
import type { Bundle } from '@yaks/graph'
import { line } from '@yaks/query'
import { EID } from '@yaks/tools/arguments'
import {
  comp,
  type ConnectionEnv,
  type ConnectionReads,
  integrationOf,
  pageOf,
} from './connection-reads.ts'
import { scriptOf } from '@yaks/platform/platform-helpers'
import type { App, Space } from '@yaks/platform/directory-types'
import { apex } from '@yaks/platform/host'
import { vaulted } from './vault.ts'

/** What an app gets from its connections, bound to one host. */
export type ConnectionApps<E extends ConnectionEnv> = {
  connectedEnv: (env: E, app: App) => Promise<Record<string, string>>
  rebind: (
    env: E,
    space: Space,
    app: App,
    gone?: string[],
    connections?: Ctx,
  ) => Promise<void>
  carried: (
    env: E,
    space: Space,
    copy: { eid: string; slug: string },
    source: string,
  ) => Promise<{ asks: Bundle[]; said: string }>
  usedBy: (
    env: E,
    space: string,
    app: string,
    eid: string,
  ) => Promise<Bundle | null>
}

/** Bind them over a host's reads. */
export let connectionApps = <E extends ConnectionEnv & AppAccount>(
  { ctxOf, readOf }: Pick<ConnectionReads<E>, 'ctxOf' | 'readOf'>,
): ConnectionApps<E> => {
  /** What an app's code reads as env.NAME from the connections it uses
   * (@yaks/connections `envOf`), and nothing where no vault is kept. */
  let connectedEnv = async (env: E, app: App) =>
    vaulted(env) ? await envOf(ctxOf(env), app.eid) : {}

  /**
   * An app's running worker brought up to date with the connections it uses
   * (dispatch.ts): each `uses` link's binding set to the connection's sentinel,
   * or to its key for a direct link, and a binding whose connection holds no
   * credential any more taken off. The worker is the live release's script
   * (directory.ts `scriptOf`), or the one `app.script` names, as a draft
   * preview's, so a connection made or attached after a deploy reaches the app
   * at once. A name no link gives is not this function's to
   * touch, except one in `gone`: a name its link was just taken from. An app
   * whose release built no worker has nothing to bind — a release's script is
   * uploaded bound already (deploy_worker.ts) — and neither has a deploy with no
   * vault or no Cloudflare token. A worker its release built and the namespace
   * doesn't have is a failure.
   */
  let rebind = async (
    env: E,
    space: Space,
    app: App,
    gone: string[] = [],
    connections: Ctx = ctxOf(env),
  ) => {
    if (!hasAppAccount(env) || !vaulted(env)) return
    let { dropSecret, secrets, setSecret } = await import(
      '@yaks/cloudflare/app-scripts'
    )
    let script = scriptOf(space, app)
    let had = await secrets(env, script)
    if (!had) {
      if (!app.worker) return
      throw Error(`${space.slug}/${app.slug}'s worker ${script} is not there`)
    }
    let want = await envOf(connections, app.eid)
    let read = connections.graph.read
    let links = await read(line`.edge.from=${app.eid}&.${USES}&*`)
    let held = links.length
      ? await read(
        line`.entity.eid=${
          links.map((l) => String(comp(l, 'edge').to))
        }&.${CONNECTION}`,
      )
      : []
    // Every name a link gives: its binding, or one for each field of several.
    let names = async (l: Bundle) => {
      let b = held.find((b) => b.entity.eid == comp(l, 'edge').to)
      let i = b && await known(read, integrationOf(b))
      let fields = i && keyed(i) ? fieldsOf(i) : fieldsOf()
      return Object.values(
        namesOf(String(comp(l, USES).binding), fields.map((f) => f.name)),
      )
    }
    let owned = [...(await Promise.all(links.map(names))).flat(), ...gone]
    for (let [name, value] of Object.entries(want)) {
      await setSecret(env, script, name, value)
    }
    for (let name of had) {
      if (owned.includes(name) && !(name in want)) {
        await dropSecret(env, script, name)
      }
    }
  }

  /**
   * What a copy of an app asks its space for, read off the app it was copied
   * from (@yaks/connections `carry`): the bundles that make each ask, for an
   * install to write with the copy's row and an update before its release, and
   * the line its answer says of them, naming where each is connected. Nothing
   * is written here.
   */
  let carried = async (
    env: E,
    space: Space,
    copy: { eid: string; slug: string },
    source: string,
  ) => {
    let asks = await carry(readOf(env), {
      source,
      app: copy.eid,
      owner: space.eid,
    })
    let loans = asks.filter((l) => comp(l, USES).lender != null)
    let lent = loans.length
      ? await readOf(env)(
        line`.entity.eid=${
          loans.map((l) => String(comp(l, 'edge').to))
        }&.${CONNECTION}`,
      )
      : []
    let named = (each: boolean) =>
      asks.filter((l) =>
        l[USES] && comp(l, USES).lender == null &&
        !comp(l, USES).each == !each
      ).map((l) =>
        integrationOf(asks.find((b) => b.entity.eid == comp(l, 'edge').to))
      )
    let shared = named(false), each = named(true)
    let borrowed = loans.map((l) =>
      `${
        integrationOf(lent.find((b) => b.entity.eid == comp(l, 'edge').to))
      } ` +
      `(${comp(l, USES).cap} calls per month)`
    )
    let own = `https://${space.slug}.${apex(env)}/${copy.slug}/api/connections/`
    return {
      asks,
      said:
        (borrowed.length
          ? `\nborrows ${borrowed.join(', ')} from the app's maker; no key ` +
            'or data is copied. An owner can connect a separate account for the space.'
          : '') +
        (shared.length
          ? `\nasks for ${shared.join(', ')}: the person pastes each key or ` +
            `signs in at ${pageOf(env, space.slug)}, never in this chat ` +
            '(store_connection_list says how to get each)'
          : '') +
        (each.length
          ? `\nasks each person who uses it to connect their own ${
            each.join(', ')
          }, at ${each.map((n) => own + encodeURIComponent(n)).join(', ')}`
          : ''),
    }
  }

  /** The connection `eid` as the app `app` of the space `space` may hear and
   * speak through: the space's own, and one the app `uses`; else null. What a
   * webhook arrives through, and what an app's chat message is posted by
   * (chat.ts `appChatters`). */
  let usedBy = async (
    env: E,
    space: string,
    app: string,
    eid: string,
  ): Promise<Bundle | null> => {
    if (!EID.test(eid)) return null
    let read = readOf(env)
    let [b] = await read(line`.entity.eid=${eid}&.${CONNECTION}&*`)
    if (!b || comp(b, CONNECTION).owner != space) return null
    let used = await read(line`.edge.from=${app}&.edge.to=${eid}&.${USES}`)
    return used.length ? b : null
  }

  return { connectedEnv, rebind, carried, usedBy }
}
