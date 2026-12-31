import type { Bundle, Comp } from '@yaks/graph'
import type { Host } from '@yaks/host'
import type { Correspondence } from '@yaks/host/senders'
import { ADMIN } from '@yaks/platform/bots'
import { PLATFORM_STORE } from '@yaks/platform/names'
import { alertsTo } from '@yaks/notify/sent'
import { joined, line, sub } from '@yaks/query'
import { account } from './account.ts'
import { operatorGraph, storeQuery } from './api.ts'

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
  return {
    handles,
    sources: slugs.flatMap((slug) => {
      let read = (q: unknown) => operator(slug, String(q))
      return [{ read }, {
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
