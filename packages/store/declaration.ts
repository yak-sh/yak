import { declarationsPrefix } from '@yaks/blob/file-root'
import type { Objects } from '@yaks/blob'
import type { Bucket } from '@yaks/blob'
import { VOCABS } from './manifest.ts'
import { pins } from '@yaks/platform/versions'
// Discovery reads release metadata in R2, never the app's Durable Object.
// Deploy writes the accepted (including retained/borrowed words) declaration
// before its directory pointer commits, so every release a pointer selects has
// one.
import type { VocabDoc } from '@yaks/vocab'
import type { Tools } from '@yaks/tools/declared'
import { type Directory } from '@yaks/platform/directory-client'
import { releaseOf } from '@yaks/platform/platform-helpers'
import type { App, Space } from '@yaks/platform/directory-types'
import { background, caught } from '@yaks/workerd/defects'
import { inFlight, sharing } from '@yaks/workerd/shared'
import { refuse } from '@yaks/tools/arguments'

/** An app's words and commands as a release declared them, and the digest of
 * what that release told its store (tools.ts `published`), so a release that
 * would tell it the same names this declaration again. */
export type Declaration = { vocab: VocabDoc; tools: Tools; told?: string }
// Where an app's declarations are kept, and each one's name there.
let prefix = declarationsPrefix
let name = (app: App, release: string) =>
  `${app.source?.split('/').pop() ?? 'legacy'}/${release}.json`

// A declaration is written once, under a name no other write uses (a deploy's
// release and version, a rollback's or a home's own name), so what a key
// holds never changes and this isolate keeps the text it has read. Every MCP
// call composes the caller's vocabulary from the declarations of every app
// they reach (agent.ts `spoken`), and a bucket read is a fifth of a second
// (T-123988). The text, so each caller parses a value of its own; the newest
// HELD are kept. An isolate that has not read one asks Files
// (@yaks/serving/file-reads `keptBytes`), whose cache answers what any isolate nearby already read: an
// Operator's first turn after a wake reads every app it reaches, and from the
// bucket that was a third of a second each (T-140858).
let HELD = 256
let held = new Map<string, string>()
let hold = (at: string, text: string) => {
  held.delete(at)
  held.set(at, text)
  for (let old of held.keys()) {
    if (held.size <= HELD) break
    held.delete(old)
  }
}

// Where the declarations one caller reaches are kept together, so an isolate
// holding none of them reads one object rather than one per app: an
// Operator's first turn on a fresh isolate read 93 through Files, a second
// each, and its context took 2.2 s (T-7735). Each app's entry names the
// declaration it was read at beside its text, so an app whose release moved
// is read again alone. Like a caller's roster (@yaks/connector/app-roster `rosterAt`), it
// holds what apps declare, never what a person wrote.
let gatheredAt = (holder: string) => `.declared/${holder}.json`
type Gathered = Record<string, [at: string, text: string]>
let gathering = {}

/** What reading and keeping a declaration takes of the host's environment. */
export type DeclarationEnv = { BLOBS: Bucket; FILES?: unknown }

/** What a host lends declarations: a cached read of a file kept once under
 * `prefix`, null where there is none, and how it reads an app's manifest. */
export type DeclarationHost<E extends DeclarationEnv> = {
  kept: (
    env: E,
    app: App,
    prefix: string,
    name: string,
  ) => Promise<Uint8Array | null>
  words: (source: string, file: string) => VocabDoc | Promise<VocabDoc>
}

/** What each release of an app declared, kept and read. */
export type Declarations<E extends DeclarationEnv> = {
  keepDeclaration: (
    env: E,
    space: Space,
    app: App,
    release: string,
    value: Declaration,
  ) => Promise<void>
  declarationOf: (env: E, space: Space, app: App) => Promise<Declaration>
  declarationsFor: (
    env: E,
    apps: { space: Space; app: App }[],
    holder?: string,
  ) => Promise<void>
  releasedDoc: (
    dir: Pick<Directory, 'deployAt'>,
    blobs: Objects,
    app: App,
  ) => Promise<VocabDoc>
  toolsOf: (env: E, space: Space, app: App) => Promise<Tools>
}

/** Declarations over what the host lends. */
export let declarations = <E extends DeclarationEnv>(
  host: DeclarationHost<E>,
): Declarations<E> => {
  let keepDeclaration = async (
    env: E,
    space: Space,
    app: App,
    release: string,
    value: Declaration,
  ) => {
    let at = prefix(space, app) + name(app, release)
    let text = JSON.stringify(value)
    let { r2RawObjects } = await import('@yaks/platform/bucket')
    await r2RawObjects(env.BLOBS).put(at, new TextEncoder().encode(text))
    hold(at, text)
    // Read once through Files, behind the write, so the first isolate to want
    // it finds it in the cache: a miss there goes both tiers, the entrypoint and
    // the bucket, and cost an Operator's first turn about 850 ms a declaration
    // where the bucket alone was 340 (T-140960). Only where the cache is.
    if (env.FILES) {
      background(
        host.kept(env, app, prefix(space, app), name(app, release)).then(
          () => {},
          (e) => caught(e, { request: 'declaration warm', space: space.slug }),
        ),
      )
    }
  }

  // The declaration last kept under the app's source, for a release named by
  // another source of the same version. A version made again takes a source
  // and a name of its own, while its deploy row and a sample made before it
  // (@yaks/visits) go on naming the ones they had; and a release that carried
  // its words is named for an earlier version.
  let underSource = async (env: E, space: Space, app: App) => {
    if (!app.source) return null
    let { r2RawObjects } = await import('@yaks/platform/bucket')
    let objects = r2RawObjects(env.BLOBS)
    let at = `${prefix(space, app)}${app.source.split('/').pop()}/`
    let kept = Object.entries(await objects.uploaded(at))
      .filter(([key]) => key.endsWith('.json'))
      .sort(([, a], [, b]) => a - b)
    let newest = kept.at(-1)
    return newest ? await objects.read(newest[0]) : null
  }

  let declarationOf = (
    env: E,
    space: Space,
    app: App,
  ): Promise<Declaration> => {
    let release = releaseOf(app)
    if (release == '0') return Promise.resolve({ vocab: {}, tools: {} })
    let at = prefix(space, app) + name(app, release)
    return sharing(
      held,
      at,
      () =>
        host.kept(env, app, prefix(space, app), name(app, release)).then(
          async (named) => {
            let bytes = named ?? await underSource(env, space, app)
            if (!bytes) {
              throw new Error(
                `${space.slug}/${app.slug} release ${release} has no declaration`,
              )
            }
            return new TextDecoder().decode(bytes)
          },
        ),
      HELD,
    ).then((text): Declaration => JSON.parse(text))
  }

  /** Hold every declaration of `apps` in this isolate, reading the ones it
   * lacks from the object kept for `holder` (a person's eid) and only the rest
   * one by one from the bucket, then keeping that object again behind the
   * answer. A read that fails is left to the caller's own `declarationOf`,
   * which says why. */
  let declarationsFor = async (
    env: E,
    apps: { space: Space; app: App }[],
    holder?: string,
  ): Promise<void> => {
    let wanted = apps.flatMap(({ space, app }) => {
      let release = releaseOf(app)
      if (release == '0') return []
      let own = prefix(space, app)
      return [{ space, app, own, at: own + name(app, release) }]
    })
    let missing = wanted.filter((w) => !held.has(w.at))
    // One declaration costs one read either way.
    if (!holder || missing.length < 2) return
    let { r2RawObjects } = await import('@yaks/platform/bucket')
    let objects = r2RawObjects(env.BLOBS)
    // The vocabulary and the roster ask at once in one turn: one read for both.
    let was = await inFlight(gathering, holder, async (): Promise<Gathered> => {
      try {
        let bytes = await objects.read(gatheredAt(holder))
        return bytes ? JSON.parse(new TextDecoder().decode(bytes)) : {}
      } catch (e) {
        caught(e, { request: 'declarations read' })
        return {}
      }
    })
    let unheld = missing.filter((w) => {
      let entry = was[w.own]
      if (entry?.[0] != w.at || typeof entry[1] != 'string') return true
      hold(w.at, entry[1])
      return false
    })
    if (!unheld.length) return
    // What the kept object lacks is a release newer than it, which Files has
    // seldom cached: a miss there goes both tiers and took 1.4 s of a turn whose
    // context ran 2106 ms (bug 52444713), where the bucket alone is a third of a
    // second (T-140960). So these are read from the bucket, and held before the
    // vocabulary asks (`declarationOf` answers held text at once).
    await Promise.allSettled(
      unheld.map(async (w) => {
        let bytes = await objects.read(w.at)
        if (bytes) hold(w.at, new TextDecoder().decode(bytes))
      }),
    )
    // This caller's apps first, then those another of its reads named, as many
    // as an isolate holds.
    let now: Gathered = {}
    for (let w of wanted) {
      let text = held.get(w.at)
      if (text != null) now[w.own] = [w.at, text]
    }
    for (let [own, entry] of Object.entries(was)) now[own] ??= entry
    background(
      objects.put(
        gatheredAt(holder),
        new TextEncoder().encode(
          JSON.stringify(
            Object.fromEntries(Object.entries(now).slice(0, HELD)),
          ),
        ),
      ).catch((e) => caught(e, { request: 'declarations keep' })),
    )
  }

  /** The manifest the serving version shipped, before its borrowed words were
   * assigned to their homes and independent of later editable drafts. */
  let releasedDoc = async (
    dir: Pick<Directory, 'deployAt'>,
    blobs: Objects,
    app: App,
  ): Promise<VocabDoc> => {
    if (!app.version) return {}
    let release = await dir.deployAt(app, app.version)
    if (!release) throw refuse('missing', `no v${app.version} of ${app.slug}`)
    let file = VOCABS.find((name) => release.files[name])
    if (!file) return {}
    let bytes = await pins(blobs).get(release.files[file])
    if (!bytes) throw refuse('missing', `no blob for ${release.files[file]}`)
    return await host.words(new TextDecoder().decode(bytes), file)
  }

  let toolsOf = async (
    env: E,
    space: Space,
    app: App,
  ): Promise<Tools> => {
    return (await declarationOf(env, space, app)).tools
  }

  return {
    keepDeclaration,
    declarationOf,
    declarationsFor,
    releasedDoc,
    toolsOf,
  }
}
