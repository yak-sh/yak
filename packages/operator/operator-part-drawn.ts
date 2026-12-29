// A reply's part as the server draws it at first paint: the same @yaks/ux
// `Part` the page draws live (./operator-part-browser.ts), over the rows the
// conversation's picture holds for it, read as the person
// (./operator-host.ts `shownParts`). A session is a tile here; its card is
// the page's.
import { createElement as h } from 'react'
import type { Bundle } from '@yaks/graph'
import { docs as docDocs } from '@yaks/doc/vocab'
import { views as docViews } from '@yaks/doc/views'
import { human } from '@yaks/id'
import { docs as idDocs } from '@yaks/id/vocab'
import { type HostRegistry, Registry } from '@yaks/react'
import { views as signInViews } from '@yaks/identity/signin-part'
import { views } from '@yaks/render/views'
import { docs as taskDocs } from '@yaks/task/vocab'
import { views as taskViews } from '@yaks/task/views'
import { heldDrafts, type Host, Part, Ux } from '@yaks/ux'
import { docs as uxDocs } from '@yaks/ux/vocab'
import { loadVocab } from '@yaks/vocab'
import { type Draw, partKey, place } from './operator-part.ts'
import { views as ownViews } from './views.ts'

let registry = {
  renderers: [
    ...ownViews.renderers,
    ...taskViews.renderers,
    ...docViews.renderers,
    ...signInViews.renderers,
    ...views.renderers,
  ],
} as unknown as HostRegistry

let loaded: ReturnType<typeof loadVocab> | undefined
let words = () =>
  loaded ??= loadVocab([...docDocs, ...idDocs, ...uxDocs, ...taskDocs, {
    $defs: { entity: { component: true, type: 'object', wire: false } },
  }])

/** How a line's parts are drawn from `shown`, the rows read for each
 * (`partKey`); a part with none read is its place. */
export let drawnParts = (
  shown?: Record<string, Bundle[]>,
): Draw | undefined =>
  shown && ((part, entry, refs) => {
    let key = partKey(part)
    let rows = key == null ? undefined : shown[key]
    if (!rows) return place(part, entry, refs)
    let vocab = words()
    let answer = { value: rows, ready: true, subscribe: () => () => {} }
    let host: Host = {
      vocab,
      front: {
        mutate: () => {},
        watch: () => answer,
        ent: (eid) => rows!.find((b) => b.entity.eid == eid),
      },
      drafts: heldDrafts(),
      write: () => {},
      name: (eid) =>
        (rows!.find((b) => b.entity.eid == eid)?.doc as
          | { title?: string }
          | undefined)?.title ?? eid,
      id: (b: Bundle) => human(vocab)(b),
      kind: () => '',
      link: (eid) => refs?.(eid) ?? undefined,
      when: (at) => at,
      find: () => Promise.resolve([]),
    }
    return h(
      'div',
      {
        'data-part': JSON.stringify(part),
        'data-entry': entry,
        'data-drawn': '',
      },
      h(
        Registry.Provider,
        { value: registry },
        h(Ux, { host, at: entry }, h(Part, { part, entry })),
      ),
    )
  })
