// Cron failures are occurrences, not a second monitor state machine. A door
// or heartbeat that is healthy again resolves nothing: a failure stays open,
// and keeps reaching agents, until one fixes its cause and resolves it
// (M-37965). Its last occurrence says when it stopped.
//
// The nightly backup is watched from here by the receipts it posts
// (../backup.ts), so a copy that never started is noticed by what it did not
// say, on a clock that is not its scheduler's.

import { sha256 } from '@yaks/graph/sha256'
import { dated, type Receipt } from '../backup.ts'
import type { TrackerStore } from './core.ts'
import { capture, type Context, origin } from '../report.ts'

/** A door of yaks.app the cron asks each minute, and the status it answers
 * when it serves. */
export type Probe = { name: string; url: string; status: number }

// The connector's door answers before any store is asked, and asks a caller
// with no session to sign in. An app's `api/me` reads its app row from the
// directory on every request (workers/yak directory.ts) and wakes no app
// store, so it fails when the directory stalls, which holds every page and
// tool waiting with it. Its `api/query` wakes the app's store and reads it in
// the grammar its pages write. The home page is the door a stranger comes to,
// and it has hung with the others answering.
export let PROBES: Probe[] = [
  { name: 'home', url: 'https://yaks.app/', status: 200 },
  { name: 'MCP', url: 'https://yaks.app/mcp', status: 401 },
  { name: 'app', url: 'https://yourname.yaks.app/recipes/api/me', status: 200 },
  {
    name: 'query',
    url: 'https://yourname.yaks.app/recipes/api/query?.recipe&.limit=1',
    status: 200,
  },
]

// How long a door may take to answer before it counts as down: a hang sends
// no bytes and throws nothing, so only a deadline sees it.
let PATIENCE = 10_000

/** Why one door is down, or '' when it answered as it does when it serves.
 * Any other status is a failure: a 4xx says the door refuses what its
 * callers send, as surely as a 5xx says it cannot serve. */
let probe = async (send: typeof fetch, { name, url, status }: Probe) => {
  try {
    let response = await send(url, {
      method: 'GET',
      signal: AbortSignal.timeout(PATIENCE),
      redirect: 'manual',
    })
    await response.body?.cancel()
    return response.status != status
      ? `${name} probe: ${response.status} from ${url}`
      : ''
  } catch (error) {
    return error instanceof Error && error.name == 'TimeoutError'
      ? `${name} probe: no answer within ${PATIENCE / 1000} s from ${url}`
      : `${name} probe unavailable: ${url}`
  }
}

/** Why a door is down: it failed twice in a row, or '' when either ask
 * answered as it serves. One request lost on the platform's own hop, with
 * the door answering every other ask that minute, is not a door down; a door
 * that is down fails the second ask too, and a failure our code throws is
 * reported where it is caught. */
let down = async (send: typeof fetch, door: Probe) =>
  await probe(send, door) && await probe(send, door)

/** Each door's failures group as a bug of its own: the connector's door asks
 * no store, and an app's asks the directory, so they fail for different
 * reasons. */
export let uptime = (door: Probe) => `tracker|platform-uptime|${door.name}`

/** What the monitor keeps about the backup: the key-value storage its
 * receipts live in, and `epoch`, the first night (`YYYY-MM-DD`) one is
 * expected of. Without an epoch nothing about the backup is reported. */
export type Backup = {
  storage: {
    get: <T>(key: string) => Promise<T | undefined>
    put: (key: string, value: unknown) => Promise<void>
  }
  epoch?: string
}

// The receipts door writes `backup-receipts` and the monitor's pass writes the
// other two keys, so neither overwrites what the other just wrote. A named copy
// keeps the same three of its own.
type Nights = Record<string, Receipt>
let RECEIPTS = 'backup-receipts'
// Every night up to this one has been looked at.
let CHECKED = 'backup-checked'
// The day the root's expiry was last reported.
let WARNED = 'backup-warned'
// The named copies, each with its first night, which only the door writes.
let COPIES = 'backup-copies'
let keyed = (key: string, copy?: string) => copy ? `${key}|${copy}` : key
// Roots expire within weeks: an older night says nothing to act on.
let KEPT = 40
let DAY = 86_400_000
// How close to its end the newest root is reported: a copy has had at least
// one night in which to replace it.
let NOTICE = 2 * DAY
// A night's better ending stands: a later attempt that did worse takes no
// root away.
let RANK = { failed: 0, incomplete: 1, complete: 2 }

let day = (time: number) => new Date(time).toISOString().slice(0, 10)
let next = (night: string) => day(Date.parse(night) + DAY)
let latest = (nights: Nights): Nights =>
  Object.fromEntries(Object.entries(nights).sort().slice(-KEPT))

// One fatal occurrence on the bug `fault` names. Its eid says what happened,
// so what is told twice is counted once.
let failing = (
  tracker: Pick<TrackerStore, 'ingest'>,
  context: Pick<Context, 'tags' | 'commit' | 'during' | 'request'>,
  now: number,
) =>
(fault: string, reason: string, eid?: string) =>
  tracker.ingest(capture(Error(reason), {
    sink: () => {},
    ...context,
    ...eid ? { eid: sha256(eid) } : {},
    level: 'fatal',
    fault,
    at: new Date(now).toISOString(),
  }))

/** Takes one night's receipt, and reports a night that did not copy
 * everything at once. A complete receipt resolves nothing. */
export let received = async (
  tracker: Pick<TrackerStore, 'ingest'>,
  { storage, epoch }: Backup,
  receipt: Receipt,
  now = Date.now(),
  context: Pick<Context, 'tags' | 'commit' | 'during' | 'request'> = origin(
    'yak-tracker',
    undefined,
    'Tracker.backup',
  ),
) => {
  let { copy, night, status, missing, reason } = receipt
  // Told before it is kept: a night whose failure the tracker could not take
  // stays without a receipt, so it is still reported as missing.
  // A named copy's host has already reported what went wrong, in more detail.
  if (!copy && status != 'complete' && epoch && night >= epoch) {
    await failing(tracker, context, now)(
      `tracker|backup|${status}`,
      `Backup of the night of ${night} ${status}` +
        (missing ? `, ${missing} missing` : '') +
        (reason ? `: ${reason}` : ''),
      `tracker|backup-receipt|${night}|${status}|${missing}|${reason}`,
    )
  }
  let key = keyed(RECEIPTS, copy)
  let nights = await storage.get<Nights>(key) ?? {}
  let held = nights[night]
  if (!held || RANK[status] >= RANK[held.status]) {
    await storage.put(key, latest({ ...nights, [night]: receipt }))
  }
  if (!copy) return
  let copies = await storage.get<Record<string, string>>(COPIES) ?? {}
  if (!copies[copy]) await storage.put(COPIES, { ...copies, [copy]: night })
}

// What the receipts leave unsaid: a night past its deadline with none, and a
// newest root about to expire. Its place among the nights is kept, so the
// nights that passed while the tracker was down are looked at once it is back.
let overdue = async (
  failed: ReturnType<typeof failing>,
  { storage, epoch }: Backup,
  now: number,
  copy?: string,
) => {
  if (!epoch) return
  let bug = copy ? `tracker|backup|${copy}` : 'tracker|backup'
  let named = copy ? ` ${copy}` : ''
  if (!dated(epoch)) {
    return await failed(
      'tracker|backup|epoch',
      `BACKUP_EPOCH is not a UTC date: ${epoch}`,
      `tracker|backup-epoch|${epoch}`,
    )
  }
  let nights = await storage.get<Nights>(keyed(RECEIPTS, copy)) ?? {}
  // A copy has a day from its cut, which falls somewhere in its night, so its
  // receipt is due once the day after that night has ended.
  let due = day(now - 2 * DAY)
  let checked = await storage.get<string>(keyed(CHECKED, copy))
  let from = [
    epoch,
    checked ? next(checked) : epoch,
    day(Date.parse(due) - (KEPT - 1) * DAY),
  ].sort().at(-1)!
  for (let night = from; night <= due; night = next(night)) {
    if (nights[night]) continue
    await failed(
      `${bug}|missing`,
      `No${named} backup receipt for the night of ${night}`,
      `${keyed('tracker|backup-missing', copy)}|${night}`,
    )
  }
  if (from <= due) await storage.put(keyed(CHECKED, copy), due)
  let until = Object.values(nights)
    .filter((r) => r.status != 'failed' && r.night >= epoch)
    .flatMap((r) => r.expiresAt ?? []).sort().at(-1)
  let today = day(now)
  if (
    !until || Date.parse(until) - now >= NOTICE ||
    await storage.get<string>(keyed(WARNED, copy)) == today
  ) return
  await failed(
    `${bug}|expiry`,
    Date.parse(until) > now
      ? `The newest restorable${named} backup expires at ${until}`
      : `The newest restorable${named} backup expired at ${until}`,
    `${keyed('tracker|backup-expiry', copy)}|${today}`,
  )
  await storage.put(keyed(WARNED, copy), today)
}
export let monitor = async (
  tracker: Pick<TrackerStore, 'ingest'>,
  last: number | undefined,
  send: typeof fetch = fetch,
  now = Date.now(),
  context: Pick<Context, 'tags' | 'commit' | 'during' | 'request'> = origin(
    'yak-tracker',
    undefined,
    'Tracker.monitor',
  ),
  backup?: Backup,
) => {
  let failed = failing(tracker, context, now)
  let reasons = await Promise.all(PROBES.map((door) => down(send, door)))
  for (let [i, reason] of reasons.entries()) {
    if (reason) await failed(uptime(PROBES[i]), reason)
  }
  // No heartbeat yet means the box reporter is not activated, not a failure.
  if (last != null && now - last > 300_000) {
    await failed('tracker|box-heartbeat', 'Box heartbeat overdue')
  }
  if (!backup) return
  await overdue(failed, backup, now)
  let { storage } = backup
  let copies = await storage.get<Record<string, string>>(COPIES) ?? {}
  for (let [copy, epoch] of Object.entries(copies)) {
    await overdue(failed, { storage, epoch }, now, copy)
  }
}
