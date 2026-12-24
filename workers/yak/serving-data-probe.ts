// What serving_test.ts and selling_test.ts stand on: the platform in memory
// (testing.ts) under one session secret, Ada signed in the way the browser
// carries her, and her space and her app written the way `space_new` and
// `app_new` write them.
import { sign } from '@yaks/platform/token'
import { type Directory, directory } from './directory.ts'
import * as dirPart from './directory.ts'
import type { Env } from './env.ts'
import { declared } from './directory-fixture.ts'
import type { Serving } from '@yaks/platform/file-rules'
import { staged } from '@yaks/release/release-files'
import { r2RawObjects } from '@yaks/platform/bucket'

export let SECRET = 'a probe secret'

export let ADA = 'a0000000-0000-4000-8000-0000000000ad'

/** Ada as the directory's door hears an owner. */
export let ADA_OWNS = { 'x-yak-person': ADA, 'x-yak-role': 'owner' }

/** A signed-in person's cookie, as the browser carries it. */
export let as = async (person: string) =>
  `yak_session=${await sign(
    { person, space: null, exp: Date.now() + 60_000 },
    SECRET,
  )}`

/** Ada's space `ada` and its app `cookbook`, open to `access`. */
export let seeded = async (
  env: Env,
  access = 'public',
  dir: Directory = directory({ fetch: (r: Request) => dirPart.fetch(r, env) }),
) => {
  await dir.apply({
    entities: [
      { entity: { eid: ADA }, person: {} },
      {
        entity: { eid: '$space' },
        doc: { title: 'ada' },
        space: { slug: 'ada', store: 'ada' },
      },
      {
        entity: { eid: '$seat' },
        member: { space: '$space', person: ADA, role: 'owner' },
      },
      {
        entity: { eid: '$app' },
        doc: { title: 'Cookbook' },
        app: {
          slug: 'cookbook',
          space: '$space',
          version: 1,
          access,
          store: 'ada/cookbook.aaa111',
        },
        former: { slug: 'cookbook' },
      },
    ],
  }, ADA_OWNS)
  let space = (await dir.space('ada'))!
  let app = (await dir.app(space, 'cookbook'))!
  await declared(env, space, app)
  return { dir, space, app }
}

/** A release's published file bytes and index, at the source a reader selects. */
export let releaseFiles = async (
  env: Env,
  source: string,
  files: Record<string, string>,
  config?: Serving,
) => {
  let release = staged(r2RawObjects(env.BLOBS), {}, source)
  let encoding = new TextEncoder()
  for (let [path, text] of Object.entries(files)) {
    await release.files.put(`${source}/${path}`, encoding.encode(text))
  }
  return release.finish(config)
}

/** One request at the app's own address. */
export let visit = (path: string, init: RequestInit = {}) =>
  new Request(`https://ada.yaks.app${path}`, init)
