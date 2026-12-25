import { ask, said } from '@yaks/cloudflare/analytics'
import type { Bundle, Comp } from '@yaks/graph'
import type { Host } from '@yaks/host'
import type { Observe } from '@yaks/outside'
import { ADMIN } from '@yaks/platform/bots'
import { PLATFORM_STORE } from '@yaks/platform/names'
import { listed } from '@yaks/query'
import { account } from './account.ts'
import { storeQuery } from './api.ts'
import { type Answer, HOUR, type Jump, MINUTE, type Who } from './usage.ts'

type ObjectId = { namespace: string; object: string }
export type ReadTail = (
  id: ObjectId,
  since: number,
  until: number,
) => Promise<Answer | undefined>

type TrashTimes = (names: string[]) => Promise<Map<string, number>>
export type TrashUsage = { trashed: TrashTimes; read: ReadTail }

export let trashTimes = (
  host: Pick<Host, 'graph' | 'vault' | 'config'>,
): TrashTimes =>
async (names) => {
  let at = await account(host)(ADMIN)
  let apps: Bundle[] = await storeQuery(at.bearer, PLATFORM_STORE, [
    `.app.store=${listed(names)} .app ?trashed`,
  ])
  let parents = new Set(apps.map((row) => String((row.app as Comp).space)))
  let spaces: Bundle[] = parents.size
    ? await storeQuery(at.bearer, PLATFORM_STORE, [
      `.entity.eid=${listed(parents)} .trashed`,
    ])
    : []
  let stamp = (row: Bundle) =>
    Date.parse(String((row.trashed as Comp | undefined)?.at))
  let spaceTrash = new Map(spaces.map((row) => [row.entity.eid, stamp(row)]))
  return new Map(apps.map((row) => {
    let app = row.app as Comp
    let first = Math.min(
      stamp(row) || Infinity,
      spaceTrash.get(String(app.space)) || Infinity,
    )
    return [String(app.store), first]
  }))
}

let TAIL =
  `query StoreTail($account: String!, $namespace: String!, $object: String!, $since: Time!, $until: Time!) {
  viewer {
    accounts(filter: {accountTag: $account}) {
      stored: durableObjectsPeriodicGroups(limit: 1, filter: {
        namespaceId: $namespace, objectId: $object, datetime_geq: $since, datetime_lt: $until
      }) { sum { rowsRead rowsWritten duration } }
      entries: durableObjectsInvocationsAdaptiveGroups(limit: 1, filter: {
        namespaceId: $namespace, objectId: $object, datetime_geq: $since, datetime_lt: $until, type: "alarm"
      }) { sum { requests } }
    }
  }
}`

export let readTail = (
  account: string,
  token: () => string | undefined,
  observe?: Observe,
): ReadTail =>
async (id, since, until) => {
  let credential = token()
  if (!credential) return
  return said(
    await ask<Answer>(
      { CF_ANALYTICS_TOKEN: credential },
      TAIL,
      {
        account,
        ...id,
        since: new Date(since).toISOString(),
        until: new Date(until).toISOString(),
      },
      undefined,
      undefined,
      observe,
    ),
  )
}

/** Only recheck continuations of a jump. The first costly window still
 * reports, including an incident that stopped by the time it was measured. */
export let quietTails = async (
  jumps: Jump[],
  who: Map<string, Who>,
  hour: number,
  usage: TrashUsage,
  failed: (error: unknown) => void | Promise<void>,
): Promise<Set<Jump>> => {
  let candidates = jumps.flatMap((jump) => {
    let tags = who.get(jump.subject)?.tags
    return jump.continuing && tags?.name &&
        tags.scripts?.split(', ').includes('yak')
      ? [{
        jump,
        name: tags.name,
        id: {
          namespace: tags.namespace,
          object: tags.object,
        },
      }]
      : []
  })
  let quiet = new Set<Jump>()
  if (!candidates.length) return quiet
  let trashed: Map<string, number>
  try {
    trashed = await usage.trashed([...new Set(candidates.map((c) => c.name))])
  } catch (error) {
    await failed(error)
    return quiet
  }
  let until = hour + HOUR
  let tails = new Map<string, ReturnType<ReadTail>>()
  await Promise.all(candidates.map(async ({ jump, name, id }) => {
    let at = trashed.get(name)
    if (at == null || at <= hour || at >= until) return
    // Only a complete minute can show what happened after the trash write.
    let since = Math.ceil(at / MINUTE) * MINUTE
    if (since >= until) return
    let tail = tails.get(jump.subject)
    if (!tail) {
      tail = usage.read(id, since, until).catch(async (error) => {
        await failed(error)
        return undefined
      })
      tails.set(jump.subject, tail)
    }
    let sample = (await tail)?.viewer?.accounts?.[0]
    if (!sample?.stored || !sample.entries) return
    let alarm = sample.entries.some((row) => row.sum.requests > 0)
    let spent = sample.stored.reduce(
      (total, row) => total + (row.sum[jump.metric.name] ?? 0),
      0,
    )
    if (!alarm && spent < jump.metric.floor) quiet.add(jump)
  }))
  return quiet
}
