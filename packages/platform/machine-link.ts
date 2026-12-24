// The door a machine linked to a space calls out through (D-481). The machine
// holds its link's token and nothing else: the space's connections stay in
// the vault, and the egress puts each credential in on the way out
// (@yaks/egress `Machine`).
//
//   GET  /api/machine              the machine: the sentinel of each connection
//                                  it is given, by name
//   ANY  /api/machine/fetch?url=…  the machine: this request, sent on to that
//                                  address
//   GET  /api/machine?space=ada    the owner: the link, and what it is given
//   POST space=ada do=link         the link's token, once; asked again, a new
//                                  one, and the old one stops
//   POST space=ada do=unlink       end the link
//   POST space=ada do=give connection=… [binding=…]   let it send through one
//   POST space=ada do=take connection=…               and stop letting it
//
// The machine says who it is in a header of its own (`LINK`), since
// `authorization` is the outside service's. A client carries such a header
// along a redirect, to whatever host it names, so a service's `location` comes
// back as `x-yak-location`, which no client follows.
//
// A link is a row of the space and the tunnel it was made for (@yaks/tunnel
// `machine_link`), read for every request. So it stops at the next one after
// it is ended, its token is replaced, its tunnel is disconnected or replaced,
// or its space goes to the trash.
import {
  bindingOf,
  CONNECTION,
  type Ctx,
  holds,
  namesOf,
  USES,
} from '@yaks/connections'
import { bodyOf, holding } from '@yaks/blob'
import { edgeEid, link as linked } from '@yaks/edge'
import { type Bundle, mint } from '@yaks/graph'
import { identityEid } from '@yaks/graph/identity'
import { line } from '@yaks/query'
import { usable } from '@yaks/egress'
import { EID } from '@yaks/tools/arguments'
import type { Who } from './caller.ts'
import { comp, type ConnectionEnv } from './connection-reads.ts'
import type { Directory } from './directory.ts'
import type { Space } from './directory-types.ts'
import { OURS } from './outbound.ts'
import { opened, seal } from './token.ts'

/** Where the door is, at the apex. */
export let MACHINE = '/api/machine'
/** The header a machine sends its link's token in. */
export let LINK = 'x-yak-link'
/** The component a link is kept in. */
export let MACHINE_LINK = 'machine_link'

// What a link's token opens with, so one found in a log says what it is.
let PREFIX = 'yak_link_'
// The most a machine sends in one request: the egress holds a body whole.
let MOST = 25 * 1024 * 1024
let NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/

type LinkEnv = ConnectionEnv & { SESSION_SECRET?: string }

/** What a host lends the door. */
export type Linking<E extends LinkEnv> = {
  ctxOf: (env: E) => Ctx
  directory: (env: E) => Pick<Directory, 'at' | 'space' | 'role'>
  /** who is signed in, as an owner's door asks */
  who: (env: E, req: Request) => Promise<Who>
  /** a write of the host's own, said to be `who`'s */
  write: (env: E, who: Who, rows: Bundle[]) => Promise<unknown>
  /** the egress, for the machine whose link this is */
  send: (env: E, link: string, req: Request) => Promise<Response>
}

/** The link of the machine at the end of one tunnel of a space. */
export let linkOf = (space: string, tunnel: string): string =>
  identityEid(MACHINE_LINK, [space, tunnel])

let no = (status: number, code: string, message: string) =>
  Response.json({ error: { code, message } }, { status })

let standing = (s: Space | null) =>
  s && !s.trashed && !s.tunnelTrashed ? s.tunnel : null

/** The door (above), over what `host` lends. */
export let machineDoor = <E extends LinkEnv>(host: Linking<E>) => {
  let rowOf = async (env: E, eid: string) =>
    (await host.ctxOf(env).graph.read(
      line`.entity.eid=${eid}&.${MACHINE_LINK}`,
    ))[0] as Bundle | undefined

  // The link a token is for, while it stands.
  let bearing = async (env: E, token: string) => {
    if (!token.startsWith(PREFIX) || !env.SESSION_SECRET) return null
    let said = await opened<{ link: string; key: string }>(
      'machine',
      token.slice(PREFIX.length),
      env.SESSION_SECRET,
    )
    if (typeof said?.link != 'string' || typeof said.key != 'string') {
      return null
    }
    let row = comp(await rowOf(env, said.link), MACHINE_LINK)
    if (row.key != said.key) return null
    let space = await host.directory(env).at(String(row.space))
    return space && standing(space)?.id == row.tunnel
      ? { eid: said.link, space }
      : null
  }

  let given = async (env: E, eid: string) =>
    await usable(host.ctxOf(env), { app: eid, level: 'editor', person: null })

  let handed = async (env: E, eid: string) =>
    Object.fromEntries(
      (await given(env, eid)).flatMap((r) =>
        Object.entries(
          namesOf(
            String(comp(r.link, USES).binding),
            Object.keys(r.sentinels),
          ),
        ).map(([field, name]) => [name, r.sentinels[field]])
      ),
    )

  let sending = async (env: E, eid: string, req: Request) => {
    let to = new URL(req.url).searchParams.get('url') ?? ''
    if (!URL.canParse(to)) {
      return no(400, 'bad_url', 'url= is the whole address to call')
    }
    let body: Uint8Array<ArrayBuffer> | null = null
    if (req.body && !['GET', 'HEAD'].includes(req.method)) {
      let read = await holding(bodyOf(req), MOST)
      if (!(read instanceof Uint8Array)) {
        await read.stream.cancel()
        return no(413, 'too_large', 'a machine sends at most 25 MiB at once')
      }
      body = read
    }
    let headers = [...req.headers].filter(([k]) =>
      !OURS.test(k) && k != 'upgrade'
    )
    let res = await host.send(
      env,
      eid,
      new Request(to, {
        method: req.method,
        headers,
        body,
        redirect: 'manual',
      }),
    ).catch(() => no(502, 'unanswered', `${new URL(to).host} did not answer`))
    let back = new Headers(res.headers)
    back.delete('set-cookie')
    let onward = back.get('location')
    if (onward != null) {
      back.delete('location')
      back.set(
        'x-yak-location',
        URL.canParse(onward, to) ? new URL(onward, to).href : onward,
      )
    }
    return new Response(res.body, { status: res.status, headers: back })
  }

  let shown = async (env: E, space: Space, more = {}) => {
    let tunnel = standing(space)
    let eid = tunnel && linkOf(space.eid, tunnel.id)
    let row = eid ? await rowOf(env, eid) : undefined
    return Response.json({
      space: space.slug,
      link: row
        ? {
          eid,
          connections: (await given(env, eid!)).map((r) => ({
            connection: r.connection.entity.eid,
            integration: comp(r.connection, CONNECTION).integration,
            binding: comp(r.link, USES).binding,
          })),
        }
        : null,
      ...more,
    })
  }

  let give = async (
    env: E,
    who: Who,
    space: Space,
    eid: string,
    connection: string,
    name: string,
  ) => {
    let { read } = host.ctxOf(env).graph
    let [b] = EID.test(connection)
      ? await read(line`.entity.eid=${connection}&.${CONNECTION}&*`)
      : []
    if (!b || !holds(b) || comp(b, CONNECTION).owner != space.eid) {
      return no(
        404,
        'no_connection',
        `choose a connected connection of ${space.slug}`,
      )
    }
    let binding = name || bindingOf(String(comp(b, CONNECTION).integration))
    if (!NAME.test(binding)) {
      return no(400, 'bad_binding', 'binding is a name code can read')
    }
    let at = edgeEid(eid, USES, connection)
    let uses = await read(line`.edge.from=${eid}&.${USES}`)
    if (
      uses.some((l) => l.entity.eid != at && comp(l, USES).binding == binding)
    ) {
      return no(
        409,
        'binding_taken',
        `the machine reads another connection as ${binding}; name this one`,
      )
    }
    await host.write(env, who, [{
      ...linked(eid, USES, connection),
      [USES]: { binding, direct: false },
    }])
    return await shown(env, space)
  }

  // The owner's half: what the space's machine is linked by and given.
  let owned = async (env: E, req: Request) => {
    let form = req.method == 'POST' ? await req.formData() : null
    let said = (k: string) =>
      String(form?.get(k) ?? new URL(req.url).searchParams.get(k) ?? '')
    let dir = host.directory(env)
    let [who, space] = await Promise.all([
      host.who(env, req),
      said('space') ? dir.space(said('space')) : null,
    ])
    // One answer for a space that isn't there and one that isn't theirs.
    if (
      !who.person || !space || space.trashed ||
      await dir.role(space, who.person) != 'owner'
    ) {
      return no(403, 'not_owner', "a space's machine is its owner's")
    }
    if (!form) return await shown(env, space)
    let tunnel = standing(space)
    if (!tunnel) {
      return no(409, 'no_tunnel', `${space.slug} has no machine connected`)
    }
    let eid = linkOf(space.eid, tunnel.id)
    let act = said('do')
    if (act == 'link') {
      if (!env.SESSION_SECRET) return no(503, 'no_secret', 'links are off here')
      let key = mint()
      await host.write(env, who, [{
        entity: { eid },
        [MACHINE_LINK]: { space: space.eid, tunnel: tunnel.id, key },
      }])
      let token = PREFIX +
        await seal('machine', { link: eid, key }, env.SESSION_SECRET)
      return await shown(env, space, { token })
    }
    if (!['unlink', 'give', 'take'].includes(act)) {
      return no(400, 'bad_do', 'do is link, unlink, give or take')
    }
    if (!await rowOf(env, eid)) {
      return no(404, 'no_link', `${space.slug}'s machine is not linked`)
    }
    if (act == 'give') {
      return await give(
        env,
        who,
        space,
        eid,
        said('connection'),
        said('binding'),
      )
    }
    let gone = act == 'unlink' ? eid : edgeEid(eid, USES, said('connection'))
    await host.write(env, who, [{ entity: { eid: gone }, tombstone: {} }])
    return await shown(env, space)
  }

  return async (req: Request, env: E): Promise<Response> => {
    let { pathname } = new URL(req.url)
    let token = req.headers.get(LINK)
    let answer = async () => {
      if (token == null && pathname == MACHINE) {
        return ['GET', 'POST'].includes(req.method)
          ? await owned(env, req)
          : no(405, 'method_not_allowed', 'get the link, or post a change')
      }
      let at = await bearing(env, token ?? '')
      if (!at) return no(401, 'no_link', 'this machine is not linked')
      return pathname == MACHINE
        ? Response.json({
          space: at.space.slug,
          connections: await handed(env, at.eid),
        })
        : await sending(env, at.eid, req)
    }
    let res = await answer()
    res.headers.set('cache-control', 'no-store')
    return res
  }
}
