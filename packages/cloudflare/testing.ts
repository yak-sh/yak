// The Analytics Engine and the account API in memory (not part of the
// published package).
import type { Custom } from './hostnames.ts'

type Point = { indexes?: string[]; blobs?: string[]; doubles?: number[] }

/**
 * The Analytics Engine dataset, as a list. Cloudflare's own binding
 * takes a point and says nothing back, so what a test can assert on is what
 * was written.
 */
export let dataset = () => {
  let points: Point[] = []
  return {
    points,
    writeDataPoint: (p: Point) => void points.push(p),
  }
}

/**
 * The Analytics Engine SQL API, scripted. There is no binding to
 * swap — reading a dataset is an HTTP call with a token — so this stands in
 * for `globalThis.fetch` and answers only that endpoint, passing everything
 * else through. `rows` is handed the SQL and says what came back, so a test
 * states rows rather than JSON.
 */
export let analytics = (rows: (sql: string) => Record<string, unknown>[]) => {
  let asked: string[] = []
  let real = globalThis.fetch
  globalThis.fetch = ((to: string | Request, init?: RequestInit) => {
    let at = typeof to == 'string' ? to : to.url
    if (!at.includes('/analytics_engine/sql')) return real(to as Request, init)
    let sql = String(init?.body ?? '')
    asked.push(sql)
    return Promise.resolve(Response.json({ data: rows(sql) }))
  }) as typeof fetch
  return { asked, done: () => void (globalThis.fetch = real) }
}

let ok = (result: unknown) => Response.json({ success: true, result })
let missing = () =>
  Response.json({ success: false, errors: [{ message: 'not found' }] }, {
    status: 404,
  })
// What a caller of the API would read: a copy, less what JSON leaves out.
let copy = <T>(value: T): T => JSON.parse(JSON.stringify(value ?? null))

type Zone = {
  id: string
  account: string
  name: string
  status: string
  created_on: string
  [k: string]: unknown
}

// The DNS records written in every zone.
let dnsRecords = () => {
  // The records written in the platform's own zone (subdomains.ts), by their id.
  let written = new Map<string, Record<string, unknown> & { id: string }>()
  let records = async (req: Request, url: URL, at: string, id?: string) => {
    if (req.method == 'POST') {
      let made = { ...await req.json(), id: crypto.randomUUID(), zone: at }
      written.set(made.id, made)
      return ok(made)
    }
    if (req.method == 'DELETE' && id) {
      written.delete(id)
      return ok({ id })
    }
    let { type, name } = Object.fromEntries(url.searchParams)
    // Asked for by type and name, or every record of the one zone.
    return ok(
      [...written.values()].filter((r) =>
        type ? r.type == type && r.name == name : r.zone == at
      ),
    )
  }
  return {
    fetch: records,
    /** Each `TYPE name content`, sorted. */
    records: () =>
      [...written.values()].map((r) => `${r.type} ${r.name} ${r.content}`)
        .sort(),
  }
}

// The registrar, the account's zones and the accounts a tenant makes.
let registrar = (registrarExpiry: string) => {
  // Cloudflare Registrar and the account's zones (registrar.ts, zones.ts):
  // a name beginning `taken` is someone else's, every other one costs $10.44
  // a year and registers at once; and each zone made is kept by its name.
  let names = new Map<string, { auto_renew: boolean }>()
  let accounts = new Map<
    string,
    { id: string; name: string; parent_organization_id: string }
  >()
  // A zone is pending until a test says its nameservers changed (`zone`).
  let zones = new Map<string, Zone>()
  let priced = (name: string) =>
    name.startsWith('taken')
      ? { name, registrable: false, reason: 'domain_unavailable' }
      : {
        name,
        registrable: true,
        tier: 'standard',
        pricing: {
          currency: 'USD',
          registration_cost: '10.44',
          renewal_cost: name.endsWith('.store')
            ? '42.20'
            : name.endsWith('.dev')
            ? '12.20'
            : '10.44',
        },
      }
  let workflow = (name: string) => ({
    domain_name: name,
    state: 'succeeded',
    completed: true,
    context: {
      registration: {
        expires_at: registrarExpiry,
        auto_renew: names.get(name)?.auto_renew,
      },
    },
  })
  let sold = async (req: Request, url: URL) => {
    let path = url.pathname
    if (path == '/accounts' && req.method == 'POST') {
      let { name, unit } = await req.json()
      let key = req.headers.get('idempotency-key')
      if (
        !key || unit?.id != 'unit' ||
        req.headers.get('authorization') != 'Bearer tenant-token'
      ) return missing()
      let account = accounts.get(key) ?? {
        id: crypto.randomUUID(),
        name,
        parent_organization_id: unit.id,
      }
      accounts.set(key, account)
      return ok(account)
    }
    if (path == '/zones' && req.method == 'GET') {
      let { name, status, 'account.id': account } = Object.fromEntries(
        url.searchParams,
      )
      let rows = [...zones.values()].filter((z) =>
        (!name || z.name == name) && (!status || z.status == status) &&
        (!account || z.account == account)
      )
      return Response.json({
        success: true,
        result: rows,
        result_info: { total_count: rows.length, total_pages: 1 },
      })
    }
    if (path == '/zones' && req.method == 'POST') {
      let { name, account } = await req.json()
      let id = account?.id ?? 'account'
      if (
        id != 'account' &&
        (!Array.from(accounts.values()).some((a) => a.id == id) ||
          req.headers.get('authorization') != 'Bearer tenant-token')
      ) return missing()
      let held = zones.get(name)
      if (held && held.account != id) return missing()
      let made = held ?? {
        account: id,
        id: crypto.randomUUID(),
        name,
        status: 'pending',
        name_servers: ['ada.ns.cloudflare.com', 'bob.ns.cloudflare.com'],
        original_registrar: 'namecheap, inc.',
        created_on: new Date().toISOString(),
      }
      zones.set(name, made)
      return ok(made)
    }
    let [, zid, scan] = /^\/zones\/([^/]+)(\/dns_records\/scan\/.*)?$/
      .exec(path) ?? []
    if (zid && scan) return ok(req.method == 'GET' ? [] : null)
    if (zid && req.method == 'DELETE') {
      for (let [name, z] of zones) if (z.id == zid) zones.delete(name)
      return ok({ id: zid })
    }
    let at = /^\/accounts\/[^/]+\/registrar\/(.*)$/.exec(path)?.[1]
    if (at == null) return null
    if (at == 'domain-check') {
      let { domains } = await req.json()
      return ok({ domains: (domains as string[]).map(priced) })
    }
    if (at == 'domain-search') {
      let q = url.searchParams.get('q') ?? ''
      return ok({ domains: [`${q}.com`, `${q}.net`].map(priced) })
    }
    if (at == 'registrations' && req.method == 'POST') {
      let { domain_name, auto_renew } = await req.json()
      names.set(domain_name, { auto_renew: !!auto_renew })
      return Response.json({ success: true, result: workflow(domain_name) }, {
        status: 201,
      })
    }
    let [, name, rest] = /^registrations\/([^/]+)\/?(.*)$/.exec(at) ?? []
    let held = name && names.get(decodeURIComponent(name))
    if (!held) return missing()
    if (rest == 'registration-status') return ok(workflow(name))
    if (!rest && req.method == 'GET') {
      return ok({
        expires_at: registrarExpiry,
        auto_renew: held.auto_renew,
      })
    }
    if (!rest && req.method == 'PATCH') {
      held.auto_renew = !!(await req.json()).auto_renew
      return ok(workflow(name))
    }
    return missing()
  }
  return {
    fetch: sold,
    /** The names registered, each with whether it renews. */
    registered: () => copy(Object.fromEntries(names)),
    /** The zone held for the domain `name`, changed by `over`
     * (`{ status: 'active' }` once its nameservers changed), or null where
     * there is none. */
    zone: (name: string, over: Partial<Zone> = {}): Zone | null => {
      let held = zones.get(name)
      return copy(held ? Object.assign(held, over) : null)
    },
  }
}

// Custom hostnames, each answered active, the state a domain reaches once the
// person's record resolves. The words each step is read by are held against
// recorded bytes in hostnames_test.ts.
let customHostnames = () => {
  let hosts = new Map<string, Custom>()
  // Hostnames refused when asked for, and what is said of each.
  let refusals = new Map<string, string>()
  let fetch = async (req: Request, url: URL) => {
    if (req.method == 'POST') {
      let { hostname, ssl } = await req.json() as {
        hostname: string
        ssl?: { method?: string }
      }
      let message = refusals.get(hostname)
      if (message) {
        return Response.json(
          { success: false, errors: [{ message }] },
          { status: 403 },
        )
      }
      let custom: Custom = {
        id: crypto.randomUUID(),
        hostname,
        status: 'active',
        ssl: { status: 'active', method: ssl?.method },
        ownership_verification: {
          type: 'txt',
          name: `_cf-custom-hostname.${hostname}`,
          value: crypto.randomUUID(),
        },
      }
      hosts.set(hostname, custom)
      return ok(custom)
    }
    // Editing a hostname starts its validation over. Cloudflare does not
    // document whether the challenge stays; a new one here holds the platform
    // to whatever the answer says.
    if (req.method == 'PATCH') {
      let id = url.pathname.split('/').pop()
      let custom = [...hosts.values()].find((c) => c.id == id)
      if (!custom) return new Response(null, { status: 404 })
      let { method } = (await req.json()).ssl
      return ok(Object.assign(custom, {
        status: 'pending',
        ssl: { status: 'initializing', method },
        ownership_verification: {
          ...custom.ownership_verification,
          value: crypto.randomUUID(),
        },
      }))
    }
    if (req.method == 'DELETE') {
      let id = url.pathname.split('/').pop()
      for (let [name, c] of hosts) if (c.id == id) hosts.delete(name)
      return ok({ id })
    }
    let want = url.searchParams.get('hostname') ?? ''
    let found = hosts.get(want)
    // Cloudflare can omit the ownership challenge once active. The platform
    // must retain the POST's challenge rather than trust that omission.
    let { ownership_verification: _record, ...active } = found ?? {}
    return ok(found ? [found.status == 'active' ? active : found] : [])
  }
  return {
    fetch,
    /** Attaches `hostname`, as a paid space's domain_attach would have. */
    attach: async (hostname: string) => {
      let url = new URL('https://cloudflare.invalid')
      let body = JSON.stringify({ hostname })
      await fetch(new Request(url, { method: 'POST', body }), url)
    },
    attached: (hostname: string) => hosts.has(hostname),
    /** Reads one hostname, changed by `over`. */
    hostname: (hostname: string, over: Partial<Custom> = {}): Custom => {
      let custom = hosts.get(hostname)
      return copy(custom ? Object.assign(custom, over) : custom) as Custom
    },
    /** Drops `hostname`, as Cloudflare does once it has not pointed here for a
     * while: it is listed no more. Asked for again, it is refused with
     * `refusal` where one is given. */
    drop: (hostname: string, refusal?: string) => {
      hosts.delete(hostname)
      refusals.delete(hostname)
      if (refusal) refusals.set(hostname, refusal)
    },
  }
}

// The tags an upload's metadata gives its script.
let tagsOf = async (req: Request): Promise<string[]> => {
  let metadata = (await req.formData()).get('metadata')
  let text = metadata instanceof File ? await metadata.text() : metadata
  return JSON.parse(text ?? '{}').tags ?? []
}

// Workers for Platforms' scripts: an upload keeps its script, tags and secret
// names for later calls. A namespace lists its scripts by tag (`a:yes,b:no`),
// as the directory's daily wrap pass asks whenever a test runs across it. No
// deployment of the host's own Worker names a commit.
let scripts = () => {
  let workers = new Map<
    string,
    { version: string; secrets: Set<string>; tags: string[] }
  >()
  return async (req: Request, url: URL) => {
    if (/\/workers\/scripts\/yak\/deployments$/.test(url.pathname)) {
      return ok({ deployments: [] })
    }
    if (
      req.method == 'GET' &&
      /\/workers\/dispatch\/namespaces\/[^/]+\/scripts$/.test(url.pathname)
    ) {
      let asked = (url.searchParams.get('tags') ?? '').split(',')
        .filter(Boolean).map((t) => t.split(':'))
      return ok(
        [...workers].filter(([, { tags }]) =>
          asked.every(([tag, want]) => tags.includes(tag) == (want == 'yes'))
        ).map(([id]) => ({ id })),
      )
    }
    let script =
      /^\/accounts\/[^/]+\/workers\/dispatch\/namespaces\/[^/]+\/scripts\/([^/]+)(?:\/(.*))?$/
        .exec(url.pathname)
    if (script) {
      let [, name, tail] = script
      let held = workers.get(name)
      if (!tail && req.method == 'PUT') {
        let version = crypto.randomUUID()
        workers.set(name, {
          version,
          secrets: held?.secrets ?? new Set(),
          tags: await tagsOf(req),
        })
        return ok({ version_id: version })
      }
      if (!held) return new Response(null, { status: 404 })
      if (tail == 'secrets' && req.method == 'PUT') {
        held.secrets.add((await req.json()).name)
        return ok({})
      }
      if (tail == 'secrets' && req.method == 'GET') {
        return ok([...held.secrets].map((name) => ({ name })))
      }
      if (tail?.startsWith('secrets/') && req.method == 'DELETE') {
        held.secrets.delete(decodeURIComponent(tail.slice('secrets/'.length)))
        return ok({})
      }
      if (!tail && req.method == 'DELETE') workers.delete(name)
      else if (tail || !['GET', 'DELETE'].includes(req.method)) {
        return new Response(null, { status: 404 })
      }
      return ok({ script: { id: name }, version_id: held.version })
    }
    return null
  }
}

/** Cloudflare's account API over its `{success, errors, result}` envelope: DNS
 * records, zones, the registrar, custom hostnames and dispatched scripts, kept
 * in memory. A name registered expires at `expires`. */
export let cloudflare = (
  expires: string = new Date(Date.now() + 365 * 86_400_000).toISOString(),
) => {
  let { fetch: recordsAt, ...dns } = dnsRecords()
  let { fetch: soldAt, ...sold } = registrar(expires)
  let { fetch: hostsAt, ...hosts } = customHostnames()
  let scriptsAt = scripts()
  return {
    ...dns,
    ...sold,
    ...hosts,
    fetch: async (req: Request): Promise<Response> => {
      let url = new URL(req.url)
      let [, zone, id] = /^\/zones\/([^/]+)\/dns_records(?:\/([^/]+))?$/
        .exec(url.pathname) ?? []
      if (zone && id != 'scan') return await recordsAt(req, url, zone, id)
      if (/^\/zones\/[^/]+\/custom_hostnames/.test(url.pathname)) {
        return await hostsAt(req, url)
      }
      return await soldAt(req, url) ?? await scriptsAt(req, url) ?? missing()
    },
  }
}
