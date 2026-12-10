import { declarationsPrefix } from '@yaks/platform/file-root'
import type { Objects } from '@yaks/blob'
import { VOCABS } from '@yaks/platform/manifest'
import { pins } from '@yaks/platform/versions'
// Discovery reads release metadata in R2, never the app's Durable Object.
// Deploy writes the accepted (including retained/borrowed words) declaration
// before its directory pointer commits, so every release a pointer selects has
// one.
import type { VocabDoc } from '@yaks/vocab'
import type { Tools } from '@yaks/tools/declared'
import { type Directory, releaseOf } from './directory.ts'
import type { App, Space } from '@yaks/platform/directory-types'
import { background, caught } from '@yaks/workerd/defects'
import { sharing } from './lib/shared.ts'
import { refuse } from '@yaks/tools/arguments'

/** An app's words and commands as a release declared them, and the digest of
 * what that release told its store (tools.ts `published`), so a release that
 * would tell it the same names this declaration again. */
export type Declaration = { vocab: VocabDoc; tools: Tools; told?: string }
// Where an app's declarations are kept, and each one's name there.
let prefix = declarationsPrefix
// Files' door (files.ts) and the bucket's (lib/objects.ts) load when a
// declaration is first read or kept: a store that does neither compiles
// neither.
let keptBytes: typeof import('./files.ts').keptBytes = (...args) =>
  import('./files.ts').then((files) => files.keptBytes(...args))
export type DeclarationStorage = Parameters<typeof keptBytes>[0]
let name = (app: App, release: string) =>
  `${app.source?.split('/').pop() ?? 'legacy'}/${release}.json`

// A declaration is written once, under a name no other write uses (a deploy's
// release and version, a rollback's or a home's own name), so what a key
// holds never changes and this isolate keeps the text it has read. Every MCP
// call composes the caller's vocabulary from the declarations of every app
// they reach (agent.ts `spoken`), and a bucket read is a fifth of a second
// (T-123988). The text, so each caller parses a value of its own; the newest
// HELD are kept. An isolate that has not read one asks Files (files.ts
// `keptBytes`), whose cache answers what any isolate nearby already read: an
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

export let keepDeclaration = async (
  env: DeclarationStorage,
  space: Space,
  app: App,
  release: string,
  value: Declaration,
) => {
  let at = prefix(space, app) + name(app, release)
  let text = JSON.stringify(value)
  let { r2RawObjects } = await import('./lib/objects.ts')
  await r2RawObjects(env.BLOBS).put(at, new TextEncoder().encode(text))
  hold(at, text)
  // Read once through Files, behind the write, so the first isolate to want
  // it finds it in the cache: a miss there goes both tiers, the entrypoint and
  // the bucket, and cost an Operator's first turn about 850 ms a declaration
  // where the bucket alone was 340 (T-140960). Only where the cache is.
  if (env.FILES) {
    background(
      keptBytes(env, app, prefix(space, app), name(app, release)).then(
        () => {},
        (e) => caught(e, { request: 'declaration warm', space: space.slug }),
      ),
    )
  }
}

export let declarationOf = (
  env: DeclarationStorage,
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
      keptBytes(env, app, prefix(space, app), name(app, release)).then(
        (bytes) => {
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

/** The manifest the serving version shipped, before its borrowed words were
 * assigned to their homes and independent of later editable drafts. */
export let releasedDoc = async (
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
  let { appDoc } = await import('./vocab.ts')
  return appDoc(new TextDecoder().decode(bytes), file)
}

export let toolsOf = async (
  env: DeclarationStorage,
  space: Space,
  app: App,
): Promise<Tools> => {
  return (await declarationOf(env, space, app)).tools
}
