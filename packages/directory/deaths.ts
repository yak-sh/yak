// A reference's death rule holds across a space's apps (T-151524). Each app's
// store applies a delete to its own rows (@yaks/graph cascade.ts), and a
// reference in one app to an entity of another is an eid like any other, so a
// death in one store is told to the others: the dying store's `notify_deaths`
// effect (./effects.ts) delivers it to every sibling whose words declare
// a reference with a rule to apply, and each applies its own rules
// (@yaks/graph `bereft`) at `MOURN`.
//
// Siblings are read from the directory and their release declarations, which
// wake no store: a sibling whose words declare no reference that cascades,
// detaches or releases has nothing a death could change, and is left asleep.
import { bereft, type Bundle, type Eid, type Graph } from '@yaks/graph'
import { type Vocab, type VocabDoc } from '@yaks/vocab'
import type { Directory } from '@yaks/platform/directory-client'
import type { App, Space } from '@yaks/platform/directory-types'
import { storeName } from '@yaks/platform/names'
import type { Door } from '@yaks/durable-object/door'
import { KERNEL } from '@yaks/store/meta'
import { readBody, refuse } from '@yaks/api'
import { Refused } from '@yaks/graph/errors'

/** The store door a death is told at: `{died: [eid, …]}`, kernel only. */
export let MOURN: string = '/mourn'

/** A store's mark that the graves it held before deaths were told are told:
 * the hour that walk began. */
export let MOURNED: string = 'mourned'

// Whether a vocabulary declares a reference a death changes something by.
let bearing = (doc: VocabDoc): boolean =>
  Object.values(doc.$defs ?? {}).some((def) =>
    Object.values(def.properties ?? {}).some((p) =>
      typeof p == 'object' && p != null && 'ref' in p &&
      ['cascade', 'detach', 'release'].includes(String(p.death))
    )
  )

/** What a host lends to tell a death across a space. */
export type MourningHost<E> = {
  directory: (env: E) => Pick<Directory, 'appAt' | 'apps'>
  /** what an app's live release declares, read without waking its store */
  declaration: (
    env: E,
    space: Space,
    app: App,
  ) => Promise<{ vocab: VocabDoc }>
  store: (env: E, name: string) => Door
}

/** Telling deaths, as {@link mourning} binds it to a host. */
export type Mourning<E> = {
  siblings: (env: E, app: Eid) => Promise<string[]>
  mourned: (env: E, app: Eid, died: Eid[]) => Promise<Record<string, number>>
}

/** Deaths told across the stores of one host. */
export let mourning = <E>(
  { directory, declaration, store }: MourningHost<E>,
): Mourning<E> => {
  /** The stores of the other apps serving in this app's space whose words
   * declare a reference with a death rule to apply. */
  let siblings = async (env: E, app: Eid): Promise<string[]> => {
    let dir = directory(env)
    let found = await dir.appAt(app)
    if (!found) return []
    let { space } = found
    let mine = storeName(space, found.app)
    let apps = (await dir.apps(space)).filter((one) =>
      !one.trashed && one.eid != app && storeName(space, one) != mine
    )
    let told = await Promise.all(
      apps.map(async (one) =>
        bearing((await declaration(env, space, one)).vocab)
          ? [storeName(space, one)]
          : []
      ),
    )
    return told.flat()
  }

  /** Tell each sibling of these deaths, and answer how many rows each changed.
   * Throws naming every sibling that did not take it, so the caller retries. */
  let mourned = async (env: E, app: Eid, died: Eid[]) => {
    let out: Record<string, number> = {}
    if (!died.length) return out
    let failed: string[] = []
    await Promise.all(
      (await siblings(env, app)).map(async (name) => {
        let r = await store(env, name)(MOURN, {
          method: 'POST',
          body: JSON.stringify({ died }),
        }, KERNEL)
        if (!r.ok) {
          failed.push(`${name} answered ${r.status}: ${await r.text()}`)
          return
        }
        out[name] = ((await r.json()) as { changed: number }).changed
      }),
    )
    if (failed.length) {
      throw new Error(`a death was not taken: ${failed.join('; ')}`)
    }
    return out
  }
  return { siblings, mourned }
}

/** What a store lends the telling of the graves it already held. */
export type GravesHost = {
  /** the app the store holds, or null where no other store can be told */
  app: () => string | null
  /** pages through the store's graves, once its graph is open */
  buried: () => Graph['outside']['buried'] | undefined
  /** whether the store is asleep or temporary, and tells nothing */
  idle: () => boolean
  /** the store's {@link MOURNED} mark */
  told: () => unknown
  mark: (began: string) => unknown
  tell: (app: Eid, died: Eid[]) => Promise<unknown>
  now: () => number
  /** keeps the object running until work ends */
  keep: (work: Promise<void>) => void
  failed: (error: unknown) => void
}

/** Tells the space's other apps the graves a store held before deaths were
 * told, once, a page at a time. The mark is the hour the walk began, set once
 * it is through; a walk that fails is reported and taken again at the next
 * call. */
export let gravesTold = (host: GravesHost): () => void => {
  let walking: Promise<void> | undefined
  return () => {
    let app = host.app(), buried = host.buried()
    if (!app || !buried || host.idle()) return
    let walk = async () => {
      if (await host.told()) return
      let began = new Date(host.now()).toISOString()
      let after: string | undefined
      do {
        let page = await buried(began, { after, limit: 100, referenced: true })
        await host.tell(app, page.eids)
        after = page.next
      } while (after)
      await host.mark(began)
    }
    walking ??= walk().catch(host.failed).finally(() => walking = undefined)
    host.keep(walking)
  }
}

/** What a store lends the door it is told deaths at. */
export type MournHost = {
  graph: () => Pick<Graph, 'outside'>
  vocab: () => Vocab
  /** writes rows as the platform's own */
  trust: (rows: Bundle[]) => unknown
}

/** `POST` {@link MOURN}: entities that died in another app of the space. What
 * refers to them here follows its death rules. The host lets in only the
 * kernel. */
export let mournDoor = async (
  request: Request,
  { graph, vocab, trust }: MournHost,
): Promise<Response> => {
  let died: unknown
  try {
    died = (JSON.parse(await readBody(request)) as { died?: unknown }).died
  } catch (e) {
    return refuse(e, request)
  }
  if (!Array.isArray(died) || !died.every((e) => typeof e == 'string')) {
    return refuse(new Refused('a death names its eids: {died: [eid, …]}'))
  }
  let bundles = await bereft(graph().outside, vocab(), died)
  if (bundles.length) await trust(bundles)
  return Response.json({ changed: bundles.length })
}
