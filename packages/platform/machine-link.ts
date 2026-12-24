// The door a machine linked to a space calls out through (D-481). The machine
// holds its link's token and nothing else: the space's connections stay in
// the vault, and the egress puts each credential in on the way out
// (@yaks/egress `Machine`).
//
//   GET  /api/machine              the machine: the sentinel of each connection
//                                  it is given, by name
//   ANY  /api/machine/fetch?url=…  the machine: this request, sent on to that
//                                  address
//   POST /api/machine/sandbox?id=…&do=…   the machine: one call on a sandbox of
//                                  the space's (@yaks/sandbox/space)
//   GET  /api/machine/export       the machine: the space's keys, encrypted to
//                                  its owners' recovery keys (./recovery.ts)
//   GET  /api/machine?space=ada    the owner: the link, and what it is given
//   POST space=ada do=link         the link's token, once; asked again, a new
//                                  one, and the old one stops
//   POST space=ada do=unlink       end the link
//   POST space=ada do=give connection=… [binding=…]   let it send through one
//   POST space=ada do=take connection=…               and stop letting it
//
// A connection is named by its id or its integration. The Connections page
// gives and takes through the same rules (./connection-acts.ts), and
// `yak machine` is this door's command line (@yaks/tunnel/cli).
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
  type Read,
  USES,
} from '@yaks/connections'
import { bodyOf, holding } from '@yaks/blob'
import { edgeEid, link as linked } from '@yaks/edge'
import { type Bundle, mint } from '@yaks/graph'
import { identityEid } from '@yaks/graph/identity'
import { line } from '@yaks/query'
import { sentinelsIn, usable } from '@yaks/egress'
import { evicted } from '@yaks/durable-object/resets'
import { POOL_BUSY } from '@yaks/sandbox/cloudflare'
import { asks, DOOR, LINK } from '@yaks/sandbox/space'
import { EID } from '@yaks/tools/arguments'
import { CallError } from '@yaks/tools/errors'
import { caught } from '@yaks/workerd/defects'
import type { Who } from './caller.ts'
import { comp, type ConnectionEnv } from './connection-reads.ts'
import type { Directory } from './directory-client.ts'
import type { Space } from './directory-types.ts'
import { OURS } from './outbound.ts'
import { opened, seal } from './seal.ts'
import type { LinkedCall } from '@yaks/sandbox/workbench'

/** Where the door is, at the apex. */
export let MACHINE = '/api/machine'
/** Where a linked machine fetches its space's export. */
export let EXPORT = `${MACHINE}/export`
export { LINK }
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
  /** one call on a sandbox the machine asked the space for */
  sandbox: (env: E, space: Space, call: LinkedCall) => Promise<unknown>
  /** the space's export, or null while it has no recovery key */
  exported: (env: E, space: Space) => Promise<string | null>
}

/** The link of the machine at the end of one tunnel of a space. */
export let linkOf = (space: string, tunnel: string): string =>
  identityEid(MACHINE_LINK, [space, tunnel])

let no = (status: number, code: string, message: string): Response =>
  Response.json({ error: { code, message } }, { status })

let standing = (s: Space | null) =>
  s && !s.trashed && !s.tunnelTrashed ? s.tunnel : null

/** The link the machine at the end of a space's tunnel has, or would have:
 * nothing for a space with no tunnel up. */
export let machineOf = (space: Space): string | undefined => {
  let tunnel = standing(space)
  return tunnel ? linkOf(space.eid, tunnel.id) : undefined
}

let usesOf = async (read: Read, link: string) =>
  await read(line`.edge.from=${link}&.${USES}`)

// The space's connection a person names, by its id or its integration however
// they write it, among those `fits` admits.
let chosen = async (
  read: Read,
  space: Space,
  said: string,
  fits: (b: Bundle) => boolean,
): Promise<Bundle> => {
  let one: Bundle[] = []
  if (EID.test(said)) {
    one = await read(line`.entity.eid=${said}&.${CONNECTION}&*`)
  } else if (said) {
    let all = await read(line`.connection.owner=${space.eid}&*`)
    one = all.filter((b) =>
      bindingOf(String(comp(b, CONNECTION).integration)) == bindingOf(said)
    )
  }
  one = one.filter((b) => comp(b, CONNECTION).owner == space.eid && fits(b))
  if (one.length > 1) {
    let ids = one.map((b) => {
      let { title, account } = comp(b, CONNECTION)
      return `${b.entity.eid} (${title || account || 'no account named'})`
    }).join(', ')
    throw new CallError(
      'several_connections',
      `${space.slug} has several connections to ${said}; name one by its id: ${ids}`,
    )
  }
  if (!one.length) {
    throw new CallError(
      'no_connection',
      `choose a connected connection of ${space.slug}`,
    )
  }
  return one[0]
}

/** The rows that let a space's linked machine send through one of the space's
 * connections, read by `name`: by the integration's own name where none is
 * given, numbered where another connection has it. */
export let giving = async (
  read: Read,
  space: Space,
  connection: string,
  name = '',
): Promise<Bundle[]> => {
  let link = await linkedOf(read, space)
  let b = await chosen(read, space, connection, holds)
  let at = edgeEid(link, USES, b.entity.eid)
  let uses = await usesOf(read, link)
  let taken = new Set(
    uses.filter((l) => l.entity.eid != at).map((l) => comp(l, USES).binding),
  )
  let had = comp(uses.find((l) => l.entity.eid == at), USES).binding
  let base = bindingOf(String(comp(b, CONNECTION).integration))
  let binding = name || (typeof had == 'string' ? had : base)
  if (!NAME.test(binding)) {
    throw new CallError('bad_binding', 'binding is a name code can read')
  }
  if (name && taken.has(name)) {
    throw new CallError(
      'binding_taken',
      `the machine reads another connection as ${name}; name this one`,
    )
  }
  for (let n = 2; taken.has(binding); n++) binding = `${base.slice(0, 60)}_${n}`
  return [{
    ...linked(link, USES, b.entity.eid),
    [USES]: { binding, direct: false },
  }]
}

/** The rows that stop it. */
export let taking = async (
  read: Read,
  space: Space,
  connection: string,
): Promise<Bundle[]> => {
  let link = await linkedOf(read, space)
  let given = new Set((await usesOf(read, link)).map((l) => l.entity.eid))
  let at = (b: Bundle) => edgeEid(link, USES, b.entity.eid)
  let b = await chosen(read, space, connection, (b) => given.has(at(b)))
  return [{ entity: { eid: at(b) }, tombstone: {} }]
}

let linkedOf = async (read: Read, space: Space): Promise<string> => {
  let eid = machineOf(space)
  let [row] = eid ? await read(line`.entity.eid=${eid}&.${MACHINE_LINK}`) : []
  if (!eid || !row) {
    throw new CallError('no_link', `${space.slug}'s machine is not linked`)
  }
  return eid
}

// What the container answers a caller who named something that isn't there, or
// asked of a file what it can't give, by the SDK's names for them.
let ASKED = /^(?:Error: )?(?:File|Command|Process)[A-Za-z]*Error\b/

let STATUSES: Record<string, number> = {
  bad_binding: 400,
  binding_taken: 409,
  no_connection: 404,
  no_link: 404,
  several_connections: 409,
  limit: 429,
  missing: 404,
  plan: 402,
  released: 410,
  unavailable: 503,
}

/** What a host lends the calls a linked machine's sandboxes make. */
export type BoxCalls<E extends LinkEnv> =
  & Pick<Linking<E>, 'ctxOf' | 'send'>
  & {
    directory: (env: E) => Pick<Directory, 'at'>
    /** the link and space of the container calling */
    linked: (
      env: E,
      container: string,
    ) => Promise<{ link: string; space: string } | undefined>
  }

/** A call out of a linked machine's sandbox, signed through a connection its
 * machine is given while the link stands. One whose Authorization carries no
 * sentinel goes out as it is. */
export let boxCalls =
  <E extends LinkEnv>(host: BoxCalls<E>) =>
  async (env: E, container: string, req: Request): Promise<Response> => {
    let auth = req.headers.get('authorization') ?? ''
    if (!sentinelsIn('', [['authorization', auth]]).length) {
      return await fetch(new Request(req, { redirect: 'manual' }))
    }
    let at = await host.linked(env, container)
    let space = at && await host.directory(env).at(at.space)
    let tunnel = space && standing(space)
    let [row] = at && tunnel && linkOf(at.space, tunnel.id) == at.link
      ? await host.ctxOf(env).graph.read(
        line`.entity.eid=${at.link}&.${MACHINE_LINK}`,
      )
      : []
    return row
      ? await host.send(env, at!.link, req)
      : no(403, 'no_link', "this sandbox's machine is not linked")
  }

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

  let boxed = async (
    env: E,
    { eid, space }: { eid: string; space: Space },
    req: Request,
  ) => {
    let q = new URL(req.url).searchParams
    let id = q.get('id') ?? '', ask = q.get('do') ?? ''
    if (req.method != 'POST' || !EID.test(id) || !asks(ask)) {
      return no(
        400,
        'bad_call',
        "post id=<uuid>&do=<call>, its arguments' JSON",
      )
    }
    let read = await holding(bodyOf(req), MOST)
    if (!(read instanceof Uint8Array)) {
      await read.stream.cancel()
      return no(413, 'too_large', 'a machine sends at most 25 MiB at once')
    }
    let args: unknown
    try {
      args = JSON.parse(new TextDecoder().decode(read))
    } catch {
      args = null
    }
    if (!Array.isArray(args)) {
      return no(400, 'bad_call', 'the body is a JSON list of arguments')
    }
    // Its commands hold what the machine holds: a sentinel for each
    // connection it is given, which only {@link boxCalls} swaps.
    if (ask == 'startProcess' || ask == 'exec') {
      let held = await handed(env, eid)
      let [command, opts] = args as [unknown, { env?: object } | null]
      if (Object.keys(held).length) {
        args = [command, { ...opts, env: { ...held, ...opts?.env } }]
      }
    }
    try {
      let value = await host.sandbox(env, space, {
        link: eid,
        id,
        ask,
        args: args as unknown[],
      })
      return Response.json({ value: value ?? null })
    } catch (e) {
      if (e instanceof CallError) {
        return no(STATUSES[e.code] ?? 400, e.code, e.message)
      }
      if (!(e instanceof Error)) throw e
      if (evicted(e)) return no(503, 'moved', e.message)
      if (e.message.includes(POOL_BUSY)) {
        return no(503, 'unavailable', POOL_BUSY)
      }
      let said = e.name == 'Error' ? e.message : `${e.name}: ${e.message}`
      if (!ASKED.test(said)) {
        caught(e, { request: 'machine sandbox', space: space.slug, call: ask })
      }
      return no(422, 'sandbox', said)
    }
  }

  // Ciphertext to keys only the space's owners hold, so the token that fetches
  // it reads nothing.
  let copied = async (env: E, space: Space, req: Request) => {
    if (req.method != 'GET') {
      return no(405, 'method_not_allowed', 'get the export')
    }
    let text = await host.exported(env, space)
    return text == null
      ? no(404, 'no_recovery_key', `${space.slug} has no recovery key`)
      : new Response(text, {
        headers: { 'content-type': 'text/plain; charset=utf-8' },
      })
  }

  let shown = async (env: E, space: Space, more = {}) => {
    let eid = machineOf(space)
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
    let { read } = host.ctxOf(env).graph
    try {
      await host.write(
        env,
        who,
        act == 'give'
          ? await giving(read, space, said('connection'), said('binding'))
          : act == 'take'
          ? await taking(read, space, said('connection'))
          : [{ entity: { eid: await linkedOf(read, space) }, tombstone: {} }],
      )
    } catch (e) {
      if (!(e instanceof CallError)) throw e
      return no(STATUSES[e.code] ?? 400, e.code, e.message)
    }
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
      if (pathname == DOOR) return await boxed(env, at, req)
      if (pathname == EXPORT) return await copied(env, at.space, req)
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
