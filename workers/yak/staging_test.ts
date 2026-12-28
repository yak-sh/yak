// A missing named-environment binding silently disables a door; a reused
// resource writes staging traffic into production. Hold both boundaries.
import { test } from '@yaks/testing'
import { assert, assertEquals, assertNotEquals } from '@std/assert'
import { parse } from 'smol-toml'

let config = parse(
  Deno.readTextFileSync(new URL('./wrangler.toml', import.meta.url)),
)
let staging = (config.env as Record<string, Record<string, unknown>>).staging

test('staging repeats the kernel bindings without production resources', () => {
  for (
    let key of [
      'migrations',
      'containers',
      'ai',
      'assets',
      'send_email',
      'version_metadata',
      'cache',
      'exports',
    ]
  ) assertEquals(staging[key], config[key], `${key} must exist on staging`)

  // The same objects, each in staging's own Worker when another holds it.
  type Objects = { bindings: { name: string; script_name?: string }[] }
  let objects = (o: unknown) => (o as Objects).bindings
  let live = objects(config.durable_objects)
  assertEquals(
    objects(staging.durable_objects).map(({ script_name: _, ...b }) => b),
    live.map(({ script_name: _, ...b }) => b),
  )
  for (let row of objects(staging.durable_objects)) {
    let script = live.find((b) => b.name == row.name)!.script_name
    if (script) assertEquals(row.script_name, `${script}-staging`)
  }

  // The same logs and traces, kept in Cloudflare. Export destinations are
  // staging names no export destinations.
  let kinds = config.observability as Record<string, Record<string, unknown>>
  let own = staging.observability as Record<string, Record<string, unknown>>
  assertEquals(Object.keys(own), Object.keys(kinds))
  for (let [kind, live] of Object.entries(kinds)) {
    if (typeof live != 'object') {
      assertEquals(
        own[kind],
        live,
        `observability.${kind} must match on staging`,
      )
      continue
    }
    let { destinations: _, ...rest } = live
    let { destinations, ...mine } = own[kind]
    assertEquals(mine, rest, `observability.${kind} must match on staging`)
    assertEquals(destinations, undefined, `staging exports no ${kind}`)
  }

  for (
    let [key, resource] of [
      ['dispatch_namespaces', 'namespace'],
      ['r2_buckets', 'bucket_name'],
      ['kv_namespaces', 'id'],
      ['d1_databases', 'database_id'],
      ['analytics_engine_datasets', 'dataset'],
      ['services', 'service'],
    ]
  ) {
    let live = config[key] as Record<string, string>[]
    // The backup is tried on staging before production has a progress bucket.
    let isolated = (staging[key] as Record<string, string>[]).filter((r) =>
      r.binding != 'BACKUP_STATE' || live.some((l) => l.binding == r.binding)
    )
    assertEquals(isolated.map((r) => r.binding), live.map((r) => r.binding))
    for (let row of isolated) {
      if (key == 'services' && row.binding == 'TRACKER') continue
      // Map tiles are public and read only (@yaks/maps/door): staging draws from
      // production's.
      if (key == 'r2_buckets' && row.binding == 'MAPS') continue
      assertNotEquals(
        row[resource],
        live.find((r) => r.binding == row.binding)![resource],
      )
    }
  }
  // A backup copies every bucket it is lent, and never its own progress.
  let buckets = (staging.r2_buckets as { bucket_name: string }[])
    .map((r) => r.bucket_name)
  assertEquals(new Set(buckets).size, buckets.length)
  // Same doors and numbers, their own counters.
  let rates = (rows: unknown) =>
    (rows as { name: string; simple: unknown }[]).map((r) => [r.name, r.simple])
  assertEquals(rates(staging.ratelimits), rates(config.ratelimits))
  for (let row of staging.ratelimits as { namespace_id: string }[]) {
    assert(
      !(config.ratelimits as { namespace_id: string }[])
        .some((r) => r.namespace_id == row.namespace_id),
    )
  }
  assertEquals(staging.name, 'yak-staging')
  let vars = staging.vars as Record<string, string>
  assertEquals(vars.APEX, 'yaks.fyi')
  assertEquals(vars.WORKER_NAME, staging.name)
  assertEquals(vars.ENVIRONMENT, 'staging')
  assertEquals(
    vars.DISPATCH_NAMESPACE,
    (staging.dispatch_namespaces as { namespace: string }[])[0].namespace,
  )
  assertEquals(
    vars.VIEWS_DATASET,
    (staging.analytics_engine_datasets as { dataset: string }[])[0].dataset,
  )
  // One account's purge budget, split between the two.
  let share = (v: unknown) => (v as { PURGE_SHARE: number }).PURGE_SHARE
  assert(share(vars) > 0 && share(config.vars) > 0)
  assert(share(vars) + share(config.vars) <= 1)
  assertNotEquals(vars.CF_ZONE, (config.vars as Record<string, string>).CF_ZONE)
  assert(!('MAIL_SINK' in vars), 'the owner address belongs in a secret')
})
