import { gated } from '@yaks/fp'
import type { Bundle, Comp } from '@yaks/graph'
import type { Host } from '@yaks/host'
import type { Correspondence } from '@yaks/host/senders'
import { ADMIN } from '@yaks/platform/bots'
import { PLATFORM_STORE } from '@yaks/platform/names'
import { alertsTo } from '@yaks/notify/sent'
import { joined, line, sub } from '@yaks/query'
import { account } from './account.ts'
import { operatorGraph, storeQuery } from './api.ts'

// How many Operator reads are out at once. Each is a request of its own that
// reads the directory several times to admit the caller and find the space, and
// a person can sit in dozens of spaces, read five times each. Live, one support
// reply sent over a hundred of them together, and the directory's writers waited
// 1.2 s behind (bug 73244693, 2026-12-31 22:27 UTC).
let READS = 6

/** Directory identity and current seats, followed by the member spaces'
 * Operator graphs. The directory is never a message source here. */
export let operatorSources = (
  directory: (q: string) => Promise<Bundle[]>,
  operator: (space: string, q: string) => Promise<Bundle[]>,
): Correspondence =>
async (addresses) => {
  let emails = addresses.filter((a) => a.includes('@'))
  let phones = addresses.filter((a) => a.startsWith('+'))
  let by = [
    ...emails.length ? [line`.email.address=${emails}`] : [],
    ...phones.length ? [line`.phone.number=${phones}`] : [],
  ]
  let none = { handles: [], sources: [] }
  if (!by.length) return none
  let people = await directory(
    line`.person !trashed (${
      sub(joined(by, '|'))
    }) .fields=email.address,phone.number`,
  )
  if (!people.length) return none
  let seats = await directory(
    line`.member.person=${
      people.map((p) => p.entity.eid)
    } !trashed !member.space.trashed .fields=member.space.space.slug`,
  )
  let handles = people.flatMap((p) => [
    (p.email as Comp | undefined)?.address,
    (p.phone as Comp | undefined)?.number,
  ]).filter((v): v is string => typeof v == 'string' && !!v)
  let slugs = [
    ...new Set(seats.flatMap((b) => {
      let slug = (b.space as Comp | undefined)?.slug
      return typeof slug == 'string' ? [slug] : []
    })),
  ]
  let few = gated(READS)
  return {
    handles,
    sources: slugs.flatMap((slug) => {
      let read = (q: unknown) => few(() => operator(slug, String(q)))
      return [{ name: slug, read }, {
        name: slug,
        read: () => [],
        messages: () =>
          alertsTo(read, [...people.map((p) => p.entity.eid), ...handles]),
      }]
    }),
  }
}

/** Correspondence lent by the box's configured yaks.app admin connection. */
export let correspondence = (
  host: Pick<Host, 'vault' | 'config' | 'graph'>,
): Record<string, Correspondence> => ({
  'yaks.app': async (addresses) => {
    let { bearer } = await account(host)(ADMIN)
    return operatorSources(
      async (q) => await storeQuery(bearer, PLATFORM_STORE, [q]) as Bundle[],
      (slug, q) => operatorGraph(bearer, slug, { q }),
    )(addresses)
  },
})
