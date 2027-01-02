/**
 * Connecting a domain whose DNS stays where its owner keeps it, in an account
 * they gave the host the use of: the host adds its records beside theirs, and
 * no nameserver changes. `./zone` is for a zone made for the domain, which goes
 * with it; this zone was there before and stays.
 *
 * {@link theirs} holds a provider's `Zones` to that. Nothing is written until
 * the owner agrees (`domain_zone.confirmed`). Each record written is kept in
 * `domain_zone.wrote` first and each one taken out to make way in
 * `domain_zone.replaced`, so letting the domain go removes what the host wrote,
 * puts back what it replaced, and touches nothing else.
 *
 * @module
 */

import { mint } from '@yaks/graph/mint'
import { line } from '@yaks/query'
import { CallError } from '@yaks/tools/errors'
import { plain } from './doh.ts'
import { mirrored } from './mirror.ts'
import type { Rec } from './mod.ts'
import {
  buyers,
  elsewhere,
  same,
  sentTo,
  type SettlePorts,
  SITE,
  type Zones,
} from './zone.ts'

/** What a claim keeps of a zone that is its owner's. */
export type Ledger = {
  wrote?: Rec[] | null
  replaced?: Rec[] | null
  confirmed?: string | null
}

/** Where a claim's ledger is read and kept. */
export type Book = {
  read: () => Promise<Ledger>
  keep: (next: Pick<Ledger, 'wrote' | 'replaced'>) => Promise<unknown>
}

let without = (all: Rec[], gone: Rec[]): Rec[] => {
  let out = new Set(gone.map(same))
  return all.filter((r) => !out.has(same(r)))
}

let siteAt = (records: Rec[], name: string): Rec[] =>
  records.filter((r) => SITE.includes(r.type) && plain(r.name) == plain(name))

// Whether a record was written for `name`: at it or below it, and for a domain's
// bare name not one its `www` was given.
let forName = (name: string) => (r: Rec): boolean => {
  let at = plain(r.name), of = plain(name)
  let under = (n: string) => at == n || at.endsWith(`.${n}`)
  return under(of) && !under(`www.${of}`)
}

/** `zones` held to records its owner agreed to, each kept in `book`. Its
 * `remove` leaves the zone and takes out what was written, and its `leave` does
 * so for one name. */
export let theirs = (zones: Zones, book: Book): Zones => {
  let agreed = async () => {
    let now = await book.read()
    if (!now.confirmed) {
      throw new CallError(
        'approval',
        'The owner of this domain has not agreed to its records yet.',
      )
    }
    return { wrote: now.wrote ?? [], replaced: now.replaced ?? [] }
  }
  let write = async (id: string, records: Rec[]) => {
    let { wrote, replaced } = await agreed()
    let fresh = without(records, await zones.list(id))
    if (!fresh.length) return
    // One put back is its owner's again, and never counted as ours.
    let ours = without(fresh, [...replaced, ...wrote])
    if (ours.length) await book.keep({ wrote: [...wrote, ...ours], replaced })
    await zones.write(id, fresh)
    let left = without(replaced, fresh)
    if (left.length < replaced.length) {
      await book.keep({ wrote: [...wrote, ...ours], replaced: left })
    }
  }
  let unwrite = async (id: string, records: Rec[]) => {
    let { wrote, replaced } = await agreed()
    let gone = new Set(records.map(same))
    let held = (await zones.list(id)).filter((r) => gone.has(same(r)))
    let old = without(held, [...wrote, ...replaced])
    if (old.length) await book.keep({ wrote, replaced: [...replaced, ...old] })
    await zones.unwrite(id, held)
    await book.keep({
      wrote: without(wrote, records),
      replaced: [...replaced, ...old],
    })
  }
  let giveBack = async (id: string, of: (r: Rec) => boolean) => {
    let { wrote, replaced } = await book.read()
    let ours = (wrote ?? []).filter(of), old = (replaced ?? []).filter(of)
    if (ours.length) await zones.unwrite(id, ours)
    if (old.length) {
      // A name its owner has pointed somewhere since keeps that.
      let now = await zones.list(id)
      let back = old.filter((r) => !siteAt(now, r.name).length)
      if (back.length) await zones.write(id, back)
    }
    await book.keep({
      wrote: without(wrote ?? [], ours),
      replaced: without(replaced ?? [], old),
    })
  }
  return {
    ...zones,
    standing: async (name) => {
      let zone = await zones.standing(name)
      return zone && { ...zone, theirs: true }
    },
    write,
    unwrite,
    remove: (id) => giveBack(id, () => true),
    leave: (id, name) => giveBack(id, forName(name)),
  }
}

/** Hand a domain `space` claimed in its owner's account over to `to`, a zone of
 * the host's: every record the account lists is copied, which finds names DNS
 * can only be guessed at, and then the claim names `to`'s provider. The owner's
 * zone is left as it is and still answers, until they agree to the records
 * copied and the nameservers change (`./zone` `connected`). A copy that fails
 * leaves the claim where it was. */
export let handedOver = async (
  p: Pick<SettlePorts, 'zones' | 'graph'>,
  to: { provider: string; zones: Zones },
  { name, space }: { name: string; space: string },
): Promise<void> => {
  let domain = plain(name)
  let [[row], zone] = await Promise.all([
    p.graph.read(
      line`.domain_zone.name=${domain}&.domain_zone.space=${space}`,
    ),
    p.zones.standing(domain),
  ])
  if (!row || !zone?.active) {
    throw new CallError(
      'missing',
      `${domain} is not set up in its owner's account.`,
    )
  }
  let { live } = await mirrored(
    to.zones,
    domain,
    await p.zones.list(zone.id),
  )
  if (live) {
    throw new CallError('conflict', `${domain} already uses our nameservers.`)
  }
  await p.graph.apply([{
    entity: row.entity,
    domain_zone: {
      provider: to.provider,
      connection: null,
      wrote: null,
      replaced: null,
      placed: null,
      switched: null,
      confirmed: null,
    },
  }])
}

/** What connecting a domain changes in its owner's zone: the records added,
 * and the ones taken out to make way. */
export type Proposed = { add: Rec[]; drop: Rec[] }

/** Claim `name` for `space` in an account its owner uses, `where` being what
 * the claim records of it, and answer whether they have agreed to the changes
 * {@link proposed} lists. `confirmed` keeps that agreement, and counts only on
 * a domain claimed before, so the changes were shown first; a look at the
 * domain (`./zone` `checked`) then makes them. The zone is left alone. Refused,
 * with nothing changed: a domain another space connected or bought, and one
 * whose nameservers are not the account's. */
export let claimed = async (
  p: Pick<SettlePorts, 'zones' | 'graph'>,
  { name, space, where, confirmed }: {
    name: string
    space: string
    where: { provider: string; connection: string }
    confirmed?: boolean
  },
): Promise<boolean> => {
  let domain = plain(name)
  let [[row], bought, zone] = await Promise.all([
    p.graph.read(line`.domain_zone.name=${domain}&?trashed`),
    buyers(p.graph, domain),
    p.zones.standing(domain),
  ])
  let claim = row?.domain_zone as
    | Ledger & { space?: string | { eid: string }; provider?: string }
    | undefined
  let owner = typeof claim?.space == 'object' ? claim.space.eid : claim?.space
  if (owner && owner != space || bought.some((o) => o.space != space)) {
    throw elsewhere(domain)
  }
  if (claim && claim.provider != where.provider) {
    throw new CallError(
      'conflict',
      `${domain} is already being connected by its nameservers.`,
    )
  }
  if (!zone?.active) {
    throw new CallError(
      'missing',
      `${domain} does not use the DNS of the connected account.`,
    )
  }
  let agrees = !!confirmed && !!claim
  await p.graph.apply([{
    entity: row?.entity ?? { eid: mint() },
    domain_zone: {
      ...claim ? {} : { name: domain, space },
      ...where,
      // Agreed to again, what is missing by now is written once more.
      ...agrees ? { confirmed: new Date().toISOString(), placed: null } : {},
    },
    ...row?.trashed ? { trashed: null } : {},
  }])
  return agrees || !!claim?.confirmed
}

/** Every record connecting a claimed domain writes and takes out, for its owner
 * to go over: each name's site, its proofs of ownership and its mail. Only
 * what its certificate asks for later is not known yet. */
export let proposed = async (
  p: SettlePorts,
  { name, space }: { name: string; space: string },
): Promise<Proposed> => {
  let domain = plain(name)
  let [held, hosts, addresses] = await Promise.all([
    p.zones.list(domain),
    p.hosts(domain, space),
    p.zones.redirects?.(),
  ])
  let wanted = (await Promise.all(
    hosts.filter((h) => h.serves).map(async (h): Promise<Rec[]> =>
      h.to
        ? [
          ...sentTo(h.name, addresses ?? []),
          ...(await p.hold(h.name, h.serves!, space)).records,
        ]
        : [
          { type: 'CNAME', name: h.name, content: p.origin },
          ...await p.attach(
            h.name,
            h.serves!,
            space,
            siteAt(held, h.name).length > 0,
          ),
        ]
    ),
  )).flat()
  let want = [...new Map(wanted.map((r) => [same(r), r])).values()]
  return {
    add: without(want, held),
    drop: without(hosts.flatMap((h) => siteAt(held, h.name)), want),
  }
}
