// A resource belongs to the app's immutable store handle. The directory keeps
// the intent before Cloudflare is called, so a lost reply can be found by name
// on retry and a failed deploy never strands storage without an owner.
import { line } from '@yaks/query'
import { token } from '@yaks/graph/sha256'
import type { App } from '@yaks/platform/directory-types'
import type { AppAccount } from '@yaks/cloudflare/app-scripts'
import type { Meta } from '@yaks/store/meta'
import { KERNEL } from '@yaks/store/meta'
import {
  type Bound,
  type Config,
  requests,
} from '@yaks/store/app-worker-config'
import {
  discard,
  found,
  keepBucket,
  made,
  type Measure,
  measured,
  resourceName,
} from '@yaks/cloudflare/app-resources'
import { hasAppAccount, namespace } from '@yaks/cloudflare/app-scripts'
import { refuse } from '@yaks/tools/arguments'

/** The directory a host lends, where an app's bindings are recorded. */
export type Recorded = Pick<Meta, 'query' | 'apply'>

/** A resource bound to an app, and the row recording it. */
export type Binding = Bound & { eid: string; app: string }

// What is bound to an app — or to many apps in one read, which is how a
// listing asks (tools.ts `app_list`, T-35431). Every row names its own app, so
// the flat answer groups without a second question.
export let bindings = async (
  dir: Pick<Recorded, 'query'>,
  app: Pick<App, 'eid'> | Pick<App, 'eid'>[],
): Promise<Binding[]> => {
  let eids = [app].flat().map((a) => a.eid)
  if (!eids.length) return []
  return boundOf(await dir.query(line`.binding.app=${eids}`))
}

/** The bindings among rows already read, in the order `bindings` says them
 * (directory.ts `Listing`). */
export let boundOf = (
  rows: { entity: { eid: string }; binding?: unknown }[],
): Binding[] =>
  rows.flatMap((r) =>
    r.binding
      ? [{ ...(r.binding as Omit<Binding, 'eid'>), eid: r.entity.eid }]
      : []
  ).sort((a, b) => a.name.localeCompare(b.name) || a.type.localeCompare(b.type))

/** What counts a binding's resource (@yaks/cloudflare/app-resources
 * `measured`), none on a host that holds no account to ask. */
export let measuring = (
  env: AppAccount,
): ((b: Binding) => Promise<Measure>) | undefined =>
  hasAppAccount(env) ? (b) => measured(env, b) : undefined

let matches = (a: Bound, b: Pick<Bound, 'name' | 'type'>) =>
  a.name == b.name && a.type == b.type

/** The resources `config` asks for, made where `held` (the app's bindings,
 * which a caller that read them already hands) has none. */
export let provision = async (
  env: AppAccount,
  dir: Recorded,
  app: Pick<App, 'eid'>,
  store: string,
  config: Config,
  had: Binding[] | Promise<Binding[]> = bindings(dir, app),
): Promise<Binding[]> => {
  let held = await had
  let bound: Binding[] = []
  for (let want of requests(config)) {
    if (
      want.type == 'vectorize' && !want.preset &&
      !(want.dimensions && want.metric) &&
      !held.some((b) => matches(b, want))
    ) {
      throw refuse(
        'arguments',
        `vectorize.${want.name}: first creation needs dimensions and metric, or preset, on this vectorize entry in wrangler.jsonc`,
      )
    }
  }
  for (let want of requests(config)) {
    let b = held.find((b) => matches(b, want))
    if (!b) {
      let resource = await resourceName(store, want.name, namespace(env))
      let row = {
        app: app.eid,
        name: want.name,
        type: want.type,
        id: '',
        resource,
      }
      try {
        let [saved] = await dir.apply([
          { entity: { eid: '$binding' }, binding: row },
        ], KERNEL)
        b = { ...row, eid: saved.entity.eid }
      } catch (e) {
        // Two releases may ask together; the graph's unique key decides who
        // wrote the intent, and both then address the same Cloudflare name.
        b = (await bindings(dir, app)).find((b) => matches(b, want))
        if (!b) throw e
      }
    }
    if (!b.id) {
      let id = await found(env, b)
      if (!id) {
        try {
          id = await made(env, b, want)
        } catch (e) {
          // A racing create or a lost response is recoverable by its exact
          // reserved name. A refusal with no resource keeps the original why.
          id = await found(env, b).catch(() => '')
          if (!id) throw e
        }
      }
      // R2 creates buckets with a seven-day incomplete multipart abort rule.
      // Configure retained storage before exposing the binding, including a
      // create whose reply was lost and recovered by its reserved name.
      if (b.type == 'r2_bucket') {
        await keepBucket(env, b.resource)
      }
      try {
        // Filled in on the row this read, naming its resource: a permanent
        // deletion that finished meanwhile swallows the write rather than
        // bringing the row back (@yaks/graph mutate.ts).
        await dir.apply([
          {
            entity: { eid: b.eid },
            binding: { id },
            $was: { binding: { resource: token(b.resource) } },
          },
        ], KERNEL)
      } catch (e) {
        // Permanent deletion can finish while creation is in flight. The
        // successful create still owes cleanup when its owning row is gone.
        if (!(await bindings(dir, app)).some((row) => row.eid == b!.eid)) {
          await discard(env, { ...b, id })
        }
        throw e
      }
      b = { ...b, id }
      // A write that raced the deletion is swallowed, not refused. Read the
      // ownership back before starting another create or an upload.
      if (
        !(await bindings(dir, app)).some((row) =>
          row.eid == b!.eid && row.id == id
        )
      ) {
        await discard(env, b)
        throw refuse(
          'conflict',
          'the app was permanently deleted during resource creation',
        )
      }
    }
    bound.push(b)
  }
  return bound
}

/** Delete an app's resources, each with the row recording it. */
export let deleteBindings = async (
  env: AppAccount,
  dir: Recorded,
  app: App,
): Promise<void> => {
  let held = await bindings(dir, app)
  for (let b of held) {
    await discard(env, b)
    await dir.apply([
      { entity: { eid: b.eid }, tombstone: {} },
    ], KERNEL)
  }
}
