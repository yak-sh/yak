// A DNS tool can list and preview but only the signed-in confirmation can apply.
import type { Bundle, Comp } from '@yaks/graph'
import { line } from '@yaks/query'
import { refuse } from '@yaks/tools/arguments'
import { type Attached, hostname, type Named, type Opened } from './attach.ts'
import {
  type Delta,
  type Dns,
  dnsLine,
  dnsLines,
  type DnsPorts,
  dnsPreview,
  dnsRead,
  dnsRecord,
  dnsWarnings,
} from './dns.ts'
import { lookedUp } from './setup.ts'
import { publicRecords, type Zones } from './zone.ts'

/** Resolve only a claim or registered order held by this space. */
export let dnsZone = async (
  graph: DnsPorts['graph'],
  zones: (domain: string) => Zones,
  space: string,
  name: string,
): Promise<Omit<DnsPorts, 'apply'> | undefined> => {
  let names = name.split('.').slice(0, -1).map((_, i) =>
    name.split('.').slice(i).join('.')
  )
  let [claims, orders] = await Promise.all([
    graph.read(
      line`.domain_zone.name=${names}&.domain_zone.space=${space}&!trashed`,
    ),
    graph.read(
      line`.domain_order.name=${names}&.domain_order.space=${space}&.domain_registered&!domain_refused&!domain_unplaced`,
    ),
  ])
  let of = (row: Bundle) =>
    String(((row.domain_zone ?? row.domain_order) as Comp).name)
  let [row] = [...claims, ...orders].sort((a, b) => of(b).length - of(a).length)
  if (!row) return
  let domain = of(row)
  let provider = zones(domain)
  let zone = await provider.standing(domain)
  if (!zone?.active) return
  return {
    graph,
    zone: row.entity.eid,
    domain,
    provider: provider.editor ?? provider,
    id: zone.id,
    copy: !!row.domain_zone,
  }
}

let records = (v: unknown, domain: string) => {
  if (v == null) return []
  if (!Array.isArray(v) || v.length > 20) {
    throw refuse('arguments', 'Give up to 20 records at a time.')
  }
  return v.map((r) => dnsRecord(domain, r))
}

/** Read DNS or prepare an owner’s review, without touching the provider. */
export let dnsTool = async <
  S extends Named,
  A extends Named,
  K,
  R extends Attached,
>(
  p: Opened<S, A, K, R>,
  args: Comp,
): Promise<Dns & { review?: string }> => {
  let name = hostname(args.hostname)
  if (p.ours(name)) {
    throw refuse('access', 'Platform DNS records cannot be changed here.')
  }
  let at = await dnsZone(p.connecting.graph, p.zones, p.space.eid, name)
  let domain = at?.domain ?? name
  let want: Delta = {
    add: records(args.add, domain),
    drop: records(args.remove, domain),
  }
  let inverse = typeof args.undo == 'string' ? args.undo : undefined
  if (!at) {
    if (!(await p.hosts()).some((h) => h.name == name && !h.trashed)) {
      throw refuse('missing', `This space does not hold ${name}.`)
    }
    if (inverse) {
      throw refuse(
        'arguments',
        'Undo the change at the DNS provider for this domain.',
      )
    }
    let host = await lookedUp(p.resolve, name).catch(() => undefined)
    return {
      domain,
      ...host?.host
        ? {
          where: { title: host.host.title, page: host.host.page(host.zone) },
        }
        : {},
      records: await publicRecords(p.resolve, name),
      changes: [],
      manual: true,
      ...dnsLines(want).length ? { instructions: want } : {},
    }
  }
  let ports = { ...at, apply: p.dnsApply ?? p.apply }
  if (!inverse && !dnsLines(want).length) return await dnsRead(ports)
  let view = await dnsPreview(ports, want, inverse)
  let origin = new URL(p.manage, `https://${p.platform}`).origin
  return view.preview
    ? {
      ...view,
      review: `${origin}/space/${
        encodeURIComponent(p.space.slug)
      }/confirm/dns/${view.preview.id}`,
    }
    : view
}

/** The same record values and warnings the confirmation displays. */
export let dnsText = (r: Dns & { review?: string }): string => {
  let delta = r.preview?.change ?? r.instructions
  let lines = (l: string[]) => l.map((s) => `- ${s}`).join('\n')
  if (delta) {
    return [
      r.manual
        ? 'Make these changes at the DNS provider. No records were changed here.'
        : 'No records were changed. Ask the space owner to review and confirm these exact changes:',
      lines(dnsLines(delta)),
      ...dnsWarnings(delta),
      ...(r.review ? [`[Review DNS changes](${r.review})`] : []),
    ].join('\n\n')
  }
  return [
    r.manual
      ? `Public DNS at ${r.domain} (not a complete zone). Manage records at the DNS provider.`
      : `DNS records for ${r.domain}.`,
    r.records.length ? lines(r.records.map(dnsLine)) : 'No records found.',
    ...r.changes.filter((c) => c.done).map((c) =>
      `${c.id} · ${c.at ?? ''} · ${dnsLines(c.change).join('; ')}`
    ),
  ].join('\n\n')
}
