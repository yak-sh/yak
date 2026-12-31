// Porkbun in memory (not part of the published package), answering as its
// sandbox did on 2026-12-30: its own nameservers are listed among a zone's
// records, an alias is refused beside an address at its name, and a record that
// is gone is an invalid id. As the live API did on 2026-12-31, its list says API
// access is off for a domain the account-wide setting opens; only the domain
// asked for alone says which it is.
import type { Row } from './zones.ts'

type Domain = {
  apiAccess: number
  notLocal: number
  ns: string[]
  records: Row[]
}

let ALIASES = ['CNAME', 'ALIAS']

/** Porkbun's API for one account. */
export let porkbun = (
  {
    key = 'pk1_a',
    secret = 'sk1_a',
    account = 'ada',
    scopes = ['read', 'dns'],
  }: {
    key?: string
    secret?: string
    account?: string
    scopes?: string[]
  } = {},
) => {
  let held = new Map<string, Domain>()
  let calls: string[] = []
  let n = 0
  let yes = (body: object = {}) => Response.json({ status: 'SUCCESS', ...body })
  let no = (code: string, message: string, status = 400) =>
    Response.json({ status: 'ERROR', code, message }, { status })
  let handle = async (req: Request): Promise<Response> => {
    let url = new URL(req.url)
    let [, area, verb, name, id] =
      /\/v3\/(\w+)(?:\/(\w+))?(?:\/([^/]+))?(?:\/(\d+))?$/
        .exec(url.pathname) ?? []
    calls.push([area, verb, name].filter(Boolean).join(' '))
    if (
      req.headers.get('X-API-Key') != key ||
      req.headers.get('X-Secret-API-Key') != secret
    ) return no('INVALID_API_KEYS_001', 'Invalid API key. (001)')
    if (area == 'account') return yes({ balance: 0 })
    if (area == 'ping') return yes({ account, scopes, domains: ['all'] })
    if (verb == 'listAll') {
      let only = url.searchParams.get('domain')
      let start = Number(url.searchParams.get('start') ?? 0)
      let domains = [...held].filter(([d]) => !only || d == only)
        .slice(start, start + 1000)
        .map(([domain, { notLocal }]) => ({ domain, apiAccess: 0, notLocal }))
      return yes({ count: domains.length, domains })
    }
    let domain = held.get(name)
    if (verb == 'get') {
      return domain
        ? yes({
          domain: {
            domain: name,
            apiAccess: domain.apiAccess,
            notLocal: domain.notLocal,
          },
        })
        : no('DOMAIN_NOT_FOUND', 'Domain not found in your account.', 404)
    }
    if (!domain) return no('INVALID_DOMAIN', 'Invalid domain.')
    if (!domain.apiAccess) {
      return no(
        'API_ACCESS_DISABLED',
        'Domain is not opted in to API access.',
      )
    }
    let needs = verb == 'updateNs'
      ? 'domains'
      : ['retrieve', 'getNs'].includes(verb)
      ? 'read'
      : 'dns'
    if (!scopes.includes(needs) && !scopes.includes('full')) {
      return no('INSUFFICIENT_SCOPE', `This key lacks ${needs}.`, 403)
    }
    if (verb == 'retrieve') return yes({ records: domain.records })
    if (verb == 'getNs') return yes({ ns: domain.ns })
    if (verb == 'updateNs') {
      domain.ns = (await req.json()).ns
      return yes()
    }
    if (verb == 'delete') {
      let was = domain.records.length
      domain.records = domain.records.filter((r) => r.id != id)
      return domain.records.length < was
        ? yes()
        : no('INVALID_RECORD_ID', 'Invalid record ID.')
    }
    let made = await req.json()
    let full = made.name ? `${made.name}.${name}` : name
    let beside = domain.records.filter((r) =>
      r.name == full && ['A', 'AAAA', ...ALIASES].includes(r.type)
    )
    if (
      ['A', 'AAAA', ...ALIASES].includes(made.type) &&
      beside.some((r) =>
        ALIASES.includes(r.type) || ALIASES.includes(made.type)
      )
    ) {
      return no(
        'RECORD_CONFLICT',
        'This record conflicts with an existing record.',
      )
    }
    domain.records.push({
      id: String(++n),
      name: full,
      type: made.type,
      content: made.content,
      prio: String(made.prio ?? 0),
    })
    return yes({ id: n })
  }
  return {
    handle,
    calls,
    /** Put a domain in the account, holding `records`. */
    hold: (
      name: string,
      records: Omit<Row, 'id'>[] = [],
      over: Partial<Domain> = {},
    ): Domain => {
      let own = ['maceio', 'curitiba'].map((s) => ({
        name,
        type: 'NS',
        content: `${s}.ns.porkbun.com`,
        prio: null,
      }))
      let made = {
        apiAccess: 1,
        notLocal: 0,
        ns: [],
        records: [...own, ...records].map((r) => ({ id: String(++n), ...r })),
        ...over,
      }
      held.set(name, made)
      return made
    },
    /** The domain as the account holds it. */
    domain: (name: string): Domain | undefined => held.get(name),
  }
}
