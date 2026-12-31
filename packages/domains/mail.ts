/**
 * Turning a domain's email on and off. Connecting a domain sets up its website
 * and no email. Sending from it and receiving at it are each turned on by
 * themselves, and off again ({@link turned}), and kept as `sends` and
 * `receives` on the hostname's `mail_domain`. With both off there is none.
 *
 * Where we answer the domain's DNS ({@link heldZone}) the records are written
 * and removed here. Anywhere else its owner adds them, and is told only the
 * ones that use needs.
 *
 * @module
 */
import type { Bundle } from '@yaks/graph'
import { token } from '@yaks/graph/sha256'
import { line } from '@yaks/query'
import { refuse } from '@yaks/tools/arguments'
import { CallError } from '@yaks/tools/errors'
import type { Attached, Line, Mail, MailDomain } from './attach.ts'
import { plain, type Resolve } from './doh.ts'
import type { Rec } from './mod.ts'
import { needs, type Uses, usesOf } from './setup.ts'
import { same, type ZonePorts, type Zones } from './zone.ts'

/** The zones we answer DNS from: the graph that says whose each is, and the
 * provider of a domain's. */
export type ZoneReach = {
  graph: ZonePorts['graph']
  zones: (domain: string) => Zones
}

/** A mail record as a zone holds it. */
export let recOf = (r: Line): Rec => ({
  type: r.type,
  name: r.name,
  content: r.value,
  ...r.priority == null ? {} : { priority: r.priority },
})

// A name and each one above it, down to two labels, the longest first.
let above = (name: string) => {
  let labels = plain(name).split('.')
  return labels.slice(0, -1).map((_, i) => labels.slice(i).join('.'))
}

/** A zone we write to, and the records it holds. `agreed` is false in one that
 * is its owner's (`./theirs`) until they agree to our records: nothing is
 * written there before. */
export type Zone = {
  id: string
  zones: Zones
  records: Rec[]
  agreed: boolean
}

/** The zone we answer `host`'s DNS from for `space`, connected or bought here,
 * with the records it holds, or null where its DNS is somebody else's. */
export let heldZone = async (
  p: ZoneReach,
  host: string,
  space: string,
): Promise<Zone | null> => {
  let names = above(host)
  let [claims, orders] = await Promise.all([
    p.graph.read(
      line`.domain_zone.name=${names}&.domain_zone.space=${space}&!trashed`,
    ),
    p.graph.read(
      line`.domain_order.name=${names}&.domain_order.space=${space}&.domain_registered&!domain_refused`,
    ),
  ])
  let held = new Set([
    ...claims.map((b) => plain((b.domain_zone as { name: string }).name)),
    ...orders.map((b) => plain((b.domain_order as { name: string }).name)),
  ])
  let domain = names.find((n) => held.has(n))
  if (!domain) return null
  let zones = p.zones(domain)
  let zone = await zones.standing(domain)
  if (!zone) return null
  let claim = claims.map((b) =>
    b.domain_zone as { name: string; confirmed?: string }
  ).find((c) => plain(c.name) == domain)
  return {
    id: zone.id,
    zones,
    records: await zones.list(zone.id),
    agreed: !zone.theirs || !!claim?.confirmed,
  }
}

let put = async (zone: Zone, records: Line[]) => {
  let has = new Set(zone.records.map(same))
  let fresh = records.map(recOf).filter((r) => !has.has(same(r)))
  if (fresh.length) await zone.zones.write(zone.id, fresh)
}

let take = async (zone: Zone, records: Line[]) => {
  let gone = new Set(records.map(recOf).map(same))
  let old = zone.records.filter((r) => gone.has(same(r)))
  if (old.length) await zone.zones.unwrite(zone.id, old)
}

/** Write the records a mail provider answered late for `host`, where we answer
 * its DNS: those of the uses it has on now, since one may have been turned off
 * while the provider was at work. */
export let published = async (
  p: ZoneReach,
  { host, space, mail }: { host: string; space: string; mail: MailDomain },
  records: Line[],
): Promise<void> => {
  let wanted = records.filter((r) => needs(mail.name, r, usesOf(mail)))
  if (!wanted.length) return
  try {
    let zone = await heldZone(p, host, space)
    if (zone?.agreed) await put(zone, wanted)
  } catch (e) {
    // An owner who took back the use of their account has nothing written.
    if (!(e instanceof CallError) || e.code != 'access') throw e
  }
}

/** The mail provider, as turning email on and off reaches it. */
export type MailReach = {
  /** where a hostname's mail goes; `taken`, whether it takes mail already */
  place: (host: string, taken?: boolean) => Promise<MailDomain>
  /** the server that takes mail at `name` for somebody else, if one does */
  elsewhere: (name: string) => Promise<string | undefined>
  setUp: (mail: MailDomain) => Promise<Mail>
  read: (mail: MailDomain) => Promise<Mail>
  remove: (mail: MailDomain | null) => Promise<void>
}

/** What turning email on or off came to: the mail domain (null with both off),
 * what was on and is now, the records it added and the ones it no longer
 * needs, whether we wrote them (`ours`), and whether the provider has still to
 * answer them. */
export type Turned = {
  mail: MailDomain | null
  at: string
  was: Uses
  now: Uses
  added: Line[]
  removed: Line[]
  ours: boolean
  waiting: boolean
}

// Whether a DMARC policy already covers `name`, there or at a name above it, or
// undefined where DNS did not say.
let policed = async (
  name: string,
  resolve: Resolve,
  zone: Zone | null,
): Promise<boolean | undefined> => {
  let names = above(name).map((n) => `_dmarc.${n}`)
  let says = (text: string) => /v=dmarc1/i.test(text)
  if (zone) {
    return zone.records.some((r) =>
      r.type == 'TXT' && names.includes(plain(r.name)) && says(r.content)
    )
  }
  let replies = await Promise.all(
    names.map((n) => resolve(n, 'TXT').catch(() => null)),
  )
  if (replies.some((r) => r?.Answer?.some((a) => says(a.data)))) return true
  return replies.every((r) => r && [0, 3].includes(r.Status))
    ? false
    : undefined
}

let unavailable = (name: string) =>
  refuse(
    'unavailable',
    `Email for ${name} could not be changed right now. Try again in a few ` +
      'minutes.',
  )

/** Turn sending from or receiving at `row`'s domain on or off, leaving one not
 * named in `want` as it is. Email the domain has elsewhere is never changed:
 * receiving is refused at a name whose mail goes to somebody else. The row is
 * written last, so one cut off part way is finished by asking again. */
export let turned = async (
  p: ZoneReach & {
    mail: MailReach
    resolve: Resolve
    apply: (bundles: Bundle[]) => Promise<void>
  },
  row: Pick<Attached, 'eid' | 'name' | 'mail'>,
  space: string,
  want: { send?: boolean; receive?: boolean },
): Promise<Turned> => {
  let had = row.mail
  let was = usesOf(had)
  let now: Uses = {
    sends: want.send ?? was.sends,
    receives: want.receive ?? was.receives,
  }
  let zone = await heldZone(p, row.name, space)
  if (zone && !zone.agreed) {
    throw refuse(
      'approval',
      `Agree to the records that connect ${row.name} first. The Operator ` +
        'lists them. Then its email can be changed.',
    )
  }
  let server = async (name: string) =>
    zone
      ? zone.records.find((r) => r.type == 'MX' && plain(r.name) == name)
        ?.content
      : await p.mail.elsewhere(name)
  let on = now.sends || now.receives
  let at = had ??
    (on
      ? await p.mail.place(
        row.name,
        zone ? !!await server(row.name) : undefined,
      )
      : null)
  if (at && now.receives && !was.receives) {
    let other = await server(at.name)
    if (other) {
      throw refuse(
        'conflict',
        `Email at ${at.name} already goes to ${other}, and receiving it here ` +
          'would take it from there. Nothing has changed.',
      )
    }
  }
  let removed: Line[] = []
  if (had && (was.sends && !now.sends || was.receives && !now.receives)) {
    let held = await p.mail.read(had)
    if (held.failed) throw unavailable(row.name)
    removed = held.records.filter((r) => !needs(had.name, r, now))
    if (zone) await take(zone, removed)
  }
  let mail: MailDomain | null = null
  let set: Mail = { records: [] }
  if (at && on) {
    let covered = now.sends && !was.sends
      ? await policed(at.name, p.resolve, zone)
      : undefined
    let dmarc = !now.sends
      ? undefined
      : was.sends
      ? had?.dmarc
      : covered == null
      ? undefined
      : !covered
    mail = {
      name: at.name,
      via: at.via,
      ...now,
      ...dmarc == null ? {} : { dmarc },
    }
    set = await p.mail.setUp(mail)
    if (set.failed) throw unavailable(row.name)
    if (zone) await put(zone, set.records)
  } else if (had) await p.mail.remove(had)
  if (mail || had) {
    await p.apply([{
      entity: { eid: row.eid },
      mail_domain: mail && { ...mail, dmarc: mail.dmarc ?? null },
      $was: {
        mail_domain: {
          name: token(had?.name),
          sends: token(had?.sends),
          receives: token(had?.receives),
        },
      },
    }])
  }
  let same = was.sends == now.sends && was.receives == now.receives
  return {
    mail,
    at: at?.name ?? row.name,
    was,
    now,
    added: set.records.filter((r) =>
      same ? !r.arrived : !needs(at!.name, r, was)
    ),
    removed,
    ours: !!zone,
    waiting: !!(set.waiting || set.absent),
  }
}
