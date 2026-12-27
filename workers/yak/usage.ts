// The meter (D-32751 §Billing and metering, T-32757): what each app and each
// space spent this calendar month, read from Cloudflare's own analytics rather
// than counted in our code. Every app store is a Durable Object named
// `<space>/<app>` (directory.ts `storeName`), and its namespace turns that
// name into an object id. Analytics groups by that id, so two deployments
// may hold the same app handle without mixing their bills.
//
// Each hour the directory's meter wake owes a run (@yaks/billing/effects
// `read_meter`): one GraphQL call for the month so far (`reading`), then a run
// for each space (`metered`), which writes `meter` on it and each of its apps
// whose reading moved (a space's is its apps summed, what it spent left where
// meter.ts `spend` adds it up), and `plan{free}` on a space that has none yet,
// after a spend of nothing where its meter is on another month. The write
// carries the kernel flag, because a person never states their own bill. It
// asks no store anything: a request to one would be a request the next reading
// counts.
//
// Two datasets, because one does not carry both numbers:
// `durableObjectsInvocationsAdaptiveGroups` has `sum.requests` by invocation
// type, `durableObjectsPeriodicGroups` has inbound socket messages and rows,
// both carry `dimensions.objectId`. Stored bytes are not from analytics:
// `durableObjectsStorageGroups` is account-wide, with no per-object dimension,
// so an app's size is what its own store told the directory when a write last
// moved it (meter.ts `weighed`). The sweep leaves that figure where it is and
// adds a space's up from it, and lists the space's photos and files in the
// bucket, writing what each app's prefix holds on its row (@yaks/billing/space-held).
// The datasets are documented at
// https://developers.cloudflare.com/durable-objects/observability/metrics-and-analytics/
// which describes namespace and object metrics. Object ids identify the
// same object across both datasets and remain distinct across deployments.
//
// Without CF_ANALYTICS_TOKEN only R2 storage is measured; analytics readings
// remain untouched until that binding is configured.
//
// What a space is allowed — the ceilings, the letters, the line the agent
// reads and the sentence a door says no with — is meter.ts, which this half
// reads and the Store object reads too.
import { addressed } from '@yaks/platform/versions'
import type { Change } from '@yaks/release/written'
import { patient } from '@yaks/blob'
import { type ByDay, series, summed } from '@yaks/ui/chart'
import { type Bundle, token } from '@yaks/graph'
import { Stale } from '@yaks/graph/errors'
import type { Reading } from '@yaks/billing/effects'
import * as dirPart from './directory.ts'
import {
  directory,
  type MeteredApp,
  type MeteredSpace,
  stamp,
  stampInPages,
  storeName,
} from './directory.ts'
import type { Space } from '@yaks/platform/directory-types'
import {
  capped,
  type Counts,
  left,
  type Meter,
  monthOf,
  none,
  requestUnits,
  spent,
  storedDollars,
  thisMonth,
} from '@yaks/billing/meter'
import { type Read, tellLimits } from '@yaks/billing/limit-notices'
import { bound, type Env } from './env.ts'
import { holders, holding, outside } from '@yaks/billing/space-held'
import { atStored, capLine, level, unpaidFiles } from '@yaks/billing/standing'
import { ceilings, FILES, filesCeiling, WARN } from '@yaks/platform/plans'
import { letterRows } from './mail-host.ts'
import { INTERNAL, NOREPLY } from '@yaks/mail/platform-letter'
import type { Host } from '@yaks/platform/host'
import { KERNEL } from '@yaks/store/meta'
import { meta } from './speaks.ts'
import {
  type Alerts,
  billingStart,
  type Hour,
  type Usage,
  warning,
} from './usage-alert.ts'
import {
  accountOf,
  daysOfAnswer,
  interval,
  read,
  settled,
  usage,
} from '@yaks/cloudflare/durable-usage'
import { caught } from '@yaks/workerd/defects'
import { elapsed } from '@yaks/workerd/hops'
import { visited } from '@yaks/visits/page-views'

// The account alert's settled hour uses the same discounted request units
// as the app meter. Keep the provider's raw counters out of the alert row.
export let hourOf = (
  answer: Parameters<typeof settled>[0],
  now: Date,
): Hour | null => {
  let hour = settled(answer, now)
  if (!hour) return null
  let { ws_messages, ws_hibernated, ...rest } = hour
  return {
    ...rest,
    requests: requestUnits({ ...rest, ws_messages, ws_hibernated }),
  }
}

let accountAlert = async (env: Env, usage: Usage, hour: Hour | null) => {
  let graph = meta(env)
  let [row] = await graph.query('.entity.eid=yak-meter') as {
    account_alert?: Alerts
  }[]
  let { body, next } = warning(
    usage,
    hour,
    row?.account_alert ?? null,
  )
  // The letter and the mark that says it was written, in one transaction:
  // the directory's pool sends it.
  let letter = body
    ? letterRows({
      to: INTERNAL,
      replyTo: NOREPLY,
      subject: 'Cloudflare usage alert',
      body,
    }, env)
    : []
  await graph.apply([...letter, {
    entity: { eid: 'yak-meter' },
    account_usage: usage,
    account_alert: next,
  }], KERNEL)
}

// The hourly reading has nobody waiting on it, so it waits out a busy bucket
// for about a minute where an upload gives up within seconds: R2 refuses a
// list of a prefix that a burst of writes is landing in (10058).
let SWEEP = { tries: 8, wait: 500 }

// A row whose figures read as it already holds them, read the same day, owes
// no write: most apps and spaces are idle in most hours, and the directory
// answers nobody while it applies one. A trend moves only with its requests or
// when a day turns and the window with it. Where only storage is measured
// there is no `at`, and the figures alone decide.
let unmoved = (
  meter: Meter | null,
  reading: Record<string, unknown>,
  at?: string,
) => {
  let was: Record<string, unknown> | null = meter
  return !!was && (!at || String(was.at).slice(0, 10) == at.slice(0, 10)) &&
    Object.entries(reading).every(([k, v]) => (was[k] ?? 0) == v)
}

/** What one hourly reading writes, for the spaces the directory holds and
 * their apps: each app's and space's `meter`, the spaces whose meter is on
 * another month (`turned`), and the failures to list a space's files
 * (`refused`). A space whose files cannot be listed keeps its figures, every
 * other space is still read. `counts` is the analytics' figures for an app,
 * or null where no credential was given and only storage is measured. */
export let measured = async (
  spaces: { space: MeteredSpace; apps: MeteredApp[] }[],
  { sizesOf, counts, daysOf, month, now }: {
    sizesOf: (
      space: MeteredSpace,
      apps: MeteredApp[],
    ) => Promise<Map<string, number>>
    counts: ((space: MeteredSpace, app: MeteredApp) => Counts) | null
    daysOf?: (space: MeteredSpace, app: MeteredApp) => ByDay
    month: string
    now: Date
  },
) => {
  let at = now.toISOString()
  let entities: Bundle[] = []
  let turned: Bundle[] = []
  let charged: Bundle[] = []
  let refused: unknown[] = []
  let read: Read<MeteredSpace>[] = []
  for (let { space, apps } of spaces) {
    let alive = apps.filter((a) => !a.trashed).length
    // What the space holds, app by app (@yaks/billing/space-held). A space whose files cannot
    // be listed keeps its figures, its apps' too: with no listing, `holding`
    // reads them off the rows.
    let sizes = await sizesOf(space, apps)
      .catch((e) => {
        refused.push(e)
        return undefined
      })
    let held = holding(space, apps, sizes)
    let filesOf = (app: MeteredApp) => held.apps.get(app.eid)!.files
    // An hour of what it holds past its plan's allowance, from its budget.
    let stored = storedDollars(space, held.files, 1, now)
    if (stored) {
      charged.push({
        entity: { eid: space.eid },
        spend: { month, stored, source: 'files' },
      })
    }
    // A space that has just crossed a line — or fallen back under one — has
    // something new to hear, so the mark that it was told goes (unseen.ts
    // `ceiling` writes it back). A level that has not moved keeps its mark,
    // which is what makes the line ride one reply.
    let was = level(space, alive, now)
    let after = (meter: Partial<Meter>) => ({
      ...space,
      meter: { ...spent(space, now), ...meter },
    })
    let moved = (meter: Partial<Meter>) =>
      level(after(meter), alive, now) != was
    let found = (meter: Partial<Meter>) => {
      if (!space.trashed) read.push({ space: after(meter), apps: alive })
    }
    // R2 accounting does not depend on the analytics credential. Leave the
    // analytics timestamp/month untouched when only storage was measured.
    if (!counts) {
      let meter = { bytes: held.bytes, files: held.files }
      found(meter)
      if (!unmoved(space.meter, meter)) {
        entities.push({
          entity: { eid: space.eid },
          meter,
          ...(moved(meter) ? { notified: null } : {}),
        })
      }
      for (let app of apps) {
        let files = filesOf(app)
        if (sizes && files != (app.meter?.files ?? 0)) {
          entities.push({ entity: { eid: app.eid }, meter: { files } })
        }
      }
      continue
    }
    let total = { ...none(), bytes: held.bytes, files: held.files }
    let days: ByDay[] = []
    for (let app of apps) {
      let got = counts(space, app)
      let requests = daysOf?.(space, app) ?? {}
      days.push(requests)
      // No `bytes`: the store's own figure stands, and a patch leaves it.
      let meter = { month, ...got, ...sizes ? { files: filesOf(app) } : {} }
      if (!unmoved(app.meter, meter, at)) {
        entities.push({
          entity: { eid: app.eid },
          meter: { ...meter, at },
          ...daysOf ? { trend: { requests } } : {},
        })
      }
      total.requests += got.requests
      total.ws_messages += got.ws_messages
      total.ws_hibernated += got.ws_hibernated
      total.rows_read += got.rows_read
      total.rows_written += got.rows_written
    }
    // The space's own reading: its apps summed, and nothing it spent. What a
    // space spends (letters, models, voice, texts, seconds) is counted where
    // it happens and added up by the directory (meter.ts `spend`), and a
    // reading that carried it back would write over a count that landed
    // while the sweep ran. A space whose meter is on another month is turned
    // to this one first, by a spend of nothing (`turned`), in the directory's
    // own transaction, which starts the month over without losing a count.
    // A space whose reading has not moved, and that is on a plan, is left
    // as its apps are.
    let reading = { month, ...total }
    found(reading)
    if (space.tier && unmoved(space.meter, reading, at)) continue
    let meter = { ...reading, at }
    if (!thisMonth(space.meter, month)) {
      turned.push({ entity: { eid: space.eid }, spend: { month } })
    }
    entities.push({
      entity: { eid: space.eid },
      meter,
      ...daysOf ? { trend: { requests: summed(days) } } : {},
      ...(moved(meter) ? { notified: null } : {}),
      // Every space is on the free tier until its payment provider says so
      // (D-32751); one that already carries a plan keeps it.
      ...(space.tier ? {} : { plan: { tier: 'free' } }),
    })
  }
  return { entities, turned, charged, refused, read }
}

type Dir = ReturnType<typeof directory>

/** The words a space's owners hear about its cap on use past its plan now, and the
 * name of the one notification they make for each owner: one line at four
 * fifths of the cap and one when no more may be drawn (@yaks/billing/meter
 * `capped`), each named by the space, the month and the standing, so the hourly
 * reading that finds it again tells nobody twice. Null for a space with nothing
 * to hear. */
export let capNotice = (space: MeteredSpace, now: Date, env: Host = {}) => {
  let standing = capped(space, now)
  return standing && {
    words: capLine(space, standing, env, now),
    id: (owner: string) =>
      `overage-cap|${space.eid}|${monthOf(now)}|${standing}|${owner}`,
  }
}

// Each line told to the space's Operator for each of its owners, whom it
// tells or asks (build-door.ts `tell`, which reports its own failures).
let capsTold = async (
  env: Env,
  dir: Dir,
  spaces: MeteredSpace[],
  now: Date,
) => {
  let { tell } = await import('./build-door.ts')
  for (let space of spaces) {
    let notice = capNotice(space, now, env)
    if (!notice) continue
    for (let owner of await dir.owners(space)) {
      await tell(env, space, {
        to: owner,
        words: notice.words,
        id: notice.id(owner),
        needs: true,
      })
    }
  }
}

// Each limit a space has reached, told to its Operator for its owners, and
// marked on the space once it has been (@yaks/billing/limit-notices).
let limitsTold = async (
  env: Env,
  dir: Dir,
  read: Read<Space | MeteredSpace>[],
  now: Date,
) => {
  let { recordEvent } = await import('./build-door.ts')
  let marks = await tellLimits(read, {
    now,
    env,
    owners: (space) => dir.owners(space),
    tell: (space, telling) => recordEvent(env, space.eid, telling),
    failed: (e, space) =>
      caught(e, { request: 'tell limits', space: space.slug }),
  })
  await stampInPages(env, marks, { stamp: false })
}

// The limit a door just refused a space at (`full`, `fullFiles`).
let refusedAt = (
  env: Env,
  dir: Dir,
  space: Space,
  apps: { trashed?: unknown }[],
  held: Read<Space>['held'],
  refused: 'bytes' | 'files',
  now: Date,
) =>
  limitsTold(env, dir, [{
    space,
    apps: apps.filter((a) => !a.trashed).length,
    held,
    refused,
  }], now).catch((e) =>
    caught(e, { request: 'tell limits', space: space.slug })
  )

/** The hour's one reading of the account up to `now`: what each space's apps
 * used, for a run of its own to write ({@link metered}), and the account's own
 * alert. */
export let reading = async (
  env: Env,
  now = new Date(),
): Promise<Reading[]> => {
  let at = now.toISOString()
  // App budgets use calendar months. The account warning uses the same
  // billing start in the analytics query and the sent-level key, so old
  // calendar-month receipts cannot suppress a warning for the billing month.
  let accountSince = billingStart(now, Number(env.CF_BILLING_DAY ?? 1))
  let hour = interval(now)
  let answer = env.CF_ANALYTICS_TOKEN
    ? await usage(env, {
      account: env.CF_ACCOUNT ?? '',
      since: `${monthOf(now)}-01T00:00:00Z`,
      accountSince,
      recent: new Date(Date.parse(series(null, 30, now.getTime()).from))
        .toISOString(),
      until: at,
      hourSince: hour.since,
      hourUntil: hour.until,
    })
    : null
  let counts = answer && read(answer)
  let days = answer && daysOfAnswer(answer)
  let dir = directory(bound(env.DIRECTORY, dirPart.fetch, env))
  // An app whose space is gone is nobody's to measure, and not read.
  let spaces = await dir.meteredSpaces()
  let every = await dir.meteredApps(spaces)
  let apps = Map.groupBy(every, (a) => a.space)
  let elsewhere = Map.groupBy(
    every.filter((app) => app.files),
    (app) => app.files!.split('/')[0],
  )
  // Visits are read beside the bill and never hold it up: a reading that
  // fails leaves each app's last figure where it is.
  let views = counts && await visited(env, every.map((a) => a.eid))
    .catch((e) => {
      caught(e, { request: 'meter visits' })
      return null
    })
  let account = answer && accountOf(answer, at, accountSince)
  if (answer && account) await accountAlert(env, account, hourOf(answer, now))
  return spaces.map((space) => {
    let departed = elsewhere.get(space.store)
      ?.filter((app) => app.space != space.eid)
      .map(({ eid, slug, files, blobs }) => ({ eid, slug, files, blobs }))
    return {
      space: space.eid,
      ...counts && days
        ? {
          apps: Object.fromEntries((apps.get(space.eid) ?? []).map((app) => {
            let id = String(env.STORE.idFromName(storeName(space, app)))
            return [app.eid, {
              counts: {
                ...counts.get(id) ?? none(),
                ...views ? { visits: views.get(app.eid) ?? 0 } : {},
              },
              days: days.get(id) ?? {},
            }]
          })),
        }
        : {},
      ...departed?.length ? { departed } : {},
    }
  })
}

/** Write one space's meter and its apps' from the reading made at `now`; how
 * many rows. Run twice it writes the same figures and charges the hour once. A
 * space whose files cannot be listed keeps its last figure, and the refusal is
 * thrown once the rest has landed. */
export let metered = async (
  env: Env,
  { space: eid, apps: figures, departed }: Reading,
  now = new Date(),
): Promise<number> => {
  let at = now.toISOString()
  let dir = directory(bound(env.DIRECTORY, dirPart.fetch, env))
  let space = await dir.meteredSpace(eid)
  // Erased since, or a later hour's reading has landed.
  if (!space || figures && String(space.meter?.at ?? '') > at) return 0
  // An app made since the reading has no figures in it.
  let apps = (await dir.meteredApps([space]))
    .filter((app) => !figures || figures[app.eid])
  let { entities, turned, charged, refused, read: found } = await measured(
    [{ space, apps }],
    {
      sizesOf: (space, apps) =>
        fileSizes(env, space, apps, SWEEP.tries, SWEEP.wait, departed),
      counts: figures ? (_space, app) => figures[app.eid].counts : null,
      daysOf: figures ? (_space, app) => figures[app.eid].days : undefined,
      month: monthOf(now),
      now,
    },
  )
  // A reading is maintenance, not use. Keep the existing last-write stamps;
  // spends and app byte reports still refresh them at their own doors. A
  // month's turn goes first.
  await stampInPages(env, turned, { stamp: false })
  await stampInPages(env, entities, { stamp: false })
  if (charged.length) await chargedFiles(env, space, charged[0], at)
  await capsTold(env, dir, [space], now)
  await limitsTold(env, dir, found, now)
  // What the space drew past its plan, told to the provider to bill on its
  // next invoice (billing.ts `bill`), as the month read before this hour's
  // spend: that is told the next hour.
  let { bill } = await import('./billing.ts')
  await bill(env, [space], now)
  if (refused.length) throw refused[0]
  return entities.length + charged.length
}

// An hour of photos and files past an allowance is a spend, added to the month
// in the directory's own transaction like every other (meter.ts `spend`). The
// hour it was for is kept in the same write, so it is charged once.
let chargedFiles = async (
  env: Env,
  space: MeteredSpace,
  charge: Bundle,
  at: string,
) => {
  let last = space.meter?.stored_at ?? null
  if (last && Date.parse(last) >= Date.parse(at)) return
  try {
    await stamp(env, {
      entities: [{
        ...charge,
        meter: { stored_at: at },
        $was: { meter: { stored_at: token(last) } },
      }],
    })
  } catch (error) {
    // Another run of this hour charged it.
    if (!(error instanceof Stale)) throw error
  }
}

// The byte ceiling, at the door that adds data (apps.ts): the space's last
// reading, and near the ceiling what its apps' stores have told the directory
// since, with the bytes on their way in added. Under the ceiling an hour-old
// figure is close enough; near it the directory is asked, never the stores —
// a store says its own size after every write that moves it.
//
// App data only; photos and files have their own R2 ceiling below.
export let full = async (
  env: Env,
  space: Space,
  extra = 0,
  now = new Date(),
) => {
  let free = ceilings(space.tier, space)
  if (!free) return ''
  if (spent(space, now).bytes + extra < free.bytes * WARN) return ''
  let dir = directory(bound(env.DIRECTORY, dirPart.fetch, env))
  let apps = await dir.apps(space)
  let held = holding(space, apps)
  if (held.bytes + extra <= free.bytes) return ''
  await refusedAt(env, dir, space, apps, held, 'bytes', now)
  return atStored(space, 'bytes', held, env)
}

// Space-owned R2 objects, each key with its size: live files, uploaded blobs,
// trash and local history, and the uploads its apps keep outside it (@yaks/billing/space-held
// `outside`). Shared sha/ pins are platform retention, not attributable
// physical bytes of one space. The trailing slash prevents a space from
// counting a slug sibling. `tries` and `wait` are `patient`'s: how long a busy
// bucket is waited out.
export let fileSizes = async (
  env: Env,
  space: Pick<Space, 'store'>,
  apps: Parameters<typeof outside>[1] = [],
  tries?: number,
  wait?: number,
  departed: Parameters<typeof holders>[1] = [],
) => {
  let sizes = new Map<string, number>()
  let gone = holders(space, departed)
  for (let prefix of [`${space.store}/`, ...outside(space, apps)]) {
    let cursor: string | undefined
    do {
      let page = await patient(
        () => env.BLOBS.list({ prefix, cursor }),
        undefined,
        tries,
        wait,
      )
      for (let object of page.objects) {
        if (!gone(object.key).size) {
          sizes.set(object.key, object.size)
        }
      }
      cursor = page.truncated ? page.cursor : undefined
    } while (cursor)
  }
  return sizes
}

// The files ceiling, at every door that writes them, as `full` is for app
// data: under the warning line the hourly reading with every byte arriving
// added is close enough, and near it R2 itself is read. Listing a space's
// whole prefix on every upload is what R2 refuses a burst of uploads for
// (10058). Use actual body sizes, never the caller's Content-Length. Near the
// line, overwrites spend only growth and duplicates spend none. The refusal
// says what the listing found each app holds, which needs no app's row.
export let fullFiles = async (
  env: Env,
  space: Space,
  writes: { key: string; bytes: number }[],
  now = new Date(),
) => {
  let allowed = FILES[space.tier ?? 'free']
  let ceiling = filesCeiling(space.tier, space.extraFiles)
  let arriving = writes.reduce((sum, w) => sum + w.bytes, 0)
  let near = (line: number) =>
    (spent(space, now).files ?? 0) + arriving >= line * WARN
  // Past the allowance with budget to pay for it, only the owner's ceiling
  // is near enough to list: a space holding terabytes is not listed for
  // every photo.
  if (!near(ceiling) && (!near(allowed) || left(space, now) > 0)) return ''
  let dir = directory(bound(env.DIRECTORY, dirPart.fetch, env))
  let [apps, departed] = await Promise.all([
    dir.apps(space),
    dir.departedApps(space),
  ])
  let sizes = await elapsed(
    'r2_quota_wait',
    () => fileSizes(env, space, apps, undefined, undefined, departed),
  )
  let held = holding(space, apps, sizes)
  let delta = 0
  // A batch may repeat a path; parallel puts can finish in either order.
  let incoming = new Map<string, number>()
  for (let w of writes) {
    incoming.set(w.key, Math.max(incoming.get(w.key) ?? 0, w.bytes))
  }
  for (let [key, bytes] of incoming) {
    delta += bytes - (sizes.get(key) ?? 0)
  }
  if (delta <= 0) return ''
  if (held.files + delta > ceiling) {
    await refusedAt(env, dir, space, apps, held, 'files', now)
    return atStored(space, 'files', held, env)
  }
  // Past the plan's allowance, what is held is paid from the budget, so
  // nothing more is taken once the month's budget is spent.
  return held.files + delta > allowed && !left(space, now)
    ? unpaidFiles(space, env)
    : ''
}

/** Whether a space's files have room for media a model is about to make
 * (@yaks/blob ArtifactStore `room`): one with no byte left is refused as full,
 * the person's to free, before the model is paid. */
export let mediaRoom = (env: Env, space: Space) => async () => {
  let full = await fullFiles(env, space, [{ key: '', bytes: 1 }])
  if (full) {
    throw new (await import('@yaks/model')).ModelError('space_full', full)
  }
}

/** Why the space has no room for what a write sends, or '' when it has. */
export let fullAt = (env: Env, space: Space, sent: Change[]) =>
  fullFiles(
    env,
    space,
    sent.flatMap((f) =>
      f.sha && f.size ? [{ key: addressed(f.sha), bytes: f.size }] : []
    ),
  )
