/**
 * What the platform admin may look into: a space's Operator store and the
 * directory's own, in the inspector, and a person's Connections page. Each look
 * only reads, and is recorded before it is answered.
 *
 * @module
 */
import { minted } from '@yaks/graph'
import { hexOf, SHORT } from '@yaks/id'
import { askOf } from '@yaks/connections/connections-page'
import { SLUG } from '@yaks/platform/names'
import type { Who } from '@yaks/platform/caller'
import { recorded } from './action.ts'
import { lost, oops } from '@yaks/site/status-pages'
import { KERNEL } from '@yaks/store/meta'
import { vouched } from '@yaks/platform/caller'
import { ADMIN, adminConnectionsPath } from '@yaks/platform/routes'
import { type Directory } from '@yaks/directory/directory'
import { carried, INSPECT } from '@yaks/operator/operator-kernel-marks'
import type { AdminEnv, AdminHost } from './admin-host.ts'

// What the admin is to a space's Builder object: the platform's
// administrative access, which it checks against the directory again.
export let vouch = (person: string): Who => ({
  person,
  role: null,
  administrative: true,
})

type Asked = 'query' | 'vocab' | 'ws'

/** An address under the admin's that opens a store in the inspector. */
export let INSPECTED: RegExp =
  /^(?:([^/]+)\/)?(?:(_web)(?:\/(.*))?|api\/(query|vocab|ws))$/

/** The admin's looks at a store and at a person's connections. */
export type Inspections<E> = {
  inspecting: (
    req: Request,
    env: E,
    dir: Directory,
    person: string,
    asked: (string | undefined)[],
  ) => Promise<Response>
  inspectConnections: (
    asked: URL,
    env: E,
    dir: Directory,
    who: Who,
  ) => Promise<Response>
}

/** Those looks, over a host. */
export let inspections = <E extends AdminEnv>(
  host: AdminHost<E>,
): Inspections<E> => {
  // A store inspected: the browsing app and the inspector over every row of it
  // (config.ts `inspectorPlugins`), mounted as an app's is (@yaks/serving/web-page) with its
  // reads at `api`: a space's Operator store at `/admin/<space>`, and the
  // directory's own at `/admin`. It only reads: there is no `/apply` here, and
  // the page names no owner to write as. Each read is recorded first, and one
  // that cannot be is refused.
  let inspecting = async (
    req: Request,
    env: E,
    dir: Directory,
    person: string,
    [, eid, page, file = '', door]: (string | undefined)[],
  ): Promise<Response> => {
    let space = eid && minted(eid) ? await dir.at(eid) : null
    if (eid && !space) return lost(env)
    if (page) {
      let { DIRECTORY_INSPECTOR, INSPECTOR, webAsset, webPage } = await import(
        '@yaks/serving/web-page'
      )
      return file.startsWith('web/')
        ? webAsset(req, env, file.slice('web/'.length))
        : webPage(
          req,
          env,
          eid ? `${ADMIN}/${eid}` : ADMIN,
          person,
          {
            script: eid ? INSPECTOR : DIRECTORY_INSPECTOR,
            skin: (await dir.panes(person)).skin,
          },
        )
    }
    // An app's page is on the same site, so its socket would carry the cookie.
    if (
      door == 'ws' && req.headers.get('origin') != new URL(req.url).origin
    ) return new Response(null, { status: 403 })
    let who: Who = vouch(person)
    if (
      door != 'vocab' &&
      !await recorded(
        host.stamping(env),
        who,
        space
          ? { operation: 'operator_inspect', space: space.eid }
          : { operation: 'directory_inspect' },
      )
    ) return oops(env, undefined, true)
    if (!space) return directoryAnswer(req, env, who, door as Asked)
    return host.storeAnswer(req, env, space, who, door as Asked, {
      [INSPECT]: '1',
    })
  }

  // The directory's own answer to the inspector. Its socket is the one the
  // kernel opens for a person's reads, which here reads every row.
  let directoryAnswer = async (
    req: Request,
    env: E,
    who: Who,
    door: Asked,
  ): Promise<Response> => {
    let store = host.store(env)
    let headers = { ...vouched(who), ...KERNEL }
    if (door == 'ws') {
      return req.headers.get('upgrade') == 'websocket'
        ? store('/person/ws', carried('https://store/person/ws', req), headers)
        : new Response("This is the directory's WebSocket.", { status: 426 })
    }
    let answer = await store(
      door == 'vocab' ? '/api/vocab' : '/query' + new URL(req.url).search,
      {},
      headers,
    )
    let kept = new Response(answer.body, answer)
    kept.headers.set('cache-control', 'private, no-store')
    return kept
  }

  // The subject is used only for the page's read model. The caller remains
  // the platform admin and never receives a session for the subject. Each
  // inspection is recorded before it is drawn, and one that cannot be is
  // refused.
  let inspectConnections = async (
    asked: URL,
    env: E,
    dir: Directory,
    who: Who,
  ) => {
    let slug = asked.searchParams.get('space') ?? ''
    let person = asked.searchParams.get('person') ?? ''
    if (!SLUG.test(slug)) return lost(env)
    if (!minted(person) && SHORT.test(person)) {
      let space = await dir.space(slug)
      if (!space || space.trashed) return lost(env)
      let hex = hexOf(person)
      let owners = (await dir.roles(space)).filter((seat) =>
        seat.role == 'owner' &&
        seat.person.replaceAll('-', '').toLowerCase().startsWith(hex)
      )
      if (owners.length != 1) return lost(env)
      person = owners[0].person
    }
    if (!minted(person)) return lost(env)
    let seats = await dir.seats(person, 'owner')
    let seat = seats.find(({ space }) => !space.trashed && space.slug == slug)
    if (!seat || !await dir.hasPerson(person)) return lost(env)
    let { space } = seat
    let operation = 'connections_inspect'
    let action = { operation, space: space.eid, target: person }
    if (!await recorded(host.stamping(env), who, action)) {
      return oops(env, undefined, true)
    }
    let [desk, { pickable }] = await Promise.all([
      host.deskPages(),
      import('@yaks/operator/person-rows'),
    ])
    let [row, name, spaces] = await Promise.all([
      host.connectionsRow(
        env,
        dir,
        { person, role: 'owner' },
        space,
        askOf(asked.searchParams),
        { readOnly: true },
      ),
      dir.nameAt(person),
      pickable(dir, person),
    ])
    return desk(
      {
        space: slug,
        spaceEid: space.eid,
        spaces,
        view: 'connections',
        apps: [],
        drawn: [row],
      },
      env,
      { path: adminConnectionsPath(slug, person), name: name || person },
    )
  }

  return { inspecting, inspectConnections }
}
