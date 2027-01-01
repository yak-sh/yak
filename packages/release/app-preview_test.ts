// Content-addressed preview modules are read independently of draft history.
import { memoryBucket } from '@yaks/blob/memory'
import { app, space } from '../directory/testing.ts'
import { APP_MODULES } from '@yaks/esbuild/file'
import type { Directory } from '@yaks/platform/directory-client'
import { equal, test } from '@yaks/testing'
import {
  appPreviews,
  type PreviewEnv,
  type PreviewHost,
} from './app-preview.ts'

let fixture = () => {
  let { bucket, held } = memoryBucket()
  let env = {
    BLOBS: bucket,
    SESSION_SECRET: 'test-secret',
    ASSETS: {
      fetch: () => Promise.resolve(new Response(null, { status: 404 })),
    },
  } satisfies PreviewEnv
  let site = space(), recipe = app()
  let code = 'abcdefghijkl', draft = 'draft', hash = 'a'.repeat(64)
  let reads = 0
  let dir = {
    previewLink: (asked) =>
      Promise.resolve(
        asked == code
          ? {
            eid: 'link',
            code,
            space: site.eid,
            app: recipe.eid,
            person: 'editor',
            draft,
            version: null,
            screen: null,
          }
          : null,
      ),
    target: () =>
      Promise.resolve({
        space: site,
        app: recipe,
        role: 'editor',
        grants: undefined,
      }),
    drafts: () =>
      Promise.resolve([{
        eid: draft,
        base: recipe.version,
        by: 'editor',
        via: null,
        at: null,
        previewed: null,
        branch: 1,
      }]),
    written: () => {
      reads++
      throw Error('The draft history is busy')
    },
  } satisfies Partial<Directory>
  let previews = appPreviews(
    { directory: () => dir as unknown as Directory } as unknown as PreviewHost<
      PreviewEnv
    >,
  )
  held.set(`${APP_MODULES}${hash}.js`, new TextEncoder().encode('export {}'))
  return {
    request: (asked = code) =>
      previews.fetch(
        new Request(
          `https://jeff.yaks.app/recipes/~${asked}/main.js?v=${hash}`,
        ),
        env,
      ),
    reads: () => reads,
  }
}

test('an admitted preview module answers even when draft history is busy', async () => {
  let { request, reads } = fixture()
  let response = await request()
  equal(response.status, 200)
  equal(await response.text(), 'export {}')
  equal(response.headers.get('cache-control'), 'private, no-store')
  equal(reads(), 0)
})

test('a content-addressed module does not bypass preview link admission', async () => {
  let { request, reads } = fixture()
  let response = await request('aaaaaaaaaaaa')
  equal(response.status, 404)
  equal(reads(), 0)
})
