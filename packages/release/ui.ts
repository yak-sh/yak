/** An app version's card in its kit and style guide, the browser-safe ./ui
 * plugin facet.
 * @module */
import type { Kit } from '@yaks/ui'
import { beside } from '@yaks/ui/parts'
import { type VersionView, versionView } from './version-view.ts'

let here = beside(import.meta.url)

let shown = (id: string, over: Partial<VersionView> = {}) =>
  versionView({
    app: 'Order form',
    version: 4,
    live: 5,
    at: '2026-11-03T09:30:00Z',
    by: 'Elihu',
    message: 'People can choose a **pickup time**.',
    open: `#${id}`,
    shipped: `#${id}`,
    before: `#${id}`,
    after: `#${id}`,
    ...over,
  }, {
    id,
    as: 'h3',
    times: { now: Date.parse('2026-11-03T11:30:00Z'), timeZone: 'UTC' },
  })

export let kits: Record<string, Kit> = {
  release: {
    Version: {
      Component: versionView,
      css: here('./Version.css'),
      description:
        'One version of an app: who put it out and when, its release notes, and the ways to it.',
      sheet: () => ({}),
      specimens: () => [
        ['An earlier version', shown('guide-version')],
        [
          'The live version, with no notes',
          shown('guide-version-live', {
            version: 5,
            shipped: null,
            message: null,
            after: null,
          }),
        ],
      ],
    },
  },
}
