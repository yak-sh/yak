// A private published app's sample store (D-134327), as yaks.app's Worker
// makes one: what a sample is, who reads it and when a publish keeps it are
// @yaks/visits/visits'; this reads what was published and stages the store.
//
// It is made at app_publish from the version's declaration, kept in the
// bucket beside its release (declaration.ts), and its seed files. The owner's
// own store is never read for it. It is staged the way a first deploy stages
// an app's store (tools.ts `published`): the words, the commands and the seed
// posted as a candidate over release '0', then selected by the first request
// that names the release.
import {
  appStore,
  type Directory,
  releaseOf,
  storeAt,
  storeName,
} from './directory.ts'
import type { App, Space } from '@yaks/platform/directory-types'
import { type Declaration } from '@yaks/store/declaration'
import { declarationOf } from './declaration.ts'
import { ACCEPTED } from '@yaks/store/door'
import { storeOf } from './speaks.ts'
import { type Door } from '@yaks/durable-object/door'
import type { Env } from './env.ts'
import { r2RawObjects } from '@yaks/platform/bucket'
import { KERNEL } from '@yaks/store/meta'
import { filesAt } from '@yaks/release/release-files'
import { applying, seedFiles } from '@yaks/store/release-seed'
import { resampled, type Sample, sampleAt, seedOf } from '@yaks/visits/visits'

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

/**
 * A declaration with the words its app borrows from a sibling (its store's
 * `/uses`, which no declaration carries) written in as its own, the way
 * erase.ts gives them to a borrower whose home goes. A sample, and every
 * visitor's copy of it, stands in no space and borrows from nobody.
 */
let alone = async (
  env: Env,
  dir: Directory,
  space: Space,
  app: App,
  declared: Declaration,
): Promise<Declaration> => {
  let uses = JSON.parse(
    await asked(appStore(env.STORE, space, app), '/uses', {}, KERNEL),
  ) as Record<string, string>
  if (!Object.keys(uses).length) return declared
  let defs = { ...declared.vocab.$defs }
  for (let [name, slug] of Object.entries(uses)) {
    let home = await dir.app(space, slug)
    let schema = home &&
      (await declarationOf(env, space, home)).vocab.$defs?.[name]
    if (!schema) throw new Error(`${slug} has no declaration for ${name}`)
    defs[name] = schema
  }
  return { ...declared, vocab: { ...declared.vocab, $defs: defs } }
}

/**
 * The app’s sample, made or kept. `head`
 * vouches for the publisher, who the seed rows are written by. Answers the
 * sample for the directory to attach if this publication still stands.
 */
export let sampled = async (
  env: Env,
  dir: Directory,
  space: Space,
  app: App,
  head: Record<string, string>,
): Promise<Sample> => {
  let number = app.published!.version
  let version = await dir.deployAt(app, number)
  if (!version) throw new Error(`published v${number} has no kept release`)
  let raw = r2RawObjects(env.BLOBS)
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
    await declarationOf(env, space, {
      ...app,
      source,
      declaration: release,
    }),
  )
  let seed = seedOf(declared, files)
  let next = resampled(app.demo, { seed, version: number, release })
  if (next.to != 'made') return next.sample
  let store = sampleAt(storeName(space, app), crypto.randomUUID())
  let serving = storeAt(space, app, env).app
  let draft = storeOf(env.STORE, store, { ...serving, release, base: '0' })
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
  await asked(storeOf(env.STORE, store, { ...serving, release }), '/vocab', {
    method: 'GET',
  }, head)
  return { store, seed, version: number, release }
}

/** A sample store's rows and state gone (erase.ts `emptied` does the same for
 * an app's own store). */
export let cleared = async (env: Env, store: string) => {
  let r = await storeOf(env.STORE, store)('/', { method: 'DELETE' }, KERNEL)
  if (!r.ok) throw new Error(await r.text())
  await r.body?.cancel()
}
