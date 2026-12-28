// The release a store serves, brought to what each request names. A deploy
// prepares its declarations in the store before the directory moves the app's
// declaration pointer. That pointer is the serving decision: every request
// selects its declarations here, so a failed release keeps answering with the
// old vocabulary and commands even after preparation.
import { signed } from '@yaks/api'
import type { Bundle, Graph } from '@yaks/graph'
import type { Settled } from '@yaks/sql'
import {
  type Deferred,
  type Read,
  selectDeclaration,
  selectingDeclaration,
  type Write,
} from './app-declarations.ts'
import { sowing } from './reseed.ts'
import { ROUTE_MEMORY } from './route-memory.ts'

type Awaitable<T> = T | Promise<T>

/** What a store object lends the selection of its release. */
export type StoreSelectionHost = {
  read: Read
  write: Write
  /** whether the store is one of the platform's own, which selects none */
  own: () => boolean
  /** keeps what the first request said of the object's kind */
  settle: () => void
  /** imports what the store composes */
  prepare: () => Promise<void>
  /** hears what the request says of the store */
  learn: (request: Request) => Awaitable<unknown>
  refusal: {
    /** why the store would not start, or null */
    why: () => string | null
    answer: () => Response
    clear: () => void
  }
  deployment: {
    /** whether a deployment pass has run here */
    once: () => boolean
    pass: () => Awaitable<unknown>
    /** hears whose request it is, and arms for the pass that owes */
    arm: (request: Request) => Awaitable<unknown>
  }
  /** the declaration to serve once the store lets go of what `next` drops */
  prepared: (next: string) => string
  /** composes the graph again over the words now held */
  bind: () => void
  /** stands up the providers a seed may name */
  providing: () => void
  graph: () => Graph
  /** writes a seed's rows as the platform, handing over the effects owed */
  plant: (rows: Bundle[], owed: (run: Deferred[number]) => void) => unknown
  atomic: (run: () => void, failed: (error: unknown) => void) => void
  /** changes what the store serves, told to its read copies */
  mutate: <T extends Settled>(why: string, body: () => T) => Awaitable<T>
  /** composes the serving release again, in a transaction */
  boot: () => void
  /** hears a release that could not be selected */
  failed: (error: unknown, release: string) => void
}

/** One store's selection of the release it serves. */
export type StoreSelection = {
  /** The release a request would move the store to, or null. */
  selecting: (request: Request) => string | null
  /** Everything before a door: the object brought up to date and told what it
   * is. A refusal to start is the answer, when there is one. */
  ready: (request: Request) => Promise<Response | null>
  /** Serves `base` again after a candidate's request. The candidate may have
   * failed while fitting its schema: its transaction left the serving rows
   * intact, but may have replaced part of the graph. If that schema fails too,
   * the next incarnation heals it. */
  restore: (base: string) => Promise<void>
}

/**
 * A release whose words throw as they are built, or whose seed will not apply,
 * is not served: its transaction takes the pointer back, the host hears it, and
 * the release before is composed again, since the failed build may have replaced
 * part of the graph. The store stays open, so the deploy that fixes the release
 * is staged and selected like any other. The failed one is tried again only as
 * fixed code, which arrives as the next incarnation.
 */
export let storeSelection = (host: StoreSelectionHost): StoreSelection => {
  let unselectable = new Set<string>()
  let standing = () => ({ read: host.read, own: host.own(), unselectable })
  let selecting = (request: Request) =>
    selectingDeclaration(request, standing())
  let select = (request: Request) => {
    // A release remembered under an older policy is the kernel's to say again.
    if (
      request.headers.has(ROUTE_MEMORY) &&
      Number(request.headers.get('x-yak-policy')) < Number(host.read('policy'))
    ) request.headers.delete('x-yak-release')
    let run = () =>
      selectDeclaration(request, {
        ...standing(),
        write: host.write,
        deployed: host.deployment.once,
        prepare: host.prepared,
        bind: host.bind,
        seed: (bundles, actor, effects, previous) => {
          host.providing()
          return host.plant(
            signed(sowing(host.graph(), bundles, previous).bundles, actor),
            (run) => void effects.push(run),
          )
        },
        atomic: host.atomic,
        failed: (error, release) => {
          host.failed(error, release)
          host.boot()
        },
      })
    return selecting(request) == null
      ? run()
      : host.mutate('serve release', run)
  }
  return {
    selecting,
    ready: async (request) => {
      if (host.refusal.why()) return host.refusal.answer()
      // One an alarm opened before anybody named it is told its kind here.
      host.settle()
      await host.prepare()
      await host.learn(request)
      if (host.refusal.why()) return host.refusal.answer()
      let selected = await select(request)
      if (host.refusal.why()) return host.refusal.answer()
      // A read does not owe deployment work. App declarations, descriptions
      // and shipped rows are installed by deployment POSTs, never by an
      // eviction.
      if (selected.deploymentMoved) await host.deployment.pass()
      await host.deployment.arm(request)
      for (let run of selected.effects) await run()
      return null
    },
    restore: async (base) => {
      let was = host.refusal.why()
      host.refusal.clear()
      await select(
        new Request('http://store/', { headers: { 'x-yak-release': base } }),
      )
      if (was && !host.refusal.why()) host.boot()
    },
  }
}
