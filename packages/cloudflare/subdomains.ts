/**
 * Mail records for subdomains of a zone the host holds, written and removed
 * through ./zones: what @yaks/mail/domains `subdomains` takes as its `dns`.
 *
 * A zone that answers the web for every subdomain by a wildcard stops
 * answering a name that has a record of its own, and an MX is one. So each
 * subdomain given mail records is given its own proxied AAAA beside them, to
 * `100::`, the address of a name only a Worker answers.
 *
 * @module
 */
import type { Line } from '@yaks/domains/attach'
import { unwritten, written, type Zone, type ZoneRecord } from './zones.ts'

/** The records a subdomain takes mail by, as the zone holds them, with its own
 * web record. Each must be at or under the subdomain: a record at the zone's
 * apex would be the host's own mail.
 *
 * ```ts
 * import { zoned } from '@yaks/cloudflare/subdomains'
 * import { equal, throws } from '@yaks/testing'
 *
 * let mx = { type: 'MX', name: 'ada.books.example', value: 'in.example' }
 * equal(zoned('ada.books.example', [{ ...mx, priority: 10 }]), [
 *   { type: 'MX', name: mx.name, content: 'in.example', priority: 10 },
 *   { type: 'AAAA', name: mx.name, content: '100::', proxied: true },
 * ])
 * throws(() => zoned('ada.books.example', [{ ...mx, name: 'books.example' }]))
 * ```
 */
export let zoned = (name: string, records: Line[]): ZoneRecord[] => {
  let under = (n: string) => n == name || n.endsWith(`.${name}`)
  let outside = records.find((r) => !under(r.name.toLowerCase()))
  if (outside) {
    throw new Error(
      `the mail domain ${name} asks for a record at ${outside.name}, ` +
        'outside it',
    )
  }
  return [
    ...records.map((r) => ({
      type: r.type,
      name: r.name,
      content: r.value,
      ...r.priority == null ? {} : { priority: r.priority },
      ...r.type == 'CNAME' ? { proxied: false } : {},
    })),
    { type: 'AAAA', name, content: '100::', proxied: true },
  ]
}

/** The subdomains of one zone. */
export type Subdomains = {
  /** Write a subdomain's mail records and its web record. */
  publish: (name: string, records: Line[]) => Promise<void>
  /** Remove them. */
  withdraw: (name: string, records: Line[]) => Promise<void>
  /** Why the zone cannot be written yet, or nothing when it can. */
  waiting: () => string | undefined
}

/** The subdomains of the zone `held` names, read at each call, so a key set
 * after start-up is used by the next one. */
export let subdomains = (held: () => Partial<Zone>): Subdomains => {
  let waiting = () => {
    let { zone, token } = held()
    return !zone
      ? 'waiting for the zone its records go in'
      : !token
      ? 'waiting for the key to its zone'
      : undefined
  }
  let zone = () => {
    let why = waiting()
    if (why) throw new Error(why)
    return held() as Zone
  }
  return {
    waiting,
    publish: async (name, records) =>
      await written(zone(), zoned(name, records)),
    withdraw: async (name, records) =>
      await unwritten(zone(), zoned(name, records)),
  }
}
