// Bunny DNS in memory (not part of the published package), answering as its API
// did on a throwaway zone on 2026-12-30: a zone's nameservers are always said to
// be detected, a record is taken twice, and an alias is refused beside another
// record at its name.
import type { Row } from './zones.ts'

type Zone = {
  Id: number
  Domain: string
  Records: Row[]
  DateCreated: string
  NameserversDetected: boolean
  CustomNameserversEnabled: boolean
  Nameserver1: string
  Nameserver2: string
}

let CNAME = 2

/** Bunny's DNS API, its names in `taken` held by other accounts. */
export let bunny = (
  { key = 'a-key', taken = [] }: { key?: string; taken?: string[] } = {},
) => {
  let zones = new Map<number, Zone>()
  let calls: string[] = []
  let n = 0
  let no = (status: number, ErrorKey: string, Message: string) =>
    Response.json({ ErrorKey, Field: '', Message }, { status })
  let handle = async (req: Request): Promise<Response> => {
    let url = new URL(req.url)
    calls.push(`${req.method} ${url.pathname}`)
    if (req.headers.get('AccessKey') != key) {
      return new Response(null, { status: 401 })
    }
    let [, id, rest, record] =
      /^\/dnszone(?:\/(\d+))?(?:\/(records)(?:\/(\d+))?)?$/.exec(
        url.pathname,
      ) ?? []
    if (!id && req.method == 'GET') {
      let size = Number(url.searchParams.get('perPage'))
      let page = Number(url.searchParams.get('page'))
      let all = [...zones.values()].filter((z) =>
        z.Domain.includes(url.searchParams.get('search') ?? '')
      )
      return Response.json({
        Items: all.slice((page - 1) * size, page * size)
          .map((z) => ({ ...z, Records: null })),
        CurrentPage: page,
        TotalItems: all.length,
        HasMoreItems: page * size < all.length,
      })
    }
    if (!id) {
      let { Domain } = await req.json()
      if (
        taken.includes(Domain) ||
        [...zones.values()].some((z) => z.Domain == Domain)
      ) {
        return no(
          400,
          'dnszone.name_taken',
          'The DNS zone domain is already taken.',
        )
      }
      let made: Zone = {
        Id: ++n,
        Domain,
        Records: [],
        DateCreated: new Date().toISOString().slice(0, 19),
        NameserversDetected: true,
        CustomNameserversEnabled: false,
        Nameserver1: 'kiki.bunny.net',
        Nameserver2: 'coco.bunny.net',
      }
      zones.set(made.Id, made)
      return Response.json(made, { status: 201 })
    }
    let zone = zones.get(Number(id))
    if (!zone) {
      return no(
        404,
        'dnsZone.not_found',
        'The requested Dns Zone was not found',
      )
    }
    if (!rest) {
      if (req.method == 'DELETE') {
        zones.delete(zone.Id)
        return new Response(null, { status: 204 })
      }
      if (req.method == 'POST') Object.assign(zone, await req.json())
      return Response.json(zone)
    }
    if (req.method == 'DELETE') {
      zone.Records = zone.Records.filter((r) => r.Id != Number(record))
      return new Response(null, { status: 204 })
    }
    let row: Row = await req.json()
    let beside = zone.Records.filter((r) => r.Name == row.Name)
    if (
      row.Name && beside.length &&
      (row.Type == CNAME || beside.some((r) => r.Type == CNAME))
    ) {
      return no(400, 'validation_error', 'A CNAME record must be alone.')
    }
    let made = {
      Priority: 0,
      Weight: 0,
      Port: 0,
      Flags: 0,
      Tag: '',
      ...row,
      Id: ++n,
    }
    zone.Records.push(made)
    return Response.json(made, { status: 201 })
  }
  return {
    handle,
    fetch:
      ((input: string | URL | Request, init?: RequestInit) =>
        handle(new Request(input, init))) as typeof fetch,
    calls,
    /** The zone held for a domain, changed by `over`. */
    zone: (domain: string, over: Partial<Zone> = {}): Zone | undefined => {
      let held = [...zones.values()].find((z) => z.Domain == domain)
      return held && Object.assign(held, over)
    },
  }
}
