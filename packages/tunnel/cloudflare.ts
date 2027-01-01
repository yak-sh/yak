// The account side of a tunnel: the two Cloudflare resources that let a
// Worker reach a service on somebody's machine, and nothing else.
//
// A Cloudflare Tunnel is the machine's outbound connection: `cloudflared` runs
// there with the tunnel's token (./service.ts) and dials Cloudflare, so the
// machine needs no open port and no public address. A Workers VPC Service
// names one host and port behind that tunnel; a Worker bound to it reaches
// exactly that service and nothing else on the network, whatever URL it
// fetches (https://developers.cloudflare.com/workers-vpc/api/).
//
// A gateway is the third: the Worker in front of a tunnel (./gateway.ts), and
// the only thing bound to its VPC Service, so that nothing but the platform
// that uploaded it reaches the machine, and every request it passes on is
// marked as the tunnel's.
//
// The tunnel's token is a credential: whoever holds it can run the tunnel. So
// this module hands it back to its caller and never keeps or logs it; where it
// goes next is the caller's business (a vault, a sealed secret).
//
// The API token the tunnel and service calls are made with needs Cloudflare
// Tunnel Write and the Connectivity Directory Admin role
// (https://developers.cloudflare.com/workers-vpc/configuration/vpc-services/);
// the one a gateway is uploaded with needs Workers Scripts Edit and the
// Connectivity Directory Bind role.
import { failure, passing, resent } from '@yaks/cloudflare/api'
import { GATEWAY } from './gateway.ts'

/** The account, and the token its calls are made with. */
export type Api = {
  account: string
  token: string
  /** the fetch the calls go through; @yaks/cloudflare/api `resent` when left
   * out, which asks again what may be asked again */
  fetch?: (url: string, init: RequestInit) => Promise<Response>
}

/** A tunnel as made: its id, and the token `cloudflared` runs it with. */
export type Made = { id: string; token: string }

/** A machine's pair: the tunnel, and the VPC Service behind it. */
export type Pair = { tunnel: string; service: string }

/** Where a VPC Service sends a Worker's requests: a port on the machine, and
 * the address it listens on there (`127.0.0.1` unless said). */
export type Target = { port: number; host?: string }

type Envelope = {
  success?: boolean
  errors?: { message?: string }[]
  result?: unknown
}

/** One call, and what it answered, or the sentence Cloudflare refused it
 * with. Every reply is wrapped `{success, errors, result}`, so a failure is
 * read out of the body and not only off the status. A body is JSON, or a
 * form sent as the multipart it is. */
let call = async (
  api: Api,
  method: string,
  path: string,
  body?: unknown,
): Promise<unknown> => {
  let json = body !== undefined && !(body instanceof FormData)
  let r = await (api.fetch ?? resent)(
    `https://api.cloudflare.com/client/v4/accounts/${api.account}${path}`,
    {
      method,
      headers: {
        authorization: `Bearer ${api.token}`,
        ...json ? { 'content-type': 'application/json' } : {},
      },
      ...body === undefined
        ? {}
        : { body: json ? JSON.stringify(body) : body as FormData },
    },
  )
  let text = await r.text()
  let said: Envelope | null = null
  try {
    said = JSON.parse(text)
  } catch {
    // not JSON: the status and the text say it
  }
  if (r.ok && said?.success) return said.result
  let why = said?.errors?.map((e) => e.message).filter(Boolean).join('; ')
  let message = `cloudflare: ${why || text.slice(0, 400) || r.status}`
  // A refusal keeps its words and not its status, which a door would relay as
  // the asker's own mistake.
  throw passing(r.status) ? failure(r, message) : new Error(message)
}

let field = (v: unknown, name: string): string => {
  let got = (v as Record<string, unknown> | null)?.[name]
  if (typeof got != 'string' || !got) {
    throw new Error(`cloudflare: the answer named no ${name}`)
  }
  return got
}

/** A tunnel's secret: 32 random bytes, base64, the size Cloudflare asks
 * for. */
let secret = () =>
  btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))

/** The id of the tunnel a token runs, which the token carries: it is base64
 * JSON of the account (`a`), the tunnel (`t`) and its secret (`s`). Text that
 * is no tunnel's token names none. */
export let tunnelOf = (token: string): string | undefined => {
  try {
    let id = JSON.parse(atob(token))?.t
    return typeof id == 'string' ? id : undefined
  } catch {
    return undefined
  }
}

/** The account's Cloudflare Tunnels, each run by `cloudflared` with its
 * token and configured from the account rather than a file on the machine. */
export let tunnels = (api: Api) => ({
  /** A new tunnel, and the token to run it with. */
  create: async (name: string): Promise<Made> => {
    let r = await call(api, 'POST', '/cfd_tunnel', {
      name,
      config_src: 'cloudflare',
    })
    return { id: field(r, 'id'), token: field(r, 'token') }
  },
  /** The token a tunnel runs with now. */
  token: async (id: string): Promise<string> => {
    let r = await call(api, 'GET', `/cfd_tunnel/${id}/token`)
    if (typeof r != 'string' || !r) {
      throw new Error('cloudflare: the answer named no token')
    }
    return r
  },
  /** A new token for the tunnel. The old one opens no new connection, and a
   * connector already running keeps going until it restarts. */
  rotate: async (id: string): Promise<string> =>
    field(
      await call(api, 'PATCH', `/cfd_tunnel/${id}`, {
        tunnel_secret: secret(),
      }),
      'token',
    ),
  /** The tunnel gone. One that is already gone is not a failure. */
  remove: (id: string): Promise<void> =>
    gone(call(api, 'DELETE', `/cfd_tunnel/${id}`)),
})

// A service as Cloudflare is told of it.
let described = (name: string, tunnel: string, to: Target) => ({
  type: 'http',
  name,
  http_port: to.port,
  host: { ipv4: to.host ?? '127.0.0.1', network: { tunnel_id: tunnel } },
})

/** The account's Workers VPC Services, each one host and port behind one
 * tunnel. */
export let services = (api: Api) => ({
  /** The service sent to another port or address, under the id it has. */
  update: async (
    id: string,
    name: string,
    tunnel: string,
    to: Target,
  ): Promise<void> => {
    await call(
      api,
      'PUT',
      `/connectivity/directory/services/${id}`,
      described(name, tunnel, to),
    )
  },
  /** A new HTTP service behind a tunnel; answers its id. */
  create: async (
    name: string,
    tunnel: string,
    to: Target,
  ): Promise<string> =>
    field(
      await call(
        api,
        'POST',
        '/connectivity/directory/services',
        described(name, tunnel, to),
      ),
      'service_id',
    ),
  /** The service gone. One that is already gone is not a failure. */
  remove: (id: string): Promise<void> =>
    gone(call(api, 'DELETE', `/connectivity/directory/services/${id}`)),
})

/** The module a gateway runs, by name, and the date its runtime is pinned
 * to. */
export let MODULE = 'gateway.js'
let DATE = '2026-09-01'

/** The gateways in one dispatch namespace. */
export type Gateways = {
  put: (name: string, service: string) => Promise<void>
  remove: (name: string) => Promise<void>
}

/** The gateways in front of tunnels: one Worker per tunnel in a Workers for
 * Platforms dispatch namespace, where only the platform that owns the
 * namespace can call it (./gateway.ts). */
export let gateways = (api: Api, namespace: string): Gateways => {
  let at = (name: string) =>
    `/workers/dispatch/namespaces/${namespace}/scripts/${name}`
  return {
    /** The gateway `name` in front of the VPC Service `service`, made or
     * made again. */
    put: async (name: string, service: string): Promise<void> => {
      let body = new FormData()
      let meta = {
        main_module: MODULE,
        compatibility_date: DATE,
        bindings: [{ type: 'vpc_service', name: 'BOX', service_id: service }],
      }
      body.append(
        'metadata',
        new Blob([JSON.stringify(meta)], { type: 'application/json' }),
      )
      body.append(
        MODULE,
        new Blob([GATEWAY], { type: 'application/javascript+module' }),
        MODULE,
      )
      await call(api, 'PUT', at(name), body)
    },
    /** The gateway gone. One that is already gone is not a failure. */
    remove: (name: string): Promise<void> =>
      gone(call(api, 'DELETE', at(name))),
  }
}

// A delete of something already deleted has done what was asked.
let gone = async (p: Promise<unknown>): Promise<void> => {
  try {
    await p
  } catch (e) {
    if (!/not found|does not exist|404/i.test(String(e))) throw e
  }
}

/**
 * A machine's pair made: a tunnel, and a VPC Service behind it on `to`. Answers
 * both ids and the token. A service that cannot be made takes its tunnel
 * with it, so a failure leaves nothing behind in the account.
 */
export let connect = async (
  api: Api,
  name: string,
  to: Target,
): Promise<Pair & { token: string }> => {
  let made = await tunnels(api).create(name)
  try {
    let service = await services(api).create(name, made.id, to)
    return { tunnel: made.id, service, token: made.token }
  } catch (e) {
    await tunnels(api).remove(made.id)
    throw e
  }
}

/** A machine's pair removed: the service first, since it names the tunnel. */
export let disconnect = async (api: Api, pair: Pair): Promise<void> => {
  await services(api).remove(pair.service)
  await tunnels(api).remove(pair.tunnel)
}
