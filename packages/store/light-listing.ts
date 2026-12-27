// Answer a wake or read from an already fitted app store without building its
// writable graph. A change of schema, access, release or authority falls back
// to the full store.
import type { Handler } from '@yaks/api'
import type { Graph } from '@yaks/graph'
import { meet } from '@yaks/host/config'
import { versions } from '@yaks/platform/config'
import type { Driver } from '@yaks/sql'
import { requirements, seeding } from '@yaks/sqlite'
import { onceRead } from '@yaks/workerd/worker-version'
import type { Expiry } from './store-expiry.ts'
import { storeListing } from './store-listing.ts'
import type { Shape } from './store-schema.ts'

type Host = {
  appStore: () => boolean
  starting: () => boolean
  dormant: () => boolean
  sockets: () => boolean
  slotted: () => boolean
  slot: (key: 'app' | 'name' | 'copied' | 'access' | 'release') => string | null
  expiry: () => Promise<Expiry | undefined> | undefined
  rewind: (name: string) => Promise<unknown> | undefined
  waiting: <T>(name: string, run: () => Promise<T>) => Promise<T>
  driver: () => Driver
  versioned: (value: boolean) => void
  shape: () => Shape
  fit: (shape: Shape) => Shape
  stood: (shape: Shape) => boolean
  unmoved: (shape: Shape) => boolean
  config: (versioned: boolean) => Parameters<typeof meet>[0]
  recovering: () => boolean
  reaching: (request: Request) => boolean
  unchanged: (request: Request) => boolean
  reader: (name: string, app: string, shape: Shape) => Omit<
    Parameters<typeof storeListing>[0],
    'vocab' | 'derived' | 'searchable' | 'driver'
  >
  recover: (graph: Graph, shape: Shape) => void
  listed: (request: Request, read: Handler) => Response | Promise<Response>
  copy: (
    request: Request,
    graph: Graph,
  ) => Promise<((answer: Response) => void) | undefined>
  used: () => void
  unwritten: () => boolean
  flush: () => void
  fell: (name: string, why: string) => void
}

type Listing = {
  read: (request: Request, wake: boolean) => Promise<Response | null>
  /** Discard the listing and reuse any pending expiry read on full startup. */
  open: () => Promise<Expiry | undefined>
}

let composes = (
  config: Parameters<typeof meet>[0],
  held: string[],
): boolean => {
  try {
    meet(config, held)
    return true
  } catch {
    return false
  }
}

// The fit includes branch words, but the listing reads only main's words.
let unfitted = (
  host: Host,
  shape: Shape,
  held: string[],
  versioned: boolean,
): string | null => {
  let fit = host.fit(shape)
  if (host.stood(fit)) return null
  if (!host.unmoved(fit)) return 'schema moved'
  return composes(host.config(versioned), held) ? null : 'plugins'
}

let changed = (host: Host, req: Request, app: string): string | null => {
  let h = req.headers
  if (h.get('x-yak-app') != app) return 'app'
  if (h.get('x-yak-access') != host.slot('access')) return 'access'
  if (
    h.has('x-yak-release') && h.get('x-yak-release') != host.slot('release')
  ) return 'release'
  return host.unchanged(req) ? null : 'standing'
}

/** Per-store listing state. The host must screen out requests requiring the
 * full graph before calling `read`. */
export let lightListing = (host: Host): Listing => {
  let listing: ReturnType<typeof storeListing> | undefined
  let expiry: Promise<Expiry | undefined> | undefined
  let fell = (name: string, why: string) => (host.fell(name, why), null)
  let active = () => !host.starting() && !host.dormant()

  let answer = async (
    request: Request,
    { graph, read }: ReturnType<typeof storeListing>,
  ) => {
    let keep = await host.copy(request, graph)
    let result = await host.listed(request, read)
    // A full start may have changed words or replayed a write while we waited.
    if (!active()) {
      await result.body?.cancel()
      if (host.unwritten()) host.flush()
      return null
    }
    keep?.(result)
    if (
      result.ok &&
      (request.headers.has('x-yak-person') || request.headers.has('x-yak-via'))
    ) host.used()
    return host.unwritten() ? onceRead(result, host.flush) : result
  }
  return {
    async open() {
      listing = undefined
      let value = await (expiry ?? host.expiry())
      expiry = undefined
      return value
    },
    async read(request, wake) {
      if (host.starting()) return null
      let name = request.headers.get('x-store')
      if (!name || !host.appStore()) return null
      if (host.sockets()) return fell(name, 'sockets')
      if (!host.slotted()) return fell(name, 'new')
      let app = host.slot('app')
      if (!app || host.slot('name') != name || host.slot('copied')) {
        return fell(name, 'unnamed')
      }
      expiry ??= host.expiry()
      // Start the bucket read before fitting, but do not wait for it when a
      // full start is needed anyway. That start waits on the same rewind.
      let rewind = host.rewind(name)?.catch(() => true)
      let held = requirements(host.driver())
      let versioned = held.includes(versions.use)
      host.versioned(versioned)
      let shape = host.shape()
      let why = unfitted(host, shape, held, versioned) ?? (
        shape.vocab.comp('_tx')
          ? 'transactions'
          : versioned && seeding(host.driver())
          ? 'seeding'
          : host.recovering()
          ? 'recovering'
          : !wake && host.reaching(request)
          ? 'uses'
          : null
      )
      if (why) return fell(name, why)
      if (await host.waiting('rewind read', () => Promise.resolve(rewind))) {
        return fell(name, 'rewind')
      }
      let expires = expiry
      if (await host.waiting('expiry read', () => Promise.resolve(expires))) {
        return fell(name, 'expires')
      }
      if (!active()) return null
      if (!wake && (why = changed(host, request, app))) return fell(name, why)
      listing ??= storeListing({
        ...host.reader(name, app, shape),
        driver: host.driver(),
        vocab: shape.vocab,
        derived: shape.derived,
        searchable: shape.searchable,
      })
      host.recover(listing.graph, shape)
      return wake
        ? new Response(null, { status: 204 })
        : await answer(request, listing)
    },
  }
}
