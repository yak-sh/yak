// The tool an app mirrors a Facebook Page's posts with (./facebook.ts), over the
// app's store and the connection the host sends through.
import { bodyOf } from '@yaks/blob'
import { signed } from '@yaks/graph/provenance'
import type { App, Space } from '@yaks/platform/directory-types'
import { line } from '@yaks/query'
import { KERNEL, type Meta } from '@yaks/store/meta'
import { refuse } from '@yaks/tools/arguments'
import { caught } from '@yaks/workerd/defects'
import { syncPosts } from './facebook.ts'

type Feed = Parameters<typeof syncPosts>[0]
type Kept = Awaited<ReturnType<Feed['keep']>>

/** What a host lends the tool for one app and connection. */
export type PageSync = Pick<Feed, 'account' | 'fetch' | 'clock' | 'observe'> & {
  space: Space
  app: App
  graph: Pick<Meta, 'query' | 'apply'>
  /** keeps a post's media as an upload of the app */
  filed: (
    body: ReturnType<typeof bodyOf>,
    mime: string,
    name: string,
  ) => Promise<Kept>
}

export let pageTools = ({ space, app, graph, filed, ...lent }: PageSync): {
  name: string
  title: string
  description: string
  parameters: Record<string, unknown>
  run: (args: Record<string, unknown>) => Promise<string>
}[] => [{
  name: 'sync_page_posts',
  title: 'Sync Facebook Page posts',
  description: 'Mirror a Page’s published posts and media to this app.',
  parameters: {
    type: 'object',
    properties: {
      page: { type: 'string' },
      original_media: { type: 'boolean' },
      on_import: { type: 'string' },
    },
    required: ['page'],
  },
  run: async ({ page, original_media, on_import }) => {
    let [handler] = typeof on_import == 'string'
      ? await graph.query(line`.tool.name=${on_import}`, { trusted: true })
      : []
    if (on_import && !handler) {
      throw refuse('missing', `No app command ${on_import}`)
    }
    let count = await syncPosts(
      {
        ...lent,
        read: (page) =>
          graph.query(
            line`(.facebook_post.page=${page}|.facebook_feed.page=${page})`,
            {
              trusted: true,
            },
          ),
        keep: async (media, mime, name) => {
          let file = await filed(bodyOf(media), mime, name)
          if (original_media === true) {
            let existing = await graph.query(
              line`.entity.eid=${file.bundles.map((b) => b.entity.eid)}`,
              { trusted: true },
            )
            let held = new Set(existing.map((b) => b.entity.eid))
            file.bundles = file.bundles.map((b) =>
              held.has(b.entity.eid)
                ? b
                : { ...b, facebook_asset: { public: false } }
            )
          }
          return file
        },
        apply: (rows) => graph.apply(signed(rows, { by: app.eid }), KERNEL),
        problem: (error, post) =>
          caught(error, {
            space: space.slug,
            app: app.slug,
            request: 'Facebook original media',
            post,
          }),
      },
      String(page ?? ''),
      undefined,
      {
        originalMedia: original_media === true,
        onImport: handler?.entity.eid,
      },
    )
    return `Facebook posts in the feed: ${count}`
  },
}]
