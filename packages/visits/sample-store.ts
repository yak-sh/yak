// A private published app's sample store (D-134327): what a sample is, who
// reads it and when a publish keeps it are ./visits.ts'; this reads what was
// published and stages the store, over the doors its host lends.
//
// It is made at app_publish from the version's declaration, kept in the
// bucket beside its release, and its seed files. The owner's own store is never
// read for it. It is staged the way a first deploy stages an app's store: the
// words, the commands and the seed posted as a candidate over release '0', then
// selected by the first request that names the release.
import type { Objects } from '@yaks/blob'
import type { Door } from '@yaks/durable-object/door'
import type { Directory } from '@yaks/platform/directory-client'
import type { App, Space } from '@yaks/platform/directory-types'
import { storeName } from '@yaks/platform/names'
import { releaseOf } from '@yaks/platform/platform-helpers'
import { filesOf, indexAt } from '@yaks/platform/release-objects'
import type { Declaration } from '@yaks/store/declaration'
import { ACCEPTED, type Served } from '@yaks/store/door'
import { KERNEL } from '@yaks/store/meta'
import { applying, seedFiles } from '@yaks/store/release-seed'
import { resampled, type Sample, sampleAt, seedOf } from './visits.ts'

/** What a host lends the making of samples. */
export type SampleHost<E> = {
  /** the door to an app's own store */
  appStore: (env: E, space: Space, app: App) => Door
  /** the door to the store of this name, told what it serves */
  storeOf: (env: E, store: string, served?: Served) => Door
  /** what an app's store is told of the app */
  servedOf: (env: E, space: Space, app: App) => Served
  /** what a release of an app declares */
  declarationOf: (env: E, space: Space, app: App) => Promise<Declaration>
  /** the bucket releases are kept in */
  raw: (env: E) => Objects
}

/** Samples made and cleared, over what a host lends. */
export type Samples<E> = {
  /** The app's sample, made or kept. `head` vouches for the publisher, who the
   * seed rows are written by. Answers the sample for the directory to attach if
   * this publication still stands. */
  sampled: (
    env: E,
    dir: Pick<Directory, 'app' | 'deployAt'>,
    space: Space,
    app: App,
    head: Record<string, string>,
  ) => Promise<Sample>
  /** A sample store's rows and state gone. */
  cleared: (env: E, store: string) => Promise<void>
}

// A store's answer, or the store's own sentence thrown: every refusal here is
// of something the app's own deploy already accepted, so it is ours.
let asked = async (
  door: Door,
  path: string,
  init: RequestInit,
  head: Record<string, string>,
) => {
  let r = await door(path, init, head)
  let text = await r.text()
  if (!r.ok) throw new Error(`sample store ${path}: ${text}`)
  return text
}

// The files of a release, by path, from its index.
let filesAt = async (raw: Objects, source: string) => {
  let index = await indexAt(raw, `${source}/`)
  if (!index) throw new Error(`release ${source} has no index`)
  return filesOf(index)
}

/** The making of samples, over what `host` lends. */
export let samples = <E>(host: SampleHost<E>): Samples<E> => {
  /**
   * A declaration with the words its app borrows from a sibling (its store's
   * `/uses`, which no declaration carries) written in as its own, the way
   * erase.ts gives them to a borrower whose home goes. A sample, and every
   * visitor's copy of it, stands in no space and borrows from nobody.
   */
  let alone = async (
    env: E,
    dir: Pick<Directory, 'app'>,
    space: Space,
    app: App,
    declared: Declaration,
  ): Promise<Declaration> => {
    let uses = JSON.parse(
      await asked(host.appStore(env, space, app), '/uses', {}, KERNEL),
    ) as Record<string, string>
    if (!Object.keys(uses).length) return declared
    let defs = { ...declared.vocab.$defs }
    for (let [name, slug] of Object.entries(uses)) {
      let home = await dir.app(space, slug)
      let schema = home &&
        (await host.declarationOf(env, space, home)).vocab.$defs?.[name]
      if (!schema) throw new Error(`${slug} has no declaration for ${name}`)
      defs[name] = schema
    }
    return { ...declared, vocab: { ...declared.vocab, $defs: defs } }
  }

  let sampled: Samples<E>['sampled'] = async (
    env,
    dir,
    space,
    app,
    head,
  ) => {
    let number = app.published!.version
    let version = await dir.deployAt(app, number)
    if (!version) throw new Error(`published v${number} has no kept release`)
    let raw = host.raw(env)
    // What the published version serves: the app's own source and declaration
    // while it is live, since making it again (app-rerelease.ts) moves both and
    // leaves its deploy row as it was; the row's source and its number otherwise.
    let live = app.version == number
    let source = (live ? app.source : version.source) ?? null
    let release = live ? releaseOf(app) : String(number)
    let files = source ? await filesAt(raw, source) : version.files
    let declared = await alone(
      env,
      dir,
      space,
      app,
      await host.declarationOf(env, space, {
        ...app,
        source,
        declaration: release,
      }),
    )
    let seed = seedOf(declared, files)
    let next = resampled(app.demo, { seed, version: number, release })
    if (next.to != 'made') return next.sample
    let store = sampleAt(storeName(space, app), crypto.randomUUID())
    let serving = host.servedOf(env, space, app)
    let draft = host.storeOf(env, store, { ...serving, release, base: '0' })
    await asked(draft, '/vocab', {
      method: 'POST',
      body: JSON.stringify(declared.vocab),
    }, {
      ...head,
      [ACCEPTED]: JSON.stringify(Object.keys(declared.vocab.$defs ?? {})),
    })
    await asked(draft, '/tools', {
      method: 'POST',
      body: JSON.stringify(declared.tools),
    }, head)
    await (await import('@yaks/store/seed')).sow(
      await seedFiles(raw, files),
      applying(draft, head, '/seed'),
    )
    // The first request that names the release selects it, seed and all.
    await asked(host.storeOf(env, store, { ...serving, release }), '/vocab', {
      method: 'GET',
    }, head)
    return { store, seed, version: number, release }
  }

  let cleared: Samples<E>['cleared'] = async (env, store) => {
    let r = await host.storeOf(env, store)('/', { method: 'DELETE' }, KERNEL)
    if (!r.ok) throw new Error(await r.text())
    await r.body?.cancel()
  }
  return { sampled, cleared }
}
