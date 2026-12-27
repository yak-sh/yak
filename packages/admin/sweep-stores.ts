// The hosted admin mover lists stores and wakes or rehearses one at a time.
import type { Child } from '@yaks/durable-object/kind'
import type { Door } from '@yaks/durable-object/door'
import { opaque } from '@yaks/durable-object/resets'
import { derivedEid } from '@yaks/graph/identity'
import type { Who } from '@yaks/platform/caller'
import type { Directory } from '@yaks/platform/directory-client'
import { PLATFORM_STORE, storeName } from '@yaks/platform/names'
import { GIT_STORE } from '@yaks/store/door'
import { KERNEL, type Meta } from '@yaks/store/meta'
import type { visits } from '@yaks/visits/visits'
import { defect } from '@yaks/workerd/defects'
import { audit, type Write } from './action.ts'
import { rehearsal, type Swept } from './mover.ts'

export let PATH = '/api/move'

/** Host access to the directory, visit ledger and individual stores. */
export type SweepStores = {
  directory: () => Directory
  visits: (only?: Parameters<typeof visits>[1]) => ReturnType<typeof visits>
  meta: () => Pick<Meta, 'apply'>
  write: Write
  now: () => number
  store: (child: Child) => Door
}

/** The rehearsal that counts the Git objects erasing everything now in the
 * trash would remove. It reads every commit and tree still needed, which
 * outlasts a request, so asking queues a one-shot run (@yaks/git/effects
 * `git_rehearse`) that logs its counts and changes no Git object. */
export let GIT_COLLECT = 'yak/store/git-collect/1'

let queueGitRehearsal = async (host: SweepStores) => {
  await host.meta().apply([{
    entity: { eid: derivedEid('git object rehearsal') },
    wake: {
      at: new Date(host.now()).toISOString(),
      note: 'Count the Git objects erasing the trash would remove',
    },
    sweep: { kind: 'git_rehearse' },
  }], KERNEL)
  return Response.json({
    store: GIT_STORE,
    rules: [{
      mark: `${GIT_COLLECT} queued; its counts are logged as ` +
        `"yak-git: rehearsal"`,
      moved: 0,
      batches: 0,
    }],
  })
}

let json = (status: number, code: string, message: string) =>
  Response.json({ error: { code, message } }, { status })

/** Every store there is, trashed apps' included: a restore brings one back
 * holding whatever shape it was left in. An app's sample and the stores its
 * visitors were given (@yaks/visits/visits) hold its words too, so a
 * migration reaches them as well. */
let list = async (host: SweepStores): Promise<Swept[]> => {
  let dir = host.directory()
  let spaces = await dir.all()
  let of = new Map(spaces.map((s) => [s.eid, s]))
  let at = new Map<string, string>()
  let apps = (await dir.apps(spaces)).flatMap((app) => {
    let space = of.get(app.space)
    if (!space) return []
    let name = `${space.slug}/${app.slug}`
    at.set(app.eid, name)
    return [
      { store: storeName(space, app), at: name },
      ...app.demo ? [{ store: app.demo.store, at: `${name} sample` }] : [],
    ]
  })
  let visited = (await host.visits()).flatMap(({ app, visit }) =>
    at.has(app) ? [{ store: visit.store, at: `${at.get(app)} visit` }] : []
  )
  let all = [
    ...apps,
    ...visited,
    { store: GIT_STORE, at: 'git', kind: 'git' as const },
    { store: PLATFORM_STORE, at: 'directory', kind: 'directory' as const },
  ]
  // A directory app can name the same physical handle as a platform store.
  // Keep its final listing so each handle is asked once, the directory last.
  let last = new Map(all.map((row, i) => [row.store, i]))
  return all.filter((row, i) => last.get(row.store) == i)
}

/** The store a handle names, as `stores` lists it, or null: that one handle
 * looked up, where the listing reads every space, app and visit. A sweep
 * asks one store a request, so a listing per request read the whole
 * directory once a store. */
let named = async (
  host: SweepStores,
  name: string,
): Promise<Swept | null> => {
  if (name == PLATFORM_STORE) {
    return { store: name, at: 'directory', kind: 'directory' }
  }
  if (name == GIT_STORE) return { store: name, at: 'git', kind: 'git' }
  let dir = host.directory()
  let found = name ? await dir.stored(name) : null
  let named = (at: { space: { slug: string }; app: { slug: string } }) =>
    `${at.space.slug}/${at.app.slug}`
  if (found) {
    return { store: name, at: named(found) + (found.sample ? ' sample' : '') }
  }
  let [given] = name ? await host.visits({ store: name }) : []
  let owner = given && await dir.appAt(given.app)
  return owner ? { store: name, at: `${named(owner)} visit` } : null
}

/** Move or rehearse a store the caller has already been admitted to sweep. */
export let moveStore = async (
  req: Request,
  who: Who,
  host: SweepStores,
): Promise<Response> => {
  let url = new URL(req.url)
  if (req.method == 'GET') return Response.json(await list(host))
  if (req.method != 'POST') {
    return json(405, 'method_not_allowed', 'list the stores, or post to one')
  }
  let name = url.searchParams.get('store') ?? ''
  let target = await named(host, name)
  if (!target) {
    return json(404, 'no_store', `no store is named ${name || '(nothing)'}`)
  }
  let rehearse = url.searchParams.get('rehearse') == '1'
  let past = url.searchParams.get('past')
  // A walk is recorded once, at its first page.
  if (!past) {
    await audit(host.write, who, {
      operation: 'move',
      store: name,
      rehearse,
    })
  }
  if (
    rehearse && name == GIT_STORE &&
    url.searchParams.get('rule') == GIT_COLLECT
  ) return await queueGitRehearsal(host)
  let store = host.store({ kind: target.kind ?? 'app', name })
  let move = async (path: string) => {
    try {
      return await store(path, { method: 'POST' }, KERNEL)
    } catch (error) {
      // An opaque failure can leave no invocation at the Store. The
      // gateway's report has no query string, so record what was sent here.
      if (opaque(error)) {
        let sent = new URL(path, 'http://store')
        let rule = sent.searchParams.get('rule')
        defect(error, {
          request: 'store /move',
          store: name,
          move: rehearse ? 'rehearsal' : 'wake',
          rule: rule && /^yak\/store\/[a-z0-9/_-]{1,128}$/i.test(rule)
            ? rule
            : undefined,
        })
      }
      throw error
    }
  }
  return rehearse
    ? await rehearsal(move, url.searchParams.get('rule'), past)
    : await move('/move')
}

/** List the fleet, or look up a single handle without reading the fleet. */
export let fleetStores = (host: SweepStores): {
  list: () => Promise<Swept[]>
  named: (name: string) => Promise<Swept | null>
} => ({ list: () => list(host), named: (name) => named(host, name) })
