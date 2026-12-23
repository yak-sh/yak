/** Read the guide from the same content the host serves on the web. */
import { argsOf } from '@yaks/graph/call'
import type { Runs } from '@yaks/graph/tools'
import type { Host } from '@yaks/host'
import type { Host as Site } from '@yaks/platform/host'
import { saying } from '@yaks/tools/value'
import { PAGES, uriOf, whole } from './guide.ts'
import { slugs } from './vocab.ts'

export type Options = {
  reach: { guide: (uri: string) => Promise<string>; guideSite?: Site }
}

export let runs = (_host: Host, { reach }: Options): Runs => ({
  guide: async (call) => {
    let { page } = argsOf(call)
    let asked = typeof page == 'string'
      ? page.trim().toLowerCase().replace(/\.md$/, '')
      : ''
    let subject = PAGES.find((p) => p.slug == asked)
    let at = subject
      ? uriOf(subject.slug, reach.guideSite)
      : whole(reach.guideSite)
    let markdown = await reach.guide(at)
    return saying(
      asked && !subject
        ? `There is no guide page \`${asked}\`. The pages are ${slugs}. Here is the map.\n\n${markdown}`
        : markdown,
    )
  },
})
